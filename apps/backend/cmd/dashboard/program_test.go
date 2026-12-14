package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/testkit"
)

const (
	publicHost = "localhost:5180"
	anID       = "0b5c2e9a-3f1d-11ee-be56-0242ac120002"
)

var sessionKey = base64.StdEncoding.EncodeToString([]byte("0123456789abcdefghijklmnopqrstuv"))

func secretFile(t *testing.T, content string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "secret")
	if err := os.WriteFile(p, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

// stack is the program with a fake provider, a fake cyoda-go and a real database.
type stack struct {
	t        *testing.T
	provider *testkit.Provider
	front    *providerFront
	cyoda    *testkit.Cyoda
	database *testkit.Proxy // between the program and its Postgres
	env      map[string]string
	log      logBuffer
	addr     string
	cancel   context.CancelFunc
	ended    chan error
}

func newStack(t *testing.T) *stack {
	t.Helper()
	s := &stack{t: t, provider: testkit.NewProvider(t), cyoda: testkit.NewCyoda(t), database: testkit.NewProxy(t, testkit.Postgres(t))}
	s.front = newProviderFront(t, s.provider)
	web := t.TempDir()
	if err := os.WriteFile(filepath.Join(web, "index.html"), []byte("the web build"), 0o600); err != nil {
		t.Fatal(err)
	}
	s.env = map[string]string{
		"PORT":                              "0",
		"DASHBOARD_WEB_DIR":                 web,
		"DASHBOARD_PUBLIC_URL":              "http://" + publicHost,
		"DASHBOARD_ENVIRONMENT_NAME":        "sandbox",
		"DASHBOARD_CYODA_URL":               s.cyoda.URL,
		"DASHBOARD_CYODA_TENANT":            testkit.CyodaTenant,
		"DASHBOARD_CYODA_CREDENTIALS_FILE":  s.cyoda.CredentialsFile,
		"DASHBOARD_OIDC_ISSUER":             s.provider.URL,
		"DASHBOARD_OIDC_CLIENT_ID":          testkit.ClientID,
		"DASHBOARD_OIDC_CLIENT_SECRET_FILE": secretFile(t, testkit.ClientSecret),
		"DASHBOARD_ACCESS_CLAIM":            "/role",
		"DASHBOARD_ACCESS_VALUE":            "ops",
		"DASHBOARD_SESSION_KEY_FILE":        secretFile(t, sessionKey),
		"DASHBOARD_DATABASE_URL_FILE":       secretFile(t, s.database.URL),
	}
	return s
}

func (s *stack) getenv(name string) string { return s.env[name] }

func (s *stack) start() {
	s.t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	s.cancel, s.ended = cancel, make(chan error, 1)
	addr := make(chan string, 1)
	go func() { s.ended <- run(ctx, s.getenv, &s.log, func(a string) { addr <- a }) }()
	s.t.Cleanup(func() { cancel() })
	select {
	case a := <-addr:
		_, port, err := net.SplitHostPort(a)
		if err != nil {
			s.t.Fatal(err)
		}
		s.addr = "127.0.0.1:" + port
	case err := <-s.ended:
		s.t.Fatalf("run ended: %v", err)
	case <-time.After(20 * time.Second):
		s.t.Fatal("the program is not ready")
	}
}

// stop ends the program as SIGTERM does and checks that it keeps the limit.
func (s *stack) stop() {
	s.t.Helper()
	begun := time.Now()
	s.cancel()
	select {
	case err := <-s.ended:
		if err != nil {
			s.t.Errorf("run: %v", err)
		}
		if took := time.Since(begun); took > 10*time.Second {
			s.t.Errorf("stopped after %v, want at most 10s", took)
		}
	case <-time.After(30 * time.Second):
		s.t.Fatal("run does not return")
	}
}

// browser keeps cookies, follows no redirect and records what it gets from the dashboard.
type browser struct {
	s      *stack
	client *http.Client
	mu     sync.Mutex
	seen   bytes.Buffer
}

func (s *stack) browser() *browser {
	jar, err := cookiejar.New(nil)
	if err != nil {
		s.t.Fatal(err)
	}
	transport := &http.Transport{DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
		if addr == publicHost {
			addr = s.addr
		}
		return new(net.Dialer).DialContext(ctx, network, addr)
	}}
	s.t.Cleanup(transport.CloseIdleConnections)
	return &browser{s: s, client: &http.Client{
		Jar: jar, Transport: transport, Timeout: 30 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

type answer struct {
	*http.Response
	body string
}

func (b *browser) try(method, address, body string) (answer, error) {
	if strings.HasPrefix(address, "/") {
		address = "http://" + publicHost + address
	}
	req, err := http.NewRequest(method, address, strings.NewReader(body))
	if err != nil {
		return answer{}, err
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := b.client.Do(req)
	if err != nil {
		return answer{}, err
	}
	defer res.Body.Close()
	got, err := io.ReadAll(res.Body)
	if req.URL.Host == publicHost {
		b.mu.Lock()
		defer b.mu.Unlock()
		b.seen.WriteString(address + "\n" + res.Status + "\n")
		_ = res.Header.Write(&b.seen)
		b.seen.Write(got)
	}
	return answer{res, string(got)}, err
}

func (b *browser) do(method, address, body string) answer {
	b.s.t.Helper()
	a, err := b.try(method, address, body)
	if err != nil {
		b.s.t.Fatal(err)
	}
	return a
}

func (b *browser) want(status int, method, address, body string) answer {
	b.s.t.Helper()
	a := b.do(method, address, body)
	if a.StatusCode != status {
		b.s.t.Errorf("%s %s: %d %s, want %d", method, address, a.StatusCode, a.body, status)
	}
	return a
}

// signIn goes to the provider and back, and returns where the browser ends up.
func (b *browser) signIn() string {
	b.s.t.Helper()
	login := b.want(303, "GET", "/auth/login", "")
	back := b.want(302, "GET", login.Header.Get("Location"), "")
	return b.want(303, "GET", back.Header.Get("Location"), "").Header.Get("Location")
}

func (b *browser) cookies() []*http.Cookie {
	return b.client.Jar.Cookies(&url.URL{Scheme: "http", Host: publicHost})
}

type logBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *logBuffer) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *logBuffer) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}

// lines returns the log and fails if a line is not one JSON object with the
// members that Cloud Logging reads.
func (l *logBuffer) lines(t *testing.T) []map[string]any {
	t.Helper()
	var out []map[string]any
	text := l.String()
	if text != "" && !strings.HasSuffix(text, "\n") {
		t.Errorf("the log ends within a line: %q", text)
	}
	for _, line := range strings.Split(strings.TrimSuffix(text, "\n"), "\n") {
		var m map[string]any
		if err := json.Unmarshal([]byte(line), &m); err != nil {
			t.Errorf("log line %q: %v", line, err)
			continue
		}
		switch m["severity"] {
		case "DEBUG", "INFO", "WARNING", "ERROR":
		default:
			t.Errorf("severity %v in %s", m["severity"], line)
		}
		if text, _ := m["message"].(string); text == "" {
			t.Errorf("no message in %s", line)
		}
		at, _ := m["time"].(string)
		if _, err := time.Parse(time.RFC3339Nano, at); err != nil {
			t.Errorf("time %q in %s", at, line)
		}
		if m["level"] != nil || m["msg"] != nil {
			t.Errorf("slog's own names in %s", line)
		}
		out = append(out, m)
	}
	return out
}

// event returns the log lines of one audit event.
func (l *logBuffer) event(t *testing.T, name string) (out []map[string]any) {
	t.Helper()
	for _, m := range l.lines(t) {
		if m["event"] == name {
			out = append(out, m)
		}
	}
	return out
}

// providerFront stands before the fake provider. It keeps the tokens the
// provider gives out, and can do something while a refresh is under way.
type providerFront struct {
	mu      sync.Mutex
	tokens  []string
	refresh func()
}

func newProviderFront(t *testing.T, p *testkit.Provider) *providerFront {
	t.Helper()
	target, err := url.Parse(p.URL)
	if err != nil {
		t.Fatal(err)
	}
	f := &providerFront{}
	rp := httputil.NewSingleHostReverseProxy(target)
	rp.ErrorHandler = func(w http.ResponseWriter, _ *http.Request, _ error) { w.WriteHeader(http.StatusBadGateway) }
	rp.ModifyResponse = func(res *http.Response) error {
		if res.Request.URL.Path != "/token" {
			return nil
		}
		body, err := io.ReadAll(res.Body)
		if err != nil {
			return err
		}
		res.Body = io.NopCloser(bytes.NewReader(body))
		var tokens map[string]any
		_ = json.Unmarshal(body, &tokens)
		f.mu.Lock()
		defer f.mu.Unlock()
		for _, name := range []string{"access_token", "refresh_token", "id_token"} {
			if v, _ := tokens[name].(string); v != "" {
				f.tokens = append(f.tokens, v)
			}
		}
		return nil
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/token" {
			body, _ := io.ReadAll(r.Body)
			r.Body = io.NopCloser(bytes.NewReader(body))
			f.mu.Lock()
			hook := f.refresh
			f.mu.Unlock()
			if hook != nil && strings.Contains(string(body), "grant_type=refresh_token") {
				hook()
			}
		}
		rp.ServeHTTP(w, r)
	}))
	t.Cleanup(srv.Close)
	p.URL = srv.URL
	return f
}

func (f *providerFront) onRefresh(hook func()) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.refresh = hook
}

func (f *providerFront) given() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.tokens...)
}
