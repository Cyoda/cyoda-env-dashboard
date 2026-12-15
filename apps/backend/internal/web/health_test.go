package web

import (
	"context"
	"errors"
	"net/url"
	"strings"
	"testing"
)

func TestHealth(t *testing.T) {
	failing := newTestHandler(t, func(context.Context) error { return errors.New("db password wrong") })
	healthy := newTestHandler(t, nil)

	if rec := do(failing, "GET", "/health/live"); rec.Code != 200 {
		t.Errorf("live: %d", rec.Code)
	}
	if rec := do(healthy, "GET", "/health/ready"); rec.Code != 200 {
		t.Errorf("ready ok: %d", rec.Code)
	}
	rec := do(failing, "GET", "/health/ready")
	if rec.Code != 503 {
		t.Errorf("ready failing: %d", rec.Code)
	}
	if strings.Contains(rec.Body.String(), "password") {
		t.Errorf("body carries error text: %q", rec.Body.String())
	}
	// A probe with a typo must fail, not get the web build's index.html.
	for _, p := range []string{"/health/", "/health/lvie", "/health/live/x", "/health/ready/"} {
		if rec := do(healthy, "GET", p); rec.Code != 404 || strings.Contains(rec.Body.String(), "INDEX") {
			t.Errorf("%s: %d %q", p, rec.Code, rec.Body.String())
		}
	}
}

func TestStrictTransportSecurity(t *testing.T) {
	paths := []string{"/", "/health/live", "/health/x", "/auth/session", "/api/x", "/assets/none.js"}
	for host, want := range map[string]bool{
		"dashboard.example": true,
		"10.0.0.1:8443":     true,
		// HSTS holds for every port of a host: it would force https on all of
		// the person's local servers.
		"localhost:5180": false,
		"LocalHost":      false,
		"127.0.0.1:5180": false,
		"127.0.0.2":      false,
		"[::1]:5180":     false,
	} {
		h := newTestHandlerAt(t, nil, &url.URL{Scheme: "https", Host: host})
		for _, p := range paths {
			got := do(h, "GET", p).Header().Values("Strict-Transport-Security")
			if want && (len(got) != 1 || got[0] != "max-age=31536000") || !want && len(got) != 0 {
				t.Errorf("https://%s%s: %q", host, p, got)
			}
		}
	}
	http := newTestHandler(t, nil)
	for _, p := range paths {
		if got := do(http, "GET", p).Header().Values("Strict-Transport-Security"); len(got) != 0 {
			t.Errorf("http %s: %q", p, got)
		}
	}
}
