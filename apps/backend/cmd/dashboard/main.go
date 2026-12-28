// Command dashboard serves the dashboard's web pages and passes the calls of
// signed-in people on to cyoda-go. "dashboard healthcheck" asks a running one
// whether it is ready, and "dashboard version" says which build it is.
package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/config"
	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/cyoda"
	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/session"
	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/signin"
	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/web"
)

const (
	callLimit        = 60 * time.Second // a whole call to cyoda-go
	healthcheckLimit = 3 * time.Second

	// Counted from the signal to stop, after which the platform allows 10s.
	// Requests have until cancelAfter to complete. Then they are cancelled, which
	// makes them answer, and have until shutdownLimit to get the answer out.
	// Connections still in use by then are closed, and whatever goes on
	// regardless, such as a recheck, is left behind at leaveAfter.
	cancelAfter   = 7 * time.Second
	shutdownLimit = 8 * time.Second
	leaveAfter    = 9 * time.Second
)

// The build sets these with -ldflags -X. A build without them has neither.
var version, commit string

// databaseWait is how long the database may take to come up. Shorter in a test.
var databaseWait = 30 * time.Second

func main() {
	logger := newLog(os.Stdout)
	log.SetFlags(0)
	log.SetOutput(libraryLog{logger})
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer stop()
	if err := command(ctx, os.Args[1:], os.Getenv, os.Stdout); err != nil {
		logger.Error("the dashboard ends with an error", "err", err)
		os.Exit(1)
	}
}

func command(ctx context.Context, args []string, getenv func(string) string, out io.Writer) error {
	switch {
	case len(args) == 0:
		return run(ctx, getenv, out, func(string) {})
	case len(args) == 1 && args[0] == "healthcheck":
		return healthcheck(getenv)
	case len(args) == 1 && args[0] == "version":
		line := "cyoda-env-dashboard " + versionName()
		if commit != "" {
			line += " (" + commit + ")"
		}
		_, err := fmt.Fprintln(out, line)
		return err
	}
	return errors.New(`the only arguments known are "healthcheck" and "version"`)
}

func versionName() string {
	if version == "" {
		return "development build"
	}
	return version
}

// run serves until ctx ends, and then returns within 10 seconds. It calls ready
// with the address it listens on. Its errors name the setting at fault and never
// hold the value.
func run(ctx context.Context, getenv func(string) string, out io.Writer, ready func(addr string)) error {
	logger := newLog(out)
	cfg, err := config.Load(getenv)
	if err != nil {
		return err
	}
	tokens, err := cyoda.NewTokens(cyoda.TokensConfig{
		BaseURL: cfg.Cyoda.URL, Tenant: cfg.Cyoda.Tenant, Issuer: cfg.Cyoda.Issuer, CredentialsFile: cfg.Cyoda.CredentialsFile, Log: logger,
	})
	if err != nil {
		return fmt.Errorf("DASHBOARD_CYODA_CREDENTIALS_FILE: %w", err)
	}
	sessions, err := openSessions(ctx, cfg, logger)
	if err != nil {
		if ctx.Err() != nil {
			return nil // stopped while it waited
		}
		return fmt.Errorf("DASHBOARD_DATABASE_URL_FILE: %w", err)
	}

	handler := web.New(web.Deps{
		Config: cfg, Log: logger, Ready: sessions.Ping,
		Provider: signin.New(cfg, logger), Sessions: sessions,
		Cyoda: cyoda.NewProxy(cfg.Cyoda.URL.JoinPath("api"), tokens, callLimit),
	})
	// Not ctx itself: requests may complete after the signal to stop.
	requests, cancelRequests := context.WithCancel(context.WithoutCancel(ctx))
	defer cancelRequests()
	var running sync.RWMutex // read-locked by each request
	srv := newServer(requests, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		running.RLock()
		defer running.RUnlock()
		handler.ServeHTTP(w, r)
	}), logger)

	listener, err := net.Listen("tcp", ":"+cfg.Port)
	if err != nil {
		sessions.Close()
		return portError(err)
	}
	served := make(chan error, 1)
	go func() { served <- srv.Serve(listener) }()
	started := []any{"environment", cfg.EnvironmentName, "address", listener.Addr().String(), "version", versionName()}
	if commit != "" {
		started = append(started, "commit", commit)
	}
	logger.Info("the dashboard is ready", started...)
	ready(listener.Addr().String())

	select {
	case <-ctx.Done():
		logger.Info("the dashboard stops")
	case err = <-served:
		err = fmt.Errorf("the server ended: %w", err)
	}

	leave := time.After(leaveAfter)
	defer time.AfterFunc(cancelAfter, cancelRequests).Stop()
	limit, cancel := context.WithTimeout(context.Background(), shutdownLimit)
	defer cancel()
	if srv.Shutdown(limit) != nil {
		srv.Close()
	}
	closed := make(chan struct{})
	go func() {
		running.Lock() // the requests still need the database, and write the log
		sessions.Close()
		close(closed)
	}()
	select {
	case <-closed:
	case <-leave:
		logger.Warn("the dashboard stops although requests are still running")
	}
	return err
}

// openSessions waits for a database that is not up yet.
func openSessions(ctx context.Context, cfg *config.Config, logger *slog.Logger) (*session.Store, error) {
	ctx, cancel := context.WithTimeout(ctx, databaseWait)
	defer cancel()
	limits := session.Limits{Idle: cfg.Session.Idle, Max: cfg.Session.Max, Recheck: cfg.Session.Recheck}
	type result struct {
		store *session.Store
		err   error
	}
	last := errors.New("the database does not answer")
	for logged := false; ; logged = true {
		// Not awaited after the limit: closing a connection that hangs takes Open another 15s.
		opened := make(chan result, 1)
		go func() {
			store, err := session.Open(ctx, cfg.Session.DatabaseURL, cfg.Session.Key, limits, time.Now)
			opened <- result{store, err}
		}()
		select {
		case r := <-opened:
			if r.err == nil || errors.Is(r.err, session.ErrURL) {
				return r.store, r.err
			}
			last = r.err
		case <-ctx.Done():
			return nil, last
		}
		if !logged {
			logger.Warn("waiting for the database", "err", last)
		}
		select {
		case <-time.After(time.Second):
		case <-ctx.Done():
			return nil, last
		}
	}
}

// newServer returns a server whose requests end with the context requests.
func newServer(requests context.Context, handler http.Handler, logger *slog.Logger) *http.Server {
	return &http.Server{
		Handler:           handler,
		BaseContext:       func(net.Listener) context.Context { return requests },
		ErrorLog:          slog.NewLogLogger(logger.Handler(), slog.LevelError),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       60 * time.Second,
		WriteTimeout:      75 * time.Second,
		IdleTimeout:       120 * time.Second,
	}
}

// portError leaves out the text of net, which quotes the setting.
func portError(err error) error {
	var cause *os.SyscallError
	if errors.As(err, &cause) {
		return fmt.Errorf("PORT: the port cannot be opened: %w", cause)
	}
	return errors.New("PORT: the port cannot be opened")
}

// healthcheck asks the program on this host whether it is ready. The image has
// no shell or curl that Compose could do it with.
func healthcheck(getenv func(string) string) error {
	client := &http.Client{Timeout: healthcheckLimit}
	res, err := client.Get("http://" + net.JoinHostPort("127.0.0.1", config.Port(getenv)) + "/health/ready")
	if err != nil {
		return errors.New("the dashboard does not answer")
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("the dashboard is not ready: status %d", res.StatusCode)
	}
	return nil
}

// newLog writes one JSON object a line, with the names Cloud Logging reads.
func newLog(out io.Writer) *slog.Logger {
	return slog.New(slog.NewJSONHandler(out, &slog.HandlerOptions{ReplaceAttr: func(groups []string, a slog.Attr) slog.Attr {
		if len(groups) > 0 {
			return a
		}
		switch a.Key {
		case slog.LevelKey:
			a.Key = "severity"
			if level, ok := a.Value.Any().(slog.Level); ok && level == slog.LevelWarn {
				a.Value = slog.StringValue("WARNING")
			}
		case slog.MessageKey:
			a.Key = "message"
		}
		return a
	}}))
}

// libraryLog takes what libraries write with package log. net/http quotes bytes
// of an answer there, which may hold a token, so it keeps only the text before
// the first quotation mark.
type libraryLog struct{ *slog.Logger }

func (l libraryLog) Write(line []byte) (int, error) {
	text, _, _ := strings.Cut(string(line), `"`)
	l.Warn(strings.TrimSpace(text))
	return len(line), nil
}
