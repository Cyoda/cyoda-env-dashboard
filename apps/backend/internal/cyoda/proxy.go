package cyoda

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"slices"
	"strings"
	"time"
)

const (
	maxBody = 10 << 20
	// A larger body is sent only after cyoda-go has asked for it. A server that
	// refuses a call without reading the body closes the connection, and the 401
	// is often lost if the body is on its way by then. Go servers read what is
	// left of a small body themselves, and a small one should not have to wait
	// for continueWait where something in between swallows the 100.
	expectAbove  = 64 << 10
	continueWait = time.Second // then the body is sent unasked
	// answerRoom is how long after the limit of a call the browser's connection
	// stays usable, so that the answer about the limit still gets out.
	answerRoom = 5 * time.Second
	// statusBrowserGone is what nginx logs when nobody waits for the answer any more.
	statusBrowserGone = 499
)

// Only these headers are passed on, spelled as net/http does. The dashboard
// sets its own security headers, so cyoda-go's must not be added to them.
// If-None-Match is not passed on: its 304 is a 3xx, which the proxy does not
// pass back, and every answer is no-store, so a browser has nothing to revalidate.
var (
	requestHeaders = []string{"Accept", "Accept-Encoding", "Accept-Language", "Content-Type", "If-Match", "User-Agent"}
	answerHeaders  = []string{"Allow", "Content-Disposition", "Content-Encoding", "Content-Language", "Content-Length", "Content-Type",
		"Etag", "Last-Modified", "Retry-After", "Vary"}
)

// Proxy passes calls on to cyoda-go with a token of the signed-in person.
type Proxy struct {
	base    *url.URL
	prefix  string // the escaped path of base, "" or "/…" without a slash at the end
	tokens  *Tokens
	timeout time.Duration
	// net/http repeats a request by itself when a connection it used before
	// fails. It never does so on a new connection, so everything but a GET
	// gets one.
	reads, others *http.Transport
}

// NewProxy returns a Proxy for the API at base, which includes cyoda-go's own
// prefix: http://cyoda:8080/api. The timeout covers a whole call.
func NewProxy(base *url.URL, t *Tokens, timeout time.Duration) *Proxy {
	prefix := strings.Trim(base.EscapedPath(), "/")
	if prefix != "" {
		prefix = "/" + prefix // url.URL.JoinPath leaves it out when the address had no path
	}
	return &Proxy{base: base, prefix: prefix, tokens: t, timeout: timeout, reads: newTransport(false), others: newTransport(true)}
}

func newTransport(newConnections bool) *http.Transport {
	var http1 http.Protocols
	http1.SetHTTP1(true) // HTTP/2 has rules of its own for repeating requests
	return &http.Transport{
		Proxy:                 http.ProxyFromEnvironment,
		DialContext:           (&net.Dialer{Timeout: 10 * time.Second}).DialContext,
		TLSHandshakeTimeout:   10 * time.Second,
		IdleConnTimeout:       90 * time.Second,
		MaxIdleConnsPerHost:   16,
		ExpectContinueTimeout: continueWait,
		Protocols:             &http1,
		DisableKeepAlives:     newConnections,
		DisableCompression:    true, // the browser's Accept-Encoding and cyoda-go's answer pass unchanged
	}
}

// Serve passes the call m on as the person named by sub and writes the answer,
// or a problem document if there is none.
//
// It sets status for the log, by pointer because it must be known after a panic
// too. It is the status of cyoda-go's answer, whether or not the browser got all
// of it. If there is no answer to pass on, it is the one of the problem
// document, or 499 if the browser went away first. It stays 0 if a panic comes
// before any of these.
//
// An answer that breaks off after its headers is cut, so that it does not look
// complete; if w has no way to do so, Serve panics with http.ErrAbortHandler.
//
// The browser gets at least a status, after a panic too. If a connection it has
// used before closes without one, it takes the connection for a dead one and
// sends the request again, even a write that has run.
func (p *Proxy) Serve(w http.ResponseWriter, r *http.Request, sub string, m Match, status *int) {
	w.Header().Set("Cache-Control", "no-store")
	ctx, cancel := context.WithTimeout(r.Context(), p.timeout)
	defer cancel()

	c := &call{Proxy: p, ctx: ctx, browser: r.Context(), w: w, conn: http.NewResponseController(w), sub: sub, status: status}
	defer c.finish()

	// These replace the server's own limits, which began before the session was
	// checked. The end of a read limit would look like the browser going away.
	end, _ := ctx.Deadline()
	_ = c.conn.SetReadDeadline(end.Add(answerRoom))
	_ = c.conn.SetWriteDeadline(end.Add(answerRoom))

	if r.Method != http.MethodGet {
		_ = c.conn.SetReadDeadline(end)
		var err error
		if c.body, err = readBody(w, r); err != nil {
			c.fail(w, r, err)
			return
		}
		_ = c.conn.SetReadDeadline(end.Add(answerRoom))
	}

	// The body is sent by RoundTrip, once for each try.
	in := r.WithContext(ctx)
	in.Header, in.Body, in.ContentLength = pick(r.Header, requestHeaders), http.NoBody, 0
	c.forward(in, &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.Out.URL = p.address(m, r.URL)
		},
		Transport:    c,
		ErrorHandler: c.fail,
		ErrorLog:     log.New(io.Discard, "", 0), // forward logs it
	})
}

// address puts the path of m after that of the base. The query is the
// browser's, byte for byte.
func (p *Proxy) address(m Match, browser *url.URL) *url.URL {
	raw := p.prefix + m.Path
	path, _ := url.PathUnescape(raw) // both parts have been decoded before
	return &url.URL{
		Scheme: p.base.Scheme, Host: p.base.Host, Path: path, RawPath: raw,
		RawQuery: browser.RawQuery, ForceQuery: browser.ForceQuery,
	}
}

// readBody reads the whole body, so that it can be sent twice.
func readBody(w http.ResponseWriter, r *http.Request) ([]byte, error) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	var tooLarge *http.MaxBytesError
	switch {
	case err == nil:
		return body, nil
	case errors.As(err, &tooLarge):
		return nil, errTooLarge
	case errors.Is(err, os.ErrDeadlineExceeded):
		return nil, errSlowUpload
	}
	return nil, errBrowserGone
}

var (
	errTooLarge    = errors.New("the request body is too large")
	errSlowUpload  = errors.New("the browser did not send the whole body in time")
	errBrowserGone = errors.New("the browser did not send the whole body")
)

// call is one call on its way. It is the RoundTripper of its ReverseProxy.
type call struct {
	*Proxy
	ctx     context.Context // ends with the time limit, or with browser
	browser context.Context // ends when the browser goes away
	w       http.ResponseWriter
	conn    *http.ResponseController // of w
	begun   bool                     // the status has been written to w
	sub     string
	body    []byte
	status  *int        // see Serve
	settled bool        // cyoda-go has given its last answer, which the browser may not get
	answer  *answerBody // the one the browser gets
}

// RoundTrip adds the token. If cyoda-go refuses it, the call is repeated once
// with a new one. Only an actual 401 says that the call has not run; after a
// broken connection it may have, so that is never repeated.
func (c *call) RoundTrip(in *http.Request) (*http.Response, error) {
	for range 2 {
		token, err := c.tokens.For(c.ctx, c.sub)
		if err != nil {
			return nil, err
		}
		res, err := c.send(in, token)
		if err != nil {
			return nil, transportError(err)
		}
		if res.StatusCode != http.StatusUnauthorized {
			return c.accept(res)
		}
		res.Body.Close()
		c.tokens.Drop(c.sub, token)
	}
	c.settled = true
	return nil, fmt.Errorf("%w: a new token was refused as well", ErrCredentials)
}

// send builds a request of its own. The context of in would pass informational
// answers, with all their headers, on to the browser.
func (c *call) send(in *http.Request, token string) (*http.Response, error) {
	out := (&http.Request{Method: in.Method, URL: in.URL, Header: in.Header.Clone(), Body: http.NoBody}).WithContext(c.ctx)
	out.Header.Set("Authorization", "Bearer "+token)
	if len(c.body) > 0 {
		out.Body, out.ContentLength = io.NopCloser(bytes.NewReader(c.body)), int64(len(c.body))
	}
	if len(c.body) > expectAbove {
		out.Header.Set("Expect", "100-continue")
		out.ProtoMajor, out.ProtoMinor = 1, 1 // or net/http does not wait for the 100
	}
	if in.Method == http.MethodGet {
		return c.reads.RoundTrip(out)
	}
	return c.others.RoundTrip(out)
}

// accept returns the part of cyoda-go's answer that the browser gets. It is a
// new Response, because net/http adds the trailers to the old one later.
func (c *call) accept(res *http.Response) (*http.Response, error) {
	c.settled = true
	if res.StatusCode < 200 || (res.StatusCode >= 300 && res.StatusCode < 400) {
		res.Body.Close()
		return nil, fmt.Errorf("%w: unexpected status %d", ErrUnreachable, res.StatusCode)
	}
	*c.status, c.answer = res.StatusCode, &answerBody{ReadCloser: res.Body}
	return &http.Response{
		StatusCode: res.StatusCode, Header: pick(res.Header, answerHeaders),
		Body: c.answer, ContentLength: res.ContentLength,
	}, nil
}

// answerWriter is what the ReverseProxy writes cyoda-go's answer to.
type answerWriter struct {
	http.ResponseWriter
	call *call
}

func (w answerWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

// WriteHeader sends the headers at once. They would otherwise wait for the body
// and be lost if the answer is cut. From then on the limit also ends the wait
// for a browser that does not read.
func (w answerWriter) WriteHeader(status int) {
	w.ResponseWriter.WriteHeader(status)
	w.call.begun = true
	_ = w.call.conn.Flush()
	if end, ok := w.call.ctx.Deadline(); ok {
		_ = w.call.conn.SetWriteDeadline(end)
	}
}

// answerBody remembers why the answer ended early.
type answerBody struct {
	io.ReadCloser
	err error
}

func (b *answerBody) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	if err != nil && err != io.EOF {
		b.err = err
	}
	return n, err
}

// forward runs the ReverseProxy, and cuts the connection when it panics because
// an answer breaks off.
func (c *call) forward(in *http.Request, rp *httputil.ReverseProxy) {
	defer func() {
		v := recover()
		if v != nil && v != http.ErrAbortHandler {
			panic(v)
		}
		if v == nil && (c.answer == nil || c.answer.err == nil) {
			return
		}
		if c.browser.Err() == nil && c.answer.err != nil { // else the browser did not take it
			c.log("the answer of cyoda-go broke off", transportError(c.answer.err))
		}
		c.cut()
	}()
	rp.ServeHTTP(answerWriter{c.w, c}, in)
}

// cut makes sure that the browser sees the answer as incomplete: with a
// deadline in the past, net/http can't write the end of it and closes the
// connection.
func (c *call) cut() {
	err := c.conn.SetWriteDeadline(time.Unix(1, 0))
	if errors.Is(err, http.ErrNotSupported) { // any other error means that it is closed already
		panic(http.ErrAbortHandler)
	}
}

// finish makes sure that a status is sent, whatever happens after Serve. After
// a panic the answer has no length and net/http does not write its end, so the
// browser sees that it is broken.
func (c *call) finish() {
	if c.begun && c.answer != nil {
		// answerWriter has sent the headers. The end of the answer waits until
		// the caller has logged the call.
		return
	}
	if !c.begun {
		c.w.Header().Del("Content-Length") // cyoda-go's, perhaps
		c.w.WriteHeader(http.StatusInternalServerError)
	}
	_ = c.conn.Flush()
}

// fail answers a call that got no answer from cyoda-go.
func (c *call) fail(_ http.ResponseWriter, _ *http.Request, err error) {
	const unsure = " If you were changing something, check whether it happened before you try again."
	switch {
	case errors.Is(err, errTooLarge):
		c.problem(http.StatusRequestEntityTooLarge, "body_too_large", "The request is larger than 10 MiB.")
		return
	case errors.Is(err, errSlowUpload): // net/http has ended the browser's context too
		c.problem(http.StatusGatewayTimeout, "cyoda_timeout", "The request took too long to send. Nothing was changed.")
	case errors.Is(err, errBrowserGone) || !c.settled && c.browser.Err() != nil:
		*c.status, c.begun = statusBrowserGone, true
		c.w.WriteHeader(statusBrowserGone)
		return
	case !c.settled && c.ctx.Err() != nil:
		c.problem(http.StatusGatewayTimeout, "cyoda_timeout", "cyoda did not answer in time."+unsure)
	case errors.Is(err, ErrCredentials):
		c.problem(http.StatusBadGateway, "cyoda_refused", "cyoda does not accept the dashboard's own credentials. The operator of the dashboard has to fix this.")
	default:
		c.problem(http.StatusBadGateway, "cyoda_unreachable", "cyoda can't be reached at the moment."+unsure)
	}
	c.log("the call to cyoda-go failed", err)
}

func (c *call) log(msg string, err error) {
	c.tokens.log.Error(msg, "requestId", c.w.Header().Get("X-Request-Id"), "status", *c.status, "err", err)
}

// problem writes the same document as package web, which imports this one.
func (c *call) problem(status int, code, detail string) {
	*c.status, c.begun = status, true
	c.w.Header().Set("Content-Type", "application/problem+json")
	c.w.WriteHeader(status)
	_ = json.NewEncoder(c.w).Encode(map[string]any{
		"status":    status,
		"title":     http.StatusText(status),
		"detail":    detail,
		"code":      code,
		"requestId": c.w.Header().Get("X-Request-Id"),
	})
}

func pick(from http.Header, names []string) http.Header {
	to := http.Header{}
	for _, name := range names {
		if v := from[name]; len(v) > 0 {
			to[name] = slices.Clone(v)
		}
	}
	return to
}
