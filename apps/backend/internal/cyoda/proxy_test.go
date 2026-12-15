package cyoda

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/testkit"
)

// front is a server that passes every request to a Proxy as alice, the way the
// dashboard does, and keeps the status Serve set.
type front struct {
	t        *testing.T
	cyoda    *testkit.Cyoda
	logs     *logBuf
	url      string
	statuses chan int

	// Set by options only, before the server starts.
	wrap  func(http.ResponseWriter) http.ResponseWriter
	after func() // runs after Serve
	base  context.Context
}

func newFront(t *testing.T, timeout time.Duration, h http.HandlerFunc, options ...func(*front)) *front {
	t.Helper()
	c := testkit.NewCyoda(t)
	c.Handle(h)
	return frontFor(t, c, c.URL+"/api", timeout, options...)
}

func frontFor(t *testing.T, c *testkit.Cyoda, base string, timeout time.Duration, options ...func(*front)) *front {
	t.Helper()
	tokens, logs := newTokens(t, c, newClock())
	u, err := url.Parse(base)
	if err != nil {
		t.Fatal(err)
	}
	p := NewProxy(u, tokens, timeout)
	f := &front{t: t, cyoda: c, logs: logs, statuses: make(chan int, 100)}
	f.wrap, f.after, f.base = func(w http.ResponseWriter) http.ResponseWriter { return w }, func() {}, context.Background()
	for _, o := range options {
		o(f)
	}
	srv := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		m, ok := Allowed(r.Method, strings.TrimPrefix(r.URL.EscapedPath(), "/api"))
		if !ok {
			t.Errorf("%s %s is not on the list", r.Method, r.URL)
			return
		}
		var status int
		defer func() { f.statuses <- status }()
		p.Serve(f.wrap(w), r, "alice", m, &status)
		f.after()
	}))
	// The server's own limits start before the session is checked, so they can
	// end before that of the call.
	srv.Config.ReadTimeout, srv.Config.WriteTimeout = timeout/2, timeout/2
	srv.Config.BaseContext = func(net.Listener) context.Context { return f.base }
	srv.Config.ErrorLog = log.New(io.Discard, "", 0) // the panics some tests cause
	srv.Start()
	t.Cleanup(srv.Close)
	f.url = srv.URL
	return f
}

func (f *front) status() int {
	f.t.Helper()
	select {
	case s := <-f.statuses:
		return s
	case <-time.After(10 * time.Second):
		f.t.Fatal("Serve does not return")
		return 0
	}
}

// send returns the answer with its body, and checks that Serve set its status.
func (f *front) send(method, pathAndQuery string, body io.Reader, header ...string) (*http.Response, string) {
	f.t.Helper()
	req, err := http.NewRequest(method, f.url, body)
	if err != nil {
		f.t.Fatal(err)
	}
	req.URL.Opaque = "//" + req.URL.Host + "/api" + pathAndQuery // as it is
	for i := 0; i < len(header); i += 2 {
		req.Header.Add(header[i], header[i+1])
	}
	res, err := (&http.Transport{DisableCompression: true, DisableKeepAlives: true}).RoundTrip(req)
	if err != nil {
		f.t.Fatal(err)
	}
	defer res.Body.Close()
	b, err := io.ReadAll(res.Body)
	if err != nil {
		f.t.Fatal(err)
	}
	if got := f.status(); got != res.StatusCode {
		f.t.Errorf("Serve set %d, the browser got %d", got, res.StatusCode)
	}
	return res, string(b)
}

func wantProblem(t *testing.T, res *http.Response, body string, status int, code string) {
	t.Helper()
	var v struct {
		Status              int
		Title, Detail, Code string
	}
	_ = json.Unmarshal([]byte(body), &v)
	if res.StatusCode != status || v.Status != status || v.Code != code || v.Title == "" || v.Detail == "" ||
		res.Header.Get("Content-Type") != "application/problem+json" || res.Header.Get("Cache-Control") != "no-store" {
		t.Errorf("answer %d %v %s, want %d %q", res.StatusCode, res.Header, body, status, code)
	}
}

func TestHeaders(t *testing.T) {
	f := newFront(t, time.Minute, func(w http.ResponseWriter, _ *http.Request) {
		h := w.Header()
		h.Set("Link", "</x>; rel=preload")
		h.Set("Set-Cookie", "early=1")
		w.WriteHeader(http.StatusEarlyHints)
		h.Del("Link")
		for k, v := range map[string]string{
			"Set-Cookie": "a=b", "WWW-Authenticate": `Bearer realm="cyoda"`, "Server": "cyoda-go", "Location": "http://cyoda:8080/x",
			"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Credentials": "true", "Cache-Control": "public, max-age=60",
			"X-Request-Id": "cyodas", "Clear-Site-Data": `"cookies"`, "Refresh": "0; url=http://cyoda:8080/",
			"Content-Type": "application/json", "Etag": `"7"`, "Retry-After": "3", "Trailer": "X-Late",
		} {
			h.Set(k, v)
		}
		_, _ = io.WriteString(w, "{}")
		w.(http.Flusher).Flush()
		h.Set("X-Late", "1")
		h.Set(http.TrailerPrefix+"Set-Cookie", "late=1")
	})
	res, body := f.send("PUT", "/entity/JSON/"+anID, strings.NewReader("{}"),
		"Cookie", "dashboard_session=secret", "Authorization", "Bearer browsers", "X-Tx-Token", "t", "Origin", "http://localhost:5180",
		"Referer", "http://localhost:5180/x", "X-Forwarded-For", "10.0.0.1", "X-Forwarded-Host", "evil.example", "Forwarded", "for=10.0.0.1",
		"Connection", "Upgrade, X-Other", "Upgrade", "websocket", "X-Other", "1", "Te", "trailers", "Idempotency-Key", "1",
		"Sec-Fetch-Site", "same-origin", "Proxy-Authorization", "Basic x",
		"Accept", "application/json", "Accept-Encoding", "gzip, br", "Accept-Language", "de", "Content-Type", "application/json",
		"If-Match", `"tx"`, "If-None-Match", `"tx2"`, "User-Agent", "Firefox")
	if res.StatusCode != 200 || body != "{}" {
		t.Fatalf("%d %q", res.StatusCode, body)
	}

	calls := f.cyoda.Calls()
	if len(calls) != 1 {
		t.Fatalf("%d calls", len(calls))
	}
	got := calls[0].Header
	// Content-Length and Connection: close are the backend's own.
	want := map[string]string{
		"Accept": "application/json", "Accept-Encoding": "gzip, br", "Accept-Language": "de", "Content-Type": "application/json",
		"If-Match": `"tx"`, "If-None-Match": `"tx2"`, "User-Agent": "Firefox", "Content-Length": "2", "Connection": "close",
	}
	for k, v := range want {
		if got.Get(k) != v {
			t.Errorf("cyoda got %s %q, want %q", k, got.Get(k), v)
		}
	}
	for k, v := range got {
		if _, ok := want[k]; !ok && k != "Authorization" {
			t.Errorf("cyoda got %s %q", k, v)
		}
	}
	if a := got["Authorization"]; len(a) != 1 || !strings.HasPrefix(a[0], "Bearer cyoda-token-") || calls[0].Subject != "alice" {
		t.Errorf("not called with alice's token alone")
	}

	if res.Header.Get("Content-Type") != "application/json" || res.Header.Get("Etag") != `"7"` || res.Header.Get("Retry-After") != "3" {
		t.Errorf("harmless headers are missing: %v", res.Header)
	}
	if cc := res.Header["Cache-Control"]; len(cc) != 1 || cc[0] != "no-store" {
		t.Errorf("Cache-Control %q", cc)
	}
	for _, k := range []string{"Set-Cookie", "WWW-Authenticate", "Server", "Location", "Access-Control-Allow-Origin",
		"Access-Control-Allow-Credentials", "X-Request-Id", "Clear-Site-Data", "Refresh", "Link", "Trailer"} {
		if v := res.Header.Values(k); len(v) != 0 {
			t.Errorf("the browser got %s %q", k, v)
		}
	}
	if len(res.Trailer) != 0 {
		t.Errorf("the browser got the trailers %v", res.Trailer)
	}

	// Without a User-Agent or Accept-Encoding of the browser none is made up.
	f.send("GET", "/model/", nil, "User-Agent", "")
	got = f.cyoda.Calls()[1].Header
	if got.Get("User-Agent") != "" || got.Get("Accept-Encoding") != "" {
		t.Errorf("made up: %v", got)
	}
}

func TestPassesThrough(t *testing.T) {
	var status int
	const answer = `{"detail":"cyoda's own words","code":"X"}` + "\n"
	f := newFront(t, time.Minute, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/problem+json; charset=utf-8")
		w.WriteHeader(status)
		_, _ = io.WriteString(w, answer)
	})
	const query = `a=1;b=2&c=%zz&d=%20+x&&e&=f&g="<>&a=1#h?`
	body := "{\"n\":1,\n \"s\":\"ä\"}"
	for _, status = range []int{200, 201, 400, 403, 404, 409, 500, 503} {
		res, got := f.send("POST", "/search/direct/Purchase%20Order%25/1?"+query, strings.NewReader(body), "Content-Type", "application/json; x=y")
		if res.StatusCode != status || got != answer || res.Header.Get("Content-Type") != "application/problem+json; charset=utf-8" {
			t.Errorf("%d: %d %v %q", status, res.StatusCode, res.Header, got)
		}
		calls := f.cyoda.Calls()
		c := calls[len(calls)-1]
		if c.Method != "POST" || c.Path != "/api/search/direct/Purchase%20Order%25/1" || c.Query != query ||
			string(c.Body) != body || c.Header.Get("Content-Type") != "application/json; x=y" {
			t.Errorf("cyoda got %s %s ? %s, %q, %v", c.Method, c.Path, c.Query, c.Body, c.Header)
		}
	}

	status = 200
	f.send("GET", "/model/", strings.NewReader("a body"))
	calls := f.cyoda.Calls()
	if c := calls[len(calls)-1]; len(c.Body) != 0 || c.Header.Get("Content-Length") != "" || c.Query != "" {
		t.Errorf("a GET was sent with a body: %q %v", c.Body, c.Header)
	}

	t.Run("compressed", func(t *testing.T) {
		f := newFront(t, time.Minute, func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Encoding", "gzip")
			_, _ = io.WriteString(w, "not really gzip")
		})
		if res, got := f.send("GET", "/model/", nil, "Accept-Encoding", "gzip"); got != "not really gzip" || res.Header.Get("Content-Encoding") != "gzip" {
			t.Errorf("%v %q", res.Header, got)
		}
	})

	t.Run("base path", func(t *testing.T) {
		f := frontFor(t, f.cyoda, f.cyoda.URL+"/api/a%2Fb/", time.Minute)
		f.send("GET", "/entity/Gr%c3%b6%C3%9Fe/1", nil)
		calls := f.cyoda.Calls()
		if got := calls[len(calls)-1].Path; got != "/api/a%2Fb/entity/Gr%c3%b6%C3%9Fe/1" {
			t.Errorf("called %s", got)
		}

		m, _ := Allowed("GET", "/model/")
		for base, want := range map[string]string{"": "/model/", "/": "/model/", "api": "/api/model/", "/api": "/api/model/"} {
			p := NewProxy(&url.URL{Scheme: "http", Host: "cyoda", Path: base}, nil, time.Minute)
			if got := p.address(m, &url.URL{}).RequestURI(); got != want {
				t.Errorf("base path %q: %s, want %s", base, got, want)
			}
		}
	})
}

func TestUnauthorizedRetriedOnce(t *testing.T) {
	body := strings.Repeat("0123456789", 10_000)
	put := func(f *front) (*http.Response, string) {
		return f.send("PUT", "/entity/JSON/"+anID, strings.NewReader(body))
	}

	t.Run("accepted the second time", func(t *testing.T) {
		f := newFront(t, time.Minute, func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "done") })
		f.send("GET", "/model/", nil)
		f.cyoda.RevokeTokens()
		if res, got := put(f); res.StatusCode != 200 || got != "done" {
			t.Errorf("%d %q", res.StatusCode, got)
		}
		calls := f.cyoda.Calls()[1:]
		if len(calls) != 2 || !calls[0].Refused || calls[1].Refused || string(calls[0].Body) != body || string(calls[1].Body) != body {
			t.Errorf("%d calls, or a body is not intact", len(calls))
		}
		if n := f.cyoda.Exchanges.Load(); n != 2 {
			t.Errorf("%d exchanges", n)
		}
	})

	t.Run("refused twice", func(t *testing.T) {
		f := newFront(t, time.Minute, func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("WWW-Authenticate", "Bearer")
			http.Error(w, "cyoda says no", http.StatusUnauthorized)
		})
		res, got := put(f)
		wantProblem(t, res, got, 502, "cyoda_refused")
		if res.Header.Get("WWW-Authenticate") != "" || strings.Contains(got, "cyoda says no") {
			t.Errorf("cyoda's 401 shows: %v %s", res.Header, got)
		}
		calls := f.cyoda.Calls()
		if len(calls) != 2 || string(calls[0].Body) != body || string(calls[1].Body) != body {
			t.Errorf("%d calls, want exactly 2 with the whole body", len(calls))
		}
	})
}

// A server that refuses a call without reading its body closes the connection
// while the body is still on its way.
func TestUnauthorizedBeforeTheBodyIsRead(t *testing.T) {
	for name, size := range map[string]int{"1 MiB": 1 << 20, "10 MiB": 10 << 20} {
		t.Run(name, func(t *testing.T) {
			body := bytes.Repeat([]byte("0123456789abcdef"), size/16)
			var mu sync.Mutex
			var calls, intact int
			var refused string
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				mu.Lock()
				defer mu.Unlock()
				token := r.Header.Get("Authorization")
				if calls++; calls%2 == 1 {
					refused = token
					w.WriteHeader(http.StatusUnauthorized)
					return
				}
				if got, err := io.ReadAll(r.Body); err == nil && bytes.Equal(got, body) && token != refused {
					intact++
				}
			}))
			defer srv.Close()
			f := frontFor(t, testkit.NewCyoda(t), srv.URL+"/api", time.Minute)
			failed := 0
			const n = 20
			for range n {
				mu.Lock()
				calls = 0
				mu.Unlock()
				res, _ := f.send("POST", "/model/Order/1/workflow/import", bytes.NewReader(body))
				mu.Lock()
				if res.StatusCode != 200 || calls != 2 {
					failed++
				}
				mu.Unlock()
			}
			if failed != 0 || intact != n {
				t.Errorf("%d of %d calls failed, %d bodies arrived intact", failed, n, intact)
			}
		})
	}
}

func TestExpectContinue(t *testing.T) {
	t.Run("only with a large body", func(t *testing.T) {
		f := newFront(t, time.Minute, func(http.ResponseWriter, *http.Request) {})
		for size, want := range map[int]string{0: "", 2: "", 64 << 10: "", 64<<10 + 1: "100-continue"} {
			before := len(f.cyoda.Calls())
			f.send("PUT", "/entity/JSON/"+anID, bytes.NewReader(make([]byte, size)))
			if got := f.cyoda.Calls()[before:]; len(got) != 1 || got[0].Header.Get("Expect") != want || len(got[0].Body) != size {
				t.Errorf("%d bytes: %d calls, Expect %q, want %q", size, len(got), got[0].Header.Get("Expect"), want)
			}
		}
	})

	// raw serves each connection with h and counts them.
	raw := func(t *testing.T, h func(net.Conn, *http.Request)) (f *front, conns *atomic.Int64) {
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { ln.Close() })
		conns = &atomic.Int64{}
		go func() {
			for {
				conn, err := ln.Accept()
				if err != nil {
					return
				}
				conns.Add(1)
				go func() {
					defer conn.Close()
					if r, err := http.ReadRequest(bufio.NewReader(conn)); err == nil {
						h(conn, r)
					}
				}()
			}
		}()
		return frontFor(t, testkit.NewCyoda(t), "http://"+ln.Addr().String()+"/api", time.Minute), conns
	}
	body := bytes.Repeat([]byte("x"), 1<<20)

	t.Run("a server that never sends 100", func(t *testing.T) {
		got := make(chan []byte, 1)
		f, conns := raw(t, func(conn net.Conn, r *http.Request) {
			b, _ := io.ReadAll(r.Body)
			got <- b
			_, _ = io.WriteString(conn, "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n")
		})
		if res, _ := f.send("PUT", "/entity/JSON/"+anID, bytes.NewReader(body)); res.StatusCode != 200 || conns.Load() != 1 || !bytes.Equal(<-got, body) {
			t.Errorf("%d after %d calls, or the body is not intact", res.StatusCode, conns.Load())
		}
	})

	// The first call may have run, so there must not be a second one.
	t.Run("a connection that breaks", func(t *testing.T) {
		for name, read := range map[string]int64{"before the body": 0, "within the body": 1000, "after the body": 1 << 20} {
			f, conns := raw(t, func(conn net.Conn, r *http.Request) {
				if read > 0 {
					_, _ = io.WriteString(conn, "HTTP/1.1 100 Continue\r\n\r\n")
					_, _ = io.CopyN(io.Discard, r.Body, read)
				}
			})
			res, got := f.send("PUT", "/entity/JSON/"+anID, bytes.NewReader(body))
			if wantProblem(t, res, got, 502, "cyoda_unreachable"); conns.Load() != 1 {
				t.Errorf("%s: %d calls", name, conns.Load())
			}
		}
	})
}

func TestNoToken(t *testing.T) {
	unused := func(http.ResponseWriter, *http.Request) {}

	f := newFront(t, time.Minute, unused)
	f.cyoda.FailExchange(403, `{"error":"access_denied"}`)
	res, body := f.send("PUT", "/entity/JSON/"+anID+"/approve", nil)
	wantProblem(t, res, body, 502, "cyoda_refused")
	f.cyoda.FailExchange(503, "")
	res, body = f.send("PUT", "/entity/JSON/"+anID+"/approve", nil)
	wantProblem(t, res, body, 502, "cyoda_unreachable")
	if n := len(f.cyoda.Calls()); n != 0 {
		t.Errorf("%d calls without a token", n)
	}
	// The operator has to learn the reason from the log.
	if logs := f.logs.records(t); len(logs) != 2 || !strings.Contains(fmt.Sprint(logs[0]["err"]), "403") || !strings.Contains(fmt.Sprint(logs[1]["err"]), "503") {
		t.Errorf("log: %v", logs)
	}

	f.cyoda.Close()
	res, body = f.send("GET", "/model/", nil)
	wantProblem(t, res, body, 502, "cyoda_unreachable")
}

func TestLimits(t *testing.T) {
	t.Run("body size", func(t *testing.T) {
		f := newFront(t, time.Minute, func(http.ResponseWriter, *http.Request) {})
		most := bytes.Repeat([]byte("x"), 10<<20)
		if res, _ := f.send("POST", "/model/Order/1/workflow/import", bytes.NewReader(most)); res.StatusCode != 200 {
			t.Errorf("10 MiB: %d", res.StatusCode)
		}
		if got := f.cyoda.Calls(); len(got) != 1 || !bytes.Equal(got[0].Body, most) {
			t.Fatalf("%d calls, or the body is not intact", len(got))
		}
		for name, body := range map[string]io.Reader{
			"known length":   bytes.NewReader(append(most, 'x')),
			"unknown length": io.MultiReader(bytes.NewReader(most), strings.NewReader("x")),
		} {
			res, got := f.send("POST", "/model/Order/1/workflow/import", body)
			if wantProblem(t, res, got, 413, "body_too_large"); len(f.cyoda.Calls()) != 1 {
				t.Errorf("%s: cyoda was called", name)
			}
		}
	})

	const limit = 300 * time.Millisecond
	hang := func(_ http.ResponseWriter, r *http.Request) { <-r.Context().Done() }

	t.Run("slow answer", func(t *testing.T) {
		f := newFront(t, limit, hang)
		res, body := f.send("PUT", "/entity/JSON/"+anID, strings.NewReader("{}"))
		if wantProblem(t, res, body, 504, "cyoda_timeout"); len(f.cyoda.Calls()) != 1 {
			t.Errorf("%d calls", len(f.cyoda.Calls()))
		}
	})

	// Each of the two calls is within the limit, both together are not.
	t.Run("limit includes the repeat", func(t *testing.T) {
		f := newFront(t, limit, func(w http.ResponseWriter, _ *http.Request) {
			time.Sleep(limit * 2 / 3)
			w.WriteHeader(http.StatusUnauthorized)
		})
		res, body := f.send("GET", "/model/", nil)
		wantProblem(t, res, body, 504, "cyoda_timeout")
	})

	t.Run("slow token", func(t *testing.T) {
		silent, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		defer silent.Close()
		c := testkit.NewCyoda(t)
		c.URL = "http://" + silent.Addr().String()
		res, body := frontFor(t, c, c.URL+"/api", limit).send("GET", "/model/", nil)
		wantProblem(t, res, body, 504, "cyoda_timeout")
	})

	t.Run("slow upload", func(t *testing.T) {
		f := newFront(t, limit, hang)
		conn := f.dial("POST /api/search/direct/Order/1 HTTP/1.1\r\nHost: x\r\nContent-Length: 10\r\n\r\n{")
		res, err := http.ReadResponse(bufio.NewReader(conn), nil)
		if err != nil || res.StatusCode != 504 || f.status() != 504 {
			t.Errorf("%v %v", res, err)
		}
	})

	t.Run("after the headers", func(t *testing.T) {
		for name, length := range map[string]string{"chunked": "", "known length": "1000"} {
			f := newFront(t, limit, func(w http.ResponseWriter, r *http.Request) {
				if length != "" {
					w.Header().Set("Content-Length", length)
				}
				_, _ = io.WriteString(w, "[1,2")
				w.(http.Flusher).Flush()
				<-r.Context().Done()
			})
			f.wantCut(name, 200)
		}
	})

	t.Run("a browser that does not read", func(t *testing.T) {
		f := newFront(t, limit, func(w http.ResponseWriter, _ *http.Request) {
			b := make([]byte, 1<<20)
			for range 64 {
				if _, err := w.Write(b); err != nil {
					return
				}
			}
		})
		f.dial("GET /api/model/ HTTP/1.1\r\nHost: x\r\n\r\n")
		if got := f.status(); got != 200 { // what cyoda answered
			t.Errorf("status %d", got)
		}
	})
}

// dial sends a request as it is.
func (f *front) dial(request string) net.Conn {
	f.t.Helper()
	conn, err := net.Dial("tcp", strings.TrimPrefix(f.url, "http://"))
	if err != nil {
		f.t.Fatal(err)
	}
	f.t.Cleanup(func() { conn.Close() })
	_ = conn.SetDeadline(time.Now().Add(10 * time.Second))
	if _, err := io.WriteString(conn, request); err != nil {
		f.t.Fatal(err)
	}
	return conn
}

// wantCut gets an answer that must not look complete.
func (f *front) wantCut(name string, status int) {
	f.t.Helper()
	res, err := http.Get(f.url + "/api/model/")
	if err == nil {
		defer res.Body.Close()
		_, err = io.ReadAll(res.Body)
	}
	if err == nil {
		f.t.Errorf("%s: a truncated answer looks complete", name)
	}
	if got := f.status(); got != status {
		f.t.Errorf("%s: Serve set %d, want %d", name, got, status)
	}
}

func TestAnswerBreaksOff(t *testing.T) {
	f := newFront(t, time.Minute, func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, "[1,2")
		w.(http.Flusher).Flush()
		panic(http.ErrAbortHandler)
	})
	f.wantCut("chunked", 200)
	if logs := f.logs.records(t); len(logs) != 1 {
		t.Errorf("log: %v", logs)
	}
}

// panicsOnce fails the first time the status is written.
type panicsOnce struct {
	http.ResponseWriter
	done bool
}

func (w *panicsOnce) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *panicsOnce) WriteHeader(status int) {
	if !w.done {
		w.done = true
		panic("boom")
	}
	w.ResponseWriter.WriteHeader(status)
}

// A browser that gets nothing on a connection it has used before takes it for a
// dead one and sends the request again, even a PUT.
func TestAWriteIsAlwaysAnswered(t *testing.T) {
	const limit = 300 * time.Millisecond
	start := func(w http.ResponseWriter, body string) {
		w.Header().Set("Content-Length", "10")
		_, _ = io.WriteString(w, body)
		w.(http.Flusher).Flush()
	}
	stopped, stop := context.WithCancel(context.Background())
	for name, c := range map[string]struct {
		cyoda    http.HandlerFunc // answers the write
		option   func(*front)
		status   int // the browser's
		logged   int
		complete bool
	}{
		"cyoda breaks off after its headers": {cyoda: func(w http.ResponseWriter, _ *http.Request) {
			start(w, "")
			panic(http.ErrAbortHandler)
		}, status: 200, logged: 200},
		"cyoda breaks off within the body": {cyoda: func(w http.ResponseWriter, _ *http.Request) {
			start(w, "{")
			panic(http.ErrAbortHandler)
		}, status: 200, logged: 200},
		"cyoda stalls after its headers": {cyoda: func(w http.ResponseWriter, r *http.Request) {
			start(w, "{")
			<-r.Context().Done()
		}, status: 200, logged: 200},
		"cyoda stalls before its headers": {cyoda: func(_ http.ResponseWriter, r *http.Request) {
			<-r.Context().Done()
		}, status: 504, logged: 504, complete: true},
		"a panic before the headers": {cyoda: func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(201) },
			option: func(f *front) {
				f.wrap = func(w http.ResponseWriter) http.ResponseWriter { return &panicsOnce{ResponseWriter: w} }
			}, status: 500, logged: 201},
		"a panic after cyoda's whole answer": {cyoda: func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "{}") },
			option: func(f *front) { f.after = func() { panic("boom") } }, status: 200, logged: 200},
		"a panic after a problem answer": {cyoda: func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(302) },
			option: func(f *front) { f.after = func() { panic("boom") } }, status: 502, logged: 502},
		"the program stops": {cyoda: func(_ http.ResponseWriter, r *http.Request) {
			stop()
			<-r.Context().Done()
		}, option: func(f *front) { f.base = stopped }, status: 499, logged: 499, complete: true},
	} {
		t.Run(name, func(t *testing.T) {
			options := []func(*front){}
			if c.option != nil {
				options = append(options, func(f *front) {
					c.option(f)
					wrap, after, writes := f.wrap, f.after, false
					// The first request on the connection, a read, goes well.
					f.wrap = func(w http.ResponseWriter) http.ResponseWriter {
						if !writes {
							return w
						}
						return wrap(w)
					}
					f.after = func() {
						if writes {
							after()
						}
						writes = true
					}
				})
			}
			f := newFront(t, limit, func(w http.ResponseWriter, r *http.Request) {
				if r.Method == "GET" {
					_, _ = io.WriteString(w, "[]")
					return
				}
				c.cyoda(w, r)
			}, options...)

			conn := f.dial("GET /api/model/ HTTP/1.1\r\nHost: x\r\n\r\n")
			answers := bufio.NewReader(conn)
			res, err := http.ReadResponse(answers, nil)
			if err != nil {
				t.Fatal(err)
			}
			if b, err := io.ReadAll(res.Body); err != nil || string(b) != "[]" || f.status() != 200 {
				t.Fatalf("the first request: %q %v", b, err)
			}
			_, _ = io.WriteString(conn, "PUT /api/entity/JSON/"+anID+" HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\n\r\n{}")
			res, err = http.ReadResponse(answers, nil)
			if err != nil {
				t.Fatalf("the browser gets no status: %v", err)
			}
			body, err := io.ReadAll(res.Body)
			if res.StatusCode != c.status || (err == nil) != c.complete {
				t.Errorf("%d %q, %v; want %d, complete %v", res.StatusCode, body, err, c.status, c.complete)
			}
			if c.status == 504 {
				wantProblem(t, res, string(body), 504, "cyoda_timeout")
			}
			if got := f.status(); got != c.logged {
				t.Errorf("Serve set %d, want %d", got, c.logged)
			}
			if n := len(f.cyoda.Calls()) - 1; n != 1 {
				t.Errorf("%d writes at cyoda", n)
			}
		})
	}
}

func TestAnswersKeepTheirLength(t *testing.T) {
	for name, c := range map[string]struct {
		status   int
		header   string // Content-Length
		body     string
		length   int64
		encoding string
	}{
		"known":      {200, "3", "abc", 3, ""},
		"zero":       {200, "0", "", 0, ""},
		"no content": {204, "", "", 0, ""},
		"unknown":    {200, "", "abc", -1, "chunked"},
		"an error":   {409, "3", "abc", 3, ""},
	} {
		f := newFront(t, time.Minute, func(w http.ResponseWriter, _ *http.Request) {
			if c.header != "" {
				w.Header().Set("Content-Length", c.header)
			}
			w.WriteHeader(c.status)
			w.(http.Flusher).Flush()
			_, _ = io.WriteString(w, c.body)
		})
		res, body := f.send("PUT", "/entity/JSON/"+anID+"/approve", nil)
		if res.StatusCode != c.status || body != c.body || res.ContentLength != c.length ||
			res.Header.Get("Content-Length") != c.header || strings.Join(res.TransferEncoding, ",") != c.encoding {
			t.Errorf("%s: %d %q, length %d, %v %v", name, res.StatusCode, body, res.ContentLength, res.TransferEncoding, res.Header)
		}
	}
}

func TestRedirectsAreNotPassedOn(t *testing.T) {
	var status int
	f := newFront(t, time.Minute, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Location", "/api/model/")
		w.WriteHeader(status)
	})
	n := 0
	for _, status = range []int{301, 302, 303, 304, 307, 308} {
		res, body := f.send("GET", "/model/", nil)
		wantProblem(t, res, body, 502, "cyoda_unreachable")
		if n++; res.Header.Get("Location") != "" || len(f.cyoda.Calls()) != n {
			t.Errorf("%d: Location %q, %d calls, want %d", status, res.Header.Get("Location"), len(f.cyoda.Calls()), n)
		}
	}
}

// 499 and 504 are for calls without an answer, not for one that is withheld.
func TestWithheldAnswerKeepsItsReason(t *testing.T) {
	f := newFront(t, time.Minute, nil)
	tokens, _ := newTokens(t, f.cyoda, newClock())
	gone, cancel := context.WithCancel(context.Background())
	cancel()
	var status int
	c := &call{Proxy: &Proxy{tokens: tokens}, ctx: gone, browser: gone, w: httptest.NewRecorder(), status: &status}
	_, err := c.accept(&http.Response{StatusCode: 302, Body: http.NoBody})
	if c.fail(c.w, nil, err); status != 502 {
		t.Errorf("status %d, want 502", status)
	}
}

func TestSwitchingProtocolsIsRefused(t *testing.T) {
	f := newFront(t, time.Minute, func(w http.ResponseWriter, _ *http.Request) {
		conn, _, err := http.NewResponseController(w).Hijack()
		if err != nil {
			t.Error(err)
			return
		}
		defer conn.Close()
		_, _ = io.WriteString(conn, "HTTP/1.1 101 Switching Protocols\r\n\r\n")
	})
	res, body := f.send("GET", "/model/", nil)
	wantProblem(t, res, body, 502, "cyoda_unreachable")
}

// net/http repeats some requests by itself when a connection it used before
// turns out to be closed.
func TestWritesRunOnce(t *testing.T) {
	f := newFront(t, time.Minute, func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" {
			return
		}
		conn, _, err := http.NewResponseController(w).Hijack()
		if err != nil {
			t.Error(err)
			return
		}
		conn.Close()
	})
	for _, c := range []struct{ method, path, body string }{
		{"PUT", "/entity/JSON/" + anID, "{}"}, {"PUT", "/entity/JSON/" + anID + "/approve", ""},
		{"POST", "/model/Order/1/workflow/import", "{}"},
	} {
		f.send("GET", "/model/", nil) // leaves a connection to use again
		before := len(f.cyoda.Calls())
		res, body := f.send(c.method, c.path, strings.NewReader(c.body), "Idempotency-Key", "1")
		wantProblem(t, res, body, 502, "cyoda_unreachable")
		if n := len(f.cyoda.Calls()) - before; n != 1 {
			t.Errorf("%s %s ran %d times", c.method, c.path, n)
		}
	}
}

func TestBrowserGoesAway(t *testing.T) {
	reached := make(chan struct{}, 1)
	f := newFront(t, time.Minute, func(_ http.ResponseWriter, r *http.Request) {
		reached <- struct{}{}
		<-r.Context().Done()
	})
	ctx, cancel := context.WithCancel(context.Background())
	go func() { <-reached; cancel() }()
	req, _ := http.NewRequestWithContext(ctx, "PUT", f.url+"/api/entity/JSON/"+anID+"/approve", nil)
	if _, err := http.DefaultClient.Do(req); err == nil {
		t.Error("the request was answered")
	}
	if got := f.status(); got != 499 {
		t.Errorf("Serve set %d, want 499", got)
	}

	// After cyoda has answered: the change was made, whoever waits for the answer.
	f.cyoda.Handle(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, "{")
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	}))
	ctx, cancel = context.WithCancel(context.Background())
	defer cancel()
	req, _ = http.NewRequestWithContext(ctx, "PUT", f.url+"/api/entity/JSON/"+anID+"/approve", nil)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	cancel()
	res.Body.Close()
	if got := f.status(); got != 200 {
		t.Errorf("gone during the answer: status %d, want cyoda's 200", got)
	}

	// While it sends the body: nothing is passed on.
	conn := f.dial("PUT /api/entity/JSON/" + anID + " HTTP/1.1\r\nHost: x\r\nContent-Length: 10\r\n\r\n{")
	conn.Close()
	if got := f.status(); got != 499 || len(f.cyoda.Calls()) != 2 {
		t.Errorf("Serve set %d after %d calls", got, len(f.cyoda.Calls()))
	}
}
