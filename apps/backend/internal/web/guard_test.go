package web

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestGuard(t *testing.T) {
	t.Run("no session", func(t *testing.T) {
		s := newStack(t)
		b := s.browser()
		wantProblem(t, b.get("/probe"), 401, "signed_out")
		b.setCookies(&http.Cookie{Name: sessionCookieName, Value: "made-up", Path: "/"})
		wantProblem(t, b.get("/probe"), 401, "signed_out")
		// Another tab may just have signed in under the same cookie name.
		if len(b.get("/probe").Cookies()) != 0 {
			t.Error("a request without a session touches the cookie")
		}
	})

	t.Run("signed in", func(t *testing.T) {
		s := newStack(t)
		b := s.browser()
		b.signIn()
		if a := b.get("/probe"); a.StatusCode != 200 || a.body != "alice" {
			t.Errorf("%d %q", a.StatusCode, a.body)
		}
		s.clock.advance(6 * time.Minute)
		if a := b.get("/probe"); a.StatusCode != 200 || a.body != "alice" {
			t.Errorf("after a recheck: %d %q", a.StatusCode, a.body)
		}
	})

	t.Run("access refused", func(t *testing.T) {
		s := newStack(t)
		b := s.browser()
		b.signIn()
		cookie := b.cookieValue(sessionCookieName)
		s.provider.Claims = map[string]any{"sub": "alice"}
		s.clock.advance(6 * time.Minute)
		wantProblem(t, b.get("/probe"), 401, "access_ended")
		if b.cookieValue(sessionCookieName) != "" {
			t.Error("the cookie is still there")
		}
		b.setCookies(&http.Cookie{Name: sessionCookieName, Value: cookie, Path: "/"})
		wantProblem(t, b.get("/probe"), 401, "signed_out")
	})

	t.Run("provider down", func(t *testing.T) {
		s := newStack(t)
		b := s.browser()
		b.signIn()
		s.provider.TokenStatus = 503
		s.clock.advance(6 * time.Minute)
		if a := b.get("/probe"); a.StatusCode != 200 {
			t.Errorf("within the extra interval: %d", a.StatusCode)
		}
		s.clock.advance(5 * time.Minute)
		wantProblem(t, b.get("/probe"), 503, "access_check_unavailable")
		if b.cookieValue(sessionCookieName) == "" {
			t.Error("the cookie is gone")
		}
		s.provider.TokenStatus = 0
		s.clock.advance(time.Minute)
		if a := b.get("/probe"); a.StatusCode != 200 {
			t.Errorf("provider back: %d", a.StatusCode)
		}
	})

	// The provider replaces the refresh token and then fails: without the new
	// token the next recheck would be refused.
	t.Run("provider fails after replacing the refresh token", func(t *testing.T) {
		s := newStack(t)
		b := s.browser()
		b.signIn()
		s.provider.OmitRefreshIDToken, s.provider.UserInfoStatus = true, 503
		s.clock.advance(11 * time.Minute)
		wantProblem(t, b.get("/probe"), 503, "access_check_unavailable")
		s.provider.UserInfoStatus = 0
		s.clock.advance(time.Minute)
		if a := b.get("/probe"); a.StatusCode != 200 {
			t.Errorf("provider back: %d %s", a.StatusCode, a.body)
		}
	})

	t.Run("database down", func(t *testing.T) {
		s := newStack(t)
		b := s.browser()
		b.signIn()
		s.store.Close()
		wantProblem(t, b.get("/probe"), 503, "session_unavailable")
		if b.cookieValue(sessionCookieName) == "" {
			t.Error("the cookie is gone")
		}
	})
}

func TestSameOrigin(t *testing.T) {
	const own, jsonBody = "http://localhost:5180", `{"a":1}`
	type header map[string]string
	for name, c := range map[string]struct {
		header header
		body   string
		want   int
	}{
		"same-site":                 {header{"Sec-Fetch-Site": "same-site"}, "", 403},
		"cross-site":                {header{"Sec-Fetch-Site": "cross-site"}, "", 403},
		"opened by the person":      {header{"Sec-Fetch-Site": "none"}, "", 403},
		"own origin but cross-site": {header{"Sec-Fetch-Site": "cross-site", "Origin": own}, "", 403},
		"another port":              {header{"Origin": "http://localhost:5173"}, "", 403},
		"another port, same-origin": {header{"Origin": "http://localhost:5173", "Sec-Fetch-Site": "same-origin"}, "", 403},
		"another scheme":            {header{"Origin": "https://localhost:5180"}, "", 403},
		"another host":              {header{"Origin": "http://localhost.evil.example:5180"}, "", 403},
		"no port":                   {header{"Origin": "http://localhost"}, "", 403},
		"null":                      {header{"Origin": "null"}, "", 403},
		"more than an origin":       {header{"Origin": own + "/x"}, "", 403},
		"empty origin":              {header{"Origin": ""}, "", 403},
		"own origin, JSON":          {header{"Origin": own, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json"}, jsonBody, 200},
		"JSON with a charset":       {header{"Origin": own, "Content-Type": "application/json; charset=utf-8"}, jsonBody, 200},
		"text/plain":                {header{"Origin": own, "Content-Type": "text/plain"}, jsonBody, 415},
		"text/plain naming JSON":    {header{"Content-Type": "text/plain; a=application/json"}, jsonBody, 415},
		"form":                      {header{"Content-Type": "application/x-www-form-urlencoded"}, "a=1", 415},
		"multipart":                 {header{"Content-Type": "multipart/form-data; boundary=x"}, "--x--", 415},
		"no Content-Type":           {header{}, jsonBody, 415},
		"cross-site with text":      {header{"Sec-Fetch-Site": "cross-site", "Content-Type": "text/plain"}, "a", 403},
		"no body, no headers":       {header{}, "", 200},
	} {
		for _, method := range []string{"POST", "PUT", "DELETE"} {
			reached := false
			h := sameOrigin(own, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { reached = true }))
			var body io.Reader
			if c.body != "" {
				body = strings.NewReader(c.body)
			}
			r := httptest.NewRequest(method, "/api/x", body)
			for k, v := range c.header {
				r.Header.Set(k, v)
			}
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, r)
			if rec.Code != c.want || reached != (c.want == 200) {
				t.Errorf("%s %s: %d, reached %v, want %d", method, name, rec.Code, reached, c.want)
			}
			if c.want != 200 && rec.Header().Get("Content-Type") != "application/problem+json" {
				t.Errorf("%s %s: not a problem answer", method, name)
			}
		}
	}

	ok := http.HandlerFunc(func(http.ResponseWriter, *http.Request) {})
	send := func(public string, r *http.Request) int {
		rec := httptest.NewRecorder()
		sameOrigin(public, ok).ServeHTTP(rec, r)
		return rec.Code
	}
	for _, method := range []string{"GET", "HEAD"} {
		r := httptest.NewRequest(method, "/api/x", nil)
		r.Header.Set("Sec-Fetch-Site", "cross-site")
		r.Header.Set("Origin", "https://evil.example")
		if got := send(own, r); got != 200 {
			t.Errorf("%s from another site: %d", method, got)
		}
	}

	// A chunked body has no known length.
	r := httptest.NewRequest("POST", "/api/x", io.MultiReader(strings.NewReader("a")))
	if r.ContentLength != -1 {
		t.Fatalf("length %d", r.ContentLength)
	}
	if got := send(own, r); got != 415 {
		t.Errorf("chunked body without a type: %d", got)
	}

	// Two Origin headers must both be the dashboard's.
	r = httptest.NewRequest("POST", "/api/x", nil)
	r.Header["Origin"] = []string{own, "https://evil.example"}
	if got := send(own, r); got != 403 {
		t.Errorf("two origins: %d", got)
	}

	// A browser leaves out the default port and writes the host in lower case.
	for _, public := range []string{"https://Dash.example:443", "https://dash.example"} {
		r = httptest.NewRequest("POST", "/api/x", nil)
		r.Header.Set("Origin", "https://dash.example")
		if got := send(public, r); got != 200 {
			t.Errorf("public address %s: %d", public, got)
		}
	}
}
