// Package testkit holds fakes shared by the tests of several packages.
package testkit

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math/big"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"
)

// Credentials the fake provider expects from the dashboard.
const (
	ClientID     = "dashboard"
	ClientSecret = "s3cret/with+odd chars"
)

// Provider is a fake OpenID provider. It authenticates the client, checks the
// PKCE verifier, and honours each authorization code and refresh token once.
// Set the exported fields before a request; they are read under the same lock
// the handlers take.
type Provider struct {
	URL string

	// Claims go into every ID token. iss, aud, exp, iat and (for a code
	// exchange) nonce are filled in when absent, so a test overrides one by
	// setting it.
	Claims map[string]any
	// UserInfoClaims is what the userinfo endpoint answers; nil means the
	// subject of Claims plus the rest of Claims.
	UserInfoClaims map[string]any
	// UserInfoStatus, when not zero, is the status the userinfo endpoint answers.
	UserInfoStatus int

	OmitRefreshIDToken bool // refresh answers carry no ID token
	NoRefreshToken     bool // code exchange issues no refresh token
	NoRotation         bool // refresh answers carry no new refresh token; the old one stays valid
	NoEndSession       bool // discovery lists no end_session_endpoint
	NoUserInfo         bool // discovery lists no userinfo_endpoint
	ForeignSignature   bool // ID tokens are signed with a key the provider does not publish
	Down               bool // every endpoint answers 503
	UnknownKeyID       bool // ID tokens name a key id the provider does not publish
	JWKSHangUp         bool // the key endpoint drops the connection
	JWKSCutBody        bool // the key endpoint sends its header, part of the body, then drops the connection
	UserInfoCutBody    bool // the same for the userinfo endpoint
	// JWKSStatus, when not zero, is the status the key endpoint answers.
	JWKSStatus int
	// JWKSDelay and DiscoveryDelay hold the answer back before it is sent.
	JWKSDelay, DiscoveryDelay time.Duration
	DiscoveryCalls            int

	// TokenStatus, when not zero, makes the token endpoint answer that status
	// after recording the request. TokenError becomes the "error" member; the
	// body also carries a description no log may repeat.
	TokenStatus int
	TokenError  string

	// RedirectURI, when set, is the only redirect_uri the authorization and
	// token endpoints accept.
	RedirectURI string
	// AuthMethods is token_endpoint_auth_methods_supported; nil omits it.
	AuthMethods []string

	// Requests holds the form of every token request, without the client secret.
	Requests      []url.Values
	UserInfoCalls int

	mu      sync.Mutex
	srv     *httptest.Server
	key     *rsa.PrivateKey
	other   *rsa.PrivateKey
	codes   map[string]codeGrant
	refresh map[string]bool
	access  map[string]bool
}

type codeGrant struct{ nonce, challenge, redirectURI string }

const SigningKeyID = "k1"

// Generating RSA keys is the slow part of a test; they hold no state, so share them.
var (
	keysOnce               sync.Once
	sharedKey, sharedOther *rsa.PrivateKey
)

func NewProvider(t *testing.T) *Provider {
	t.Helper()
	keysOnce.Do(func() {
		var err1, err2 error
		sharedKey, err1 = rsa.GenerateKey(rand.Reader, 2048)
		sharedOther, err2 = rsa.GenerateKey(rand.Reader, 2048)
		if err1 != nil || err2 != nil {
			panic("testkit: key generation failed")
		}
	})
	key, other := sharedKey, sharedOther
	p := &Provider{
		Claims: map[string]any{"sub": "alice", "name": "Alice A", "role": "ops"},
		key:    key, other: other,
		AuthMethods: []string{"client_secret_basic"},
		codes:       map[string]codeGrant{}, refresh: map[string]bool{}, access: map[string]bool{},
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /.well-known/openid-configuration", p.discovery)
	mux.HandleFunc("GET /jwks", p.jwks)
	mux.HandleFunc("GET /authorize", p.authorize)
	mux.HandleFunc("POST /token", p.token)
	mux.HandleFunc("GET /userinfo", p.userinfo)
	p.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p.mu.Lock()
		down := p.Down
		p.mu.Unlock()
		if down {
			http.Error(w, "down", http.StatusServiceUnavailable)
			return
		}
		mux.ServeHTTP(w, r)
	}))
	p.URL = p.srv.URL
	t.Cleanup(p.srv.Close)
	return p
}

// Close stops the server; later requests meet a closed port.
func (p *Provider) Close() { p.srv.Close() }

// Code returns a one-time authorization code bound to nonce. It needs no PKCE verifier.
func (p *Provider) Code(nonce string) string {
	p.mu.Lock()
	defer p.mu.Unlock()
	c := random()
	p.codes[c] = codeGrant{nonce: nonce}
	return c
}

// NewRefreshToken registers a refresh token that is valid once.
func (p *Provider) NewRefreshToken() string {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.newRefresh()
}

// RefreshTokenValid reports whether the provider would still honour rt.
func (p *Provider) RefreshTokenValid(rt string) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.refresh[rt]
}

func (p *Provider) newRefresh() string {
	rt := "rt-" + random()
	p.refresh[rt] = true
	return rt
}

func random() string {
	b := make([]byte, 18)
	_, _ = rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func (p *Provider) discovery(w http.ResponseWriter, r *http.Request) {
	p.mu.Lock()
	p.DiscoveryCalls++
	delay := p.DiscoveryDelay
	p.mu.Unlock()
	time.Sleep(delay)
	p.mu.Lock()
	defer p.mu.Unlock()
	d := map[string]any{
		"issuer":                                p.URL,
		"authorization_endpoint":                p.URL + "/authorize",
		"token_endpoint":                        p.URL + "/token",
		"jwks_uri":                              p.URL + "/jwks",
		"response_types_supported":              []string{"code"},
		"subject_types_supported":               []string{"public"},
		"id_token_signing_alg_values_supported": []string{"RS256"},
		"code_challenge_methods_supported":      []string{"S256"},
	}
	if p.AuthMethods != nil {
		d["token_endpoint_auth_methods_supported"] = p.AuthMethods
	}
	if !p.NoUserInfo {
		d["userinfo_endpoint"] = p.URL + "/userinfo"
	}
	if !p.NoEndSession {
		d["end_session_endpoint"] = p.URL + "/logout"
	}
	writeJSON(w, 200, d)
}

func (p *Provider) jwks(w http.ResponseWriter, r *http.Request) {
	p.mu.Lock()
	hangUp, status, cut, delay := p.JWKSHangUp, p.JWKSStatus, p.JWKSCutBody, p.JWKSDelay
	p.mu.Unlock()
	time.Sleep(delay)
	if cut {
		cutBody(w)
		return
	}
	if hangUp {
		c, _, err := w.(http.Hijacker).Hijack()
		if err == nil {
			c.Close()
		}
		return
	}
	if status != 0 {
		w.WriteHeader(status)
		return
	}
	pub := p.key.PublicKey
	writeJSON(w, 200, map[string]any{"keys": []map[string]string{{
		"kty": "RSA", "use": "sig", "alg": "RS256", "kid": SigningKeyID,
		"n": base64.RawURLEncoding.EncodeToString(pub.N.Bytes()),
		"e": base64.RawURLEncoding.EncodeToString(big.NewInt(int64(pub.E)).Bytes()),
	}}})
}

// authorize behaves like a provider whose user is already signed in: it
// redirects straight back with a code and the state it was given.
func (p *Provider) authorize(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	bad := func(why string) { http.Error(w, "bad authorization request: "+why, http.StatusBadRequest) }
	p.mu.Lock()
	defer p.mu.Unlock()
	switch {
	case q.Get("client_id") != ClientID:
		bad("client_id")
	case q.Get("response_type") != "code":
		bad("response_type")
	case q.Get("code_challenge") == "" || q.Get("code_challenge_method") != "S256":
		bad("PKCE")
	case q.Get("state") == "" || q.Get("nonce") == "":
		bad("state or nonce")
	case !hasWord(q.Get("scope"), "openid"):
		bad("scope")
	case q.Get("redirect_uri") == "" || (p.RedirectURI != "" && q.Get("redirect_uri") != p.RedirectURI):
		bad("redirect_uri")
	default:
		code := random()
		p.codes[code] = codeGrant{nonce: q.Get("nonce"), challenge: q.Get("code_challenge"), redirectURI: q.Get("redirect_uri")}
		back, err := url.Parse(q.Get("redirect_uri"))
		if err != nil {
			bad("redirect_uri")
			return
		}
		v := back.Query()
		v.Set("code", code)
		v.Set("state", q.Get("state"))
		back.RawQuery = v.Encode()
		http.Redirect(w, r, back.String(), http.StatusFound)
	}
}

func hasWord(list, w string) bool {
	for _, s := range strings.Fields(list) {
		if s == w {
			return true
		}
	}
	return false
}

func (p *Provider) clientAuthenticated(r *http.Request) bool {
	var id, secret string
	method := "client_secret_post"
	if u, s, ok := r.BasicAuth(); ok {
		method = "client_secret_basic"
		id, _ = url.QueryUnescape(u)
		secret, _ = url.QueryUnescape(s)
	} else {
		id, secret = r.PostForm.Get("client_id"), r.PostForm.Get("client_secret")
	}
	allowed := false
	for _, m := range p.AuthMethods {
		allowed = allowed || m == method
	}
	if p.AuthMethods == nil {
		allowed = method == "client_secret_basic"
	}
	return allowed &&
		subtle.ConstantTimeCompare([]byte(id), []byte(ClientID)) == 1 &&
		subtle.ConstantTimeCompare([]byte(secret), []byte(ClientSecret)) == 1
}

func (p *Provider) token(w http.ResponseWriter, r *http.Request) {
	_ = r.ParseForm()
	p.mu.Lock()
	defer p.mu.Unlock()
	rec := url.Values{}
	for k, v := range r.PostForm {
		if k != "client_secret" {
			rec[k] = append([]string(nil), v...)
		}
	}
	p.Requests = append(p.Requests, rec)
	fail := func(status int, code string) {
		writeJSON(w, status, map[string]string{"error": code, "error_description": "provider-detail-that-must-not-be-logged"})
	}
	if p.TokenStatus != 0 {
		if p.TokenError == "" {
			http.Error(w, "provider-detail-that-must-not-be-logged", p.TokenStatus)
			return
		}
		fail(p.TokenStatus, p.TokenError)
		return
	}
	if !p.clientAuthenticated(r) {
		w.Header().Set("WWW-Authenticate", `Basic realm="token"`)
		fail(http.StatusUnauthorized, "invalid_client")
		return
	}
	resp := map[string]any{"token_type": "Bearer", "expires_in": 300}
	at := "at-" + random()
	p.access[at] = true
	resp["access_token"] = at
	switch r.PostForm.Get("grant_type") {
	case "authorization_code":
		g, ok := p.codes[r.PostForm.Get("code")]
		delete(p.codes, r.PostForm.Get("code")) // one use, successful or not
		if !ok {
			fail(400, "invalid_grant")
			return
		}
		if g.challenge != "" {
			sum := sha256.Sum256([]byte(r.PostForm.Get("code_verifier")))
			if base64.RawURLEncoding.EncodeToString(sum[:]) != g.challenge {
				fail(400, "invalid_grant")
				return
			}
		}
		if g.redirectURI != "" && r.PostForm.Get("redirect_uri") != g.redirectURI {
			fail(400, "invalid_grant")
			return
		}
		resp["id_token"] = p.idToken(g.nonce)
		if !p.NoRefreshToken {
			resp["refresh_token"] = p.newRefresh()
		}
	case "refresh_token":
		rt := r.PostForm.Get("refresh_token")
		if !p.refresh[rt] {
			fail(400, "invalid_grant")
			return
		}
		if !p.NoRotation {
			delete(p.refresh, rt)
			resp["refresh_token"] = p.newRefresh()
		}
		if !p.OmitRefreshIDToken {
			resp["id_token"] = p.idToken("")
		}
	default:
		fail(400, "unsupported_grant_type")
		return
	}
	writeJSON(w, 200, resp)
}

func (p *Provider) userinfo(w http.ResponseWriter, r *http.Request) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.UserInfoCalls++
	if p.UserInfoCutBody {
		cutBody(w)
		return
	}
	if p.UserInfoStatus != 0 {
		w.WriteHeader(p.UserInfoStatus)
		return
	}
	if !p.access[strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")] {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	c := p.UserInfoClaims
	if c == nil {
		c = map[string]any{}
		for k, v := range p.Claims {
			c[k] = v
		}
	}
	writeJSON(w, 200, c)
}

func (p *Provider) idToken(nonce string) string {
	now := time.Now()
	c := map[string]any{"iss": p.URL, "aud": ClientID, "iat": now.Unix(), "exp": now.Add(5 * time.Minute).Unix()}
	if nonce != "" {
		c["nonce"] = nonce
	}
	for k, v := range p.Claims {
		c[k] = v
	}
	key := p.key
	if p.ForeignSignature {
		key = p.other
	}
	enc := base64.RawURLEncoding
	kid := SigningKeyID
	if p.UnknownKeyID {
		kid = "rotated"
	}
	h, _ := json.Marshal(map[string]string{"alg": "RS256", "typ": "JWT", "kid": kid})
	b, _ := json.Marshal(c)
	signing := enc.EncodeToString(h) + "." + enc.EncodeToString(b)
	sum := sha256.Sum256([]byte(signing))
	sig, err := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, sum[:])
	if err != nil {
		panic(fmt.Sprint("testkit: signing failed: ", err))
	}
	return signing + "." + enc.EncodeToString(sig)
}

// cutBody promises a longer body than it sends, then drops the connection.
func cutBody(w http.ResponseWriter) {
	c, buf, err := w.(http.Hijacker).Hijack()
	if err != nil {
		return
	}
	_, _ = buf.WriteString("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 4000\r\n\r\n{\"keys\":[")
	_ = buf.Flush()
	c.Close()
}
