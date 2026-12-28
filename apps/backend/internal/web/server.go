// Package web routes requests: health checks, sign-in, the cyoda-go proxy and the web build.
package web

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"

	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/config"
	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/cyoda"
	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/session"
	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/signin"
)

// Deps are what the handlers need; later tasks add fields.
type Deps struct {
	Config   *config.Config
	Log      *slog.Logger
	Ready    func(context.Context) error
	Provider *signin.Provider
	Sessions *session.Store
	Cyoda    *cyoda.Proxy
}

type server struct{ Deps }

func New(d Deps) http.Handler {
	s := &server{d}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health/live", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	mux.HandleFunc("GET /health/ready", func(w http.ResponseWriter, r *http.Request) {
		if err := d.Ready(r.Context()); err != nil {
			// The cause stays in the log; the probe only needs the status.
			d.Log.Error("not ready", "requestId", w.Header().Get("X-Request-Id"), "err", err)
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusOK)
	})
	// /health/, /auth/ and /api/ belong to the backend; an unknown path must
	// never fall through to index.html, or a probe with a typo would pass.
	mux.HandleFunc("/health/", notFound)
	mux.Handle("/auth/", s.authRoutes())
	mux.Handle("/", staticHandler(d.Config.WebDir))
	api := s.api()
	return s.around(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Not a route of mux, which answers a path with "//" or ".." with a
		// redirect before any guard has seen it.
		if r.URL.Path == "/api" || strings.HasPrefix(r.URL.Path, "/api/") {
			api.ServeHTTP(w, r)
			return
		}
		mux.ServeHTTP(w, r)
	}))
}

// api passes the calls on the allow-list on to cyoda-go. The list comes last,
// so that it does not show without a session.
func (s *server) api() http.Handler {
	guarded := sameOrigin(s.Config.PublicURL.String(), s.signedIn(func(w http.ResponseWriter, r *http.Request, person *session.Session) {
		// Without the literal prefix nothing is cut, and no route matches.
		m, ok := cyoda.Allowed(r.Method, strings.TrimPrefix(r.URL.EscapedPath(), "/api"))
		if !ok {
			notFound(w, r)
			return
		}
		var status int
		if m.Write {
			// Deferred, because a write may have run even if Serve panics.
			defer func() { s.writeEvent(r, person.Sub, m, status) }()
		}
		s.Cyoda.Serve(w, r, person.Sub, m, &status)
	}))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		guarded.ServeHTTP(w, r)
	})
}

func notFound(w http.ResponseWriter, r *http.Request) {
	problem(w, r, http.StatusNotFound, "not_found", "There is nothing at this address.")
}

// contentSecurityPolicy limits what a script injected into a page could load or
// send. The pages use nothing but their own backend, with two exceptions: antd
// and CodeMirror add <style> elements at runtime, and the stylesheets hold small
// icons as data: images. A nonce for the styles would differ in each answer, so
// index.html could no longer be revalidated with a 304; and an injected style
// has nowhere to send anything, as images and fonts come from here too.
const contentSecurityPolicy = "default-src 'self'; " +
	"style-src 'self' 'unsafe-inline'; " +
	"img-src 'self' data:; " +
	"object-src 'none'; " +
	"base-uri 'none'; " +
	"form-action 'self'; " +
	"frame-ancestors 'none'"

type requestIDKey struct{}

func (s *server) around(next http.Handler) http.Handler {
	hsts := s.Config.StrictTransportSecurity()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := newRequestID()
		h := w.Header()
		h.Set("X-Request-Id", id)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("Content-Security-Policy", contentSecurityPolicy)
		if hsts {
			// Not for subdomains, nor preloaded: the parent domain is not the dashboard's.
			h.Set("Strict-Transport-Security", "max-age=31536000")
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), requestIDKey{}, id)))
	})
}

func newRequestID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func requestID(r *http.Request) string {
	id, _ := r.Context().Value(requestIDKey{}).(string)
	return id
}

func problem(w http.ResponseWriter, r *http.Request, status int, code, detail string) {
	w.Header().Set("Content-Type", "application/problem+json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"status":    status,
		"title":     http.StatusText(status),
		"detail":    detail,
		"code":      code,
		"requestId": w.Header().Get("X-Request-Id"),
	})
}
