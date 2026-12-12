package signin

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"

	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/config"
)

// The three ways sign-in or a recheck can end badly. Returned errors wrap one
// of them with a short reason that is safe to log: it never holds a token, a
// code, a secret, or what the provider answered.
var (
	ErrNotAuthorized = errors.New("not authorized")
	ErrRefused       = errors.New("refused")
	ErrUnavailable   = errors.New("provider unavailable")
)

const (
	attemptLifetime = 10 * time.Minute
	httpTimeout     = 10 * time.Second
	maxAnswerBytes  = 1 << 20
)

func refused(format string, a ...any) error {
	return fmt.Errorf("%w: %s", ErrRefused, fmt.Sprintf(format, a...))
}
func notAuthorized(why string) error { return fmt.Errorf("%w: %s", ErrNotAuthorized, why) }
func unavailable(why string) error   { return fmt.Errorf("%w: %s", ErrUnavailable, why) }

// Provider talks to one OpenID provider on behalf of the dashboard.
type Provider struct {
	cfg  *config.Config
	log  *slog.Logger
	http *http.Client // never follows redirects: a token request must not be replayed elsewhere
	keys *fetchWatch

	// sem is a lock a waiting caller can give up on when its context ends.
	sem  chan struct{}
	disc *discovery // only a successful discovery is kept
}

// fetchWatch counts failed fetches of the provider's signing keys. go-oidc
// folds the cause into error text, and an outage of the key endpoint is not a
// bad token.
type fetchWatch struct {
	next     http.RoundTripper
	mu       sync.Mutex
	url      string
	failures atomic.Int64
}

func (w *fetchWatch) watch(u string) { w.mu.Lock(); w.url = u; w.mu.Unlock() }

func (w *fetchWatch) RoundTrip(r *http.Request) (*http.Response, error) {
	resp, err := w.next.RoundTrip(r)
	w.mu.Lock()
	isKeys := w.url != "" && r.URL.String() == w.url
	w.mu.Unlock()
	if isKeys && (err != nil || resp.StatusCode == http.StatusRequestTimeout || resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500) {
		w.failures.Add(1)
	}
	return resp, err
}

// keySet reports, through a flag in the verification context, when a
// signature failed while the key endpoint could not be read.
type keySet struct {
	inner oidc.KeySet
	watch *fetchWatch
}

type keyOutageKey struct{}

func (k keySet) VerifySignature(ctx context.Context, jwt string) ([]byte, error) {
	before := k.watch.failures.Load()
	payload, err := k.inner.VerifySignature(ctx, jwt)
	if err != nil && k.watch.failures.Load() != before {
		if f, ok := ctx.Value(keyOutageKey{}).(*atomic.Bool); ok {
			f.Store(true)
		}
	}
	return payload, err
}

type discovery struct {
	oauth       *oauth2.Config
	verifier    *oidc.IDTokenVerifier
	userInfoURL string
	endSession  string
}

// New does not touch the network: the provider may start after the dashboard.
func New(c *config.Config, log *slog.Logger) *Provider {
	w := &fetchWatch{next: http.DefaultTransport}
	return &Provider{cfg: c, log: log, keys: w, sem: make(chan struct{}, 1), http: &http.Client{
		Timeout:       httpTimeout,
		Transport:     w,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

func (p *Provider) redirectURL() string {
	return strings.TrimRight(p.cfg.PublicURL.String(), "/") + "/auth/callback"
}

func (p *Provider) discover(ctx context.Context) (*discovery, error) {
	if ctx.Err() != nil {
		return nil, unavailable("request ended before discovery")
	}
	select {
	case p.sem <- struct{}{}:
		defer func() { <-p.sem }()
	case <-ctx.Done():
		return nil, unavailable("request ended while waiting for discovery")
	}
	if p.disc != nil {
		return p.disc, nil
	}
	// go-oidc keeps this context for its later key fetches, so it must outlive
	// any one request.
	bg := oidc.ClientContext(context.Background(), p.http)
	prov, err := oidc.NewProvider(bg, p.cfg.OIDC.Issuer)
	if err != nil {
		return nil, unavailable("discovery failed")
	}
	var meta struct {
		EndSession  string   `json:"end_session_endpoint"`
		JWKSURI     string   `json:"jwks_uri"`
		Algs        []string `json:"id_token_signing_alg_values_supported"`
		AuthMethods []string `json:"token_endpoint_auth_methods_supported"`
	}
	if err := prov.Claims(&meta); err != nil {
		return nil, unavailable("discovery document unreadable")
	}
	if meta.JWKSURI == "" {
		return nil, unavailable("discovery document has no jwks_uri")
	}
	p.keys.watch(meta.JWKSURI)
	ep := prov.Endpoint()
	// Fixed here because the library's own detection retries a failed token
	// request in the other style, and a code or refresh token is good once.
	ep.AuthStyle = oauth2.AuthStyleInHeader
	if len(meta.AuthMethods) > 0 && slices.Contains(meta.AuthMethods, "client_secret_post") &&
		!slices.Contains(meta.AuthMethods, "client_secret_basic") {
		ep.AuthStyle = oauth2.AuthStyleInParams
	}
	p.disc = &discovery{
		oauth: &oauth2.Config{
			ClientID: p.cfg.OIDC.ClientID, ClientSecret: p.cfg.OIDC.ClientSecret,
			Endpoint: ep, RedirectURL: p.redirectURL(), Scopes: p.cfg.OIDC.Scopes,
		},
		verifier: oidc.NewVerifier(p.cfg.OIDC.Issuer, keySet{oidc.NewRemoteKeySet(bg, meta.JWKSURI), p.keys},
			&oidc.Config{ClientID: p.cfg.OIDC.ClientID, SupportedSigningAlgs: signingAlgs(meta.Algs)}),
		userInfoURL: prov.UserInfoEndpoint(),
		endSession:  meta.EndSession,
	}
	return p.disc, nil
}

// signingAlgs keeps the asymmetric algorithms the provider lists; none means go-oidc's default, RS256.
func signingAlgs(listed []string) []string {
	var out []string
	for _, a := range listed {
		if strings.HasPrefix(a, "RS") || strings.HasPrefix(a, "PS") || strings.HasPrefix(a, "ES") || a == "EdDSA" {
			out = append(out, a)
		}
	}
	return out
}

func (p *Provider) withClient(ctx context.Context) context.Context {
	return oidc.ClientContext(ctx, p.http)
}

func random() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// Attempt is what must be remembered between sending the browser to the
// provider and its return.
type Attempt struct {
	State, Nonce, Verifier, ReturnTo string
	Expires                          time.Time
}

// Begin returns the address to send the browser to and the attempt to remember.
func (p *Provider) Begin(ctx context.Context, returnTo string) (string, Attempt, error) {
	d, err := p.discover(ctx)
	if err != nil {
		return "", Attempt{}, err
	}
	state, err1 := random()
	nonce, err2 := random()
	if err := errors.Join(err1, err2); err != nil {
		return "", Attempt{}, fmt.Errorf("random source: %w", err)
	}
	a := Attempt{State: state, Nonce: nonce, Verifier: oauth2.GenerateVerifier(), ReturnTo: returnTo, Expires: time.Now().Add(attemptLifetime)}
	u := d.oauth.AuthCodeURL(a.State, oauth2.S256ChallengeOption(a.Verifier), oauth2.SetAuthURLParam("nonce", a.Nonce))
	return u, a, nil
}

// Person is who signed in. RefreshToken is empty when the provider issued none.
type Person struct{ Sub, DisplayName, RefreshToken string }

// Finish exchanges the code and checks the ID token and the access claim.
func (p *Provider) Finish(ctx context.Context, a Attempt, code string) (Person, error) {
	if !time.Now().Before(a.Expires) {
		return Person{}, refused("sign-in attempt expired")
	}
	if code == "" {
		return Person{}, refused("no authorization code")
	}
	d, err := p.discover(ctx)
	if err != nil {
		return Person{}, err
	}
	tok, err := d.oauth.Exchange(p.withClient(ctx), code, oauth2.VerifierOption(a.Verifier))
	if err != nil {
		return Person{}, p.classify("code exchange", err)
	}
	raw, _ := tok.Extra("id_token").(string)
	if raw == "" {
		return Person{}, refused("no ID token in the token response")
	}
	claims, sub, nonce, err := p.verify(ctx, d, raw)
	if err != nil {
		return Person{}, err
	}
	if subtle.ConstantTimeCompare([]byte(nonce), []byte(a.Nonce)) != 1 {
		return Person{}, refused("ID token nonce does not match")
	}
	if !Admits(claims, p.cfg.Access.Claim, p.cfg.Access.Value) {
		return Person{}, notAuthorized("access claim missing from the ID token")
	}
	return Person{Sub: sub, DisplayName: displayName(claims, sub), RefreshToken: tok.RefreshToken}, nil
}

// verify checks signature, issuer, audience and expiry, and returns the claims.
func (p *Provider) verify(ctx context.Context, d *discovery, raw string) (claims map[string]any, sub, nonce string, err error) {
	var outage atomic.Bool
	t, err := d.verifier.Verify(context.WithValue(p.withClient(ctx), keyOutageKey{}, &outage), raw)
	if err != nil {
		if outage.Load() {
			return nil, "", "", unavailable("signing keys cannot be fetched")
		}
		return nil, "", "", refused("ID token not valid")
	}
	// OpenID Core 3.1.3.7: with several audiences the token must name us as the authorized party.
	if len(t.Audience) > 1 {
		var azp struct {
			AZP string `json:"azp"`
		}
		if t.Claims(&azp) != nil || azp.AZP != p.cfg.OIDC.ClientID {
			return nil, "", "", refused("ID token authorized party is not this client")
		}
	}
	if t.Subject == "" {
		return nil, "", "", refused("ID token has no subject")
	}
	if err := t.Claims(&claims); err != nil {
		return nil, "", "", refused("ID token claims unreadable")
	}
	return claims, t.Subject, t.Nonce, nil
}

func displayName(claims map[string]any, sub string) string {
	for _, k := range []string{"name", "preferred_username", "email"} {
		if s, ok := claims[k].(string); ok && s != "" {
			return s
		}
	}
	return sub
}

var knownErrorCodes = []string{
	"invalid_request", "invalid_client", "invalid_grant", "unauthorized_client",
	"unsupported_grant_type", "invalid_scope", "temporarily_unavailable", "server_error",
}

// classify turns an oauth2 error into one of ours. The library's text holds
// the provider's answer, so only a status and a known error code are used.
func (p *Provider) classify(what string, err error) error {
	var re *oauth2.RetrieveError
	if !errors.As(err, &re) {
		return unavailable(what + ": provider not reachable or answer unreadable")
	}
	code := "unrecognised"
	if slices.Contains(knownErrorCodes, re.ErrorCode) {
		code = re.ErrorCode
	}
	status := re.Response.StatusCode
	switch {
	case code == "invalid_client":
		p.log.Error("the provider rejected the dashboard's own client credentials; check the client ID and secret", "during", what, "status", status)
		return unavailable(what + ": invalid_client")
	case status == http.StatusRequestTimeout || status == http.StatusTooManyRequests || status >= 500:
		return unavailable(fmt.Sprintf("%s: token endpoint answered %d", what, status))
	}
	return refused("%s: token endpoint answered %d (%s)", what, status, code)
}

// Recheck uses the refresh token and confirms the person still has the access
// claim. It returns the refresh token to keep: the rotated one, or the old one
// when the provider sent none. The request carries no scope, which OAuth 2.0
// defines as the scope originally granted.
func (p *Provider) Recheck(ctx context.Context, sub, refreshToken string) (string, error) {
	if refreshToken == "" {
		return "", refused("no refresh token")
	}
	d, err := p.discover(ctx)
	if err != nil {
		return "", err
	}
	// The refresher sends only grant_type and refresh_token. An expired
	// placeholder access token makes it ask the provider.
	src := d.oauth.TokenSource(p.withClient(ctx), &oauth2.Token{RefreshToken: refreshToken, Expiry: time.Now().Add(-time.Hour)})
	tok, err := src.Token()
	if err != nil {
		return "", p.classify("refresh", err)
	}
	if raw, _ := tok.Extra("id_token").(string); raw != "" {
		claims, gotSub, _, err := p.verify(ctx, d, raw)
		if err != nil {
			return "", err
		}
		if gotSub != sub {
			return "", refused("ID token is for another subject")
		}
		if !Admits(claims, p.cfg.Access.Claim, p.cfg.Access.Value) {
			return "", notAuthorized("access claim missing from the new ID token")
		}
		return tok.RefreshToken, nil
	}
	claims, err := p.userInfo(ctx, d, tok.AccessToken, sub)
	if err != nil {
		return "", err
	}
	if !Admits(claims, p.cfg.Access.Claim, p.cfg.Access.Value) {
		return "", notAuthorized("access claim missing from userinfo")
	}
	return tok.RefreshToken, nil
}

func (p *Provider) userInfo(ctx context.Context, d *discovery, accessToken, sub string) (map[string]any, error) {
	if d.userInfoURL == "" {
		return nil, notAuthorized("no ID token in the refresh answer and the provider has no userinfo endpoint")
	}
	if accessToken == "" {
		return nil, refused("no ID token and no access token in the refresh answer")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, d.userInfoURL, nil)
	if err != nil {
		return nil, unavailable("userinfo address invalid")
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	req.Header.Set("Accept", "application/json")
	resp, err := p.http.Do(req)
	if err != nil {
		return nil, unavailable("userinfo not reachable")
	}
	defer resp.Body.Close()
	switch s := resp.StatusCode; {
	case s == http.StatusRequestTimeout || s == http.StatusTooManyRequests || s >= 500:
		return nil, unavailable(fmt.Sprintf("userinfo answered %d", s))
	case s != http.StatusOK:
		return nil, refused("userinfo answered %d", s)
	}
	var claims map[string]any
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxAnswerBytes)).Decode(&claims); err != nil {
		return nil, refused("userinfo answer is not a JSON object")
	}
	if got, _ := claims["sub"].(string); got != sub {
		return nil, refused("userinfo is for another subject")
	}
	return claims, nil
}

// EndSessionURL is where to send the browser to end the provider's session, or
// "" when the provider has no such endpoint or cannot be reached. It carries no
// ID token hint, which would put a provider token in a browser address.
func (p *Provider) EndSessionURL(ctx context.Context) string {
	d, err := p.discover(ctx)
	if err != nil || d.endSession == "" {
		return ""
	}
	u, err := url.Parse(d.endSession)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") {
		return ""
	}
	q := u.Query()
	q.Set("client_id", p.cfg.OIDC.ClientID)
	q.Set("post_logout_redirect_uri", strings.TrimRight(p.cfg.PublicURL.String(), "/")+"/login")
	u.RawQuery = q.Encode()
	return u.String()
}
