package signin

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/config"
	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/testkit"
)

const publicURL = "http://localhost:5180"

func newConfig(t *testing.T, p *testkit.Provider) *config.Config {
	t.Helper()
	pu, _ := url.Parse(publicURL)
	c := &config.Config{PublicURL: pu}
	c.OIDC.Issuer = p.URL
	c.OIDC.ClientID = testkit.ClientID
	c.OIDC.ClientSecret = testkit.ClientSecret
	c.OIDC.Scopes = []string{"openid", "profile", "email", "offline_access"}
	c.Access.Claim, c.Access.Value = "/role", "ops"
	return c
}

type logs struct{ b strings.Builder }

func (l *logs) Write(p []byte) (int, error) { return l.b.Write(p) }

func setup(t *testing.T) (*Provider, *testkit.Provider, *logs) {
	t.Helper()
	tp := testkit.NewProvider(t)
	tp.RedirectURI = publicURL + "/auth/callback"
	l := &logs{}
	return New(newConfig(t, tp), slog.New(slog.NewTextHandler(l, nil))), tp, l
}

// attempt is a valid sign-in attempt whose nonce the fake provider knows.
func attempt(nonce string) Attempt {
	return Attempt{State: "s", Nonce: nonce, Verifier: "v", Expires: time.Now().Add(time.Minute)}
}

func noRedirects() *http.Client {
	return &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

const secretText = "provider-detail-that-must-not-be-logged"

func assertClean(t *testing.T, err error, extra ...string) {
	t.Helper()
	for _, bad := range append(extra, secretText, testkit.ClientSecret) {
		if bad != "" && strings.Contains(err.Error(), bad) {
			t.Fatalf("error text %q leaks %q", err, bad)
		}
	}
}

func TestBegin(t *testing.T) {
	p, _, _ := setup(t)
	u1, a1, err := p.Begin(context.Background(), "/entities", false)
	if err != nil {
		t.Fatal(err)
	}
	u2, a2, err := p.Begin(context.Background(), "/", false)
	if err != nil {
		t.Fatal(err)
	}
	q, _ := url.Parse(u1)
	v := q.Query()
	for k, want := range map[string]string{
		"code_challenge_method": "S256", "state": a1.State, "nonce": a1.Nonce,
		"redirect_uri": publicURL + "/auth/callback", "client_id": testkit.ClientID,
		"response_type": "code", "scope": "openid profile email offline_access",
	} {
		if v.Get(k) != want || want == "" {
			t.Errorf("%s = %q, want %q", k, v.Get(k), want)
		}
	}
	if v.Get("code_challenge") == "" || a1.Verifier == "" || strings.Contains(u1, a1.Verifier) {
		t.Errorf("challenge missing, or verifier exposed")
	}
	if a1.ReturnTo != "/entities" || !a1.Expires.After(time.Now()) {
		t.Errorf("attempt = %+v", a1)
	}
	if a1.State == a2.State || a1.Nonce == a2.Nonce || a1.Verifier == a2.Verifier || u1 == u2 {
		t.Error("two attempts share a value")
	}
	if a1.State == a1.Nonce {
		t.Error("state and nonce are equal")
	}
}

// walk plays the browser: authorization endpoint, then the callback values.
func walk(t *testing.T, p *Provider, returnTo string) (Attempt, string) {
	t.Helper()
	authURL, a, err := p.Begin(context.Background(), returnTo, false)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := noRedirects().Get(authURL)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	loc, err := resp.Location()
	if err != nil {
		t.Fatalf("authorization endpoint answered %d: %v", resp.StatusCode, err)
	}
	if loc.Query().Get("state") != a.State {
		t.Fatalf("state not returned")
	}
	return a, loc.Query().Get("code")
}

func TestFinishWholeFlow(t *testing.T) {
	p, tp, _ := setup(t)
	a, code := walk(t, p, "/x")
	person, err := p.Finish(context.Background(), a, code)
	if err != nil {
		t.Fatal(err)
	}
	if person.Sub != "alice" || person.DisplayName != "Alice A" || !tp.RefreshTokenValid(person.RefreshToken) || person.RefreshToken == "" {
		t.Fatalf("person = %+v", person)
	}
	if _, err := p.Finish(context.Background(), a, code); !errors.Is(err, ErrRefused) {
		t.Fatalf("a code used twice: %v", err)
	}
}

func TestFinishWithoutRefreshToken(t *testing.T) {
	p, tp, _ := setup(t)
	tp.NoRefreshToken = true
	person, err := p.Finish(context.Background(), attempt("n"), tp.Code("n"))
	if err != nil || person.RefreshToken != "" || person.Sub != "alice" {
		t.Fatalf("person = %+v, err = %v", person, err)
	}
}

func TestFinishPostAuthentication(t *testing.T) {
	p, tp, _ := setup(t)
	tp.AuthMethods = []string{"client_secret_post"}
	if _, err := p.Finish(context.Background(), attempt("n"), tp.Code("n")); err != nil {
		t.Fatalf("provider listing only client_secret_post: %v", err)
	}
	if len(tp.Requests) != 1 {
		t.Fatalf("token requests = %d, want 1", len(tp.Requests))
	}
}

func TestFinishAsksOnce(t *testing.T) {
	// A wrong secret must not be retried in another authentication style,
	// because the code is single-use.
	_, tp, l := setup(t)
	c := newConfig(t, tp)
	c.OIDC.ClientSecret = "wr0ng-secret"
	p := New(c, slog.New(slog.NewTextHandler(l, nil)))
	_, err := p.Finish(context.Background(), attempt("n"), tp.Code("n"))
	if !errors.Is(err, ErrUnavailable) {
		t.Fatalf("err = %v", err)
	}
	if len(tp.Requests) != 1 {
		t.Fatalf("token requests = %d, want 1", len(tp.Requests))
	}
	if !strings.Contains(l.b.String(), "level=ERROR") || strings.Contains(l.b.String(), "wr0ng-secret") {
		t.Fatalf("log = %q", l.b.String())
	}
}

func TestFinish(t *testing.T) {
	past := time.Now().Add(-time.Hour).Unix()
	cases := []struct {
		name  string
		setup func(tp *testkit.Provider)
		nonce string // nonce the code is bound to
		a     func(a *Attempt)
		code  func(tp *testkit.Provider) string
		want  error
	}{
		{name: "good"},
		{name: "wrong nonce", nonce: "other", want: ErrRefused},
		{name: "wrong audience", setup: func(tp *testkit.Provider) { tp.Claims["aud"] = "someone-else" }, want: ErrRefused},
		{name: "several audiences, no authorized party", setup: func(tp *testkit.Provider) {
			tp.Claims["aud"] = []string{testkit.ClientID, "other"}
		}},
		{name: "one audience, foreign authorized party", setup: func(tp *testkit.Provider) { tp.Claims["azp"] = "other" }, want: ErrRefused},
		{name: "several audiences, wrong authorized party", setup: func(tp *testkit.Provider) {
			tp.Claims["aud"] = []string{testkit.ClientID, "other"}
			tp.Claims["azp"] = "other"
		}, want: ErrRefused},
		{name: "several audiences, right authorized party", setup: func(tp *testkit.Provider) {
			tp.Claims["aud"] = []string{testkit.ClientID, "other"}
			tp.Claims["azp"] = testkit.ClientID
		}},
		{name: "wrong issuer", setup: func(tp *testkit.Provider) { tp.Claims["iss"] = "https://evil.example" }, want: ErrRefused},
		{name: "expired", setup: func(tp *testkit.Provider) { tp.Claims["exp"] = past }, want: ErrRefused},
		{name: "foreign signature", setup: func(tp *testkit.Provider) { tp.ForeignSignature = true }, want: ErrRefused},
		{name: "key endpoint 503", setup: func(tp *testkit.Provider) { tp.JWKSStatus = 503 }, want: ErrUnavailable},
		{name: "key endpoint 500", setup: func(tp *testkit.Provider) { tp.JWKSStatus = 500 }, want: ErrUnavailable},
		{name: "key endpoint 429", setup: func(tp *testkit.Provider) { tp.JWKSStatus = 429 }, want: ErrUnavailable},
		{name: "key endpoint drops the connection", setup: func(tp *testkit.Provider) { tp.JWKSHangUp = true }, want: ErrUnavailable},
		{name: "key endpoint cut mid-body", setup: func(tp *testkit.Provider) { tp.JWKSCutBody = true }, want: ErrUnavailable},
		{name: "key endpoint 404", setup: func(tp *testkit.Provider) { tp.JWKSStatus = 404 }, want: ErrRefused},
		{name: "unknown key id after a good fetch", setup: func(tp *testkit.Provider) { tp.UnknownKeyID = true }, want: ErrRefused},
		{name: "no subject", setup: func(tp *testkit.Provider) { delete(tp.Claims, "sub") }, want: ErrRefused},
		{name: "claim missing", setup: func(tp *testkit.Provider) { tp.Claims["role"] = "dev" }, want: ErrNotAuthorized},
		{name: "claim absent", setup: func(tp *testkit.Provider) { delete(tp.Claims, "role") }, want: ErrNotAuthorized},
		{name: "token endpoint 500", setup: func(tp *testkit.Provider) { tp.TokenStatus = 500 }, want: ErrUnavailable},
		{name: "token endpoint 503 with error", setup: func(tp *testkit.Provider) { tp.TokenStatus, tp.TokenError = 503, "temporarily_unavailable" }, want: ErrUnavailable},
		{name: "invalid_grant", setup: func(tp *testkit.Provider) { tp.TokenStatus, tp.TokenError = 400, "invalid_grant" }, want: ErrRefused},
		{name: "invalid_client", setup: func(tp *testkit.Provider) { tp.TokenStatus, tp.TokenError = 401, "invalid_client" }, want: ErrUnavailable},
		{name: "unknown code", code: func(*testkit.Provider) string { return "nope" }, want: ErrRefused},
		{name: "empty code", code: func(*testkit.Provider) string { return "" }, want: ErrRefused},
		{name: "attempt past Expires", a: func(a *Attempt) { a.Expires = time.Now().Add(-time.Second) }, want: ErrRefused},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p, tp, _ := setup(t)
			if c.setup != nil {
				c.setup(tp)
			}
			a := attempt("n")
			if c.a != nil {
				c.a(&a)
			}
			nonce := "n"
			if c.nonce != "" {
				nonce = c.nonce
			}
			code := tp.Code(nonce)
			if c.code != nil {
				code = c.code(tp)
			}
			person, err := p.Finish(context.Background(), a, code)
			if c.want == nil {
				if err != nil || person.Sub != "alice" {
					t.Fatalf("person = %+v, err = %v", person, err)
				}
				return
			}
			if !errors.Is(err, c.want) {
				t.Fatalf("err = %v, want %v", err, c.want)
			}
			wantPerson := Person{}
			if c.want == ErrNotAuthorized {
				wantPerson.Sub = "alice" // named for the log, and nothing else
			}
			if person != wantPerson {
				t.Fatalf("person returned with an error: %+v", person)
			}
			assertClean(t, err, code)
		})
	}
}

func TestFinishRefusedAttemptMakesNoRequest(t *testing.T) {
	p, tp, _ := setup(t)
	a := attempt("n")
	a.Expires = time.Now().Add(-time.Second)
	_, _ = p.Finish(context.Background(), a, tp.Code("n"))
	if len(tp.Requests) != 0 {
		t.Fatal("an expired attempt reached the token endpoint")
	}
}

func TestDisplayName(t *testing.T) {
	cases := []struct {
		name   string
		claims map[string]any
		want   string
	}{
		{"name", map[string]any{"sub": "u1", "role": "ops", "name": "Alice", "preferred_username": "al", "email": "a@x"}, "Alice"},
		{"preferred_username", map[string]any{"sub": "u1", "role": "ops", "preferred_username": "al", "email": "a@x"}, "al"},
		{"email", map[string]any{"sub": "u1", "role": "ops", "email": "a@x"}, "a@x"},
		{"sub", map[string]any{"sub": "u1", "role": "ops"}, "u1"},
		{"empty name is skipped", map[string]any{"sub": "u1", "role": "ops", "name": "", "email": "a@x"}, "a@x"},
		{"non-string name is skipped", map[string]any{"sub": "u1", "role": "ops", "name": 7, "email": "a@x"}, "a@x"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p, tp, _ := setup(t)
			tp.Claims = c.claims
			person, err := p.Finish(context.Background(), attempt("n"), tp.Code("n"))
			if err != nil || person.DisplayName != c.want {
				t.Fatalf("DisplayName = %q, err = %v, want %q", person.DisplayName, err, c.want)
			}
		})
	}
}

func TestRecheck(t *testing.T) {
	ctx := context.Background()
	t.Run("new ID token with the claim, rotated token", func(t *testing.T) {
		p, tp, _ := setup(t)
		rt := tp.NewRefreshToken()
		got, err := p.Recheck(ctx, "alice", rt)
		if err != nil || got == rt || !tp.RefreshTokenValid(got) || tp.RefreshTokenValid(rt) {
			t.Fatalf("got %q, err %v", got, err)
		}
	})
	t.Run("no new refresh token keeps the old one", func(t *testing.T) {
		p, tp, _ := setup(t)
		tp.NoRotation = true
		rt := tp.NewRefreshToken()
		got, err := p.Recheck(ctx, "alice", rt)
		if err != nil || got != rt {
			t.Fatalf("got %q, err %v", got, err)
		}
	})
	t.Run("ID token without the claim, userinfo not consulted", func(t *testing.T) {
		p, tp, _ := setup(t)
		tp.Claims["role"] = "dev"
		tp.UserInfoClaims = map[string]any{"sub": "alice", "role": "ops"}
		_, err := p.Recheck(ctx, "alice", tp.NewRefreshToken())
		if !errors.Is(err, ErrNotAuthorized) || tp.UserInfoCalls != 0 {
			t.Fatalf("err = %v, userinfo calls = %d", err, tp.UserInfoCalls)
		}
	})
	t.Run("no ID token, claim in userinfo", func(t *testing.T) {
		p, tp, _ := setup(t)
		tp.OmitRefreshIDToken = true
		tp.UserInfoClaims = map[string]any{"sub": "alice", "role": "ops"}
		got, err := p.Recheck(ctx, "alice", tp.NewRefreshToken())
		if err != nil || got == "" || tp.UserInfoCalls != 1 {
			t.Fatalf("got %q, err %v, calls %d", got, err, tp.UserInfoCalls)
		}
	})
	t.Run("no ID token, userinfo without the claim", func(t *testing.T) {
		p, tp, _ := setup(t)
		tp.OmitRefreshIDToken = true
		tp.UserInfoClaims = map[string]any{"sub": "alice"}
		_, err := p.Recheck(ctx, "alice", tp.NewRefreshToken())
		if !errors.Is(err, ErrNotAuthorized) {
			t.Fatalf("err = %v", err)
		}
	})
	t.Run("no ID token and no userinfo endpoint", func(t *testing.T) {
		p, tp, _ := setup(t)
		tp.OmitRefreshIDToken, tp.NoUserInfo = true, true
		_, err := p.Recheck(ctx, "alice", tp.NewRefreshToken())
		if !errors.Is(err, ErrNotAuthorized) {
			t.Fatalf("err = %v", err)
		}
	})
	t.Run("key endpoint down after keys were cached, new key id", func(t *testing.T) {
		p, tp, _ := setup(t)
		if _, err := p.Finish(ctx, attempt("n"), tp.Code("n")); err != nil {
			t.Fatal(err)
		}
		tp.UnknownKeyID, tp.JWKSStatus = true, 503 // a rotation while the key endpoint is out
		_, err := p.Recheck(ctx, "alice", tp.NewRefreshToken())
		if !errors.Is(err, ErrUnavailable) {
			t.Fatalf("err = %v", err)
		}
	})
	t.Run("new key id, key endpoint answers", func(t *testing.T) {
		p, tp, _ := setup(t)
		if _, err := p.Finish(ctx, attempt("n"), tp.Code("n")); err != nil {
			t.Fatal(err)
		}
		tp.UnknownKeyID = true
		_, err := p.Recheck(ctx, "alice", tp.NewRefreshToken())
		if !errors.Is(err, ErrRefused) {
			t.Fatalf("err = %v", err)
		}
	})
	t.Run("signature that fails while the key endpoint is out cannot be judged", func(t *testing.T) {
		// go-oidc refetches keys before giving up on a signature; with that
		// fetch failing there is no verdict, and nobody gains access from it.
		p, tp, _ := setup(t)
		if _, err := p.Finish(ctx, attempt("n"), tp.Code("n")); err != nil {
			t.Fatal(err)
		}
		tp.ForeignSignature, tp.JWKSStatus = true, 503
		_, err := p.Recheck(ctx, "alice", tp.NewRefreshToken())
		if !errors.Is(err, ErrUnavailable) {
			t.Fatalf("err = %v", err)
		}
	})
	t.Run("forged signature with the key endpoint answering is refused", func(t *testing.T) {
		p, tp, _ := setup(t)
		if _, err := p.Finish(ctx, attempt("n"), tp.Code("n")); err != nil {
			t.Fatal(err)
		}
		tp.ForeignSignature = true
		_, err := p.Recheck(ctx, "alice", tp.NewRefreshToken())
		if !errors.Is(err, ErrRefused) {
			t.Fatalf("err = %v", err)
		}
	})
	for _, c := range []struct {
		name   string
		status int
		hangUp bool
	}{{"503", 503, false}, {"500", 500, false}, {"429", 429, false}, {"dropped connection", 0, true}} {
		t.Run("key endpoint "+c.name, func(t *testing.T) {
			p, tp, _ := setup(t)
			tp.JWKSStatus, tp.JWKSHangUp = c.status, c.hangUp
			_, err := p.Recheck(ctx, "alice", tp.NewRefreshToken())
			if !errors.Is(err, ErrUnavailable) {
				t.Fatalf("err = %v", err)
			}
		})
	}
	for _, c := range []struct {
		status int
		want   error
	}{{401, ErrRefused}, {403, ErrRefused}, {429, ErrUnavailable}, {503, ErrUnavailable}} {
		t.Run(fmt.Sprintf("userinfo answers %d", c.status), func(t *testing.T) {
			p, tp, _ := setup(t)
			tp.OmitRefreshIDToken = true
			tp.UserInfoStatus = c.status
			_, err := p.Recheck(ctx, "alice", tp.NewRefreshToken())
			if !errors.Is(err, c.want) {
				t.Fatalf("err = %v, want %v", err, c.want)
			}
		})
	}
	t.Run("ID token for another subject", func(t *testing.T) {
		p, tp, _ := setup(t)
		_, err := p.Recheck(ctx, "bob", tp.NewRefreshToken())
		if !errors.Is(err, ErrRefused) {
			t.Fatalf("err = %v", err)
		}
	})
	t.Run("userinfo for another subject", func(t *testing.T) {
		p, tp, _ := setup(t)
		tp.OmitRefreshIDToken = true
		tp.UserInfoClaims = map[string]any{"sub": "mallory", "role": "ops"}
		_, err := p.Recheck(ctx, "alice", tp.NewRefreshToken())
		if !errors.Is(err, ErrRefused) {
			t.Fatalf("err = %v", err)
		}
	})
	t.Run("ID token that does not verify", func(t *testing.T) {
		p, tp, _ := setup(t)
		tp.ForeignSignature = true
		_, err := p.Recheck(ctx, "alice", tp.NewRefreshToken())
		if !errors.Is(err, ErrRefused) {
			t.Fatalf("err = %v", err)
		}
	})
	t.Run("empty refresh token makes no request", func(t *testing.T) {
		p, tp, _ := setup(t)
		_, err := p.Recheck(ctx, "alice", "")
		if !errors.Is(err, ErrRefused) || len(tp.Requests) != 0 {
			t.Fatalf("err = %v, requests = %d", err, len(tp.Requests))
		}
	})
	t.Run("a refresh token used twice", func(t *testing.T) {
		p, tp, _ := setup(t)
		rt := tp.NewRefreshToken()
		if _, err := p.Recheck(ctx, "alice", rt); err != nil {
			t.Fatal(err)
		}
		if _, err := p.Recheck(ctx, "alice", rt); !errors.Is(err, ErrRefused) {
			t.Fatalf("err = %v", err)
		}
	})
	answers := []struct {
		name           string
		status         int
		code           string
		want           error
		logsAnError    bool
		closedPort     bool
		providerIsDown bool
	}{
		{name: "invalid_grant", status: 400, code: "invalid_grant", want: ErrRefused},
		{name: "invalid_scope", status: 400, code: "invalid_scope", want: ErrRefused},
		{name: "unauthorized_client", status: 400, code: "unauthorized_client", want: ErrRefused},
		{name: "unknown error code", status: 400, code: "<script>", want: ErrRefused},
		{name: "403 without a code", status: 403, want: ErrRefused},
		{name: "invalid_client", status: 401, code: "invalid_client", want: ErrUnavailable, logsAnError: true},
		{name: "408", status: 408, want: ErrUnavailable},
		{name: "429", status: 429, code: "slow_down", want: ErrUnavailable},
		{name: "500", status: 500, want: ErrUnavailable},
		{name: "503", status: 503, want: ErrUnavailable},
		{name: "closed port", closedPort: true, want: ErrUnavailable},
		{name: "provider down after sign-in", providerIsDown: true, want: ErrUnavailable},
	}
	for _, c := range answers {
		t.Run(c.name, func(t *testing.T) {
			p, tp, l := setup(t)
			rt := tp.NewRefreshToken()
			if _, _, err := p.Begin(ctx, "/", false); err != nil { // discovery happens while the provider is still up
				t.Fatal(err)
			}
			tp.TokenStatus, tp.TokenError = c.status, c.code
			if c.closedPort {
				tp.Close()
			}
			if c.providerIsDown {
				tp.Down = true
			}
			_, err := p.Recheck(ctx, "alice", rt)
			if !errors.Is(err, c.want) {
				t.Fatalf("err = %v, want %v", err, c.want)
			}
			assertClean(t, err, rt)
			if got := strings.Contains(l.b.String(), "level=ERROR"); got != c.logsAnError {
				t.Fatalf("error-level log = %v, want %v: %q", got, c.logsAnError, l.b.String())
			}
			if strings.Contains(l.b.String(), rt) || strings.Contains(l.b.String(), secretText) {
				t.Fatalf("log leaks: %q", l.b.String())
			}
		})
	}
}

func TestRecheckSendsNoScopeAndAsksOnce(t *testing.T) {
	p, tp, _ := setup(t)
	tp.TokenStatus, tp.TokenError = 400, "invalid_grant"
	_, err := p.Recheck(context.Background(), "alice", tp.NewRefreshToken())
	if !errors.Is(err, ErrRefused) {
		t.Fatal(err)
	}
	if len(tp.Requests) != 1 || tp.Requests[0].Has("scope") || tp.Requests[0].Get("grant_type") != "refresh_token" {
		t.Fatalf("requests = %v", tp.Requests)
	}
}

func TestRecheckSendsNoScopeWhenSucceeding(t *testing.T) {
	p, tp, _ := setup(t)
	if _, err := p.Recheck(context.Background(), "alice", tp.NewRefreshToken()); err != nil {
		t.Fatal(err)
	}
	if len(tp.Requests) != 1 || tp.Requests[0].Has("scope") {
		t.Fatalf("requests = %v", tp.Requests)
	}
}

func TestProviderDownAtStart(t *testing.T) {
	tp := testkit.NewProvider(t)
	tp.Down = true
	p := New(newConfig(t, tp), slog.New(slog.NewTextHandler(io.Discard, nil)))
	if _, _, err := p.Begin(context.Background(), "/", false); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("err = %v", err)
	}
	if got := p.EndSessionURL(context.Background()); got != "" {
		t.Fatalf("end-session URL while down = %q", got)
	}
	tp.Down = false
	if _, _, err := p.Begin(context.Background(), "/", false); err != nil {
		t.Fatalf("after the provider came up: %v", err)
	}
}

func TestProviderNeverStarted(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := l.Addr().String()
	l.Close()
	tp := testkit.NewProvider(t)
	c := newConfig(t, tp)
	c.OIDC.Issuer = "http://" + addr
	p := New(c, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if _, _, err := p.Begin(context.Background(), "/", false); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("err = %v", err)
	}
}

func TestIssuerMismatchIsUnavailable(t *testing.T) {
	_, tp, _ := setup(t)
	c := newConfig(t, tp)
	c.OIDC.Issuer = tp.URL + "/"
	p := New(c, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if _, _, err := p.Begin(context.Background(), "/", false); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("err = %v", err)
	}
}

func TestEndSessionURL(t *testing.T) {
	p, tp, _ := setup(t)
	got := p.EndSessionURL(context.Background())
	u, err := url.Parse(got)
	if err != nil {
		t.Fatal(err)
	}
	if u.Scheme+"://"+u.Host+u.Path != tp.URL+"/logout" {
		t.Fatalf("URL = %s", got)
	}
	q := u.Query()
	if q.Get("client_id") != testkit.ClientID || q.Get("post_logout_redirect_uri") != publicURL+"/login" || q.Has("id_token_hint") || len(q) != 2 {
		t.Fatalf("query = %v", q)
	}
	tp.NoEndSession = true
	p2 := New(newConfig(t, tp), slog.New(slog.NewTextHandler(io.Discard, nil)))
	if got := p2.EndSessionURL(context.Background()); got != "" {
		t.Fatalf("provider without an end-session endpoint: %q", got)
	}
}

func TestDiscoveryWaitEndsWithTheRequest(t *testing.T) {
	p, tp, _ := setup(t)
	tp.DiscoveryDelay = 600 * time.Millisecond
	short, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	start := time.Now()
	_, _, err := p.Begin(short, "/", false) // this caller starts the discovery
	if !errors.Is(err, ErrUnavailable) || time.Since(start) > 400*time.Millisecond {
		t.Fatalf("err = %v after %v", err, time.Since(start))
	}
	// A caller arriving during the run shares it instead of starting another.
	if _, _, err := p.Begin(context.Background(), "/", false); err != nil {
		t.Fatal(err)
	}
	if tp.DiscoveryCalls != 1 {
		t.Fatalf("discovery requests = %d, want 1", tp.DiscoveryCalls)
	}
	cancelled, stop := context.WithCancel(context.Background())
	stop()
	if _, _, err := p.Begin(cancelled, "/", false); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("an ended request went on: %v", err)
	}
}

func TestKeyFetchFailuresAreUnavailable(t *testing.T) {
	t.Run("request ends while keys are fetched", func(t *testing.T) {
		p, tp, _ := setup(t)
		tp.JWKSDelay = 700 * time.Millisecond
		ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
		defer cancel()
		_, err := p.Recheck(ctx, "alice", tp.NewRefreshToken())
		if !errors.Is(err, ErrUnavailable) {
			t.Fatalf("err = %v", err)
		}
	})
	t.Run("connection cut after the header", func(t *testing.T) {
		p, tp, _ := setup(t)
		tp.JWKSCutBody = true
		_, err := p.Recheck(context.Background(), "alice", tp.NewRefreshToken())
		if !errors.Is(err, ErrUnavailable) {
			t.Fatalf("err = %v", err)
		}
	})
	t.Run("callers sharing one failed fetch all see the outage", func(t *testing.T) {
		p, tp, _ := setup(t)
		tp.JWKSStatus, tp.JWKSDelay = 503, 300*time.Millisecond
		codes := []string{tp.Code("n"), tp.Code("n"), tp.Code("n")}
		errs := make(chan error, len(codes))
		for _, c := range codes {
			go func() { _, err := p.Finish(context.Background(), attempt("n"), c); errs <- err }()
		}
		for range codes {
			if err := <-errs; !errors.Is(err, ErrUnavailable) {
				t.Errorf("err = %v", err)
			}
		}
	})
}

func TestUserInfoCutMidBodyIsUnavailable(t *testing.T) {
	p, tp, _ := setup(t)
	tp.OmitRefreshIDToken, tp.UserInfoCutBody = true, true
	_, err := p.Recheck(context.Background(), "alice", tp.NewRefreshToken())
	if !errors.Is(err, ErrUnavailable) {
		t.Fatalf("err = %v", err)
	}
}

func TestRotatedTokenSurvivesAnOutageAfterTheRefresh(t *testing.T) {
	ctx := context.Background()
	for _, c := range []struct {
		name   string
		outage func(tp *testkit.Provider)
		fix    func(tp *testkit.Provider)
	}{
		{"key endpoint", func(tp *testkit.Provider) { tp.JWKSStatus = 503 }, func(tp *testkit.Provider) { tp.JWKSStatus = 0 }},
		{"userinfo", func(tp *testkit.Provider) { tp.OmitRefreshIDToken, tp.UserInfoStatus = true, 503 },
			func(tp *testkit.Provider) { tp.UserInfoStatus = 0 }},
	} {
		t.Run(c.name, func(t *testing.T) {
			p, tp, _ := setup(t)
			old := tp.NewRefreshToken()
			c.outage(tp)
			next, err := p.Recheck(ctx, "alice", old)
			if !errors.Is(err, ErrUnavailable) || next == "" || next == old || !tp.RefreshTokenValid(next) || tp.RefreshTokenValid(old) {
				t.Fatalf("next = %q, err = %v", next, err)
			}
			c.fix(tp)
			after, err := p.Recheck(ctx, "alice", next)
			if err != nil || after == "" {
				t.Fatalf("after recovery: %q, %v", after, err)
			}
		})
	}
	t.Run("refusal after the refresh returns no token", func(t *testing.T) {
		p, tp, _ := setup(t)
		tp.Claims["role"] = "dev"
		next, err := p.Recheck(ctx, "alice", tp.NewRefreshToken())
		if !errors.Is(err, ErrNotAuthorized) || next != "" {
			t.Fatalf("next = %q, err = %v", next, err)
		}
	})
}

func TestBeginPrompt(t *testing.T) {
	p, _, _ := setup(t)
	for _, tc := range []struct {
		fresh bool
		want  []string
	}{{false, nil}, {true, []string{"login"}}} {
		u, _, err := p.Begin(context.Background(), "/x", tc.fresh)
		if err != nil {
			t.Fatal(err)
		}
		q, _ := url.Parse(u)
		if got := q.Query()["prompt"]; !slices.Equal(got, tc.want) {
			t.Errorf("fresh=%v: prompt = %q, want %q", tc.fresh, got, tc.want)
		}
	}
}
