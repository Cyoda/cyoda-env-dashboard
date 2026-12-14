package testkit

import (
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
)

func plantToken(t *testing.T, c *Cyoda, sub string) string {
	t.Helper()
	// The package cannot import the dashboard's exchange, so record a token as the exchange does.
	c.mu.Lock()
	defer c.mu.Unlock()
	tok := "planted-" + sub
	c.tokens[tok] = sub
	return tok
}

func do(t *testing.T, method, url, token, body string, rawHeader ...string) (*http.Response, string) {
	t.Helper()
	req, err := http.NewRequest(method, url, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if len(rawHeader) == 2 {
		req.Header.Set(rawHeader[0], rawHeader[1])
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res, string(b)
}

func TestCyodaDataCalls(t *testing.T) {
	c := NewCyoda(t)
	c.Handle(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusTeapot)
	}))
	tok := plantToken(t, c, "alice")

	if res, _ := do(t, "GET", c.URL+"/api/entity/x", "", ""); res.StatusCode != 401 {
		t.Fatalf("no token: %d", res.StatusCode)
	}
	if res, _ := do(t, "GET", c.URL+"/api/entity/x", "nope", ""); res.StatusCode != 401 {
		t.Fatalf("unknown token: %d", res.StatusCode)
	}
	if res, _ := do(t, "GET", c.URL+"/api/entity/x", "", "", "Authorization", tok); res.StatusCode != 401 {
		t.Fatalf("token without Bearer prefix: %d", res.StatusCode)
	}
	refused := c.Calls()
	if len(refused) != 3 {
		t.Fatalf("want 3 refused calls, got %d", len(refused))
	}
	for _, r := range refused {
		if !r.Refused || r.Subject != "" {
			t.Fatalf("wrong record of a refused call: %+v", r)
		}
	}

	res, _ := do(t, "POST", c.URL+"/api/entity/a%2Fb?x=1&y=%20", tok, "payload")
	if res.StatusCode != http.StatusTeapot {
		t.Fatalf("handler not reached: %d", res.StatusCode)
	}
	calls := c.Calls()[3:]
	if len(calls) != 1 {
		t.Fatalf("want 1 call, got %d", len(calls))
	}
	got := calls[0]
	if got.Method != "POST" || got.Path != "/api/entity/a%2Fb" || got.Query != "x=1&y=%20" ||
		string(got.Body) != "payload" || got.Subject != "alice" || got.Refused || got.Header.Get("Authorization") != "Bearer "+tok {
		t.Fatalf("wrong record: %+v", got)
	}

	c.RevokeTokens()
	if res, _ := do(t, "GET", c.URL+"/api/entity/x", tok, ""); res.StatusCode != 401 {
		t.Fatalf("revoked token: %d", res.StatusCode)
	}
}

func TestCyodaIsSafeForConcurrentUse(t *testing.T) {
	c := NewCyoda(t)
	c.Handle(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	tok := plantToken(t, c, "alice")
	var wg sync.WaitGroup
	for range 20 {
		wg.Go(func() {
			do(t, "GET", c.URL+"/api/x", tok, "")
			_ = c.Calls()
		})
	}
	wg.Wait()
	if len(c.Calls()) != 20 {
		t.Fatalf("got %d calls", len(c.Calls()))
	}
}
