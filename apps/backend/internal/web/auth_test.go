package web

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/config"
	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/cyoda"
	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/session"
	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/signin"
	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/testkit"
)

// stack is a running dashboard with a fake provider, a fake cyoda-go and a real database.
// /probe answers the signed-in person's sub from behind the guard.
type stack struct {
	t        *testing.T
	url      string
	handler  http.Handler
	srv      *httptest.Server
	provider *testkit.Provider
	cyoda    *testkit.Cyoda
	cfg      *config.Config
	store    *session.Store
	clock    *clock
	log      *logBuffer
	db       string
	proxy    *testkit.Proxy // between the store and db
}

type clock struct {
	mu    sync.Mutex
	ahead time.Duration
}

func (c *clock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return time.Now().Add(c.ahead)
}

func (c *clock) advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.ahead += d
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

// events returns the log lines of one audit event.
func (l *logBuffer) events(t *testing.T, name string) []map[string]any {
	t.Helper()
	var out []map[string]any
	for _, line := range strings.Split(strings.TrimSpace(l.String()), "\n") {
		if line == "" {
			continue
		}
		var m map[string]any
		if err := json.Unmarshal([]byte(line), &m); err != nil {
			t.Fatalf("log line %q: %v", line, err)
		}
		if m["event"] == name {
			out = append(out, m)
		}
	}
	return out
}

func newStack(t *testing.T) *stack { return startStack(t, "http") }

func startStack(t *testing.T, scheme string) *stack {
	t.Helper()
	s := &stack{t: t, provider: testkit.NewProvider(t), cyoda: testkit.NewCyoda(t), clock: &clock{}, log: &logBuffer{}, db: testkit.Postgres(t)}
	s.srv = httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { s.handler.ServeHTTP(w, r) }))
	host := s.srv.Listener.Addr().String()
	if scheme == "http" {
		host = strings.Replace(host, "127.0.0.1", "localhost", 1)
	}
	s.url = scheme + "://" + host
	s.proxy = testkit.NewProxy(t, s.db)

	s.cfg = &config.Config{EnvironmentName: "sandbox", WebDir: t.TempDir(), PublicURL: &url.URL{Scheme: scheme, Host: host}}
	s.cfg.OIDC.Issuer, s.cfg.OIDC.ClientID, s.cfg.OIDC.ClientSecret = s.provider.URL, testkit.ClientID, testkit.ClientSecret
	s.cfg.OIDC.DisplayName, s.cfg.OIDC.Scopes = "Zitadel", []string{"openid", "offline_access"}
	s.cfg.Access.Claim, s.cfg.Access.Value = "/role", "ops"
	s.cfg.Session.Key = [32]byte{1, 2, 3}

	var err error
	s.store, err = session.Open(context.Background(), s.proxy.URL, s.cfg.Session.Key,
		session.Limits{Idle: 30 * time.Minute, Max: 8 * time.Hour, Recheck: 5 * time.Minute}, s.clock.now)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.store.Close)

	log := slog.New(slog.NewJSONHandler(s.log, nil))
	cyodaURL, err := url.Parse(s.cyoda.URL)
	if err != nil {
		t.Fatal(err)
	}
	tokens, err := cyoda.NewTokens(cyoda.TokensConfig{
		BaseURL: cyodaURL, Tenant: testkit.CyodaTenant, Issuer: testkit.CyodaIssuer, CredentialsFile: s.cyoda.CredentialsFile, Log: log,
	})
	if err != nil {
		t.Fatal(err)
	}
	deps := Deps{
		Config: s.cfg, Log: log, Ready: s.store.Ping,
		Provider: signin.New(s.cfg, log), Sessions: s.store,
		Cyoda: cyoda.NewProxy(cyodaURL.JoinPath("api"), tokens, time.Minute),
	}
	srv := &server{deps}
	probe := srv.around(srv.signedIn(func(w http.ResponseWriter, _ *http.Request, p *session.Session) {
		_, _ = io.WriteString(w, p.Sub)
	}))
	dashboard := New(deps)
	s.handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/probe" {
			probe.ServeHTTP(w, r)
			return
		}
		dashboard.ServeHTTP(w, r)
	})
	if scheme == "https" {
		s.srv.StartTLS()
	} else {
		s.srv.Start()
	}
	t.Cleanup(s.srv.Close)
	return s
}

// rows counts the sessions in the database.
func (s *stack) rows() int {
	s.t.Helper()
	conn := s.connect()
	defer conn.Close(context.Background())
	var n int
	if err := conn.QueryRow(context.Background(), "SELECT count(*) FROM dashboard_session").Scan(&n); err != nil {
		s.t.Fatal(err)
	}
	return n
}

// refuseDeletes makes every removal of a session fail at the commit.
func (s *stack) refuseDeletes() {
	s.t.Helper()
	s.exec(`CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused'; END $$;
		CREATE CONSTRAINT TRIGGER refuse AFTER DELETE ON dashboard_session
			DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION refuse()`)
}

func (s *stack) allowDeletes() {
	s.t.Helper()
	s.exec("DROP TRIGGER refuse ON dashboard_session")
}

func (s *stack) exec(sql string) {
	s.t.Helper()
	conn := s.connect()
	defer conn.Close(context.Background())
	if _, err := conn.Exec(context.Background(), sql); err != nil {
		s.t.Fatal(err)
	}
}

func (s *stack) connect() *pgx.Conn {
	s.t.Helper()
	conn, err := pgx.Connect(context.Background(), s.db)
	if err != nil {
		s.t.Fatal(err)
	}
	return conn
}

// browser keeps cookies and shows every redirect instead of following it.
type browser struct {
	s      *stack
	client *http.Client
}

func (s *stack) browser() *browser {
	jar, err := cookiejar.New(nil)
	if err != nil {
		s.t.Fatal(err)
	}
	return &browser{s: s, client: &http.Client{
		Jar: jar, Transport: s.srv.Client().Transport, Timeout: 10 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

type answer struct {
	*http.Response
	body string
}

func (b *browser) do(method, address string, header ...string) answer {
	b.s.t.Helper()
	if strings.HasPrefix(address, "/") {
		address = b.s.url + address
	}
	req, err := http.NewRequest(method, address, nil)
	if err != nil {
		b.s.t.Fatal(err)
	}
	for i := 0; i < len(header); i += 2 {
		req.Header.Set(header[i], header[i+1])
	}
	resp, err := b.client.Do(req)
	if err != nil {
		b.s.t.Fatal(err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		b.s.t.Fatal(err)
	}
	return answer{resp, string(body)}
}

func (b *browser) get(address string) answer { b.s.t.Helper(); return b.do("GET", address) }

// begin starts a sign-in and returns the address the provider sends the
// browser back to.
func (b *browser) begin(returnTo string) string {
	b.s.t.Helper()
	login := b.get("/auth/login?returnTo=" + url.QueryEscape(returnTo))
	if login.StatusCode != 303 || !strings.HasPrefix(login.Header.Get("Location"), b.s.provider.URL+"/authorize?") {
		b.s.t.Fatalf("login: %d to %q", login.StatusCode, login.Header.Get("Location"))
	}
	back := b.get(login.Header.Get("Location"))
	if back.StatusCode != 302 {
		b.s.t.Fatalf("provider: %d %s", back.StatusCode, back.body)
	}
	return back.Header.Get("Location")
}

func (b *browser) signIn() answer {
	b.s.t.Helper()
	a := b.get(b.begin("/"))
	if a.StatusCode != 303 || a.Header.Get("Location") != "/" {
		b.s.t.Fatalf("sign-in: %d to %q", a.StatusCode, a.Header.Get("Location"))
	}
	return a
}

// person is the person /auth/session names, "" when signed out.
func (b *browser) person() string {
	b.s.t.Helper()
	a := b.get("/auth/session")
	if a.StatusCode != 200 {
		b.s.t.Fatalf("/auth/session: %d %s", a.StatusCode, a.body)
	}
	var v struct {
		Person *struct{ ID, DisplayName string }
	}
	if err := json.Unmarshal([]byte(a.body), &v); err != nil {
		b.s.t.Fatal(err)
	}
	if v.Person == nil {
		return ""
	}
	return v.Person.ID
}

// cookieValue is the value the browser would send, "" when it has none.
func (b *browser) cookieValue(name string) string {
	u, _ := url.Parse(b.s.url)
	for _, c := range b.client.Jar.Cookies(u) {
		if c.Name == name {
			return c.Value
		}
	}
	return ""
}

func (b *browser) loginCookies() (names []string) {
	u, _ := url.Parse(b.s.url)
	for _, c := range b.client.Jar.Cookies(u) {
		if strings.Contains(c.Name, "dashboard_login_") {
			names = append(names, c.Name)
		}
	}
	return names
}

func (b *browser) setCookies(cookies ...*http.Cookie) {
	u, _ := url.Parse(b.s.url)
	b.client.Jar.SetCookies(u, cookies)
}

func setCookie(a answer, prefix string) *http.Cookie {
	for _, c := range a.Cookies() {
		if strings.HasPrefix(c.Name, prefix) {
			return c
		}
	}
	return nil
}

func wantRedirect(t *testing.T, a answer, to string) {
	t.Helper()
	if a.StatusCode != 303 || a.Header.Get("Location") != to {
		t.Errorf("answer %d to %q, want 303 to %q", a.StatusCode, a.Header.Get("Location"), to)
	}
	if got := a.Header.Get("Cache-Control"); got != "no-store" {
		t.Errorf("Cache-Control %q, want no-store", got)
	}
}

func wantProblem(t *testing.T, a answer, status int, code string) {
	t.Helper()
	var v struct{ Code string }
	_ = json.Unmarshal([]byte(a.body), &v)
	if a.StatusCode != status || v.Code != code {
		t.Errorf("answer %d %q, want %d %q", a.StatusCode, v.Code, status, code)
	}
}

func TestSignIn(t *testing.T) {
	s := newStack(t)
	b := s.browser()

	before := b.get("/auth/session")
	want := `{"environmentName":"sandbox","provider":{"displayName":"Zitadel"}}`
	if before.StatusCode != 200 || strings.TrimSpace(before.body) != want {
		t.Errorf("signed out: %d %s", before.StatusCode, before.body)
	}
	if before.Header.Get("Content-Type") != "application/json" || before.Header.Get("Cache-Control") != "no-store" {
		t.Errorf("session headers: %v", before.Header)
	}

	login := b.get("/auth/login?returnTo=" + url.QueryEscape("/instances?x=1&y=2"))
	if login.Header.Get("Cache-Control") != "no-store" {
		t.Errorf("login Cache-Control %q", login.Header.Get("Cache-Control"))
	}
	target, err := url.Parse(login.Header.Get("Location"))
	if login.StatusCode != 303 || err != nil {
		t.Fatalf("login: %d %q", login.StatusCode, login.Header.Get("Location"))
	}
	state := target.Query().Get("state")
	attempt := setCookie(login, "dashboard_login_")
	if attempt == nil || attempt.Name != "dashboard_login_"+state[:16] {
		t.Fatalf("attempt cookie: %v", attempt)
	}
	if !attempt.HttpOnly || attempt.SameSite != http.SameSiteLaxMode || attempt.Path != "/" || attempt.MaxAge < 590 || attempt.MaxAge > 600 {
		t.Errorf("attempt cookie: %v", attempt)
	}
	if strings.Contains(attempt.Value, state) {
		t.Error("the attempt cookie is readable")
	}

	callback := b.get(b.get(target.String()).Header.Get("Location"))
	wantRedirect(t, callback, "/instances?x=1&y=2")
	c := setCookie(callback, "dashboard_session")
	if c == nil || !c.HttpOnly || c.SameSite != http.SameSiteLaxMode || c.Path != "/" || c.Domain != "" {
		t.Errorf("session cookie: %v", c)
	}
	if left := b.loginCookies(); len(left) != 0 {
		t.Errorf("attempt cookies left: %v", left)
	}

	after := b.get("/auth/session")
	want = `{"environmentName":"sandbox","provider":{"displayName":"Zitadel"},"person":{"id":"alice","displayName":"Alice A"}}`
	if after.StatusCode != 200 || strings.TrimSpace(after.body) != want {
		t.Errorf("signed in: %d %s", after.StatusCode, after.body)
	}
}

func TestSecureCookieOnHTTPS(t *testing.T) {
	for _, scheme := range []string{"http", "https"} {
		s := startStack(t, scheme)
		b := s.browser()
		login := b.get("/auth/login")
		callback := b.get(b.get(login.Header.Get("Location")).Header.Get("Location"))
		cookies := append(login.Cookies(), callback.Cookies()...)
		if len(cookies) != 3 { // the attempt, its removal, the session
			t.Fatalf("%s: cookies %v", scheme, cookies)
		}
		for _, c := range cookies {
			secure := scheme == "https"
			if c.Secure != secure || strings.HasPrefix(c.Name, "__Host-") != secure || c.Path != "/" || c.Domain != "" {
				t.Errorf("%s: %v", scheme, c)
			}
		}
		if b.person() != "alice" {
			t.Errorf("%s: not signed in", scheme)
		}
	}
}

func TestReturnPath(t *testing.T) {
	for in, want := range map[string]string{
		"/instances?x=1":           "/instances?x=1",
		"/instances/?x=/auth/a#b":  "/instances/?x=/auth/a",
		"/login#x":                 "/",
		"/a b":                     "/",
		"/\u00e4":                  "/",
		"/authors":                 "/authors",
		"/":                        "/",
		"":                         "/",
		"instances":                "/",
		"//evil.example":           "/",
		"https://evil.example":     "/",
		"javascript:alert(1)":      "/",
		"/\\evil.example":          "/",
		"/\t/evil.example":         "/",
		"/\n\\evil.example":        "/",
		"\t//evil.example":         "/",
		"/\r\n/evil.example":       "/",
		"/auth/login":              "/",
		"/auth":                    "/",
		"/api/entity":              "/",
		"/x/../auth/login":         "/",
		"/./api/entity":            "/",
		"/%61uth/login":            "/",
		"/x/%2e%2e/auth/login":     "/",
		"/x\\..\\..\\auth\\login":  "/",
		"/a\tuth/login":            "/",
		"/login":                   "/",
		"/login?reason=expired":    "/",
		"/login/":                  "/",
		"/%zz":                     "/",
		"/loginhistory?from=/auth": "/loginhistory?from=/auth",
	} {
		if got := returnPath(in); got != want {
			t.Errorf("returnPath(%q) = %q, want %q", in, got, want)
		}
	}
	if longest := "/" + strings.Repeat("a", 1023); returnPath(longest) != longest || returnPath(longest+"a") != "/" {
		t.Errorf("returnPath does not end at 1024 bytes")
	}

	// What a browser opens when an answer from /auth/callback names the address
	// on the left, by the WHATWG URL standard. Go's own resolver differs: it
	// decodes %2f first and joins repeated slashes.
	opens := map[string]string{
		"/":                                    "/",
		"/x":                                   "/x",
		"/x//y/":                               "/x//y/",
		"/instances?x=1":                       "/instances?x=1",
		"/instances?x=a/../b":                  "/instances?x=a/../b",
		"/workflow/a%2Fb%20c/1/w%C3%A4?x=1&y":  "/workflow/a%2Fb%20c/1/w%C3%A4?x=1&y",
		"/z%2fq/../auth/login?returnTo=/y":     "/auth/login?returnTo=/y",
		"/z%2fq/%2e%2e/auth/login?returnTo=/y": "/auth/login?returnTo=/y",
		"/z%2fq/.%2E/auth/login?returnTo=/y":   "/auth/login?returnTo=/y",
		"/z%2fq/../api/entity":                 "/api/entity",
		"/z%2fq/%2e%2e/api/entity":             "/api/entity",
		"/z%2fq/.%2e/api/entity":               "/api/entity",
		"/z%2fq/../login":                      "/login",
		"/z%2fq/%2E%2E/login":                  "/login",
		"/z%2fq/%2e./login":                    "/login",
		"/api//../entity":                      "/api/entity",
		"/api//%2e%2e/entity":                  "/api/entity",
		"/auth//../callback":                   "/auth/callback",
		"/auth//.%2e/callback":                 "/auth/callback",
		"/api/%2f../entity":                    "/api/%2f../entity",
		"/api/%2f%2e%2e/entity":                "/api/%2f%2e%2e/entity",
	}
	s := newStack(t)
	for in, want := range map[string]string{
		"/instances?x=1": "/instances?x=1",
		"//evil.example": "/",
		// The browser must get exactly the path that was checked.
		"/instances?x=a/../b":                 "/instances?x=a/../b",
		"/workflow/a%2Fb%20c/1/w%C3%A4?x=1&y": "/workflow/a%2Fb%20c/1/w%C3%A4?x=1&y",
		"/x//y/":                              "/x//y/",
		"/x#/../../auth/login?returnTo=/y":    "/x",
		"/x#/../../api/entity":                "/x",
		"/x#/../../login":                     "/x",
		"/x#a//b":                             "/x",
		// A browser resolves dot segments in another way than path.Clean.
		"/z%2fq/../auth/login?returnTo=/y":     "/",
		"/z%2fq/%2e%2e/auth/login?returnTo=/y": "/",
		"/z%2fq/.%2E/auth/login?returnTo=/y":   "/",
		"/z%2fq/../api/entity":                 "/",
		"/z%2fq/%2e%2e/api/entity":             "/",
		"/z%2fq/.%2e/api/entity":               "/",
		"/z%2fq/../login":                      "/",
		"/z%2fq/%2E%2E/login":                  "/",
		"/z%2fq/%2e./login":                    "/",
		"/api//../entity":                      "/",
		"/api//%2e%2e/entity":                  "/",
		"/auth//../callback":                   "/",
		"/auth//.%2e/callback":                 "/",
		"/api/%2f../entity":                    "/",
		"/api/%2f%2e%2e/entity":                "/",
		// Other spellings of the backend's own addresses.
		"/api%2fentity":     "/",
		"/%2fapi/entity":    "/",
		"/%61pi//entity":    "/",
		"/auth%2Flogin":     "/",
		"/%2F%61uth//login": "/",
		// Short enough, but too long for a cookie once sealed: the sign-in
		// works, the path is given up.
		"/x?" + strings.Repeat("&", 1000): "/",
		// Longer than any address the dashboard shows.
		"/x?" + strings.Repeat("a", 1022): "/",
	} {
		b := s.browser()
		a := b.get(b.begin(in))
		wantRedirect(t, a, want)
		opened, known := opens[a.Header.Get("Location")]
		if !known {
			t.Errorf("%.40q: the test does not know what a browser opens for %q", in, a.Header.Get("Location"))
		}
		for _, reserved := range []string{"/auth/", "/api/", "/login"} {
			if strings.HasPrefix(opened, reserved) {
				t.Errorf("%q: the browser opens %q", in, opened)
			}
		}
		if b.person() != "alice" {
			t.Errorf("%.20q: not signed in", in)
		}
	}
}

func TestTwoTabsSignInAtOnce(t *testing.T) {
	s := newStack(t)
	b := s.browser()
	first, second := b.begin("/a"), b.begin("/b")
	if n := len(b.loginCookies()); n != 2 {
		t.Fatalf("%d attempt cookies, want 2", n)
	}
	wantRedirect(t, b.get(first), "/a")
	wantRedirect(t, b.get(second), "/b")
	if b.person() != "alice" {
		t.Error("not signed in")
	}
}

func TestCallbackRefusals(t *testing.T) {
	const failed, notAuthorized, unavailable = "/login?reason=sign-in-failed", "/login?reason=not-authorized", "/login?reason=provider-unavailable"
	withQuery := func(address string, change func(url.Values)) string {
		u, err := url.Parse(address)
		if err != nil {
			t.Fatal(err)
		}
		q := u.Query()
		change(q)
		u.RawQuery = q.Encode()
		return u.String()
	}
	// Each case returns the answer to the callback.
	for name, c := range map[string]struct {
		want string
		run  func(*stack, *browser) answer
	}{
		"no state": {failed, func(s *stack, b *browser) answer { return b.get("/auth/callback?code=x") }},
		"unknown state": {failed, func(s *stack, b *browser) answer {
			return b.get(withQuery(b.begin("/"), func(q url.Values) { q.Set("state", strings.Repeat("a", 43)) }))
		}},
		"state with the same start": {failed, func(s *stack, b *browser) answer {
			return b.get(withQuery(b.begin("/"), func(q url.Values) { q.Set("state", q.Get("state")[:16]+strings.Repeat("a", 27)) }))
		}},
		"another browser": {failed, func(s *stack, b *browser) answer { return b.get(s.browser().begin("/")) }},
		"attempt sealed for another use": {failed, func(s *stack, b *browser) answer {
			address := b.begin("/")
			name := b.loginCookies()[0]
			plain, err := session.Unseal(s.cfg.Session.Key, attemptPurpose, b.cookieValue(name))
			if err != nil {
				t.Fatal(err)
			}
			other, err := session.Seal(s.cfg.Session.Key, "something else", plain)
			if err != nil {
				t.Fatal(err)
			}
			b.setCookies(&http.Cookie{Name: name, Value: other, Path: "/"})
			return b.get(address)
		}},
		"expired attempt": {failed, func(s *stack, b *browser) answer {
			address := b.begin("/")
			name := b.loginCookies()[0]
			plain, err := session.Unseal(s.cfg.Session.Key, attemptPurpose, b.cookieValue(name))
			if err != nil {
				t.Fatal(err)
			}
			var a signin.Attempt
			if err := json.Unmarshal(plain, &a); err != nil {
				t.Fatal(err)
			}
			a.Expires = time.Now().Add(-time.Second)
			plain, _ = json.Marshal(a)
			old, err := session.Seal(s.cfg.Session.Key, attemptPurpose, plain)
			if err != nil {
				t.Fatal(err)
			}
			b.setCookies(&http.Cookie{Name: name, Value: old, Path: "/"})
			return b.get(address)
		}},
		"reused code": {failed, func(s *stack, b *browser) answer {
			address := b.begin("/")
			name := b.loginCookies()[0]
			value := b.cookieValue(name)
			wantRedirect(t, b.get(address), "/")
			other := s.browser()
			other.setCookies(&http.Cookie{Name: name, Value: value, Path: "/"})
			*b = *other
			return b.get(address)
		}},
		"provider refuses": {failed, func(s *stack, b *browser) answer {
			return b.get(withQuery(b.begin("/"), func(q url.Values) { q.Del("code"); q.Set("error", "access_denied") }))
		}},
		"no claim": {notAuthorized, func(s *stack, b *browser) answer {
			s.provider.Claims = map[string]any{"sub": "bob", "role": "guest"}
			return b.get(b.begin("/"))
		}},
		"token endpoint down": {unavailable, func(s *stack, b *browser) answer {
			address := b.begin("/")
			s.provider.TokenStatus = 503
			return b.get(address)
		}},
		"provider down at the start": {unavailable, func(s *stack, b *browser) answer {
			s.provider.Down = true
			return b.get("/auth/login")
		}},
		"database down": {failed, func(s *stack, b *browser) answer {
			address := b.begin("/")
			s.store.Close()
			return b.get(address)
		}},
	} {
		t.Run(name, func(t *testing.T) {
			s := newStack(t)
			b := s.browser()
			a := c.run(s, b)
			wantRedirect(t, a, c.want)
			if setCookie(a, "dashboard_session") != nil || b.person() != "" {
				t.Error("the refusal left a session")
			}
			if n := len(b.loginCookies()); n != 0 && name != "unknown state" {
				t.Errorf("%d used attempt cookies left", n)
			}
			events := s.log.events(t, "sign_in_refused")
			if len(events) != 1 {
				t.Fatalf("%d sign_in_refused events, want 1", len(events))
			}
			person, named := events[0]["person"]
			if c.want == notAuthorized {
				if person != "bob" || s.rows() != 0 {
					t.Errorf("person %v, %d sessions; want bob and none", person, s.rows())
				}
			} else if named {
				t.Errorf("the event names %v", person)
			}
		})
	}
}

func TestReloadedCallbackWhenSignedIn(t *testing.T) {
	s := newStack(t)
	b := s.browser()
	address := b.begin("/instances")
	wantRedirect(t, b.get(address), "/instances")
	wantRedirect(t, b.get(address), "/")
	if b.person() != "alice" {
		t.Error("the reload ended the session")
	}
	if n := len(s.log.events(t, "sign_in_refused")); n != 0 {
		t.Errorf("%d sign_in_refused events, want 0", n)
	}
}

func TestSignInReplacesTheOldSession(t *testing.T) {
	s := newStack(t)
	b := s.browser()
	b.signIn()
	old := b.cookieValue(sessionCookieName)
	s.provider.Claims = map[string]any{"sub": "bob", "role": "ops"}
	b.signIn()
	if b.person() != "bob" {
		t.Errorf("signed in as %q", b.person())
	}
	if n := s.rows(); n != 1 {
		t.Errorf("%d sessions, want 1", n)
	}
	before := s.browser()
	before.setCookies(&http.Cookie{Name: sessionCookieName, Value: old, Path: "/"})
	wantProblem(t, before.get("/probe"), 401, "signed_out")

	// The old session cannot be deleted: the sign-in works, the log tells.
	s.refuseDeletes()
	s.provider.Claims = map[string]any{"sub": "carol", "role": "ops"}
	b.signIn()
	if b.person() != "carol" {
		t.Errorf("signed in as %q", b.person())
	}
	if !strings.Contains(s.log.String(), "the replaced session cannot be deleted") {
		t.Error("the failure is not in the log")
	}
}

func TestLogout(t *testing.T) {
	s := newStack(t)
	endSessionURL := func(a answer) string {
		t.Helper()
		var v map[string]string
		if err := json.Unmarshal([]byte(a.body), &v); err != nil || a.StatusCode != 200 || len(v) != 1 {
			t.Fatalf("logout: %d %s", a.StatusCode, a.body)
		}
		return v["endSessionUrl"]
	}

	b := s.browser()
	if got := endSessionURL(b.do("POST", "/auth/logout")); got != "/login" {
		t.Errorf("without a cookie: %q", got)
	}

	b.signIn()
	old := b.cookieValue(sessionCookieName)
	a := b.do("POST", "/auth/logout", "Origin", s.url, "Sec-Fetch-Site", "same-origin")
	u, err := url.Parse(endSessionURL(a))
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	if u.Scheme+"://"+u.Host+u.Path != s.provider.URL+"/logout" || len(q) != 2 ||
		q.Get("client_id") != testkit.ClientID || q.Get("post_logout_redirect_uri") != s.url+"/login" || q.Has("id_token_hint") {
		t.Errorf("end session address %q", u)
	}
	if a.Header.Get("Cache-Control") != "no-store" {
		t.Errorf("Cache-Control %q", a.Header.Get("Cache-Control"))
	}
	if s.rows() != 0 || b.cookieValue(sessionCookieName) != "" {
		t.Error("the row or the cookie is still there")
	}

	b.setCookies(&http.Cookie{Name: sessionCookieName, Value: old, Path: "/"})
	if got := endSessionURL(b.do("POST", "/auth/logout")); got != "/login" {
		t.Errorf("session already over: %q", got)
	}
	if b.cookieValue(sessionCookieName) != "" {
		t.Error("the dead cookie is still there")
	}

	b.signIn()
	wantProblem(t, b.do("POST", "/auth/logout", "Sec-Fetch-Site", "cross-site"), 403, "cross_site")
	if b.person() != "alice" {
		t.Error("another site signed the person out")
	}

	// The browser drops the request: the session ends all the same.
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	r := httptest.NewRequest("POST", "/auth/logout", nil).WithContext(ctx)
	r.AddCookie(&http.Cookie{Name: sessionCookieName, Value: b.cookieValue(sessionCookieName)})
	s.handler.ServeHTTP(httptest.NewRecorder(), r)
	if n := s.rows(); n != 0 {
		t.Errorf("%d sessions after a dropped logout", n)
	}

	b.signIn()
	s.store.Close()
	a = b.do("POST", "/auth/logout")
	wantProblem(t, a, 503, "session_unavailable")
	if len(a.Cookies()) != 0 || b.cookieValue(sessionCookieName) == "" {
		t.Error("the cookie is gone although the session is not")
	}

	s = newStack(t)
	s.provider.NoEndSession = true
	b = s.browser()
	b.signIn()
	if got := endSessionURL(b.do("POST", "/auth/logout")); got != "/login" {
		t.Errorf("provider without an end-session address: %q", got)
	}
}

func TestSessionAnswersWithoutPerson(t *testing.T) {
	// A session that has ended leaves the person signed out; one that exists but
	// can't be confirmed during an outage is kept, and the answer says so.
	const signedOut = `{"environmentName":"sandbox","provider":{"displayName":"Zitadel"}}`
	const unconfirmed = `{"environmentName":"sandbox","provider":{"displayName":"Zitadel"},"status":"unconfirmed"}`
	check := func(t *testing.T, b *browser, want string, keepsCookie bool) {
		t.Helper()
		a := b.get("/auth/session")
		if a.StatusCode != 200 || strings.TrimSpace(a.body) != want {
			t.Errorf("%d %s, want %s", a.StatusCode, a.body, want)
		}
		if got := b.cookieValue(sessionCookieName) != ""; got != keepsCookie {
			t.Errorf("cookie kept: %v, want %v", got, keepsCookie)
		}
	}
	t.Run("never signed in", func(t *testing.T) {
		s := newStack(t)
		s.store.Close()
		check(t, s.browser(), signedOut, false)
	})
	t.Run("access refused", func(t *testing.T) {
		s := newStack(t)
		b := s.browser()
		b.signIn()
		s.provider.Claims = map[string]any{"sub": "alice"}
		s.clock.advance(6 * time.Minute)
		check(t, b, signedOut, false)
	})
	t.Run("session over", func(t *testing.T) {
		s := newStack(t)
		b := s.browser()
		b.signIn()
		s.clock.advance(31 * time.Minute)
		check(t, b, signedOut, true) // only the request that ended a session removes the cookie
	})
	t.Run("access cannot be rechecked", func(t *testing.T) {
		s := newStack(t)
		b := s.browser()
		b.signIn()
		s.provider.TokenStatus = 503
		s.clock.advance(11 * time.Minute)
		check(t, b, unconfirmed, true)
		s.provider.TokenStatus = 0
		s.clock.advance(time.Minute)
		if b.person() != "alice" {
			t.Error("not signed in once the provider is back")
		}
	})
	t.Run("database down", func(t *testing.T) {
		s := newStack(t)
		b := s.browser()
		b.signIn()
		s.store.Close()
		check(t, b, unconfirmed, true)
	})
	t.Run("database hangs", func(t *testing.T) {
		s := newStack(t)
		b := s.browser()
		b.signIn()
		s.proxy.Stall()
		start := time.Now()
		check(t, b, unconfirmed, true)
		if d := time.Since(start); d > 6*time.Second {
			t.Errorf("answered after %v", d)
		}
		s.proxy.Resume()
		if b.person() != "alice" {
			t.Error("not signed in once the database answers")
		}
	})
}

func TestSessionEndedIsLoggedWhenItHasEnded(t *testing.T) {
	s := newStack(t)
	b := s.browser()
	b.signIn()
	s.provider.Claims = map[string]any{"sub": "alice"}
	s.clock.advance(6 * time.Minute)
	s.refuseDeletes()
	wantProblem(t, b.get("/probe"), 503, "session_unavailable")
	if n := len(s.log.events(t, "session_ended")); n != 0 || s.rows() != 1 {
		t.Errorf("%d session_ended events and %d sessions, want 0 and 1", n, s.rows())
	}
	s.allowDeletes()
	wantProblem(t, b.get("/probe"), 401, "access_ended")
	if n := len(s.log.events(t, "session_ended")); n != 1 || s.rows() != 0 {
		t.Errorf("%d session_ended events and %d sessions, want 1 and 0", n, s.rows())
	}
}

func TestEvents(t *testing.T) {
	s := newStack(t)
	b := s.browser()
	one := func(name string) map[string]any {
		t.Helper()
		e := s.log.events(t, name)
		if len(e) != 1 {
			t.Fatalf("%d %s events, want 1", len(e), name)
		}
		if e[0]["environment"] != "sandbox" || e[0]["requestId"] == "" || e[0]["requestId"] == nil {
			t.Errorf("%s: %v", name, e[0])
		}
		return e[0]
	}

	a := b.signIn()
	if e := one("signed_in"); e["person"] != "alice" || e["requestId"] != a.Header.Get("X-Request-Id") {
		t.Errorf("signed_in: %v", e)
	}
	b.do("POST", "/auth/logout")
	if e := one("signed_out"); e["person"] != "alice" {
		t.Errorf("signed_out: %v", e)
	}
	b.do("POST", "/auth/logout") // nobody is signed in: no event
	one("signed_out")

	b.signIn()
	cookie := b.cookieValue(sessionCookieName)
	s.provider.Claims = map[string]any{"sub": "alice", "name": "Alice A"}
	s.clock.advance(6 * time.Minute)
	b.get("/probe")
	b.setCookies(&http.Cookie{Name: sessionCookieName, Value: cookie, Path: "/"})
	b.get("/probe")
	if e := one("session_ended"); e["person"] != "alice" || e["reason"] != "not authorized: access claim missing from the new ID token" {
		t.Errorf("session_ended: %v", e)
	}

	b.get(b.begin("/"))
	if e := one("sign_in_refused"); e["person"] != "alice" || e["reason"] != "not authorized: access claim missing from the ID token" {
		t.Errorf("sign_in_refused: %v", e)
	}

	s.log.b.Reset()
	address, _ := url.Parse(b.begin("/"))
	q := address.Query()
	q.Del("code")
	q.Set("error", "Access_DENIED\n"+strings.Repeat("x", 100))
	q.Set("error_description", "private detail")
	address.RawQuery = q.Encode()
	b.get(address.String())
	reason, _ := one("sign_in_refused")["reason"].(string)
	if !strings.HasSuffix(reason, "ccess_"+strings.Repeat("x", 58)) {
		t.Errorf("reason %q", reason)
	}

	log := s.log.String()
	for _, secret := range []string{"private detail", "Alice A", cookie, q.Get("state"), "rt-", "at-"} {
		if strings.Contains(log, secret) {
			t.Errorf("the log holds %q", secret)
		}
	}
}

func TestLoginFresh(t *testing.T) {
	s := newStack(t)
	for _, tc := range []struct {
		query string
		want  []string
	}{
		{"fresh=1&returnTo=%2Fx", []string{"login"}},
		{"returnTo=%2Fx", nil},
		{"fresh=0&returnTo=%2Fx", nil},
		{"fresh=true&returnTo=%2Fx", nil},
		{"fresh=&returnTo=%2Fx", nil},
		{"fresh=2&returnTo=%2Fx", nil},
		{"prompt=none&returnTo=%2Fx", nil},
		{"fresh=1&prompt=none&returnTo=%2Fx", []string{"login"}},
	} {
		b := s.browser()
		login := b.get("/auth/login?" + tc.query)
		if login.StatusCode != 303 {
			t.Fatalf("%s: %d", tc.query, login.StatusCode)
		}
		u, _ := url.Parse(login.Header.Get("Location"))
		if got := u.Query()["prompt"]; !slices.Equal(got, tc.want) {
			t.Errorf("%s: prompt = %q, want %q", tc.query, got, tc.want)
		}
		back := b.get(login.Header.Get("Location"))
		if a := b.get(back.Header.Get("Location")); a.Header.Get("Location") != "/x" {
			t.Errorf("%s: returned to %q, want /x", tc.query, a.Header.Get("Location"))
		}
	}
}
