package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/testkit"
)

func TestNoSecretsInLogsOrAnswers(t *testing.T) {
	t.Parallel()
	s := newStack(t)
	s.env["DASHBOARD_ACCESS_RECHECK"] = "200ms"
	s.cyoda.Handle(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, "MARK-cyoda-answer")
	}))
	s.start()
	b := s.browser()
	if to := b.signIn(); to != "/" {
		t.Fatalf("signed in to %q", to)
	}
	cookies := b.cookies()

	b.want(200, "GET", "/api/entity/"+anID+"?q=MARK-query", "")
	b.want(200, "PUT", "/api/entity/JSON/"+anID, `{"note":"MARK-request"}`)

	refreshes := len(s.front.given())
	time.Sleep(250 * time.Millisecond)
	b.want(200, "GET", "/auth/session", "")
	if len(s.front.given()) == refreshes {
		t.Error("no recheck")
	}

	s.cyoda.RevokeTokens()
	b.want(200, "GET", "/api/entity/"+anID, "")
	if s.cyoda.Exchanges.Load() != 2 {
		t.Errorf("%d exchanges, want a second one after the 401", s.cyoda.Exchanges.Load())
	}

	s.cyoda.RevokeTokens()
	s.cyoda.FailExchange(401, "MARK-refusal")
	s.cyoda.FailExchange(401, "MARK-refusal")
	b.want(502, "PUT", "/api/entity/JSON/"+anID+"/approve", `{}`)

	s.provider.Claims["role"] = "guest"
	other := s.browser()
	if to := other.signIn(); to != "/login?reason=not-authorized" {
		t.Errorf("a refused sign-in leads to %q", to)
	}
	s.provider.Claims["role"] = "ops"
	b.want(200, "POST", "/auth/logout", "")

	// The database's errors are the ones that could hold its address.
	s.database.Stall()
	b.want(503, "GET", "/health/ready", "")
	s.database.Resume()
	s.stop()

	credentials, err := os.ReadFile(s.cyoda.CredentialsFile)
	if err != nil {
		t.Fatal(err)
	}
	var file struct{ PrivateKey string }
	if err := json.Unmarshal(credentials, &file); err != nil {
		t.Fatal(err)
	}
	database, _ := url.Parse(s.database.URL)
	password, _ := database.User.Password()

	secrets := map[string][]string{
		"provider token":  s.front.given(),
		"client secret":   {testkit.ClientSecret, testkit.CyodaClientSecret},
		"private key":     strings.Split(strings.TrimSpace(file.PrivateKey), "\n")[1:],
		"database URL":    {s.database.URL, password, database.Host},
		"session key":     {sessionKey, "0123456789abcdefghijklmnopqrstuv"},
		"cyoda's refusal": {"MARK-refusal"},
	}
	for _, c := range s.cyoda.Calls() {
		secrets["cyoda token"] = append(secrets["cyoda token"], strings.TrimPrefix(c.Header.Get("Authorization"), "Bearer "))
	}
	for _, e := range s.cyoda.ExchangeRequests() {
		secrets["assertion"] = append(secrets["assertion"], e.Form.Get("subject_token"))
	}
	logOnly := map[string][]string{"request or answer": {"MARK-"}}
	for _, c := range cookies {
		logOnly["cookie"] = append(logOnly["cookie"], c.Value)
	}

	look := func(where, text string, list map[string][]string) {
		for kind, values := range list {
			if len(values) == 0 {
				t.Errorf("the test saw no %s", kind)
			}
			for _, v := range values {
				for _, form := range forms(v) {
					if strings.Contains(text, form) {
						t.Errorf("%s has a %s: %.12q…", where, kind, form)
					}
				}
			}
		}
	}
	look("the log", s.log.String(), secrets)
	look("the log", s.log.String(), logOnly)
	look("an answer", b.seen.String()+other.seen.String(), secrets)
}

// forms returns the ways in which a secret could show.
func forms(v string) []string {
	if v == "" {
		return nil
	}
	quoted, _ := json.Marshal(v)
	all := []string{v, url.QueryEscape(v), strings.Trim(string(quoted), `"`), base64.StdEncoding.EncodeToString([]byte(v))}
	if parts := strings.Split(v, "."); len(parts) == 3 && strings.HasPrefix(v, "ey") {
		all = append(all, parts[1], parts[2])
	}
	return all
}

func TestLogLines(t *testing.T) {
	t.Parallel()
	s := newStack(t)
	s.env["DASHBOARD_ACCESS_RECHECK"] = "200ms"
	s.start()
	b := s.browser()
	b.signIn()
	s.cyoda.FailExchange(503, "")
	b.want(502, "PUT", "/api/entity/JSON/"+anID+"/approve", `{}`)
	s.provider.TokenStatus = 503
	time.Sleep(250 * time.Millisecond)
	b.want(200, "GET", "/auth/session", "")
	s.stop()

	seen := map[any]bool{}
	for _, m := range s.log.lines(t) {
		seen[m["severity"]] = true
	}
	if !seen["INFO"] || !seen["WARNING"] || !seen["ERROR"] {
		t.Errorf("severities %v", seen)
	}
	var versions []any
	for _, m := range s.log.lines(t) {
		if m["message"] == "the dashboard is ready" {
			versions = append(versions, m["version"])
		}
	}
	if len(versions) != 1 || versions[0] != "development build" {
		t.Errorf("versions of the ready line %v", versions)
	}
	if e := s.log.event(t, "write"); len(e) != 1 || e[0]["message"] != "audit" || e[0]["person"] != "alice" || e[0]["status"] != float64(502) {
		t.Errorf("write events %v", e)
	}
}

// What net/http writes by itself must fit the log too.
func TestLogLinesOfLibraries(t *testing.T) {
	t.Parallel()
	var out logBuffer
	srv := newServer(context.Background(), http.HandlerFunc(func(http.ResponseWriter, *http.Request) { panic("boom") }), newLog(&out))
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go func() { _ = srv.Serve(listener) }()
	if res, err := http.Get("http://" + listener.Addr().String()); err == nil {
		res.Body.Close()
		t.Errorf("the panic was answered with %d", res.StatusCode)
	}
	srv.Close()
	if l := out.lines(t); len(l) != 1 || l[0]["severity"] != "ERROR" || !strings.Contains(l[0]["message"].(string), "boom") {
		t.Errorf("log %v", l)
	}

	// The very text with which net/http reports bytes it did not expect.
	out = logBuffer{}
	log.New(libraryLog{newLog(&out)}, "", 0).
		Printf("Unsolicited response received on idle HTTP channel starting with %q; err=%v", "HTTP/1.1 200 OK\r\n\r\n{\"access_token\":\"MARK\"}", error(nil))
	l := out.lines(t)
	if len(l) != 1 || l[0]["severity"] != "WARNING" || !strings.HasPrefix(l[0]["message"].(string), "Unsolicited response") {
		t.Errorf("log %v", l)
	}
	if strings.Contains(out.String(), "MARK") || strings.Contains(out.String(), "200 OK") {
		t.Errorf("the log has bytes of an answer: %s", out.String())
	}
}

func TestStopsCleanly(t *testing.T) {
	t.Parallel()
	s := newStack(t)
	arrived := make(chan struct{})
	s.cyoda.Handle(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		close(arrived)
		time.Sleep(2 * time.Second)
		_, _ = io.WriteString(w, "complete")
	}))
	s.start()
	b := s.browser()
	b.signIn()
	got := make(chan string, 1)
	go func() {
		a, err := b.try("GET", "/api/entity/"+anID, "")
		if err != nil {
			got <- err.Error()
			return
		}
		got <- a.Status + " " + a.body
	}()
	<-arrived
	begun := time.Now()
	s.stop()
	if took := time.Since(begun); took > 5*time.Second {
		t.Errorf("stopped after %v although the request took 2s", took)
	}
	if g := <-got; g != "200 OK complete" {
		t.Errorf("the request in flight got %q", g)
	}
	if conn, err := net.DialTimeout("tcp", s.addr, time.Second); err == nil {
		conn.Close()
		t.Error("the port is still open")
	}
}

// A browser that gets nothing on a connection it used before sends the write
// again, and then it runs twice.
func TestStopAnswersAWriteThatTakesTooLong(t *testing.T) {
	t.Parallel()
	s := newStack(t)
	arrived, release := make(chan struct{}, 10), make(chan struct{})
	t.Cleanup(func() { close(release) })
	s.cyoda.Handle(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		arrived <- struct{}{}
		<-release
	}))
	s.start()
	b := s.browser()
	b.signIn()
	type result struct {
		a   answer
		err error
	}
	got := make(chan result, 1)
	go func() {
		a, err := b.try("PUT", "/api/entity/JSON/"+anID+"/approve", `{}`)
		got <- result{a, err}
	}()
	<-arrived

	// Another write whose body never arrives. It can't run, but is an attempt too.
	upload, err := net.Dial("tcp", s.addr)
	if err != nil {
		t.Fatal(err)
	}
	defer upload.Close()
	head := "PUT /api/entity/JSON/" + anID + " HTTP/1.1\r\nHost: " + publicHost + "\r\nContent-Type: application/json\r\nContent-Length: 100\r\nCookie: "
	for _, c := range b.cookies() {
		head += c.Name + "=" + c.Value
	}
	if _, err := io.WriteString(upload, head+"\r\n\r\n{"); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond) // until it is being read
	s.stop()

	// Everything must have happened by now, because the process ends here.
	events := map[any]int{}
	for _, e := range s.log.event(t, "write") {
		events[e["pattern"]]++
		if e["person"] != "alice" || e["status"] != float64(499) {
			t.Errorf("event %v", e)
		}
	}
	if len(events) != 2 || events["/entity/JSON/{id}/{transition}"] != 1 || events["/entity/JSON/{id}"] != 1 {
		t.Errorf("write events %v", events)
	}
	if n := len(s.cyoda.Calls()); n != 1 {
		t.Errorf("cyoda got %d calls, want 1", n)
	}
	select {
	case r := <-got:
		if r.err != nil || r.a.StatusCode == 0 {
			t.Errorf("the browser got no status: %v", r.err)
		}
	case <-time.After(time.Second):
		t.Error("the browser still waits")
	}
}

// A recheck goes on when its request ends, for up to 15s, and keeps its
// database connection.
func TestStopDoesNotWaitForARecheck(t *testing.T) {
	t.Parallel()
	s := newStack(t)
	s.env["DASHBOARD_ACCESS_RECHECK"] = "100ms"
	s.start()
	b := s.browser()
	b.signIn()
	time.Sleep(150 * time.Millisecond)
	checking := make(chan struct{})
	s.front.onRefresh(func() {
		s.database.Stall() // so that the outcome can't be stored
		close(checking)
	})
	go func() { _, _ = b.try("GET", "/auth/session", "") }()
	<-checking
	s.stop()
}

func TestStartsWithoutCyodaAndProvider(t *testing.T) {
	t.Parallel()
	t.Run("both closed", func(t *testing.T) {
		s := newStack(t)
		s.cyoda.Close()
		s.provider.Close()
		s.start()
		b := s.browser()
		b.want(200, "GET", "/health/live", "")
		b.want(200, "GET", "/health/ready", "")
		if a := b.want(200, "GET", "/auth/session", ""); !strings.Contains(a.body, `"sandbox"`) {
			t.Errorf("session %s", a.body)
		}
		if to := b.want(303, "GET", "/auth/login", "").Header.Get("Location"); to != "/login?reason=provider-unavailable" {
			t.Errorf("sign-in leads to %q", to)
		}
		if a := b.want(200, "GET", "/", ""); a.body != "the web build" {
			t.Errorf("page %q", a.body)
		}
		s.stop()
	})
	t.Run("the provider comes back", func(t *testing.T) {
		s := newStack(t)
		s.cyoda.Close()
		s.provider.Down = true
		s.start()
		b := s.browser()
		b.want(303, "GET", "/auth/login", "")
		s.provider.Down = false
		if to := b.signIn(); to != "/" {
			t.Fatalf("signed in to %q", to)
		}
		if a := b.want(502, "GET", "/api/entity/"+anID, ""); !strings.Contains(a.body, "cyoda_unreachable") {
			t.Errorf("answer %s", a.body)
		}
		s.stop()
	})
}

// The calls need /api in the address, the token endpoint adds it by itself.
func TestCyodaAddress(t *testing.T) {
	t.Parallel()
	s := newStack(t)
	s.env["DASHBOARD_CYODA_URL"] += "/"
	s.cyoda.Handle(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	s.start()
	b := s.browser()
	b.signIn()
	b.want(200, "GET", "/api/model/", "")
	s.stop()
	if e := s.cyoda.ExchangeRequests(); len(e) != 1 || e[0].Path != "/api/tenants/"+testkit.CyodaTenant+"/oauth/token" {
		t.Errorf("exchanges %+v", e)
	}
	if c := s.cyoda.Calls(); len(c) != 1 || c[0].Path != "/api/model/" {
		t.Errorf("calls %+v", c)
	}
}

func TestHealth(t *testing.T) {
	t.Parallel()
	s := newStack(t)
	s.start()
	port := func(addr string) func(string) string {
		_, p, _ := net.SplitHostPort(addr)
		return func(name string) string { return map[string]string{"PORT": p}[name] }
	}
	if err := healthcheck(port(s.addr)); err != nil {
		t.Errorf("healthcheck of a ready program: %v", err)
	}
	b := s.browser()
	s.database.Stall()
	b.want(200, "GET", "/health/live", "")
	b.want(503, "GET", "/health/ready", "")
	s.database.Resume()
	s.stop()
	if err := healthcheck(port(s.addr)); err == nil {
		t.Error("healthcheck succeeds without a program")
	}

	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/health/ready" {
			w.WriteHeader(http.StatusServiceUnavailable)
		}
	}))
	defer fake.Close()
	if err := healthcheck(port(fake.Listener.Addr().String())); err == nil {
		t.Error("healthcheck succeeds with status 503")
	}

	silent, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer silent.Close()
	begun := time.Now()
	if err := healthcheck(port(silent.Addr().String())); err == nil {
		t.Error("healthcheck succeeds without an answer")
	}
	if took := time.Since(begun); took < 2*time.Second || took > 4*time.Second {
		t.Errorf("healthcheck gave up after %v, want 3s", took)
	}
}

// Not parallel: it changes databaseWait.
func TestWaitsForTheDatabase(t *testing.T) {
	full := databaseWait
	if full != 30*time.Second {
		t.Errorf("the wait is %v, want 30s", full)
	}
	t.Cleanup(func() { databaseWait = full })
	databaseWait = 2 * time.Second

	silent, err := net.Listen("tcp", "127.0.0.1:0") // takes connections and never answers
	if err != nil {
		t.Fatal(err)
	}
	defer silent.Close()
	closed, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	closed.Close()

	for name, address := range map[string]string{"closed": closed.Addr().String(), "silent": silent.Addr().String()} {
		t.Run(name, func(t *testing.T) {
			s := newStack(t)
			s.env["DASHBOARD_DATABASE_URL_FILE"] = secretFile(t, "postgres://somebody:MARK-password@"+address+"/MARK-name")
			begun := time.Now()
			err := run(t.Context(), s.getenv, &s.log, func(string) { t.Error("ready without a database") })
			if took := time.Since(begun); took < 1500*time.Millisecond || took > 4*time.Second {
				t.Errorf("gave up after %v", took)
			}
			if err == nil || !strings.Contains(err.Error(), "DASHBOARD_DATABASE_URL_FILE") {
				t.Fatalf("error %v", err)
			}
			for _, secret := range []string{"MARK", "somebody", address} {
				if strings.Contains(err.Error()+s.log.String(), secret) {
					t.Errorf("%q in %v or %s", secret, err, s.log.String())
				}
			}
		})
	}

	databaseWait = full
	t.Run("it starts late", func(t *testing.T) {
		s := newStack(t)
		address, _ := url.Parse(s.database.URL)
		real := address.Host
		late, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		defer late.Close()
		var connections atomic.Int64
		go func() {
			for {
				conn, err := late.Accept()
				if err != nil {
					return
				}
				// pgx may try twice, with and without TLS.
				if connections.Add(1) <= 2 {
					conn.Close()
					continue
				}
				server, err := net.Dial("tcp", real)
				if err != nil {
					conn.Close()
					return
				}
				go func() { _, _ = io.Copy(server, conn); server.Close() }()
				go func() { _, _ = io.Copy(conn, server); conn.Close() }()
			}
		}()
		address.Host = late.Addr().String()
		s.env["DASHBOARD_DATABASE_URL_FILE"] = secretFile(t, address.String())
		s.start()
		s.browser().want(200, "GET", "/health/ready", "")
		s.stop()
	})

	t.Run("stopped meanwhile", func(t *testing.T) {
		s := newStack(t)
		s.env["DASHBOARD_DATABASE_URL_FILE"] = secretFile(t, "postgres://u:p@"+silent.Addr().String()+"/d")
		ctx, cancel := context.WithTimeout(t.Context(), time.Second)
		defer cancel()
		begun := time.Now()
		if err := run(ctx, s.getenv, &s.log, func(string) { t.Error("ready without a database") }); err != nil {
			t.Errorf("run: %v", err)
		}
		if took := time.Since(begun); took > 3*time.Second {
			t.Errorf("stopped after %v", took)
		}
	})
}

func TestBadConfigurationExits(t *testing.T) {
	t.Parallel()
	taken, err := net.Listen("tcp", ":0") // opening this port again would fail with an error of its own
	if err != nil {
		t.Fatal(err)
	}
	defer taken.Close()
	_, port, _ := net.SplitHostPort(taken.Addr().String())

	for name, c := range map[string]struct {
		change func(t *testing.T, env map[string]string)
		names  []string
	}{
		"nothing set": {func(_ *testing.T, env map[string]string) { clear(env) }, []string{
			"DASHBOARD_PUBLIC_URL", "DASHBOARD_ENVIRONMENT_NAME", "DASHBOARD_CYODA_URL", "DASHBOARD_CYODA_TENANT",
			"DASHBOARD_CYODA_CREDENTIALS_FILE", "DASHBOARD_OIDC_ISSUER", "DASHBOARD_OIDC_CLIENT_ID", "DASHBOARD_OIDC_CLIENT_SECRET_FILE",
			"DASHBOARD_ACCESS_CLAIM", "DASHBOARD_ACCESS_VALUE", "DASHBOARD_SESSION_KEY_FILE", "DASHBOARD_DATABASE_URL_FILE"}},
		"malformed credentials": {func(t *testing.T, env map[string]string) {
			env["DASHBOARD_CYODA_CREDENTIALS_FILE"] = secretFile(t, `{"clientSecret":"MARK"`)
		}, []string{"DASHBOARD_CYODA_CREDENTIALS_FILE"}},
		"incomplete credentials": {func(t *testing.T, env map[string]string) {
			env["DASHBOARD_CYODA_CREDENTIALS_FILE"] = secretFile(t, `{"clientId":"MARK","clientSecret":"MARK","keyId":"MARK","privateKey":"MARK","validTo":"MARK"}`)
		}, []string{"DASHBOARD_CYODA_CREDENTIALS_FILE", "privateKey"}},
		"no credentials file": {func(t *testing.T, env map[string]string) {
			env["DASHBOARD_CYODA_CREDENTIALS_FILE"] = filepath.Join(t.TempDir(), "MARK")
		}, []string{"DASHBOARD_CYODA_CREDENTIALS_FILE"}},
		"unreadable credentials file": {func(t *testing.T, env map[string]string) {
			dir := filepath.Join(t.TempDir(), "MARK")
			if err := os.Mkdir(dir, 0o700); err != nil {
				t.Fatal(err)
			}
			env["DASHBOARD_CYODA_CREDENTIALS_FILE"] = dir
		}, []string{"DASHBOARD_CYODA_CREDENTIALS_FILE"}},
		"cyoda address with a path": {func(_ *testing.T, env map[string]string) {
			env["DASHBOARD_CYODA_URL"] += "/MARK"
		}, []string{"DASHBOARD_CYODA_URL"}},
		"malformed database address": {func(t *testing.T, env map[string]string) {
			env["DASHBOARD_DATABASE_URL_FILE"] = secretFile(t, "postgres://u:MARK@h:MARK/d")
		}, []string{"DASHBOARD_DATABASE_URL_FILE"}},
	} {
		t.Run(name, func(t *testing.T) {
			s := newStack(t)
			c.change(t, s.env)
			s.env["PORT"] = port
			begun := time.Now()
			err := run(t.Context(), s.getenv, &s.log, func(string) { t.Error("ready with a bad configuration") })
			if err == nil {
				t.Fatal("no error")
			}
			if took := time.Since(begun); took > time.Second {
				t.Errorf("reported after %v", took)
			}
			for _, name := range c.names {
				if !strings.Contains(err.Error(), name) {
					t.Errorf("%s is not named in: %v", name, err)
				}
			}
			if strings.Contains(err.Error(), "PORT") {
				t.Errorf("the port was opened: %v", err)
			}
			if strings.Contains(err.Error()+s.log.String(), "MARK") {
				t.Errorf("the error or the log has the value: %v %s", err, s.log.String())
			}
		})
	}

	t.Run("port taken", func(t *testing.T) {
		s := newStack(t)
		s.env["PORT"] = port
		err := run(t.Context(), s.getenv, &s.log, func(string) { t.Error("ready without a port") })
		if err == nil || !strings.HasPrefix(err.Error(), "PORT: ") || strings.Contains(err.Error(), port) {
			t.Errorf("error %v", err)
		}
	})
}

func TestArguments(t *testing.T) {
	t.Parallel()
	nothing := func(string) string { return "" }
	err := command(t.Context(), []string{"healtcheck"}, nothing, io.Discard)
	if err == nil || errors.Is(err, context.Canceled) || strings.Contains(err.Error(), "DASHBOARD_") {
		t.Errorf("a mistyped subcommand: %v", err)
	} else if !strings.Contains(err.Error(), `"healthcheck"`) || !strings.Contains(err.Error(), `"version"`) {
		t.Errorf("the known arguments are not named: %v", err)
	}
	if err := command(t.Context(), nil, nothing, io.Discard); err == nil || !strings.Contains(err.Error(), "DASHBOARD_PUBLIC_URL") {
		t.Errorf("no argument: %v", err)
	}
}

// Not parallel: it sets what the build sets.
func TestVersion(t *testing.T) {
	defer func(v, c string) { version, commit = v, c }(version, commit)
	nothing := func(string) string { return "" }
	for _, c := range []struct{ version, commit, want string }{
		{"", "", "cyoda-env-dashboard development build\n"},
		{"0.1.0", "a1b2c3d", "cyoda-env-dashboard 0.1.0 (a1b2c3d)\n"},
	} {
		version, commit = c.version, c.commit
		var out strings.Builder
		if err := command(t.Context(), []string{"version"}, nothing, &out); err != nil || out.String() != c.want {
			t.Errorf("version %q, commit %q: %q, %v", c.version, c.commit, out.String(), err)
		}
	}
}
