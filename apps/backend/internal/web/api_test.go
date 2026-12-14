package web

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const anID = "0b5c2e9a-3f1d-11ee-be56-0242ac120002"

// call sends a request to /api as it is, with JSON if there is a body.
func (b *browser) call(method, pathAndQuery, body string, header ...string) answer {
	b.s.t.Helper()
	req := b.request(context.Background(), method, pathAndQuery, body)
	for i := 0; i < len(header); i += 2 {
		req.Header.Set(header[i], header[i+1])
	}
	resp, err := b.client.Do(req)
	if err != nil {
		b.s.t.Fatal(err)
	}
	defer resp.Body.Close()
	got, err := io.ReadAll(resp.Body)
	if err != nil {
		b.s.t.Fatal(err)
	}
	return answer{resp, string(got)}
}

func (b *browser) request(ctx context.Context, method, pathAndQuery, body string) *http.Request {
	b.s.t.Helper()
	req, err := http.NewRequestWithContext(ctx, method, b.s.url+pathAndQuery, strings.NewReader(body))
	if err != nil {
		b.s.t.Fatal(err)
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	return req
}

func TestWriteEvent(t *testing.T) {
	s := newStack(t)
	status := 200
	s.cyoda.Handle(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(status)
		_, _ = io.WriteString(w, "cyoda's answer")
	}))
	b := s.browser()
	b.signIn()

	for _, c := range []struct {
		method, path, pattern string
		params                map[string]any
	}{
		{"POST", "/model/Purchase%20Order/1/workflow/import", "/model/{name}/{version}/workflow/import", map[string]any{"name": "Purchase Order", "version": "1"}},
		{"PUT", "/entity/JSON/" + anID, "/entity/JSON/{id}", map[string]any{"id": anID}},
		{"PUT", "/entity/JSON/" + anID + "/Approve%20it", "/entity/JSON/{id}/{transition}", map[string]any{"id": anID, "transition": "Approve it"}},
		{"DELETE", "/entity/" + anID, "/entity/{id}", map[string]any{"id": anID}},
	} {
		for _, status = range []int{200, 409} {
			before := len(s.log.events(t, "write"))
			a := b.call(c.method, "/api"+c.path+"?q=IN-QUERY", `{"a":"IN-BODY"}`)
			if a.StatusCode != status || a.body != "cyoda's answer" {
				t.Errorf("%s %s: %d %q", c.method, c.path, a.StatusCode, a.body)
			}
			events := s.log.events(t, "write")[before:]
			if len(events) != 1 {
				t.Errorf("%s %s: %d events", c.method, c.path, len(events))
				continue
			}
			e := events[0]
			if e["msg"] != "audit" || e["person"] != "alice" || e["method"] != c.method || e["pattern"] != c.pattern ||
				fmt.Sprint(e["params"]) != fmt.Sprint(c.params) || e["status"] != float64(status) ||
				e["environment"] != "sandbox" || e["requestId"] != a.Header.Get("X-Request-Id") {
				t.Errorf("event %v", e)
			}
		}
	}

	// Not answered by cyoda, but still somebody's attempt.
	before := len(s.log.events(t, "write"))
	status = 401
	wantProblem(t, b.call("DELETE", "/api/entity/"+anID, ""), 502, "cyoda_refused")
	wantProblem(t, b.call("POST", "/api/model/Order/1/workflow/import", strings.Repeat(" ", 10<<20+1)), 413, "body_too_large")
	if e := s.log.events(t, "write")[before:]; len(e) != 2 || e[0]["status"] != float64(502) || e[1]["status"] != float64(413) {
		t.Errorf("events %v", e)
	}

	status, before = 200, len(s.log.events(t, "write"))
	for _, path := range []string{"/model/", "/model/export/SIMPLE_VIEW/Order/1", "/model/Order/1/workflow/export",
		"/entity/Order/1", "/entity/" + anID, "/entity/" + anID + "/changes", "/audit/entity/" + anID} {
		if a := b.call("GET", "/api"+path, ""); a.StatusCode != 200 {
			t.Errorf("GET %s: %d", path, a.StatusCode)
		}
	}
	if a := b.call("POST", "/api/search/direct/Order/1", `{}`); a.StatusCode != 200 {
		t.Errorf("search: %d", a.StatusCode)
	}
	if n := len(s.log.events(t, "write")) - before; n != 0 {
		t.Errorf("%d events for reads", n)
	}
	for _, secret := range []string{"IN-QUERY", "IN-BODY", "cyoda-token", "Bearer"} {
		if strings.Contains(s.log.String(), secret) {
			t.Errorf("the log has %q", secret)
		}
	}
}

func TestWriteEventWhenTheBrowserGoesAway(t *testing.T) {
	s := newStack(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s.cyoda.Handle(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		cancel()
		<-r.Context().Done()
	}))
	b := s.browser()
	b.signIn()
	if resp, err := b.client.Do(b.request(ctx, "DELETE", "/api/entity/"+anID, "")); err == nil {
		resp.Body.Close()
		t.Fatal("the request was answered")
	}
	for end := time.Now().Add(10 * time.Second); len(s.log.events(t, "write")) == 0 && time.Now().Before(end); {
		time.Sleep(10 * time.Millisecond)
	}
	if e := s.log.events(t, "write"); len(e) != 1 || e[0]["status"] != float64(499) || e[0]["person"] != "alice" {
		t.Errorf("events %v", e)
	}
}

// headerPanics is a ResponseWriter that fails when the answer starts.
type headerPanics struct{ http.ResponseWriter }

func (headerPanics) WriteHeader(int) { panic("boom") }

type bodyPanics struct{}

func (bodyPanics) Read([]byte) (int, error) { panic("boom") }

func TestWriteEventWhenServePanics(t *testing.T) {
	s := newStack(t)
	s.cyoda.Handle(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusCreated)
		_, _ = io.WriteString(w, "{")
		w.(http.Flusher).Flush()
		panic(http.ErrAbortHandler)
	}))
	b := s.browser()
	b.signIn()
	rec := func() http.ResponseWriter { return httptest.NewRecorder() }
	for name, c := range map[string]struct {
		w      http.ResponseWriter
		body   io.Reader
		panics any
		status int
	}{
		// A recorder has no connection to cut, so Serve has to panic.
		"the answer breaks off": {rec(), strings.NewReader("{}"), http.ErrAbortHandler, 201},
		"after cyoda's answer":  {headerPanics{rec()}, strings.NewReader("{}"), "boom", 201},
		"before the call":       {rec(), bodyPanics{}, "boom", 0},
	} {
		before := len(s.log.events(t, "write"))
		r := httptest.NewRequest("PUT", "/api/entity/JSON/"+anID, c.body)
		r.Header.Set("Content-Type", "application/json")
		r.AddCookie(&http.Cookie{Name: sessionCookieName, Value: b.cookieValue(sessionCookieName)})
		got := func() (v any) {
			defer func() { v = recover() }()
			s.handler.ServeHTTP(c.w, r)
			return nil
		}()
		if got != c.panics {
			t.Errorf("%s: panic %v, want %v", name, got, c.panics)
		}
		if e := s.log.events(t, "write")[before:]; len(e) != 1 || e[0]["status"] != float64(c.status) || e[0]["person"] != "alice" {
			t.Errorf("%s: events %v, want one with status %d", name, e, c.status)
		}
	}
}

func TestNotAllowedIs404BeforeAnyToken(t *testing.T) {
	s := newStack(t)
	s.cyoda.Handle(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	refused := []struct{ method, path string }{
		{"GET", "/api"}, {"GET", "/api/"}, {"GET", "/api/clients"}, {"POST", "/api/clients"}, {"DELETE", "/api/entity/Order/1"},
		{"PATCH", "/api/entity/" + anID}, {"HEAD", "/api/model/"}, {"GET", "/api/entity/a%2Fb/1"},
		// The router would answer these with a redirect.
		{"GET", "/api//model/"}, {"GET", "/api/model//1/workflow/export"}, {"GET", "/api/x/../model/"}, {"GET", "/api/entity/%2e%2e/1"},
		{"GET", "/%61pi/model/"},
	}
	b := s.browser()
	for _, c := range append(refused, struct{ method, path string }{"GET", "/api/model/"}) {
		a := b.call(c.method, c.path, "")
		if c.method == "HEAD" {
			if a.StatusCode != 401 {
				t.Errorf("HEAD without a session: %d", a.StatusCode)
			}
			continue
		}
		if wantProblem(t, a, 401, "signed_out"); a.Header.Get("Cache-Control") != "no-store" {
			t.Errorf("%s %s: Cache-Control %q", c.method, c.path, a.Header.Get("Cache-Control"))
		}
	}

	b.signIn()
	for _, c := range refused {
		a := b.call(c.method, c.path, "")
		if c.method == "HEAD" {
			if a.StatusCode != 404 {
				t.Errorf("HEAD: %d", a.StatusCode)
			}
			continue
		}
		if wantProblem(t, a, 404, "not_found"); a.Header.Get("Cache-Control") != "no-store" {
			t.Errorf("%s %s: Cache-Control %q", c.method, c.path, a.Header.Get("Cache-Control"))
		}
	}
	if a, n := s.cyoda.Exchanges.Load(), len(s.cyoda.Calls()); a != 0 || n != 0 {
		t.Errorf("%d token requests and %d calls", a, n)
	}

	// Another site learns nothing, and changes nothing with the person's cookie.
	wantProblem(t, b.call("DELETE", "/api/entity/"+anID, "", "Origin", "https://evil.example"), 403, "cross_site")
	wantProblem(t, b.call("PUT", "/api/entity/JSON/"+anID, "a=1", "Content-Type", "text/plain"), 415, "unsupported_media_type")
	if n := len(s.cyoda.Calls()); n != 0 {
		t.Errorf("%d calls", n)
	}
	if a := b.call("GET", "/api/model/", ""); a.StatusCode != 200 || len(s.cyoda.Calls()) != 1 || s.cyoda.Calls()[0].Subject != "alice" {
		t.Errorf("an allowed call: %d", a.StatusCode)
	}
}
