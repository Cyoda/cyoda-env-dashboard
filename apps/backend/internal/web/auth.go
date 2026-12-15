package web

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"path"
	"slices"
	"strings"
	"time"

	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/session"
	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/signin"
)

const (
	sessionCookieName = "dashboard_session"
	// Followed by the start of the state, so that two tabs can sign in at once.
	attemptCookiePrefix = "dashboard_login_"
	stateInName         = 16
	attemptPurpose      = "sign-in attempt"
	// Browsers drop a cookie whose name and value exceed 4096 bytes.
	maxAttemptCookie = 4000
	// No address of the dashboard comes near it.
	maxReturnPath = 1024
)

func (s *server) authRoutes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /auth/login", s.login)
	mux.HandleFunc("GET /auth/callback", s.callback)
	mux.HandleFunc("GET /auth/session", s.session)
	mux.Handle("POST /auth/logout", sameOrigin(s.Config.PublicURL.String(), http.HandlerFunc(s.logout)))
	mux.HandleFunc("/", notFound)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		mux.ServeHTTP(w, r)
	})
}

// login sends the browser to the provider.
func (s *server) login(w http.ResponseWriter, r *http.Request) {
	// Only fresh=1 asks the provider to sign in again; no other value of prompt can come from outside.
	q := r.URL.Query()
	target, attempt, err := s.Provider.Begin(r.Context(), returnPath(q.Get("returnTo")), q.Get("fresh") == "1")
	if err != nil {
		s.refuse(w, r, err)
		return
	}
	sealed, err := s.sealAttempt(attempt)
	if err == nil && len(sealed) > maxAttemptCookie {
		attempt.ReturnTo = "/"
		sealed, err = s.sealAttempt(attempt)
	}
	if err != nil {
		s.refuse(w, r, fmt.Errorf("seal the sign-in attempt: %w", err))
		return
	}
	s.setCookie(w, attemptCookiePrefix+attempt.State[:stateInName], sealed, int(time.Until(attempt.Expires).Seconds()))
	http.Redirect(w, r, target, http.StatusSeeOther)
}

// callback finishes the sign-in when the provider sends the browser back.
func (s *server) callback(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	attempt, ok := s.takeAttempt(w, r, q.Get("state"))
	if !ok {
		// Mostly a reload of this address after the sign-in has worked.
		if _, err := s.current(w, r); err == nil {
			http.Redirect(w, r, "/", http.StatusSeeOther)
			return
		}
		s.refuse(w, r, errors.New("no sign-in attempt of this browser has this state"))
		return
	}
	if q.Has("error") {
		s.refuse(w, r, errors.New("the provider answered "+errorCode(q.Get("error"))))
		return
	}
	person, err := s.Provider.Finish(r.Context(), attempt, q.Get("code"))
	if errors.Is(err, signin.ErrNotAuthorized) {
		s.refuse(w, r, err, slog.String("person", person.Sub))
		return
	}
	if err != nil {
		s.refuse(w, r, err)
		return
	}
	cookie, err := s.Sessions.Create(r.Context(), person.Sub, person.DisplayName, person.RefreshToken)
	if err != nil {
		s.refuse(w, r, err)
		return
	}
	if old := s.sessionCookie(r); old != "" {
		if _, err := s.deleteSession(r, old); err != nil && !errors.Is(err, session.ErrNotFound) {
			s.Log.Error("the replaced session cannot be deleted", "requestId", requestID(r), "err", err)
		}
	}
	s.setCookie(w, sessionCookieName, cookie, 0)
	s.event(r, "signed_in", slog.String("person", person.Sub))
	// Not http.Redirect: it rewrites the path, and only the path as it is was checked.
	w.Header().Set("Location", attempt.ReturnTo)
	w.WriteHeader(http.StatusSeeOther)
}

// refuse sends the browser to the login page with one of three plain reasons.
// The exact one goes to the log only, with whatever else is known.
func (s *server) refuse(w http.ResponseWriter, r *http.Request, err error, known ...slog.Attr) {
	reason := "sign-in-failed"
	switch {
	case errors.Is(err, signin.ErrNotAuthorized):
		reason = "not-authorized"
	case errors.Is(err, signin.ErrUnavailable):
		reason = "provider-unavailable"
	}
	s.event(r, "sign_in_refused", append(known, slog.String("reason", err.Error()))...)
	http.Redirect(w, r, "/login?reason="+reason, http.StatusSeeOther)
}

type sessionAnswer struct {
	EnvironmentName string         `json:"environmentName"`
	Provider        providerAnswer `json:"provider"`
	// "unconfirmed" when the session may exist but can't be confirmed now;
	// the browser keeps it and asks again rather than signing in anew.
	Status string        `json:"status,omitempty"`
	Person *personAnswer `json:"person,omitempty"`
}

type providerAnswer struct {
	DisplayName string `json:"displayName"`
}

type personAnswer struct {
	ID          string `json:"id"`
	DisplayName string `json:"displayName"`
}

// session answers 200 always: the login page needs the names most when nobody
// is signed in or something is down.
func (s *server) session(w http.ResponseWriter, r *http.Request) {
	a := sessionAnswer{
		EnvironmentName: s.Config.EnvironmentName,
		Provider:        providerAnswer{s.Config.OIDC.DisplayName},
	}
	person, err := s.current(w, r)
	switch {
	case err == nil:
		a.Person = &personAnswer{person.Sub, person.DisplayName}
	case errors.Is(err, session.ErrNotFound), errors.Is(err, session.ErrEnded):
	default:
		a.Status = "unconfirmed"
	}
	writeJSON(w, a)
}

// logout ends the session and says where the browser can end the provider's.
func (s *server) logout(w http.ResponseWriter, r *http.Request) {
	endSessionURL := ""
	if cookie := s.sessionCookie(r); cookie != "" {
		sub, err := s.deleteSession(r, cookie)
		switch {
		case err == nil:
			s.event(r, "signed_out", slog.String("person", sub))
			endSessionURL = s.Provider.EndSessionURL(r.Context())
		case !errors.Is(err, session.ErrNotFound):
			s.Log.Error("the session cannot be deleted", "requestId", requestID(r), "err", err)
			problem(w, r, http.StatusServiceUnavailable, "session_unavailable",
				"You are still signed in: the session can't be ended at the moment. Try again in a few minutes.")
			return
		}
		s.setCookie(w, sessionCookieName, "", -1)
	}
	if endSessionURL == "" {
		endSessionURL = "/login"
	}
	writeJSON(w, map[string]string{"endSessionUrl": endSessionURL})
}

// deleteSession goes on when the browser drops the request: whoever closes the
// page right after signing out must not leave a live session behind. The store
// has a limit of its own.
func (s *server) deleteSession(r *http.Request, cookie string) (sub string, err error) {
	return s.Sessions.Delete(context.WithoutCancel(r.Context()), cookie)
}

func (s *server) sealAttempt(a signin.Attempt) (string, error) {
	plain, err := json.Marshal(a)
	if err != nil {
		return "", err
	}
	return session.Seal(s.Config.Session.Key, attemptPurpose, plain)
}

// takeAttempt returns this browser's attempt with the given state and removes
// its cookie, so that it serves once.
func (s *server) takeAttempt(w http.ResponseWriter, r *http.Request, state string) (signin.Attempt, bool) {
	if len(state) < stateInName {
		return signin.Attempt{}, false
	}
	name := attemptCookiePrefix + state[:stateInName]
	c, err := r.Cookie(s.cookieName(name))
	if err != nil {
		return signin.Attempt{}, false
	}
	s.setCookie(w, name, "", -1)
	plain, err := session.Unseal(s.Config.Session.Key, attemptPurpose, c.Value)
	if err != nil {
		return signin.Attempt{}, false
	}
	var a signin.Attempt
	if json.Unmarshal(plain, &a) != nil || subtle.ConstantTimeCompare([]byte(a.State), []byte(state)) != 1 {
		return signin.Attempt{}, false
	}
	return a, true
}

// cookieName adds the prefix that makes browsers insist on Secure, Path=/ and
// no Domain, so that no other host can set the cookie. It needs HTTPS.
func (s *server) cookieName(name string) string {
	if s.Config.SecureCookies() {
		return "__Host-" + name
	}
	return name
}

// setCookie sets a cookie for maxAge seconds, until the browser closes (0), or
// removes it (-1).
func (s *server) setCookie(w http.ResponseWriter, name, value string, maxAge int) {
	http.SetCookie(w, &http.Cookie{
		Name: s.cookieName(name), Value: value, Path: "/", MaxAge: maxAge,
		HttpOnly: true, Secure: s.Config.SecureCookies(), SameSite: http.SameSiteLaxMode,
	})
}

// sessionCookie is the value of the session cookie, "" when there is none.
func (s *server) sessionCookie(r *http.Request) string {
	c, err := r.Cookie(s.cookieName(sessionCookieName))
	if err != nil {
		return ""
	}
	return c.Value
}

// returnPath returns raw without its fragment if it is at most maxReturnPath
// bytes long and leads to a page of the dashboard, else "/". Only characters
// that can stand in an address are accepted, and no "\": browsers drop tabs and
// newlines and read "\" as "/", so "/\t/host" leads to another host.
func returnPath(raw string) string {
	if len(raw) > maxReturnPath {
		return "/"
	}
	raw, _, _ = strings.Cut(raw, "#")
	if !strings.HasPrefix(raw, "/") || strings.HasPrefix(raw, "//") ||
		strings.ContainsFunc(raw, func(c rune) bool { return c <= 0x20 || c >= 0x7f || c == '\\' }) {
		return "/"
	}
	u, err := url.Parse(raw)
	if err != nil {
		return "/"
	}
	// Browsers resolve dot segments, plain or encoded, in another way than
	// path.Clean, so none is accepted. Addresses a browser shows have none.
	if slices.ContainsFunc(strings.Split(u.Path, "/"), func(seg string) bool { return seg == "." || seg == ".." }) {
		return "/"
	}
	// The router joins repeated slashes and decodes each segment. Decoding
	// everything first also refuses spellings it would not take for its own.
	p := path.Clean(u.Path)
	if p == "/login" || p == "/auth" || p == "/api" || strings.HasPrefix(p, "/auth/") || strings.HasPrefix(p, "/api/") {
		return "/"
	}
	return raw
}

// errorCode makes the provider's error code, which anyone can put into the
// address, safe to log.
func errorCode(v string) string {
	v = strings.Map(func(c rune) rune {
		if (c >= 'a' && c <= 'z') || c == '_' {
			return c
		}
		return -1
	}, v)
	return v[:min(len(v), 64)]
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}
