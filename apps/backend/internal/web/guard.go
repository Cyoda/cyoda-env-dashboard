package web

import (
	"context"
	"errors"
	"log/slog"
	"mime"
	"net/http"
	"net/url"
	"strings"

	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/session"
	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/signin"
)

// signedIn lets a request through only with a live session, and hands that
// session to next.
func (s *server) signedIn(next func(http.ResponseWriter, *http.Request, *session.Session)) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		person, err := s.current(w, r)
		switch {
		case err == nil:
			next(w, r, person)
		case errors.Is(err, session.ErrEnded):
			problem(w, r, http.StatusUnauthorized, "access_ended", "Your access to this dashboard has ended.")
		case errors.Is(err, session.ErrNotFound):
			problem(w, r, http.StatusUnauthorized, "signed_out", "Sign in to continue.")
		case errors.Is(err, session.ErrUnknown):
			problem(w, r, http.StatusServiceUnavailable, "access_check_unavailable",
				"Your access can't be confirmed at the moment. Try again in a few minutes.")
		default:
			problem(w, r, http.StatusServiceUnavailable, "session_unavailable",
				"Your session can't be read at the moment. Try again in a few minutes.")
		}
	})
}

// current returns the session of the request, or an error of session.Store.Current.
//
// Only the request that ended a session removes the cookie. One that merely
// finds no session must not: a sign-in in another tab may have replaced the
// session meanwhile, and the removal would hit the new cookie of the same name.
func (s *server) current(w http.ResponseWriter, r *http.Request) (*session.Session, error) {
	var ended refusal
	person, err := s.Sessions.Current(r.Context(), s.sessionCookie(r), s.check(r, &ended))
	switch {
	case err == nil, errors.Is(err, session.ErrNotFound), errors.Is(err, session.ErrUnknown):
	case errors.Is(err, session.ErrEnded):
		s.setCookie(w, sessionCookieName, "", -1)
		s.event(r, "session_ended", slog.String("person", ended.sub), slog.String("reason", ended.reason))
	case r.Context().Err() == nil: // a request the browser dropped is no fault
		s.Log.Error("the session cannot be read", "requestId", requestID(r), "err", err)
	}
	return person, err
}

type refusal struct{ sub, reason string }

// check asks the provider whether the person still has access. It only notes a
// refusal: the session has not ended before the store has deleted it.
func (s *server) check(r *http.Request, noted *refusal) session.Check {
	return func(ctx context.Context, sub, refreshToken string) (session.Verdict, string) {
		renewed, err := s.Provider.Recheck(ctx, sub, refreshToken)
		switch {
		case err == nil:
			return session.Allowed, renewed
		case errors.Is(err, signin.ErrUnavailable):
			s.Log.Warn("access cannot be rechecked", "requestId", requestID(r), "person", sub, "err", err)
			return session.Unknown, renewed
		}
		*noted = refusal{sub, err.Error()}
		return session.Refused, ""
	}
}

// sameOrigin refuses writes that another site made the browser send. Current
// browsers send Origin with every write, so a request without the two headers
// comes from something else, which no other site can steer. The JSON rule is a
// second line: browsers send JSON to another site only with its permission.
func sameOrigin(publicOrigin string, next http.Handler) http.Handler {
	own, known := parseOrigin(publicOrigin)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet || r.Method == http.MethodHead {
			next.ServeHTTP(w, r)
			return
		}
		allowed := known
		for _, site := range r.Header.Values("Sec-Fetch-Site") {
			allowed = allowed && site == "same-origin"
		}
		for _, v := range r.Header.Values("Origin") {
			o, ok := parseOrigin(v)
			allowed = allowed && ok && o == own
		}
		if !allowed {
			problem(w, r, http.StatusForbidden, "cross_site", "This request did not come from the dashboard.")
			return
		}
		// The length is -1 when it is unknown.
		if r.ContentLength != 0 {
			if t, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || t != "application/json" {
				problem(w, r, http.StatusUnsupportedMediaType, "unsupported_media_type", "The request body must be JSON.")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

type origin struct{ scheme, host, port string }

// parseOrigin fails for "null" and everything else that is not scheme://host[:port].
func parseOrigin(v string) (origin, bool) {
	u, err := url.Parse(v)
	if err != nil || u.Host == "" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" || (u.Scheme != "http" && u.Scheme != "https") {
		return origin{}, false
	}
	o := origin{u.Scheme, strings.ToLower(u.Hostname()), u.Port()}
	if o.port == "" {
		o.port = map[string]string{"http": "80", "https": "443"}[o.scheme]
	}
	return o, true
}
