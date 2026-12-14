package testkit

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// What the fake cyoda-go expects of the dashboard.
const (
	CyodaTenant       = "acme"
	CyodaIssuer       = "cyoda"
	CyodaClientID     = "dashboard-obo"
	CyodaClientSecret = "c1ient/secret+with%odd chars"
)

// ExchangeRequest is one request to the token endpoint, as it arrived.
type ExchangeRequest struct {
	Method, Path, ContentType string
	Form                      url.Values // includes subject_token: tests only
	ClientID, ClientSecret    string     // decoded from the Basic header
}

// Call is one request to a data endpoint, as it arrived.
type Call struct {
	Method  string
	Path    string // escaped, as sent
	Query   string
	Header  http.Header
	Body    []byte
	Subject string // the person the bearer token was issued for
	Refused bool   // answered 401 without the handler: the token is missing or unknown
}

// Cyoda is a fake cyoda-go. It verifies assertions as cyoda-go does, issues
// tokens, and lets a test serve paths under /api/ with a handler. All state is
// guarded, so it is safe under -race.
type Cyoda struct {
	URL             string
	Exchanges       atomic.Int64 // token requests received, failed ones included
	CredentialsFile string       // the file the dashboard reads; RotateKey replaces it

	mu       sync.Mutex
	srv      *httptest.Server
	key      *rsa.PrivateKey
	keyID    string
	keyN     int
	tokens   map[string]string // issued, unrevoked token -> person
	failures []failure
	requests []ExchangeRequest
	calls    []Call
	handler  http.Handler
	issued   int
}

type failure struct {
	status int
	body   string
}

// Generating an RSA key is the slow part of a test; the first key holds no state, so share it.
var (
	cyodaKeyOnce sync.Once
	cyodaKey     *rsa.PrivateKey
)

func NewCyoda(t *testing.T) *Cyoda {
	t.Helper()
	cyodaKeyOnce.Do(func() {
		var err error
		if cyodaKey, err = rsa.GenerateKey(rand.Reader, 2048); err != nil {
			panic("testkit: key generation failed")
		}
	})
	c := &Cyoda{key: cyodaKey, keyID: "key-1", keyN: 1, tokens: map[string]string{}}
	c.CredentialsFile = filepath.Join(t.TempDir(), "cyoda-credentials.json")
	c.srv = httptest.NewServer(http.HandlerFunc(c.serve))
	t.Cleanup(c.srv.Close)
	c.URL = c.srv.URL
	c.WriteCredentials(time.Now().AddDate(1, 0, 0))
	return c
}

// Close stops the server; later requests meet a closed port.
func (c *Cyoda) Close() { c.srv.Close() }

// WriteCredentials replaces the credentials file with the current key and the
// given end of validity, atomically as an operator would.
func (c *Cyoda) WriteCredentials(validTo time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.writeLocked(validTo)
}

func (c *Cyoda) writeLocked(validTo time.Time) {
	der, err := x509.MarshalPKCS8PrivateKey(c.key)
	if err != nil {
		panic(err)
	}
	creds, _ := json.Marshal(map[string]string{
		"clientId": CyodaClientID, "clientSecret": CyodaClientSecret, "keyId": c.keyID,
		"privateKey": string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der})),
		"validTo":    validTo.UTC().Format(time.RFC3339),
	})
	tmp := c.CredentialsFile + ".tmp"
	if err := os.WriteFile(tmp, creds, 0o600); err != nil {
		panic(err)
	}
	if err := os.Rename(tmp, c.CredentialsFile); err != nil {
		panic(err)
	}
}

// RotateKey makes cyoda-go trust a new key only and writes it to the credentials
// file. An assertion signed with the old key is refused from now on.
func (c *Cyoda) RotateKey() {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		panic(err)
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.keyN++
	c.key, c.keyID = key, fmt.Sprintf("key-%d", c.keyN)
	c.writeLocked(time.Now().AddDate(1, 0, 0))
}

// RevokeTokens makes every token issued so far unknown, so a data call with one answers 401.
func (c *Cyoda) RevokeTokens() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.tokens = map[string]string{}
}

// FailExchange makes the next token request answer status with body, once.
// Calls queue up: two calls fail two requests.
func (c *Cyoda) FailExchange(status int, body string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.failures = append(c.failures, failure{status, body})
}

// Handle serves every path under /api/ other than the token endpoint, after the
// bearer token has been checked against the tokens this fake issued.
func (c *Cyoda) Handle(h http.Handler) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.handler = h
}

// Calls returns the data requests received so far, refused ones included.
func (c *Cyoda) Calls() []Call {
	c.mu.Lock()
	defer c.mu.Unlock()
	return slices.Clone(c.calls)
}

// ExchangeRequests returns the token requests received so far.
func (c *Cyoda) ExchangeRequests() []ExchangeRequest {
	c.mu.Lock()
	defer c.mu.Unlock()
	return slices.Clone(c.requests)
}

func (c *Cyoda) serve(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/api/tenants/"+CyodaTenant+"/oauth/token" {
		c.exchange(w, r)
		return
	}
	if !strings.HasPrefix(r.URL.Path, "/api/") {
		http.NotFound(w, r)
		return
	}
	c.data(w, r)
}

func (c *Cyoda) data(w http.ResponseWriter, r *http.Request) {
	token, bearer := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	c.mu.Lock()
	sub, known := c.tokens[token]
	h := c.handler
	c.mu.Unlock()
	if known = known && bearer; !known {
		sub = ""
	}
	body, _ := io.ReadAll(r.Body)
	r.Body = io.NopCloser(strings.NewReader(string(body)))
	c.mu.Lock()
	c.calls = append(c.calls, Call{
		Method: r.Method, Path: r.URL.EscapedPath(), Query: r.URL.RawQuery,
		Header: r.Header.Clone(), Body: body, Subject: sub, Refused: !known,
	})
	c.mu.Unlock()
	if !known {
		http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
		return
	}
	if h == nil {
		http.NotFound(w, r)
		return
	}
	h.ServeHTTP(w, r)
}

func (c *Cyoda) exchange(w http.ResponseWriter, r *http.Request) {
	c.Exchanges.Add(1)
	_ = r.ParseForm()
	req := ExchangeRequest{Method: r.Method, Path: r.URL.Path, ContentType: r.Header.Get("Content-Type"), Form: r.PostForm}
	id, secret, hasBasic := r.BasicAuth()
	if hasBasic {
		req.ClientID, _ = url.QueryUnescape(id)
		req.ClientSecret, _ = url.QueryUnescape(secret)
	}

	c.mu.Lock()
	defer c.mu.Unlock()
	c.requests = append(c.requests, req)
	if len(c.failures) > 0 {
		f := c.failures[0]
		c.failures = c.failures[1:]
		answer(w, f.status, f.body)
		return
	}
	if r.Method != http.MethodPost || !hasBasic || req.ClientID != CyodaClientID || req.ClientSecret != CyodaClientSecret {
		answer(w, 401, `{"error":"invalid_client"}`)
		return
	}
	if len(req.Form) != 3 ||
		req.Form.Get("grant_type") != "urn:ietf:params:oauth:grant-type:token-exchange" ||
		req.Form.Get("subject_token_type") != "urn:ietf:params:oauth:token-type:jwt" {
		answer(w, 400, `{"error":"invalid_request"}`)
		return
	}
	sub, status, body := c.verify(req.Form.Get("subject_token"))
	if status != 0 {
		answer(w, status, body)
		return
	}
	c.issued++
	raw := make([]byte, 12)
	_, _ = rand.Read(raw)
	token := fmt.Sprintf("cyoda-token-%d-%s", c.issued, hex.EncodeToString(raw))
	c.tokens[token] = sub
	b, _ := json.Marshal(map[string]any{
		"access_token": token, "token_type": "Bearer", "expires_in": 300,
		"issued_token_type": "urn:ietf:params:oauth:token-type:jwt",
	})
	answer(w, 200, string(b))
}

// verify checks an assertion as cyoda-go does. Callers hold c.mu.
func (c *Cyoda) verify(jwt string) (sub string, status int, body string) {
	bad := func(why string) (string, int, string) {
		return "", 400, `{"error":"invalid_grant","error_description":"` + why + `"}`
	}
	parts := strings.Split(jwt, ".")
	if len(parts) != 3 {
		return bad("malformed assertion")
	}
	dec := base64.RawURLEncoding
	hb, err1 := dec.DecodeString(parts[0])
	cb, err2 := dec.DecodeString(parts[1])
	sig, err3 := dec.DecodeString(parts[2])
	if err1 != nil || err2 != nil || err3 != nil {
		return bad("malformed assertion")
	}
	var h struct{ Alg, Kid string }
	if json.Unmarshal(hb, &h) != nil || h.Alg != "RS256" {
		return bad("unsupported algorithm")
	}
	if h.Kid != c.keyID {
		return bad("unknown or inactive trusted key")
	}
	sum := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if rsa.VerifyPKCS1v15(&c.key.PublicKey, crypto.SHA256, sum[:], sig) != nil {
		return bad("bad signature")
	}
	var cl struct {
		Sub string `json:"sub"`
		Org string `json:"caas_org_id"`
		Aud any    `json:"aud"`
		Iat int64  `json:"iat"`
		Exp int64  `json:"exp"`
	}
	if json.Unmarshal(cb, &cl) != nil || cl.Sub == "" || len(cl.Sub) > 255 {
		return bad("bad sub")
	}
	if cl.Org != CyodaTenant {
		return "", 403, `{"error":"access_denied"}`
	}
	audOK := cl.Aud == CyodaIssuer
	if list, ok := cl.Aud.([]any); ok {
		audOK = slices.Contains(list, any(CyodaIssuer))
	}
	if !audOK {
		return bad("bad audience")
	}
	if cl.Iat == 0 || cl.Exp-cl.Iat <= 0 || cl.Exp-cl.Iat > 300 {
		return bad("bad lifetime")
	}
	return cl.Sub, 0, ""
}

func answer(w http.ResponseWriter, status int, body string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = io.WriteString(w, body)
}
