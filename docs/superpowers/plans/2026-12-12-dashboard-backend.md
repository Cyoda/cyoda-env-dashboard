# Dashboard Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the dashboard a Go backend that signs people in through any OIDC provider, decides who may enter, and calls cyoda-go 0.9.x on their behalf.

**Architecture:** One Go process serves the web build, `/auth/*` and an allow-listed `/api/*` proxy from one origin. Sessions live in Postgres; cyoda tokens are held in memory only. The browser holds one opaque cookie. Compose runs it locally against a stack that is already running, or against a self-contained one used as the test fixture.

**Tech Stack:** Go 1.26, `coreos/go-oidc/v3`, `golang.org/x/oauth2`, `jackc/pgx/v5`, `net/http`, `log/slog`; React 18, Vite 6, antd 5, Vitest, Playwright; Docker Compose.

**Spec:** `docs/superpowers/specs/2026-12-12-dashboard-backend-design.md`

## Global Constraints

- cyoda-go 0.9.0 and later, in `jwt` mode, tested against 0.9.1 (`ghcr.io/cyoda/cyoda:0.9.1@sha256:b17b52d4d72356ceaa96f30bb24fd2cca5a84d15c534d7bbd169b708f8b14023`).
- No code, setting or image content is specific to one OIDC provider. Provider-specific code exists only under `deploy/local/demo/` and `e2e/`.
- A cyoda token, provider token, client secret or signing key never reaches the browser or a log.
- Missing or malformed configuration stops start-up with a message naming the setting, never its value.
- Secrets are read from files whose paths are settings, never from plain environment variables.
- The dashboard creates nothing at the provider or in cyoda, and never falls back to another identity.
- Recheck 5 minutes; idle 30 minutes; total 8 hours; request body 10 MiB; request 60 seconds; stop within 10 seconds of SIGTERM.
- Local address `http://localhost:5180`; `pnpm dev` stays on 5173.
- The web build takes no per-environment settings.
- Image: distroless, non-root. Base images are pinned by digest.
- Never test, lint or change `packages/cobi-react` and `packages/cyoda-sass-react`. Run targeted Vitest files, not the full `pnpm test:run`.
- Screenshots and browser output go to `.playwright-mcp/`.
- No private application project is named in any file, comment, test or commit message of this repository.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Nothing is pushed unless Paul asks.

## Review Focus

1. **A person closes the tab or navigates while the recheck is running.** The provider has already rotated the refresh token, so the new one must still be saved; otherwise the next request signs them out. (Task 3)
2. **Two tabs start signing in at the same time.** Both must finish; the second must not break the first. (Task 4)
3. **Entity model names containing a space, `%`, `/`, `..` or non-ASCII letters.** They reach cyoda-go exactly as meant or are refused with 404; they never turn into a different route. (Task 6)
4. **A browser that used the old dashboard.** Its stored tokens are deleted, and a remembered "Technical" view, which no longer has a switch, must not strand the person on screens that cannot work. (Task 8)
5. **The session key or database is replaced while people are signed in.** They are asked to sign in again; they do not see a server error. (Task 3)

## Decisions made here

- **One credentials file for cyoda**, so a rotation is one atomic replacement: `{"clientId","clientSecret","keyId","privateKey","validTo"}`, with `privateKey` as PEM text (PKCS#1 or PKCS#8) and `validTo` in RFC 3339.
- **`{id}` in the allow-list must be a UUID and `{version}` digits.** Otherwise `GET /entity/{id}` would also admit `/entity/stats`.
- **No ID token hint at sign-out.** It would put a provider token in a browser address. The end-session URL carries `client_id` and `post_logout_redirect_uri=<public URL>/login`.
- **Only `invalid_client`, 408, 429, 5xx and network errors count as "provider cannot be reached" on recheck.** Every other error answer is a refusal. `invalid_client` is the dashboard's own misconfiguration, so it is logged as an error and does not sign everyone out at once.
- **Local session databases live in memory (`tmpfs`)**, one Compose project per target, so a session from one environment can never be presented to another.
- **The frontend's cyoda-go flag is fixed in `vite.config.ts`**, not hard-coded in `HelperFeatureFlags`. Tests of the Java-platform screens keep working until those screens are removed (spec section 15, step 4).

## File Structure

```
apps/backend/
  go.mod, Dockerfile
  cmd/dashboard/main.go          start, migrate, serve, stop; `healthcheck` subcommand
  internal/config/config.go      settings and secret files -> Config
  internal/signin/access.go      does this claim admit the person
  internal/signin/provider.go    OIDC: begin, finish, recheck, end session
  internal/session/store.go      Postgres sessions, limits, recheck under a row lock
  internal/session/seal.go       encryption of refresh tokens and sign-in attempts
  internal/cyoda/credentials.go  credentials file, signed assertion
  internal/cyoda/tokens.go       on-behalf-of token per person
  internal/cyoda/routes.go       allow-list
  internal/cyoda/proxy.go        forwarding to cyoda-go
  internal/web/server.go         routing, request id, headers, panics
  internal/web/auth.go           /auth/*
  internal/web/guard.go          session guard, same-origin check
  internal/web/static.go         web build
  internal/web/events.go         audit log lines
  internal/testkit/              fake provider, fake cyoda, test Postgres
deploy/local/
  compose.yaml                   dashboard and its Postgres
  targets/{demo,example}.env     network, container, addresses; all others are git-ignored
  demo/                          self-contained stack and its set-up
  secrets/                       git-ignored
scripts/dashboard.sh             up | down | logs
docs/connecting-an-environment.md
e2e/dashboard/                   browser test, one helper per provider
apps/saas-app/src/auth/          session.ts, useSession.ts, startup.ts
```

---

### Task 1: Configuration, web pages and health

**Files:**
- Create: `apps/backend/go.mod` (module `github.com/Cyoda/cyoda-env-dashboard/apps/backend`, `go 1.26.1`), `internal/config/config.go`, `internal/web/server.go`, `internal/web/static.go`
- Test: `internal/config/config_test.go`, `internal/web/static_test.go`, `internal/web/health_test.go`

**Interfaces:**
- Produces:

```go
package config
type Config struct {
	Port, EnvironmentName, WebDir string
	PublicURL *url.URL // scheme and host only
	Cyoda   struct{ URL *url.URL; Tenant, Issuer, CredentialsFile string }
	OIDC    struct{ Issuer, ClientID, ClientSecret, DisplayName string; Scopes []string }
	Access  struct{ Claim, Value string }
	Session struct{ Key [32]byte; DatabaseURL string; Idle, Max, Recheck time.Duration }
}
func Load(getenv func(string) string) (*Config, error)
func (c *Config) SecureCookies() bool // PublicURL is https

package web
type Deps struct { // later tasks add fields
	Config *config.Config
	Log    *slog.Logger
	Ready  func(context.Context) error
}
func New(d Deps) http.Handler
func problem(w http.ResponseWriter, r *http.Request, status int, code, detail string)
```

`problem` writes `application/problem+json`: `{"status","title","detail","code","requestId"}`. The frontend already shows `detail`.

Settings beyond the spec's table: `DASHBOARD_WEB_DIR` (default `/web`), `DASHBOARD_OIDC_CLIENT_SECRET_FILE`, `DASHBOARD_SESSION_KEY_FILE` (32 bytes, base64), `DASHBOARD_DATABASE_URL_FILE`, `DASHBOARD_CYODA_CREDENTIALS_FILE`. Defaults: `PORT` 8080, `DASHBOARD_CYODA_ISSUER` `cyoda`, `DASHBOARD_OIDC_SCOPES` `openid profile email offline_access`, `DASHBOARD_OIDC_DISPLAY_NAME` `SSO`, durations from Global Constraints. Everything else is required.

- [ ] **Step 1: Write the failing configuration tests**

```go
func TestLoadComplete(t *testing.T)        // full valid env: fields, defaults 30m/8h/5m, trailing newline in secret files trimmed
func TestLoadNamesEverySettingAtOnce(t *testing.T) {
	_, err := Load(func(string) string { return "" })
	for _, name := range []string{"DASHBOARD_PUBLIC_URL", "DASHBOARD_ACCESS_CLAIM", "DASHBOARD_ACCESS_VALUE",
		"DASHBOARD_OIDC_CLIENT_SECRET_FILE", "DASHBOARD_CYODA_CREDENTIALS_FILE"} {
		if !strings.Contains(err.Error(), name) { t.Errorf("error does not name %s", name) }
	}
}
func TestLoadRejects(t *testing.T) // table; each names its setting and the error never contains the bad value:
	// DASHBOARD_PUBLIC_URL: "http://dash.example.com" (http needs localhost), "https://h/path", "nonsense-value"
	// DASHBOARD_CYODA_URL: "http://cyoda:8080/api"   (a path is refused: the backend adds /api)
	// DASHBOARD_ACCESS_CLAIM: "roles"                (a JSON Pointer starts with "/")
	// DASHBOARD_SESSION_KEY_FILE: file with 16 bytes
	// DASHBOARD_ACCESS_RECHECK: "0s", "abc"
	// DASHBOARD_OIDC_SCOPES: without "openid"
```

- [ ] **Step 2: Write the failing web tests**

```go
func TestStaticFiles(t *testing.T) // web dir with index.html and assets/app-abc.js
	// GET /                     200 index.html, Cache-Control: no-cache
	// GET /workflows            200 index.html, Cache-Control: no-cache
	// GET /assets/app-abc.js    200, Cache-Control: public, max-age=31536000, immutable
	// GET /assets/gone-xyz.js   404, never index.html   (an open tab after a new deployment)
	// GET /../config            no file outside the web dir
	// POST /workflows           405
func TestHealth(t *testing.T)
	// /health/live 200 always; /health/ready 200 when Ready returns nil, 503 when it errors; body carries no error text
func TestEveryResponseHeaders(t *testing.T)
	// X-Request-Id set, X-Content-Type-Options: nosniff, Referrer-Policy: same-origin,
	// Content-Security-Policy: frame-ancestors 'none'
```

- [ ] **Step 3: Run them**

Run: `cd apps/backend && go test ./...`
Expected: FAIL, `undefined: Load`, `undefined: New`

- [ ] **Step 4: Implement `Load`, `New`, `problem` and the static handler**

`Load` collects every problem with `errors.Join`. A credentials file is only checked for existence here; Task 5 parses it. `New` uses `http.ServeMux`, with a request-id and header middleware around it.

- [ ] **Step 5: Run `go vet ./... && go test ./...`**

Expected: PASS

- [ ] **Step 6: Commit** `feat(backend): configuration, web pages and health checks`

---

### Task 2: Sign-in with any OIDC provider

**Files:**
- Create: `internal/signin/access.go`, `internal/signin/provider.go`, `internal/testkit/provider.go`
- Test: `internal/signin/access_test.go`, `internal/signin/provider_test.go`

**Interfaces:**
- Consumes: `config.Config`
- Produces:

```go
package signin
var ErrNotAuthorized, ErrRefused, ErrUnavailable error
func Admits(claims map[string]any, pointer, value string) bool
type Provider struct{ /* … */ }
func New(c *config.Config, log *slog.Logger) *Provider // no network call
type Attempt struct{ State, Nonce, Verifier, ReturnTo string; Expires time.Time }
func (p *Provider) Begin(ctx context.Context, returnTo string) (authURL string, a Attempt, err error)
type Person struct{ Sub, DisplayName, RefreshToken string }
func (p *Provider) Finish(ctx context.Context, a Attempt, code string) (Person, error)
func (p *Provider) Recheck(ctx context.Context, sub, refreshToken string) (newRefreshToken string, err error) // also set with ErrUnavailable once the refresh itself succeeded
func (p *Provider) EndSessionURL(ctx context.Context) string // "" if the provider has none

package testkit
func NewProvider(t *testing.T) *Provider // httptest server; fields: URL, Claims map[string]any, OmitRefreshIDToken,
                                         // TokenStatus int, TokenError string, Requests []url.Values
func (p *Provider) Code(nonce string) string // a one-time authorization code
```

- [ ] **Step 1: Write the failing access test**

```go
func TestAdmits(t *testing.T) {
	cases := []struct{ name, claims, pointer, value string; want bool }{
		{"string", `{"role":"ops"}`, "/role", "ops", true},
		{"array", `{"groups":["dev","ops"]}`, "/groups", "ops", true},
		{"object key", `{"urn:x:roles":{"ops":{"1":"org"}}}`, "/urn:x:roles", "ops", true},
		{"nested", `{"realm_access":{"roles":["ops"]}}`, "/realm_access/roles", "ops", true},
		{"escaped slash", `{"https://x/roles":["ops"]}`, "/https:~1~1x~1roles", "ops", true},
		{"part of a string", `{"role":"devops"}`, "/role", "ops", false},
		{"other case", `{"role":"OPS"}`, "/role", "ops", false},
		{"absent", `{}`, "/role", "ops", false},
		{"null", `{"role":null}`, "/role", "ops", false},
		{"number", `{"role":1}`, "/role", "1", false},
		{"true", `{"ops":true}`, "/ops", "true", false},
		{"empty value", `{"role":""}`, "/role", "", false},
		{"empty pointer", `{"ops":1}`, "", "ops", false},
	}
	// …
}
```

- [ ] **Step 2: Write the failing provider tests**

```go
func TestBegin(t *testing.T)   // URL has code_challenge_method=S256, state, nonce, redirect_uri=<public>/auth/callback; two calls share no value
func TestFinish(t *testing.T)  // table: good -> Person; wrong nonce, wrong audience, wrong issuer, expired, foreign signature -> ErrRefused;
                               // claim missing -> ErrNotAuthorized; token endpoint 500 -> ErrUnavailable; attempt past Expires -> ErrRefused
func TestDisplayName(t *testing.T) // name, else preferred_username, else email, else sub
func TestRecheck(t *testing.T)
	// new ID token with the claim         -> nil, rotated refresh token returned
	// answer without a new refresh token  -> nil, the old one returned
	// new ID token without the claim      -> ErrNotAuthorized, userinfo NOT consulted
	// no ID token, claim in userinfo      -> nil
	// no ID token, userinfo without claim -> ErrNotAuthorized
	// ID token or userinfo for another sub-> ErrRefused
	// empty refresh token                 -> ErrRefused, no request made
	// invalid_grant                       -> ErrRefused
	// invalid_client, 429, 503, closed port -> ErrUnavailable
func TestRecheckSendsNoScopeAndAsksOnce(t *testing.T) {
	// … after one Recheck answered with invalid_grant:
	// len(p.Requests) == 1 and !p.Requests[0].Has("scope")
}
func TestProviderDownAtStart(t *testing.T) // New works; Begin -> ErrUnavailable; provider starts -> Begin works without a restart
```

- [ ] **Step 3: Run `go test ./internal/signin/`**

Expected: FAIL, `undefined: Admits`

- [ ] **Step 4: Implement**

Three things the signatures do not show:
- Discover lazily and cache only success, with a background context holding a 10-second client. go-oidc keeps that context for later key fetches, so a request context would break them.
- Fix `oauth2.Endpoint.AuthStyle` from `token_endpoint_auth_methods_supported` (Basic unless only `client_secret_post` is listed; absent means Basic). The library's detection retries a failed request and would present a one-time token twice.
- Parse claims with `json.Decoder` into `map[string]any`; `Admits` accepts only string, `[]any` of strings and `map[string]any`.

- [ ] **Step 5: Run `go test ./internal/signin/`** — Expected: PASS

- [ ] **Step 6: Commit** `feat(backend): sign-in and access check for any OIDC provider`

---

### Task 3: Sessions

**Files:**
- Create: `internal/session/store.go`, `internal/session/seal.go`, `internal/testkit/postgres.go`
- Test: `internal/session/store_test.go`, `internal/session/seal_test.go`

**Interfaces:**
- Produces:

```go
package session
var ErrNotFound, ErrEnded, ErrUnknown error
type Limits struct{ Idle, Max, Recheck time.Duration }
type Session struct{ Sub, DisplayName string }
type Verdict int
const ( Allowed Verdict = iota; Refused; Unknown )
type Check func(ctx context.Context, sub, refreshToken string) (v Verdict, newRefreshToken string) // "" keeps the stored one
func Open(ctx context.Context, databaseURL string, key [32]byte, l Limits, now func() time.Time) (*Store, error)
func (s *Store) Create(ctx context.Context, sub, displayName, refreshToken string) (cookie string, err error)
func (s *Store) Current(ctx context.Context, cookie string, check Check) (*Session, error)
func (s *Store) Delete(ctx context.Context, cookie string) (sub string, err error)
func (s *Store) Ping(ctx context.Context) error
func (s *Store) Close()
func Seal(key [32]byte, purpose string, plain []byte) (string, error)   // AES-256-GCM, purpose authenticated
func Unseal(key [32]byte, purpose, sealed string) ([]byte, error)

package testkit
func Postgres(t *testing.T) string // URL of an empty database
```

Table `dashboard_session`: `id_hash bytea primary key`, `sub`, `display_name`, `refresh_token` (sealed), `created_at`, `last_seen_at`, `checked_at`, `recheck_at`, all `not null`.

`testkit.Postgres` uses `DASHBOARD_TEST_DATABASE_URL` if set, else starts one `postgres:17.12-alpine` container per test run. Without Docker it fails the test; it never skips.

`Current` in order: row missing, idle or over the maximum → `ErrNotFound`. Refresh token that the key cannot open → row deleted, `ErrNotFound`. Not due and checked within `2×Recheck` → return. Otherwise lock the row with `SELECT … FOR UPDATE`, look again, then call `check`:

| Verdict | Row | Answer |
| --- | --- | --- |
| `Allowed` | `checked_at=now`, `recheck_at=now+Recheck`, new refresh token | session |
| `Refused` | deleted | `ErrEnded` |
| `Unknown` | `recheck_at=now+min(15s, Recheck)`, new refresh token if one is returned | session while `now < checked_at+2×Recheck`, then `ErrUnknown` |

While `recheck_at` is ahead but `checked_at+2×Recheck` has passed, answer `ErrUnknown` without calling `check`, so an outage does not make every request wait for the provider.

- [ ] **Step 1: Write the failing tests** (a fixed, movable clock)

```go
func TestCookieIsNotInTheDatabase(t *testing.T)   // 32 random bytes base64url; no column contains the cookie or the plain refresh token
func TestIdleAndMaximum(t *testing.T)             // 29m idle ok, 31m ErrNotFound; used every 20m: ok at 7h50m, ErrNotFound at 8h01m
func TestRecheckTable(t *testing.T)               // the table above, at 4m59s (no call), 5m, 9m59s Unknown -> session, 10m Unknown -> ErrUnknown, then Allowed -> session
func TestOutageAsksTheProviderOncePer15Seconds(t *testing.T)
func TestHangingProviderBlocksNobodyElse(t *testing.T) // 12 due sessions, check hangs: a session that is not due and Ping answer within 1s; due sessions inside the grace interval get their session
func TestTwoInstancesRefreshOnce(t *testing.T) {
	// two Stores on one database, 20 concurrent Current calls on one due session, check sleeps 100ms
	// want: check called exactly once, 20 sessions returned, stored refresh token is the rotated one
}
func TestCancelledRequestStillSavesTheRotatedToken(t *testing.T) {
	// cancel ctx inside check, check returns Allowed, "rotated"; the same with Unknown, "rotated"
	// want: the next due Current passes "rotated" to check
}
func TestLogoutDuringARecheckStaysLoggedOut(t *testing.T) // Delete starts while check runs; afterwards Current -> ErrNotFound
func TestChangedKeyMeansSignInAgain(t *testing.T)         // reopen with another key: the first Current, due or not -> ErrNotFound, and the row is gone
func TestOpenTwiceAtOnce(t *testing.T)                    // 5 concurrent Opens on an empty database all succeed
func TestExpiredRowsGoAtSignIn(t *testing.T)
func TestSealRejects(t *testing.T)                        // changed byte, other key, other purpose
```

- [ ] **Step 2: Run `go test ./internal/session/`** — Expected: FAIL, `undefined: Open`

- [ ] **Step 3: Implement**

- Pool of 5 connections. Inside one process, a mutex per session comes before the row lock, so waiting requests do not use up the pool.
- At most 3 rechecks run at once per instance, with the slot taken before a connection, so that a hanging provider cannot block sign-in, sign-out, readiness and everybody else. A due session that gets no slot within one second is answered as for `Unknown`, with nothing written.
- The recheck runs on `context.WithoutCancel(ctx)` with a 15-second limit, and its transaction commits on that context.
- Only `Create` inserts. Every other statement is an `UPDATE` or `DELETE`.
- `last_seen_at` is written at most once a minute.
- Tables are created under `pg_advisory_xact_lock`.

- [ ] **Step 4: Run `go test -race ./internal/session/`** — Expected: PASS

- [ ] **Step 5: Commit** `feat(backend): sessions in Postgres with access rechecks`

---

### Task 4: Sign-in routes, session guard and cross-site protection

**Files:**
- Create: `internal/web/auth.go`, `internal/web/guard.go`, `internal/web/events.go`
- Modify: `internal/web/server.go` (`Deps` gains `Provider *signin.Provider`, `Sessions *session.Store`)
- Test: `internal/web/auth_test.go`, `internal/web/guard_test.go`

**Interfaces:**
- Consumes: Tasks 1–3
- Produces:

```go
func (s *server) signedIn(next func(http.ResponseWriter, *http.Request, *session.Session)) http.Handler
func sameOrigin(publicOrigin string, next http.Handler) http.Handler
```

`GET /auth/session` answers 200 always, and is the frontend's only source of these values:

```json
{"environmentName":"sandbox","provider":{"displayName":"Zitadel"},"person":{"id":"2871","displayName":"Ada"}}
```

`person` is absent when signed out. `POST /auth/logout` answers `{"endSessionUrl":"…"}`, or `"/login"` if the provider has no end-session address. Refusals redirect to `/login?reason=` `not-authorized`, `provider-unavailable` or `sign-in-failed`.

Cookies: `__Host-dashboard_session` on HTTPS, `dashboard_session` on `http://localhost`. Each sign-in attempt has its own sealed cookie, `dashboard_login_<first 16 characters of state>` with the same prefix rule, valid 10 minutes.

- [ ] **Step 1: Write the failing tests** (fake provider, real Postgres, `httptest` server, cookie jar)

```go
func TestSignIn(t *testing.T)                  // login -> provider -> callback -> 303 to the return path; session shows person; cookie HttpOnly, Lax, Path=/
func TestSecureCookieOnHTTPS(t *testing.T)     // __Host- prefix and Secure; neither on http://localhost
func TestReturnPath(t *testing.T)              // "/instances?x=1" kept; "//evil.example", "https://evil.example", "/\\evil.example", "/auth/login", "" -> "/"
func TestTwoTabsSignInAtOnce(t *testing.T)     // start A, start B, finish A, finish B: both succeed
func TestCallbackRefusals(t *testing.T)        // unknown state, reused code, provider ?error=access_denied -> sign-in-failed;
                                               // no claim -> not-authorized; token endpoint down -> provider-unavailable; none leaves a session
func TestReloadedCallbackWhenSignedIn(t *testing.T) // a second visit to the same callback address -> 303 "/"
func TestSignInReplacesTheOldSession(t *testing.T)  // the cookie from before no longer works
func TestLogout(t *testing.T)                  // row gone, cookie cleared, URL has client_id and post_logout_redirect_uri and no id_token_hint
func TestGuard(t *testing.T)                   // no cookie 401; ErrEnded 401 and cookie cleared; ErrUnknown 503 code "access_check_unavailable", cookie kept; database down 503
func TestSameOrigin(t *testing.T)              // table for POST/PUT/DELETE:
	// Sec-Fetch-Site: same-site, cross-site                    403
	// Origin: http://localhost:5173, null                      403   (public URL http://localhost:5180)
	// Origin: http://localhost:5180 + same-origin, JSON body   passes
	// body with text/plain, form, multipart or no Content-Type 415
	// DELETE without a body, no browser headers                passes
	// GET with cross-site                                      passes
func TestEvents(t *testing.T)                  // one line each for signed_in, sign_in_refused (with reason), signed_out, session_ended
```

- [ ] **Step 2: Run `go test ./internal/web/`** — Expected: FAIL

- [ ] **Step 3: Implement**

`events.go` has one function, `func (s *server) event(r *http.Request, name string, attrs ...slog.Attr)`. Event fields are `event`, `requestId`, `environment`, `person` (the `sub` only, no display name) and the event's own. The guard maps the provider's errors to verdicts: nil → `Allowed`, `ErrUnavailable` → `Unknown`, the rest → `Refused`. `/auth/*` answers carry `Cache-Control: no-store`.

- [ ] **Step 4: Run `go test -race ./internal/web/`** — Expected: PASS

- [ ] **Step 5: Commit** `feat(backend): sign-in routes, session guard and cross-site protection`

---

### Task 5: On-behalf-of tokens

**Files:**
- Create: `internal/cyoda/credentials.go`, `internal/cyoda/tokens.go`, `internal/testkit/cyoda.go`
- Test: `internal/cyoda/credentials_test.go`, `internal/cyoda/tokens_test.go`

**Interfaces:**
- Produces:

```go
package cyoda
var ErrCredentials, ErrUnreachable error
type Credentials struct{ ClientID, ClientSecret, KeyID string; Key *rsa.PrivateKey; ValidTo time.Time }
func ReadCredentials(path string) (Credentials, error) // errors name the JSON member, never a value
type TokensConfig struct{ BaseURL *url.URL; Tenant, Issuer, CredentialsFile string; Log *slog.Logger; Now func() time.Time }
func NewTokens(c TokensConfig) (*Tokens, error)        // reads the file; makes no network call
func (t *Tokens) For(ctx context.Context, sub string) (string, error)
func (t *Tokens) Drop(sub, token string)               // only if token is still the cached one

package testkit
func NewCyoda(t *testing.T) *Cyoda // verifies assertions as cyoda-go does; fields: URL, Exchanges, Calls, CredentialsFile;
                                   // methods RotateKey(), RevokeTokens(), FailExchange(status int, body string)
```

Exchange: `POST {BaseURL}/api/tenants/{tenant}/oauth/token`, HTTP Basic, form `grant_type=urn:ietf:params:oauth:grant-type:token-exchange`, `subject_token_type=urn:ietf:params:oauth:token-type:jwt`, `subject_token=<assertion>` and nothing else. Assertion: RS256, header `kid`; claims `sub`, `caas_org_id` (tenant), `aud` (issuer), `iat`, `exp = iat+300`.

- [ ] **Step 1: Write the failing tests**

```go
func TestReadCredentials(t *testing.T)      // PKCS#1 and PKCS#8 accepted; each missing member, EC key, bad PEM, bad date -> error naming the member
func TestExchangeRequest(t *testing.T)      // exactly the request above; the fake verifies the signature
func TestTokenIsCachedPerPerson(t *testing.T) // two calls one exchange; another sub gets another token; at 61s left cached, at 59s replaced
func TestOneExchangeForConcurrentCalls(t *testing.T)     // 20 callers, 1 exchange; the first caller's cancelled context does not fail the others
func TestRotatedCredentialsAreReadAgainOnce(t *testing.T)
	// 401, or 400 containing "unknown or inactive trusted key" -> file read again, one more exchange
	// refused again -> ErrCredentials after exactly 2 exchanges; other 400 -> ErrCredentials after 1; 503 or closed port -> ErrUnreachable
func TestEmptySubIsRefused(t *testing.T)    // error and no request
func TestDropIgnoresAnOlderToken(t *testing.T)
func TestKeyEndWarning(t *testing.T)        // 31 days left: none; 29 days: one warning in 24h however many calls; after the file is replaced: none
func TestErrorsCarryNoAnswerBody(t *testing.T)
```

- [ ] **Step 2: Run `go test ./internal/cyoda/`** — Expected: FAIL

- [ ] **Step 3: Implement**

Exchanges run on `context.WithoutCancel` with a 15-second limit. Expired cache entries are removed whenever a new token is stored.

- [ ] **Step 4: Run `go test -race ./internal/cyoda/`** — Expected: PASS

- [ ] **Step 5: Commit** `feat(backend): on-behalf-of cyoda tokens`

---

### Task 6: Allow-listed calls to cyoda-go

**Files:**
- Create: `internal/cyoda/routes.go`, `internal/cyoda/proxy.go`
- Modify: `internal/web/server.go` (mount `/api/` behind `sameOrigin` and `signedIn`; `Deps` gains `Cyoda *cyoda.Proxy`), `internal/web/events.go`
- Test: `internal/cyoda/routes_test.go`, `internal/cyoda/proxy_test.go`

**Interfaces:**
- Consumes: `Tokens`, `session.Session`
- Produces:

```go
type Match struct{ Pattern, Path string; Params map[string]string; Write bool } // Path is rebuilt from the parsed segments
func Allowed(method, escapedPath string) (Match, bool)                         // escapedPath without the /api prefix
func NewProxy(base *url.URL, t *Tokens, timeout time.Duration) *Proxy
func (p *Proxy) Serve(w http.ResponseWriter, r *http.Request, sub string, m Match) (status int)
```

The whole allow-list. `POST /search/direct` is a read and is not logged as a write.

| Method | Path | Write |
| --- | --- | --- |
| GET | `/model/` | |
| ~~GET~~ | ~~`/model/export/SIMPLE_VIEW/{name}/{version}`~~ | |
| GET | `/model/{name}/{version}/workflow/export` | |
| POST | `/model/{name}/{version}/workflow/import` | yes |
| GET | `/entity/{name}/{version}` | |
| GET | `/entity/{id}` | |
| GET | `/entity/{id}/changes` | |
| PUT | `/entity/JSON/{id}` | yes |
| PUT | `/entity/JSON/{id}/{transition}` | yes |
| ~~DELETE~~ | ~~`/entity/{id}`~~ | ~~yes~~ |
| POST | `/search/direct/{name}/{version}` | |
| GET | `/audit/entity/{id}` | |

The two struck rows were removed from the allow-list after the plan was written, because no screen calls them.

- [ ] **Step 1: Write the failing route tests**

```go
func TestAllowed(t *testing.T)  // every row above, with its Params and Write
func TestRefused(t *testing.T)  // all not allowed:
	// DELETE /entity/Order/1, DELETE /model/Order/1, GET /entity/stats, POST /entity/JSON/Order/1, GET /clients, POST /clients,
	// GET /oauth/keys/trusted, GET /admin/x, GET /platform-api/entity/fetch/transitions, PATCH and HEAD on allowed paths,
	// /entity/not-a-uuid, /entity/Order/1x, /model, /model//1/workflow/export, /entity/Order/1/
func TestNamesKeepTheirMeaning(t *testing.T) {
	// "Purchase%20Order" -> Params["name"]=="Purchase Order", Path keeps %20
	// "100%25", "Gr%C3%B6%C3%9Fe" -> forwarded unchanged
	// "a%2Fb", "a%5Cb", "..", "%2e%2e", ".", "%00" -> refused
}
```

- [ ] **Step 2: Write the failing proxy tests**

```go
func TestHeaders(t *testing.T)      // cyoda gets: Authorization "Bearer <person's token>"; never the browser's Cookie, Authorization, X-Tx-Token, Origin or Referer
                                    // browser gets: no Set-Cookie, no WWW-Authenticate; Cache-Control: no-store
func TestPassesThrough(t *testing.T) // query string byte for byte, body, Content-Type; 400, 404, 409 and 500 with cyoda's body unchanged
func TestUnauthorizedRetriedOnce(t *testing.T) // 401 then 200: 200, body sent twice intact; 401 twice: 502 code "cyoda_refused", exactly 2 calls
func TestNoToken(t *testing.T)      // ErrCredentials -> 502 "cyoda_refused"; ErrUnreachable -> 502 "cyoda_unreachable"; no call made
func TestLimits(t *testing.T)       // 10 MiB passes, one byte more 413; slower than the timeout -> 504 "cyoda_timeout"
func TestWriteEvent(t *testing.T)   // each Write route logs event "write" with person, method, pattern, params, status, also when refused by cyoda; reads log nothing
func TestNotAllowedIs404BeforeAnyToken(t *testing.T)
```

- [ ] **Step 3: Run `go test ./internal/cyoda/`** — Expected: FAIL

- [ ] **Step 4: Implement** with `httputil.ReverseProxy` and a `RoundTripper` that adds the token and repeats once. Read the body into memory first, through `http.MaxBytesReader`. Send `Match.Path` after `/api`, never the original path, and set `URL.RawPath`.

- [ ] **Step 5: Run `go test -race ./...`** — Expected: PASS

- [ ] **Step 6: Commit** `feat(backend): allow-listed calls to cyoda-go`

---

### Task 7: The running program and its image

**Files:**
- Create: `cmd/dashboard/main.go`, `apps/backend/Dockerfile`, `.dockerignore`
- Test: `cmd/dashboard/main_test.go`

**Interfaces:**
- Consumes: Tasks 1–6
- Produces: `func run(ctx context.Context, getenv func(string) string, out io.Writer, ready func(addr string)) error`; image `cyoda-env-dashboard`, entry point `/dashboard`, subcommand `/dashboard healthcheck` (exit 0 if `/health/ready` is 200, for Compose, since the image has no shell)

- [ ] **Step 1: Write the failing whole-program tests** (fake provider, fake cyoda, real Postgres)

```go
func TestNoSecretsInLogsOrAnswers(t *testing.T) {
	// sign in, read, write, force a recheck, a 401 retry, a refused exchange, a refused sign-in, sign out
	// want: none of these occur in the log or in any browser answer, header or address:
	// refresh tokens, ID tokens, access tokens, cyoda tokens, assertions, the client secrets, the private key, the database URL;
	// the cookie value and request bodies do not occur in the log
}
func TestLogLines(t *testing.T)             // every line is one JSON object with severity (DEBUG, INFO, WARNING, ERROR), message, time
func TestStopsCleanly(t *testing.T)         // a 2s request in flight when ctx ends completes; run returns within 10s
func TestStartsWithoutCyodaAndProvider(t *testing.T) // both closed: ready; /auth/session 200; a cyoda call after sign-in 502
func TestWaitsForTheDatabase(t *testing.T)  // unreachable: error naming DASHBOARD_DATABASE_URL_FILE after the wait (30s, shortened in the test)
func TestBadConfigurationExits(t *testing.T) // error text lists the settings; the port is never opened
```

- [ ] **Step 2: Run `go test ./cmd/...`** — Expected: FAIL

- [ ] **Step 3: Implement `run`** — `slog` JSON handler renaming `level` to `severity` and `msg` to `message`; `ReadHeaderTimeout` 10s, `ReadTimeout` 60s, `WriteTimeout` 75s, `Shutdown` limit 8s.

- [ ] **Step 4: Run `go test -race ./...`** — Expected: PASS

- [ ] **Step 5: Write the Dockerfile**, built from the repository root: `node:22` stage runs `pnpm install --frozen-lockfile` and `pnpm --filter @cyoda/saas-app build`; `golang:1.26.11` stage builds with `CGO_ENABLED=0 -trimpath`; final stage `gcr.io/distroless/static:nonroot` holds `/dashboard` and `/web` only. Pin all three by digest. `.dockerignore` excludes `node_modules`, `dist`, `.env*`, `deploy/local/secrets`, `.git`.

- [ ] **Step 6: Build and look inside**

Run: `docker build -f apps/backend/Dockerfile -t cyoda-env-dashboard . && docker run --rm cyoda-env-dashboard; docker image inspect -f '{{.Config.User}}' cyoda-env-dashboard`
Expected: the build succeeds (the web stage builds the present frontend with a placeholder `VITE_APP_BASE_URL` build argument, which Task 8 removes); the run exits 1 listing the missing settings; user `65532` or `nonroot`

- [ ] **Step 7: Commit** `feat(backend): program start-up, clean stop and image`

---

### Task 8: Frontend signs in through the backend

**Files:**
- Create: `apps/saas-app/src/auth/session.ts`, `useSession.ts`, `startup.ts`, with tests in `src/auth/__tests__/`
- Modify: `packages/http-api-react/src/config/axios.ts`, `config/redirect.ts`, `src/index.ts`; `apps/saas-app/src/main.tsx`, `pages/Login.tsx`, `components/AppLayout.tsx`, `components/AppHeader.tsx`, `components/LeftSideMenu.tsx:43-80`, `routes/index.tsx`, `vite.config.ts`, `vite-env.d.ts`, `package.json` (drop `oidc-client-ts`), `apps/backend/Dockerfile` (drop the placeholder argument)
- Delete: `src/auth/OidcCallback.tsx`, `oidcClient.ts`, `oidcConfig.ts` and their tests; `packages/http-api-react/src/config/tokenRefresh.ts` and test, `axios.handle401.test.ts`, `src/hooks/useAuth.ts` and test, with its line in `src/hooks/index.ts`; `apps/saas-app/.env.template`, `.env.cloud.example`, `.env.cloud-ai-dev.example`
- Test: `packages/http-api-react/src/config/axios.test.ts`, `redirect.test.ts`; `apps/saas-app/src/pages/__tests__/Login.test.tsx`, `components/__tests__/AppLayout.test.tsx`, `AppHeader.test.tsx`, `LeftSideMenu.test.tsx`

**Interfaces:**
- Consumes: `/auth/session`, `/auth/login?returnTo=`, `/auth/logout` from Task 4
- Produces:

```ts
// session.ts
export interface SessionInfo { environmentName: string; provider: { displayName: string }; person?: { id: string; displayName: string } }
export function fetchSession(): Promise<SessionInfo>
export function startLogin(returnTo?: string): void   // window.location.assign('/auth/login?returnTo=…')
export function logout(): Promise<void>               // POST /auth/logout, then goes to endSessionUrl
// useSession.ts
export function useSession(): { session?: SessionInfo; isLoading: boolean; isError: boolean; refetch: () => void }
// startup.ts
export function prepareBrowserState(): void
// http-api-react redirect.ts
export type LoginReason = 'expired' | 'not-authorized' | 'provider-unavailable' | 'sign-in-failed'
export function redirectToLogin(reason?: LoginReason): void // adds returnTo = the present path and query
```

- [ ] **Step 1: Write the failing tests**

```ts
// axios.test.ts
it('calls /api on the same origin', …)              // baseURL === '/api'
it('sends no Authorization header, even with an old token in storage', …)
it('goes to the login page once when several calls answer 401', …)   // redirectToLogin called once, with 'expired'
it('does not go to the login page on 502 or 503', …)
// startup.test.ts
it('deletes tokens the old dashboard stored', …)    // HelperStorage 'auth', keys starting 'oidc.' and '@@auth0'
it('resets a remembered Technical view', …)         // entityType 'PERSISTENCE' -> 'BUSINESS'
it('keeps the theme and menu state', …)
// Login.test.tsx
it('names the provider on the only button', …)      // 'Login with Zitadel'; no username or password field
it('shows the environment name', …)
it.each([
  ['not-authorized', "You're signed in, but you don't have access to this dashboard."],
  ['provider-unavailable', "The sign-in service can't be reached. Try again in a few minutes."],
  ['sign-in-failed', "Sign-in didn't complete. Please try again."],
  ['expired', 'Your session has ended. Please sign in again.'],
])('explains %s', …)
it('ignores an unknown reason', …)
it('passes returnTo on to the backend', …)
it('goes straight in when already signed in', …)
it('offers to try again when the dashboard cannot be reached', …)
// AppLayout.test.tsx
it('renders no screen, and calls no API, before the session is known or without one', …)
// AppHeader.test.tsx
it("shows the environment name and the person's name", …)
// LeftSideMenu.test.tsx
it('logs out through the backend and follows its address', …)
it('"log out and clear data" also clears local storage', …)
it('says so and stays signed in when logging out fails', …)
```

- [ ] **Step 2: Run them**

Run: `pnpm vitest run apps/saas-app/src packages/http-api-react/src/config`
Expected: FAIL in the new tests

- [ ] **Step 3: Implement**

- `axios.ts`: the main instance has `baseURL: '/api'`. No instance reads stored tokens or `VITE_APP_*`; the platform, processing, Grafana and AI instances keep their exports for the Java-platform packages but lose tokens and credentials.
- `vite.config.ts`: proxy `/api` and `/auth` to `process.env.DASHBOARD_DEV_BACKEND ?? 'http://localhost:5180'`, with `headers: { origin: <that address> }`. Set `process.env.VITE_FEATURE_FLAG_IS_CYODA_GO = 'true'` before `defineConfig` so that every build and dev server is in cyoda-go mode, whatever an old `.env` file says. Drop the `VITE_APP_BASE_URL` check and the other proxies.
- `main.tsx` calls `prepareBrowserState()` before rendering.

- [ ] **Step 4: Run the tests, types and lint**

Run: `pnpm vitest run apps/saas-app/src packages/http-api-react/src && pnpm type-check && pnpm lint && pnpm build:saas`
Expected: PASS

- [ ] **Step 5: Commit** `feat(web): sign in through the dashboard backend`

---

### Task 9: Only the screens that work with cyoda-go

**Files:**
- Create: `apps/saas-app/src/monaco.ts`
- Modify: `apps/saas-app/src/routes/index.tsx`, `components/LeftSideMenu.tsx`, `components/AppHeader.tsx`, `main.tsx`, `package.json`, `vite.config.ts`
- Delete: `apps/saas-app/src/mocks/`, `pages/Home.tsx`, `pages/Home.scss` (first confirm nothing imports them)
- Test: `apps/saas-app/src/routes/__tests__/routes.test.tsx`, `components/__tests__/LeftSideMenu.test.tsx`, `AppHeader.test.tsx`

Routes kept: `login`, `workflows`, `workflow/:entityName/:modelVersion/new`, `workflow/:entityName/:modelVersion/:workflowName`, `instances`, `instances/:instanceId`. Everything else goes to `/workflows`.

- [ ] **Step 1: Write the failing tests**

```ts
it.each(['/reporting/reports', '/tasks', '/processing-ui', '/entity-viewer', '/trino', '/workflow/new', '/state/1'])
  ('sends %s to Workflows', …)
it('lists exactly Workflow, Instances, Logout, Version App and Theme', …)
it('has no Business/Technical switch', …)
it('calls no processing API from the header', …)   // the header fetches cluster stats on every page today
it('loads the code editor from the app itself', …) // monaco.ts calls loader.config({ monaco }) with the bundled module
```

- [ ] **Step 2: Run `pnpm vitest run apps/saas-app/src`** — Expected: FAIL

- [ ] **Step 3: Implement**

`@monaco-editor/react` loads the editor from a public CDN unless told otherwise, which fails in a closed network. `monaco.ts` calls `loader.config({ monaco })` and `setupMonacoWorkers()` from `packages/ui-lib-react/src/components/CodeEditor/monacoWorkers.ts`; `main.tsx` imports it lazily with the Workflows and Instances routes so that the login page stays small. Remove `@cyoda/reporting-react`, `@cyoda/tasks-react` and `@cyoda/processing-manager-react` from the app's dependencies.

- [ ] **Step 4: Run the tests, types, lint and build, then check the build**

Run: `pnpm vitest run apps/saas-app/src && pnpm type-check && pnpm lint && pnpm build:saas && grep -rlE "cdn.jsdelivr.net|fonts.googleapis.com" apps/saas-app/dist/assets/*.css apps/saas-app/dist/index.html`
Expected: PASS; `grep` finds nothing. (The editor loader's default address stays as an unused string in a script; Task 12 proves that no outside request is made.)

- [ ] **Step 5: Commit** `feat(web): show only the screens that work with cyoda-go`

---

### Task 10: Run it against a stack that is already running

**Files:**
- Create: `scripts/dashboard.sh`, `deploy/local/compose.yaml`, `deploy/local/targets/example.env`, `docs/connecting-an-environment.md`
- Modify: `.gitignore` (`deploy/local/secrets/`; `deploy/local/targets/*` except `example.env` and `demo.env`), `PORTS.md`
- Test: `scripts/dashboard.test.sh`

**Interfaces:**
- Produces: `scripts/dashboard.sh up <target> | down [target] | logs [target]`

A target file holds `TARGET_NETWORK`, `TARGET_CYODA_CONTAINER`, `DASHBOARD_ENVIRONMENT_NAME`, `DASHBOARD_CYODA_URL`, `DASHBOARD_CYODA_TENANT`, `DASHBOARD_CYODA_ISSUER`, `DASHBOARD_OIDC_ISSUER`, `DASHBOARD_OIDC_DISPLAY_NAME`. `example.env` explains each one; a person copies it to `<target>.env`. `up example` is refused like an unknown target.

The environment hands over a folder, by default `deploy/local/secrets/<target>/`, or `DASHBOARD_TARGET_FILES` if set:

| File | Content |
| --- | --- |
| `dashboard.env` | `DASHBOARD_OIDC_CLIENT_ID`, `DASHBOARD_OIDC_SCOPES`, `DASHBOARD_ACCESS_CLAIM`, `DASHBOARD_ACCESS_VALUE` |
| `oidc-client-secret` | the secret, nothing else |
| `cyoda-credentials.json` | the format in "Decisions made here" |

The script makes the session key, the Postgres password and the database address itself, in `deploy/local/secrets/.generated/<target>/`.

- [ ] **Step 1: Write the failing script tests**, with `docker` replaced by a stub on `PATH`

```bash
# unknown target              -> exit 1, lists the known targets and points to example.env
# network missing             -> exit 1, "<target> is not running (no Docker network <TARGET_NETWORK>)"
# image version label 0.8.3   -> exit 1, names 0.8.3 and 0.9.0
# labels 0.9.0, 0.9.1, 0.10.0 -> accepted
# no version label            -> warning, goes on
# hand-over files missing     -> exit 1, lists each missing file and points to docs/connecting-an-environment.md
# another target is running   -> exit 1, says which, and the command that stops it
# no secret value appears in the output or in any argument given to docker
```

- [ ] **Step 2: Run `bash scripts/dashboard.test.sh`** — Expected: FAIL

- [ ] **Step 3: Write the script and Compose file**

Compose project `dashboard-<target>`. Service `dashboard`: built from `apps/backend/Dockerfile`, `127.0.0.1:5180:8080`, on the target's network and a private one, `user: "${DASHBOARD_UID}:${DASHBOARD_GID}"` so that files with mode 0600 are readable on Linux too, read-only root file system, `healthcheck: ["CMD", "/dashboard", "healthcheck"]`. Service `postgres`: private network only, data on `tmpfs`. The version comes from the image label `org.opencontainers.image.version` of `TARGET_CYODA_CONTAINER`; the cyoda image has no version command. `up` builds, waits until healthy, prints the address, and on failure prints the last log lines.

- [ ] **Step 4: Run `bash scripts/dashboard.test.sh && docker compose -f deploy/local/compose.yaml config -q`** — Expected: PASS

- [ ] **Step 5: Write `docs/connecting-an-environment.md`** for the operator of an environment: what the provider needs (confidential client; callback `<public URL>/auth/callback`; post-logout address `<public URL>/login`; authorization code, PKCE, refresh tokens; the role in the ID token, also in userinfo if the provider sends no ID token on refresh); the exact cyoda-go requests (`POST /api/clients?clientId=…&onBehalfOf=true`, `POST /api/oauth/keys/trusted` with `keyId`, `jwk`, `validTo`); `CYODA_IAM_TRUSTED_KEY_REGISTRATION_ENABLED=true`; the files above; every setting with its default; rotation; example claim pointers in string, array, object and nested form; and the warning that anyone admitted can change or delete any entity of the tenant.

- [ ] **Step 6: Commit** `feat: run the dashboard locally against a running stack`

---

### Task 11: Self-contained stack

**Files:**
- Create: `deploy/local/targets/demo.env`, `deploy/local/demo/compose.yaml` (profiles `zitadel`, `keycloak`), `deploy/local/demo/setup.sh`, `deploy/local/demo/lib/{cyoda,zitadel,keycloak}.sh`, `deploy/local/demo/keycloak-realm.json`
- Modify: `scripts/dashboard.sh` (`up demo [--provider zitadel|keycloak]`, default `zitadel`)

**Interfaces:**
- Produces: `deploy/local/secrets/demo/` with the three hand-over files, and `fixture.json`:
  `{"provider","providerUrl","cyodaUrl","users":{"ada":{"id","password"},"bob":{"id","password"}},"providerAdmin":{…},"seedClient":{"clientId","clientSecret"},"model":{"name":"DemoOrder","version":1},"entityId"}`

Provider at `http://auth.localtest.me:8191` from both browser and container, through a network alias. cyoda-go 0.9.1 at `http://127.0.0.1:8192`, storage `memory`, tenant `demo`. Both ports are uncommon, so the demo can run beside another local stack. `ada` has the role `dashboard-user`; `bob` does not.

- [ ] **Step 1: Write the check that must pass** at the end of `setup.sh`: exchange an assertion for `ada` using the hand-over files, list `/api/model/` with the token and find `DemoOrder`; fetch the provider's discovery document and compare its `issuer`. Exit 1 naming the failed check.

- [ ] **Step 2: Run `scripts/dashboard.sh up demo`** — Expected: FAIL, no demo stack

- [ ] **Step 3: Write the stack and its set-up**

- cyoda-go: signing key made with `openssl`; admin token from `docker compose exec -T cyoda /cyoda token --tenant demo`; client `dashboard` (`onBehalfOf=true`), client `demo-seed`, one trusted key valid for a year; then model `DemoOrder` 1 with a workflow that has one manual transition, locked, and one entity.
- Zitadel (`ghcr.io/zitadel/zitadel:v4.17.3`, pinned): login UI v1 (`loginV2.required=false`); project with `projectRoleAssertion`; web application with Basic authentication, `idTokenRoleAssertion` and refresh tokens; no prompt to set up a second factor. Claim `/urn:zitadel:iam:org:project:roles`, scopes plus `urn:zitadel:iam:org:project:roles`.
- Keycloak (`quay.io/keycloak/keycloak:26.4`, pinned, `start-dev --import-realm`): confidential client with PKCE S256, realm role mapper that writes `realm_access.roles` to the ID token. Claim `/realm_access/roles`.
- Every secret and password is generated on first use; none is committed. Tokens and secrets go to `curl` on standard input, never as arguments. Running `up demo` again works, and changing the provider replaces the old one.

- [ ] **Step 4: Run both**

Run: `scripts/dashboard.sh up demo --provider keycloak && curl -fsS localhost:5180/auth/session && scripts/dashboard.sh up demo --provider zitadel && curl -fsS localhost:5180/auth/session && scripts/dashboard.sh down demo`
Expected: each prints the environment name `demo` and that provider's display name; `down` leaves no container or network

- [ ] **Step 5: Commit** `feat: self-contained stack with Zitadel or Keycloak`

---

### Task 12: Browser test

**Files:**
- Create: `e2e/dashboard/dashboard.spec.ts`, `e2e/dashboard/providers/{index,zitadel,keycloak}.ts`
- Modify: `playwright.config.ts` (base URL `http://localhost:5180`, no `webServer`; projects `dashboard`, `cloud-instances`, `cloud-workflow-editor`), `e2e/fixtures/auth.ts` (sign in as `ada`), `e2e/fixtures/testModel.ts` (cyoda token of `demo-seed`)
- Delete: every `e2e/*.spec.ts` directly in `e2e/`, `apps/saas-app/e2e/`, `apps/saas-app/playwright.config.ts`, `apps/saas-app/test-*.sh`, and the `test:e2e*` scripts in `apps/saas-app/package.json`. They cover screens that are no longer routed or the old login, and stay on `java-platform`.

**Interfaces:**
- Consumes: `fixture.json`
- Produces: `interface TestProvider { signIn(page: Page, user: string, password: string): Promise<void>; setRole(userId: string, granted: boolean): Promise<void> }`

- [ ] **Step 1: Write the test**, run with `DASHBOARD_ACCESS_RECHECK=5s`

```ts
test('a person with the role works with entities until the role is taken away', …)
  // open /instances?entityName=DemoOrder&modelVersion=1 -> login page -> sign in -> back on that address
  // header shows "demo"; the Workflows screen lists DemoOrder's workflow
  // change one field of the entity on Details, save, reload: the new value is there
  // the history shows ada's id (fixture.users.ada.id) for that change
  // setRole(ada, false); within 15s the next action leads to /login; /auth/session has no person
test('a person without the role is refused', …)      // bob: "you don't have access"; no session cookie
test('logging out ends the session', …)              // the copied cookie answers 401 on /api/model/ afterwards
test('the browser never holds a token and loads nothing from outside', …)
  // over the whole first test: no answer body, header, cookie, storage value or address holds a JWT (/eyJ[\w-]+\.eyJ/);
  // every request goes to localhost:5180 or the provider
```

- [ ] **Step 2: Run it for both providers**

Run: `for p in zitadel keycloak; do DASHBOARD_ACCESS_RECHECK=5s scripts/dashboard.sh up demo --provider $p && pnpm playwright test --project=dashboard; done`
Expected: PASS twice. Install the browser with `pnpm playwright install chromium` if it is missing.

If cyoda-go 0.9.1 refuses a call this test makes, fix that call here: the test must not be weakened. Other 0.9.1 differences belong to the next project.

- [ ] **Step 3: Run `pnpm playwright test --project=cloud-instances --project=cloud-workflow-editor`** and note the result. A failure caused by the workflow editor's version check belongs to the next project; fix any other.

- [ ] **Step 4: Commit** `test: sign-in, changes and withdrawn access in a real browser`

---

### Task 13: CI and documentation

**Files:**
- Modify: `.github/workflows/ci.yml`, `README.md`, `apps/saas-app/README.md`, `docs/feature-matrix.md`, `PORTS.md`, `eslint.config.mjs:13` (the `packages/cli` entry), `pnpm-lock.yaml`
- Create: `apps/backend/README.md`
- Delete: `scripts/zitadel/`, `scripts/setup-backend-connection.sh`, `scripts/setup-env-from-template.sh`, `scripts/test-backend-connection.sh`, `packages/cli`, `ENV_FILES_GUIDE.md`. They only write or explain the removed `VITE_APP_*` settings.

- [ ] **Step 1: Add two CI jobs**: `backend` (`go vet ./...`, `go test -race ./...`, `bash scripts/dashboard.test.sh`, `docker build`) and `dashboard-e2e` (matrix `zitadel`, `keycloak`: Task 12's command; on failure upload the Playwright report). The report holds traces of disposable accounts only. Check both with `actionlint`.

- [ ] **Step 2: Rewrite the documentation.** `README.md` starts with `scripts/dashboard.sh up demo`, then `up <target>` for a stack that is already running, then `pnpm dev`. It names the supported version (cyoda-go 0.9.0 and later) and the `java-platform` branch for the Java platform. `apps/backend/README.md` covers package layout, tests, log events and what Cloud Run needs: `PORT`, Secret Manager mounts, probes on `/health/live` and `/health/ready`, at most 5 database connections per instance.

- [ ] **Step 3: Look for leftovers**

Run: `git grep -nE "VITE_APP_(API_BASE|BASE_URL|OIDC)|oidc-client-ts|scripts/zitadel|packages/cli|ENV_FILES_GUIDE|TEST_ENV_(USER|SECRET)" -- ':!docs/superpowers' ':!pnpm-lock.yaml'`
Expected: only Java-platform packages that are no longer routed

- [ ] **Step 4: Run everything once**

Run: `(cd apps/backend && go vet ./... && go test -race ./...) && pnpm install --frozen-lockfile && pnpm lint && pnpm type-check && pnpm vitest run apps/saas-app/src packages/http-api-react/src packages/statemachine-react/src`
Expected: PASS

- [ ] **Step 5: Commit** `docs: run and deploy the dashboard with its backend; add CI`
