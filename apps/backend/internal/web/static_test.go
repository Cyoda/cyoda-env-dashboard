package web

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/config"
)

func newTestHandler(t *testing.T, ready func(context.Context) error) http.Handler {
	t.Helper()
	return newTestHandlerAt(t, ready, "http")
}

// newTestHandlerAt is newTestHandler with a public address of the given scheme.
func newTestHandlerAt(t *testing.T, ready func(context.Context) error, scheme string) http.Handler {
	t.Helper()
	root := t.TempDir()
	dir := filepath.Join(root, "web")
	if err := os.MkdirAll(filepath.Join(dir, "assets"), 0o755); err != nil {
		t.Fatal(err)
	}
	must := func(p, c string) {
		if err := os.WriteFile(p, []byte(c), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	must(filepath.Join(dir, "index.html"), "<html>INDEX</html>")
	must(filepath.Join(dir, "assets", "app-abc.js"), "console.log(1)")
	must(filepath.Join(root, "config"), "OUTSIDE")
	if ready == nil {
		ready = func(context.Context) error { return nil }
	}
	return New(Deps{
		Config: &config.Config{WebDir: dir, PublicURL: &url.URL{Scheme: scheme, Host: "localhost:5180"}},
		Log:    slog.New(slog.NewTextHandler(io.Discard, nil)),
		Ready:  ready,
	})
}

func do(h http.Handler, method, path string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(method, path, nil))
	return rec
}

func TestStaticFiles(t *testing.T) {
	h := newTestHandler(t, nil)
	for _, p := range []string{"/", "/workflows"} {
		rec := do(h, "GET", p)
		if rec.Code != 200 || !strings.Contains(rec.Body.String(), "INDEX") {
			t.Errorf("GET %s: %d %q", p, rec.Code, rec.Body.String())
		}
		if got := rec.Header().Get("Cache-Control"); got != "no-cache" {
			t.Errorf("GET %s Cache-Control %q", p, got)
		}
	}

	rec := do(h, "GET", "/assets/app-abc.js")
	if rec.Code != 200 || rec.Header().Get("Cache-Control") != "public, max-age=31536000, immutable" {
		t.Errorf("asset: %d %q", rec.Code, rec.Header().Get("Cache-Control"))
	}

	rec = do(h, "GET", "/assets/gone-xyz.js")
	if rec.Code != 404 || strings.Contains(rec.Body.String(), "INDEX") {
		t.Errorf("missing asset: %d %q", rec.Code, rec.Body.String())
	}

	for _, p := range []string{"/../config", "/%2e%2e/config", "/assets/../../config"} {
		rec = do(h, "GET", p)
		if strings.Contains(rec.Body.String(), "OUTSIDE") {
			t.Errorf("GET %s served a file outside the web dir", p)
		}
	}

	rec = do(h, "POST", "/workflows")
	if rec.Code != 405 {
		t.Errorf("POST: %d", rec.Code)
	}
}

func TestUnknownBackendPathsAreProblems(t *testing.T) {
	h := newTestHandler(t, nil)
	// Without a session the allow-list of /api/ does not show.
	for p, status := range map[string]int{"/api/nothing": 401, "/auth/nothing": 404} {
		rec := do(h, "GET", p)
		if rec.Code != status || strings.Contains(rec.Body.String(), "INDEX") {
			t.Fatalf("GET %s: %d %q", p, rec.Code, rec.Body.String())
		}
		if ct := rec.Header().Get("Content-Type"); ct != "application/problem+json" {
			t.Errorf("GET %s content type %q", p, ct)
		}
		var body map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		if body["status"] != float64(status) || body["code"] == "" || body["detail"] == "" ||
			body["title"] == "" || body["requestId"] != rec.Header().Get("X-Request-Id") {
			t.Errorf("problem body: %v", body)
		}
	}
}
