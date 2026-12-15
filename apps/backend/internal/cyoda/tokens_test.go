package cyoda

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/testkit"
)

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func newClock() *clock { return &clock{t: time.Now().Truncate(time.Second)} }
func (c *clock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}
func (c *clock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(d)
}

type logBuf struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *logBuf) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

// records returns the log lines decoded.
func (l *logBuf) records(t *testing.T) []map[string]any {
	t.Helper()
	l.mu.Lock()
	defer l.mu.Unlock()
	var out []map[string]any
	for _, line := range strings.Split(strings.TrimSpace(l.b.String()), "\n") {
		if line == "" {
			continue
		}
		var m map[string]any
		if err := json.Unmarshal([]byte(line), &m); err != nil {
			t.Fatal(err)
		}
		out = append(out, m)
	}
	return out
}

func newTokens(t *testing.T, c *testkit.Cyoda, clk *clock) (*Tokens, *logBuf) {
	t.Helper()
	u, err := url.Parse(c.URL)
	if err != nil {
		t.Fatal(err)
	}
	logs := &logBuf{}
	tk, err := NewTokens(TokensConfig{
		BaseURL: u, Tenant: testkit.CyodaTenant, Issuer: testkit.CyodaIssuer,
		CredentialsFile: c.CredentialsFile, Log: slog.New(slog.NewJSONHandler(logs, nil)), Now: clk.Now,
	})
	if err != nil {
		t.Fatal(err)
	}
	return tk, logs
}

func segment(t *testing.T, s string) map[string]any {
	t.Helper()
	b, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]any
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatal(err)
	}
	return m
}

func TestExchangeRequest(t *testing.T) {
	c := testkit.NewCyoda(t)
	clk := newClock()
	tk, _ := newTokens(t, c, clk)
	tok, err := tk.For(context.Background(), "alice")
	if err != nil || tok == "" {
		t.Fatalf("token %q, error %v", tok, err)
	}
	reqs := c.ExchangeRequests()
	if len(reqs) != 1 {
		t.Fatalf("want 1 request, got %d", len(reqs))
	}
	r := reqs[0]
	if r.Method != "POST" || r.Path != "/api/tenants/acme/oauth/token" || r.ContentType != "application/x-www-form-urlencoded" {
		t.Fatalf("wrong request line: %+v", r)
	}
	if r.ClientID != testkit.CyodaClientID || r.ClientSecret != testkit.CyodaClientSecret {
		t.Fatal("wrong client authentication")
	}
	if len(r.Form) != 3 || r.Form.Get("grant_type") != "urn:ietf:params:oauth:grant-type:token-exchange" ||
		r.Form.Get("subject_token_type") != "urn:ietf:params:oauth:token-type:jwt" {
		t.Fatalf("wrong form: %v", r.Form)
	}
	parts := strings.Split(r.Form.Get("subject_token"), ".")
	if len(parts) != 3 {
		t.Fatal("assertion is not a JWT")
	}
	h, cl := segment(t, parts[0]), segment(t, parts[1])
	if h["alg"] != "RS256" || h["kid"] != "key-1" {
		t.Fatalf("header %v", h)
	}
	iat, exp := int64(cl["iat"].(float64)), int64(cl["exp"].(float64))
	if cl["sub"] != "alice" || cl["caas_org_id"] != "acme" || cl["aud"] != "cyoda" || iat != clk.Now().Unix() || exp != iat+300 {
		t.Fatalf("claims %v", cl)
	}
	// The fake verified the signature: it would have answered 400 otherwise.
}

func TestTokenIsCachedPerPerson(t *testing.T) {
	c := testkit.NewCyoda(t)
	clk := newClock()
	tk, _ := newTokens(t, c, clk)
	ctx := context.Background()
	a1, _ := tk.For(ctx, "alice")
	a2, _ := tk.For(ctx, "alice")
	if a1 == "" || a1 != a2 || c.Exchanges.Load() != 1 {
		t.Fatalf("same person: %q %q after %d exchanges", a1, a2, c.Exchanges.Load())
	}
	b, _ := tk.For(ctx, "bob")
	if b == "" || b == a1 || c.Exchanges.Load() != 2 {
		t.Fatal("another person must get another token by another exchange")
	}
	clk.Advance(239 * time.Second) // 61s left
	if got, _ := tk.For(ctx, "alice"); got != a1 || c.Exchanges.Load() != 2 {
		t.Fatal("a token with 61 seconds left is still used")
	}
	clk.Advance(2 * time.Second) // 59s left
	got, _ := tk.For(ctx, "alice")
	if got == a1 || got == "" || c.Exchanges.Load() != 3 {
		t.Fatal("a token with 59 seconds left is replaced")
	}
}

func TestOneExchangeForConcurrentCalls(t *testing.T) {
	c := testkit.NewCyoda(t)
	tk, _ := newTokens(t, c, newClock())

	cancelled, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := tk.For(cancelled, "alice"); err != nil && !errors.Is(err, context.Canceled) {
		t.Fatalf("a cancelled caller gets its own context error, got %v", err)
	}

	const n = 20
	tokens := make([]string, n)
	errs := make([]error, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Go(func() { tokens[i], errs[i] = tk.For(context.Background(), "alice") })
	}
	wg.Wait()
	for i := range n {
		if errs[i] != nil || tokens[i] == "" || tokens[i] != tokens[0] {
			t.Fatalf("caller %d: %q, %v", i, tokens[i], errs[i])
		}
	}
	if got := c.Exchanges.Load(); got != 1 {
		t.Fatalf("want 1 exchange for 21 callers, got %d", got)
	}
}

func TestRotatedCredentialsAreReadAgainOnce(t *testing.T) {
	ctx := context.Background()
	t.Run("rotated key is read again", func(t *testing.T) {
		c := testkit.NewCyoda(t)
		tk, _ := newTokens(t, c, newClock())
		c.RotateKey()
		if tok, err := tk.For(ctx, "alice"); err != nil || tok == "" || c.Exchanges.Load() != 2 {
			t.Fatalf("token %q, error %v, exchanges %d", tok, err, c.Exchanges.Load())
		}
		if _, err := tk.For(ctx, "bob"); err != nil || c.Exchanges.Load() != 3 {
			t.Fatalf("the new key is kept: %v, exchanges %d", err, c.Exchanges.Load())
		}
	})
	t.Run("401 reads the file again", func(t *testing.T) {
		c := testkit.NewCyoda(t)
		tk, _ := newTokens(t, c, newClock())
		c.FailExchange(401, `{"error":"invalid_client"}`)
		if _, err := tk.For(ctx, "alice"); err != nil || c.Exchanges.Load() != 2 {
			t.Fatalf("error %v, exchanges %d", err, c.Exchanges.Load())
		}
	})
	t.Run("400 unknown key reads the file again", func(t *testing.T) {
		c := testkit.NewCyoda(t)
		tk, _ := newTokens(t, c, newClock())
		c.FailExchange(400, `{"error_description":"unknown or inactive trusted key"}`)
		if _, err := tk.For(ctx, "alice"); err != nil || c.Exchanges.Load() != 2 {
			t.Fatalf("error %v, exchanges %d", err, c.Exchanges.Load())
		}
	})
	t.Run("refused again is a credentials error after two exchanges", func(t *testing.T) {
		c := testkit.NewCyoda(t)
		tk, _ := newTokens(t, c, newClock())
		c.FailExchange(401, "")
		c.FailExchange(401, "")
		_, err := tk.For(ctx, "alice")
		if !errors.Is(err, ErrCredentials) || errors.Is(err, ErrUnreachable) || c.Exchanges.Load() != 2 {
			t.Fatalf("error %v, exchanges %d", err, c.Exchanges.Load())
		}
	})
	t.Run("another 400 is not retried", func(t *testing.T) {
		c := testkit.NewCyoda(t)
		tk, _ := newTokens(t, c, newClock())
		c.FailExchange(400, `{"error":"unauthorized_client"}`)
		_, err := tk.For(ctx, "alice")
		if !errors.Is(err, ErrCredentials) || c.Exchanges.Load() != 1 {
			t.Fatalf("error %v, exchanges %d", err, c.Exchanges.Load())
		}
	})
	t.Run("503 is unreachable and not retried", func(t *testing.T) {
		c := testkit.NewCyoda(t)
		tk, _ := newTokens(t, c, newClock())
		c.FailExchange(503, "")
		_, err := tk.For(ctx, "alice")
		if !errors.Is(err, ErrUnreachable) || errors.Is(err, ErrCredentials) || c.Exchanges.Load() != 1 {
			t.Fatalf("error %v, exchanges %d", err, c.Exchanges.Load())
		}
	})
	t.Run("a closed port is unreachable", func(t *testing.T) {
		c := testkit.NewCyoda(t)
		tk, _ := newTokens(t, c, newClock())
		c.Close()
		if _, err := tk.For(ctx, "alice"); !errors.Is(err, ErrUnreachable) {
			t.Fatalf("got %v", err)
		}
	})
}

func TestEmptySubIsRefused(t *testing.T) {
	c := testkit.NewCyoda(t)
	tk, _ := newTokens(t, c, newClock())
	if _, err := tk.For(context.Background(), ""); err == nil {
		t.Fatal("expected an error")
	}
	if c.Exchanges.Load() != 0 {
		t.Fatal("no request may be made for nobody")
	}
}

func TestDropIgnoresAnOlderToken(t *testing.T) {
	c := testkit.NewCyoda(t)
	clk := newClock()
	tk, _ := newTokens(t, c, clk)
	ctx := context.Background()
	a, _ := tk.For(ctx, "alice")
	clk.Advance(250 * time.Second)
	b, _ := tk.For(ctx, "alice")
	if a == b {
		t.Fatal("expected a replacement")
	}
	tk.Drop("alice", a) // a late 401 about the old token
	if got, _ := tk.For(ctx, "alice"); got != b || c.Exchanges.Load() != 2 {
		t.Fatal("dropping an older token must keep the current one")
	}
	tk.Drop("alice", b)
	if got, _ := tk.For(ctx, "alice"); got == b || got == "" || c.Exchanges.Load() != 3 {
		t.Fatal("dropping the current token must cause a new exchange")
	}
}

func TestKeyEndWarning(t *testing.T) {
	ctx := context.Background()
	day := 24 * time.Hour
	find := func(recs []map[string]any, level string) []map[string]any {
		var out []map[string]any
		for _, r := range recs {
			if r["level"] == level {
				out = append(out, r)
			}
		}
		return out
	}

	t.Run("31 days left: none", func(t *testing.T) {
		c := testkit.NewCyoda(t)
		clk := newClock()
		c.WriteCredentials(clk.Now().Add(31*day + time.Hour))
		tk, logs := newTokens(t, c, clk)
		for range 3 {
			_, _ = tk.For(ctx, "alice")
		}
		if recs := logs.records(t); len(recs) != 0 {
			t.Fatalf("unexpected log lines: %v", recs)
		}
	})

	t.Run("29 days left: one warning in 24h, then another", func(t *testing.T) {
		c := testkit.NewCyoda(t)
		clk := newClock()
		end := clk.Now().Add(29*day + time.Hour)
		c.WriteCredentials(end)
		tk, logs := newTokens(t, c, clk)
		for i := range 5 {
			_, _ = tk.For(ctx, "alice")
			_, _ = tk.For(ctx, "bob")
			clk.Advance(time.Duration(i) * time.Minute)
		}
		recs := logs.records(t)
		warns := find(recs, "WARN")
		if len(recs) != 1 || len(warns) != 1 {
			t.Fatalf("want one warning, got %v", recs)
		}
		w := warns[0]
		if w["days_left"] != float64(29) || w["ends"] != end.UTC().Format("2006-01-02") {
			t.Fatalf("the warning must name days left and the end date: %v", w)
		}
		if strings.Contains(w["msg"].(string), "PRIVATE") {
			t.Fatal("the warning leaks key material")
		}
		clk.Advance(25 * time.Hour)
		_, _ = tk.For(ctx, "alice")
		if got := len(find(logs.records(t), "WARN")); got != 2 {
			t.Fatalf("a day later there is a second warning, got %d", got)
		}
	})

	t.Run("after the file is replaced: none", func(t *testing.T) {
		c := testkit.NewCyoda(t)
		clk := newClock()
		c.WriteCredentials(clk.Now().Add(10 * day))
		tk, logs := newTokens(t, c, clk)
		_, _ = tk.For(ctx, "alice")
		c.WriteCredentials(clk.Now().Add(365 * day))
		clk.Advance(25 * time.Hour)
		_, _ = tk.For(ctx, "alice")
		if got := len(logs.records(t)); got != 1 {
			t.Fatalf("only the first warning is expected, got %v", logs.records(t))
		}
	})

	t.Run("an ended key logs an error", func(t *testing.T) {
		c := testkit.NewCyoda(t)
		clk := newClock()
		c.WriteCredentials(clk.Now().Add(-time.Hour))
		tk, logs := newTokens(t, c, clk)
		for range 3 {
			_, _ = tk.For(ctx, "alice")
		}
		recs := logs.records(t)
		if errs := find(recs, "ERROR"); len(recs) != 1 || len(errs) != 1 {
			t.Fatalf("want one error line, got %v", recs)
		}
	})
}

func TestErrorsCarryNoAnswerBody(t *testing.T) {
	ctx := context.Background()
	for _, status := range []int{400, 401, 403, 429, 503} {
		c := testkit.NewCyoda(t)
		tk, logs := newTokens(t, c, newClock())
		const leak = "ANSWER-BODY-LEAK access_token"
		c.FailExchange(status, leak)
		c.FailExchange(status, leak)
		_, err := tk.For(ctx, "alice")
		if err == nil {
			t.Fatalf("status %d: expected an error", status)
		}
		for _, secret := range []string{leak, "ANSWER-BODY", testkit.CyodaClientSecret, "eyJ"} {
			if strings.Contains(err.Error(), secret) || strings.Contains(logs.b.String(), secret) {
				t.Fatalf("status %d: error or log repeats %q: %v", status, secret, err)
			}
		}
	}

	// A closed port: the error holds the address but nothing secret.
	c := testkit.NewCyoda(t)
	tk, _ := newTokens(t, c, newClock())
	c.Close()
	_, err := tk.For(ctx, "alice")
	if err == nil || strings.Contains(err.Error(), testkit.CyodaClientSecret) || strings.Contains(err.Error(), "eyJ") {
		t.Fatalf("got %v", err)
	}
}

// rawServer answers every connection with the given bytes and hangs up.
func rawServer(t *testing.T, answer string) string {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	go func() {
		for {
			conn, err := l.Accept()
			if err != nil {
				return
			}
			go func() {
				defer conn.Close()
				buf := make([]byte, 64<<10)
				_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
				_, _ = conn.Read(buf)
				_, _ = conn.Write([]byte(answer))
			}()
		}
	}()
	return "http://" + l.Addr().String()
}

func TestErrorsCarryNoAnswerBytes(t *testing.T) {
	const leak = "SECRET-TOKEN"
	answers := map[string]string{
		"no status line":   `{"access_token":"` + leak + `"}`,
		"malformed header": "HTTP/1.1 200 OK\r\nBad Header " + leak + "\r\n\r\n",
		"bad Location":     "HTTP/1.1 302 Found\r\nLocation: http://[" + leak + "\r\nContent-Length: 0\r\n\r\n",
	}
	for name, answer := range answers {
		t.Run(name, func(t *testing.T) {
			c := testkit.NewCyoda(t)
			base, _ := url.Parse(rawServer(t, answer))
			logs := &logBuf{}
			tk, err := NewTokens(TokensConfig{
				BaseURL: base, Tenant: testkit.CyodaTenant, Issuer: testkit.CyodaIssuer,
				CredentialsFile: c.CredentialsFile, Log: slog.New(slog.NewJSONHandler(logs, nil)),
			})
			if err != nil {
				t.Fatal(err)
			}
			_, err = tk.For(context.Background(), "alice")
			if !errors.Is(err, ErrUnreachable) {
				t.Fatalf("want ErrUnreachable, got %v", err)
			}
			if strings.Contains(err.Error(), leak) || strings.Contains(logs.b.String(), leak) {
				t.Fatalf("the answer is repeated: %v", err)
			}
		})
	}
}

func TestExpiredContextStaysRecognisable(t *testing.T) {
	c := testkit.NewCyoda(t)
	tk, _ := newTokens(t, c, newClock())
	// A server that never answers; the 10-second attempt limit is too long to wait,
	// so the caller's own deadline ends the wait.
	l, _ := net.Listen("tcp", "127.0.0.1:0")
	t.Cleanup(func() { l.Close() })
	base, _ := url.Parse("http://" + l.Addr().String())
	tk.endpoint = base.String() + "/api/tenants/acme/oauth/token"
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	if _, err := tk.For(ctx, "alice"); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("got %v", err)
	}
}
