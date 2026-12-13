package cyoda

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

const (
	exchangeLimit  = 15 * time.Second // the whole exchange, including a second try
	attemptLimit   = 10 * time.Second // one HTTP attempt
	assertionLife  = 300              // seconds
	renewBefore    = 60 * time.Second // a token with less left is replaced
	warnBefore     = 30 * 24 * time.Hour
	warnEvery      = 24 * time.Hour
	maxAnswerBytes = 64 << 10
)

type TokensConfig struct {
	BaseURL                         *url.URL
	Tenant, Issuer, CredentialsFile string
	Log                             *slog.Logger
	Now                             func() time.Time
}

// Tokens hands out on-behalf-of tokens, one per person, cached in memory.
type Tokens struct {
	endpoint string
	tenant   string
	issuer   string
	file     string
	log      *slog.Logger
	now      func() time.Time
	client   *http.Client

	mu       sync.Mutex
	creds    Credentials
	cache    map[string]cached
	flights  map[string]*flight
	lastWarn time.Time
}

type cached struct {
	token   string
	expires time.Time
}

type flight struct {
	done  chan struct{}
	token string
	err   error
}

func NewTokens(c TokensConfig) (*Tokens, error) {
	if c.BaseURL == nil || c.Tenant == "" || c.Issuer == "" || c.CredentialsFile == "" {
		return nil, errors.New("cyoda tokens: base URL, tenant, issuer and credentials file are required")
	}
	creds, err := ReadCredentials(c.CredentialsFile)
	if err != nil {
		return nil, err
	}
	t := &Tokens{
		endpoint: strings.TrimRight(c.BaseURL.String(), "/") + "/api/tenants/" + url.PathEscape(c.Tenant) + "/oauth/token",
		tenant:   c.Tenant, issuer: c.Issuer, file: c.CredentialsFile,
		log: c.Log, now: c.Now, creds: creds,
		cache: map[string]cached{}, flights: map[string]*flight{},
		client: &http.Client{
			// The client secret must not follow a redirect to somewhere else.
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}
	if t.log == nil {
		t.log = slog.New(slog.DiscardHandler)
	}
	if t.now == nil {
		t.now = time.Now
	}
	return t, nil
}

// For returns a token of the person named by sub. Callers that arrive while an
// exchange for the same person runs share it; each gives up when its own
// context ends, and the exchange goes on for the others.
func (t *Tokens) For(ctx context.Context, sub string) (string, error) {
	if sub == "" {
		return "", fmt.Errorf("%w: no person to act for", ErrCredentials)
	}
	t.mu.Lock()
	t.warnKeyEnd()
	if c, ok := t.cache[sub]; ok && c.expires.Sub(t.now()) > renewBefore {
		t.mu.Unlock()
		return c.token, nil
	}
	f, running := t.flights[sub]
	if !running {
		f = &flight{done: make(chan struct{})}
		t.flights[sub] = f
		go t.run(context.WithoutCancel(ctx), sub, f)
	}
	t.mu.Unlock()

	select {
	case <-f.done:
		return f.token, f.err
	case <-ctx.Done():
		return "", ctx.Err()
	}
}

// Drop forgets the cached token of sub if it is the one named, so that many
// requests refused at once cause one new exchange.
func (t *Tokens) Drop(sub, token string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if c, ok := t.cache[sub]; ok && c.token == token {
		delete(t.cache, sub)
	}
}

func (t *Tokens) run(ctx context.Context, sub string, f *flight) {
	ctx, cancel := context.WithTimeout(ctx, exchangeLimit)
	defer cancel()
	token, expires, err := t.exchange(ctx, sub)

	t.mu.Lock()
	defer t.mu.Unlock()
	if err == nil {
		now := t.now()
		for k, c := range t.cache {
			if !c.expires.After(now) {
				delete(t.cache, k)
			}
		}
		t.cache[sub] = cached{token: token, expires: expires}
	}
	f.token, f.err = token, err
	delete(t.flights, sub)
	close(f.done)
}

// exchange asks cyoda-go for a token. A refusal of the credentials may mean the
// file was replaced since it was read, so it is read again once.
func (t *Tokens) exchange(ctx context.Context, sub string) (string, time.Time, error) {
	t.mu.Lock()
	creds := t.creds
	t.mu.Unlock()

	token, expires, err := t.attempt(ctx, creds, sub)
	if !errors.Is(err, errRefused) {
		return token, expires, err
	}
	fresh, rerr := ReadCredentials(t.file)
	if rerr != nil {
		return "", time.Time{}, rerr
	}
	t.mu.Lock()
	t.creds = fresh
	t.mu.Unlock()
	token, expires, err = t.attempt(ctx, fresh, sub)
	if errors.Is(err, errRefused) {
		return "", time.Time{}, fmt.Errorf("%w: %v", ErrCredentials, err)
	}
	return token, expires, err
}

// errRefused marks an answer that says the client or its key is not accepted.
var errRefused = errors.New("refused")

func (t *Tokens) attempt(ctx context.Context, c Credentials, sub string) (string, time.Time, error) {
	assertion, err := t.sign(c, sub)
	if err != nil {
		return "", time.Time{}, fmt.Errorf("%w: assertion cannot be signed", ErrCredentials)
	}
	form := url.Values{
		"grant_type":         {"urn:ietf:params:oauth:grant-type:token-exchange"},
		"subject_token_type": {"urn:ietf:params:oauth:token-type:jwt"},
		"subject_token":      {assertion},
	}
	ctx, cancel := context.WithTimeout(ctx, attemptLimit)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, t.endpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return "", time.Time{}, fmt.Errorf("%w: request cannot be built", ErrUnreachable)
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	// RFC 6749 2.3.1: cyoda-go decodes both parts, so a secret with "%" or "+" survives.
	req.SetBasicAuth(url.QueryEscape(c.ClientID), url.QueryEscape(c.ClientSecret))

	res, err := t.client.Do(req)
	if err != nil {
		return "", time.Time{}, transportError(err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, maxAnswerBytes))
	if err != nil {
		return "", time.Time{}, fmt.Errorf("%w: answer cannot be read", ErrUnreachable)
	}

	switch {
	case res.StatusCode == http.StatusOK:
		var a struct {
			AccessToken string  `json:"access_token"`
			ExpiresIn   float64 `json:"expires_in"`
		}
		if json.Unmarshal(body, &a) != nil || a.AccessToken == "" || a.ExpiresIn <= 0 {
			return "", time.Time{}, fmt.Errorf("%w: the token answer is malformed", ErrUnreachable)
		}
		return a.AccessToken, t.now().Add(time.Duration(a.ExpiresIn * float64(time.Second))), nil
	case res.StatusCode == http.StatusUnauthorized,
		res.StatusCode == http.StatusBadRequest && strings.Contains(string(body), "unknown or inactive trusted key"):
		return "", time.Time{}, fmt.Errorf("%w by status %d", errRefused, res.StatusCode)
	case res.StatusCode == http.StatusRequestTimeout, res.StatusCode == http.StatusTooManyRequests, res.StatusCode >= 500:
		return "", time.Time{}, fmt.Errorf("%w: token endpoint answered status %d", ErrUnreachable, res.StatusCode)
	default:
		return "", time.Time{}, fmt.Errorf("%w: token endpoint answered status %d", ErrCredentials, res.StatusCode)
	}
}

// transportError gives a fixed reason. net/http quotes bytes of a malformed
// answer in some errors, so the raw error is never formatted.
func transportError(err error) error {
	var op *net.OpError
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		return fmt.Errorf("%w: timed out (%w)", ErrUnreachable, context.DeadlineExceeded)
	case errors.Is(err, context.Canceled):
		return fmt.Errorf("%w: cancelled (%w)", ErrUnreachable, context.Canceled)
	case errors.As(err, &op):
		return fmt.Errorf("%w: connection failed: %s %v", ErrUnreachable, op.Op, op.Err)
	default:
		return fmt.Errorf("%w: no valid HTTP answer", ErrUnreachable)
	}
}

func (t *Tokens) sign(c Credentials, sub string) (string, error) {
	iat := t.now().Unix()
	enc := base64.RawURLEncoding
	header, _ := json.Marshal(map[string]string{"alg": "RS256", "typ": "JWT", "kid": c.KeyID})
	claims, _ := json.Marshal(map[string]any{
		"sub": sub, "caas_org_id": t.tenant, "aud": t.issuer, "iat": iat, "exp": iat + assertionLife,
	})
	signing := enc.EncodeToString(header) + "." + enc.EncodeToString(claims)
	sum := sha256.Sum256([]byte(signing))
	sig, err := rsa.SignPKCS1v15(rand.Reader, c.Key, crypto.SHA256, sum[:])
	if err != nil {
		return "", err
	}
	return signing + "." + enc.EncodeToString(sig), nil
}

// warnKeyEnd logs, at most once in 24 hours, that the key ends soon or has
// ended. It names the date and the days left, never the key. Callers hold t.mu.
func (t *Tokens) warnKeyEnd() {
	now := t.now()
	left := t.creds.ValidTo.Sub(now)
	if left >= warnBefore || (!t.lastWarn.IsZero() && now.Sub(t.lastWarn) < warnEvery) {
		return
	}
	// The file may have been replaced since it was read; do not warn about a
	// key that is already gone.
	if fresh, err := ReadCredentials(t.file); err == nil {
		t.creds = fresh
		if left = fresh.ValidTo.Sub(now); left >= warnBefore {
			return
		}
	}
	t.lastWarn = now
	end := t.creds.ValidTo.UTC().Format("2006-01-02")
	if left <= 0 {
		t.log.Error("cyoda signing key has ended; replace the credentials file", "ended", end)
		return
	}
	t.log.Warn("cyoda signing key ends soon; replace the credentials file", "days_left", int(left/(24*time.Hour)), "ends", end)
}
