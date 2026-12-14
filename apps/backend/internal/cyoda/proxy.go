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
	// statusBrowserGone is what nginx logs when nobody waits for the answer any more.
	statusBrowserGone = 499
)

// Only these headers are passed on, spelled as net/http does. The dashboard
// sets its own security headers, so cyoda-go's must not be added to them.
var (
	requestHeaders = []string{"Accept", "Accept-Encoding", "Accept-Language", "Content-Type", "If-Match", "If-None-Match", "User-Agent"}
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
		Proxy:               http.ProxyFromEnvironment,
		DialContext:         (&net.Dialer{Timeout: 10 * time.Second}).DialContext,
		TLSHandshakeTimeout: 10 * time.Second,
		IdleConnTimeout:     90 * time.Second,
		MaxIdleConnsPerHost: 16,
		Protocols:           &http1,
		DisableKeepAlives:   newConnections,
		DisableCompression:  true, // the browser's Accept-Encoding and cyoda-go's answer pass unchanged
	}
}

// Serve passes the call m on as the person named by sub and writes the answer,
// or a problem document if there is none. It returns the status the browser
// got, or 499 if the browser did not wait. An answer that breaks off after its
// headers were sent keeps its status, and the connection is cut.
func (p *Proxy) Serve(w http.ResponseWriter, r *http.Request, sub string, m Match) (status int) {
	w.Header().Set("Cache-Control", "no-store")
	ctx, cancel := context.WithTimeout(r.Context(), p.timeout)
	defer cancel()

	c := &call{Proxy: p, ctx: ctx, browser: r.Context(), w: w, sub: sub}
	if r.Method != http.MethodGet {
		var err error
		if c.body, err = readBody(ctx, w, r); err != nil {
			c.fail(w, r, err)
			return c.status
		}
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
	return c.status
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
func readBody(ctx context.Context, w http.ResponseWriter, r *http.Request) ([]byte, error) {
	conn := http.NewResponseController(w)
	if end, ok := ctx.Deadline(); ok {
		_ = conn.SetReadDeadline(end)
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	var tooLarge *http.MaxBytesError
	switch {
	case err == nil:
		// Left in place, it would look like the browser going away.
		_ = conn.SetReadDeadline(time.Time{})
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
	sub     string
	body    []byte
	answer  *answerBody // nil until cyoda-go has answered
	status  int
}

// RoundTrip adds the token. If cyoda-go refuses it, the call is repeated once
// with a new one: a refused call has not run, so this is safe for writes too.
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
	if in.Method == http.MethodGet {
		return c.reads.RoundTrip(out)
	}
	return c.others.RoundTrip(out)
}

// accept returns the part of cyoda-go's answer that the browser gets. It is a
// new Response, because net/http adds the trailers to the old one later.
func (c *call) accept(res *http.Response) (*http.Response, error) {
	if res.StatusCode < 200 || (res.StatusCode >= 300 && res.StatusCode < 400) {
		res.Body.Close()
		return nil, fmt.Errorf("%w: unexpected status %d", ErrUnreachable, res.StatusCode)
	}
	// From here on the limit also ends the wait for a browser that does not read.
	if end, ok := c.ctx.Deadline(); ok {
		_ = http.NewResponseController(c.w).SetWriteDeadline(end)
	}
	c.status, c.answer = res.StatusCode, &answerBody{ReadCloser: res.Body}
	return &http.Response{
		StatusCode: res.StatusCode, Header: pick(res.Header, answerHeaders),
		Body: c.answer, ContentLength: res.ContentLength,
	}, nil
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

// forward runs the ReverseProxy, which panics when an answer breaks off. The
// panic ends here, so that Serve can return the status of a write that ran.
func (c *call) forward(in *http.Request, rp *httputil.ReverseProxy) {
	defer func() {
		v := recover()
		if v != nil && v != http.ErrAbortHandler {
			panic(v)
		}
		if v == nil && (c.answer == nil || c.answer.err == nil) {
			return
		}
		if c.browser.Err() != nil || c.answer.err == nil { // it could not be written
			c.status = statusBrowserGone
		} else {
			c.log("the answer of cyoda-go broke off", transportError(c.answer.err))
		}
		cut(c.w)
	}()
	rp.ServeHTTP(c.w, in)
}

// cut makes sure that the browser sees the answer as incomplete: with a
// deadline in the past, net/http can't write the end of it and closes the
// connection.
func cut(w http.ResponseWriter) {
	err := http.NewResponseController(w).SetWriteDeadline(time.Unix(1, 0))
	if errors.Is(err, http.ErrNotSupported) { // any other error means that it is closed already
		panic(http.ErrAbortHandler)
	}
}

// fail answers a call that got no answer from cyoda-go.
func (c *call) fail(w http.ResponseWriter, _ *http.Request, err error) {
	const unsure = " If you were changing something, check whether it happened before you try again."
	switch {
	case errors.Is(err, errTooLarge):
		c.problem(http.StatusRequestEntityTooLarge, "body_too_large", "The request is larger than 10 MiB.")
		return
	case errors.Is(err, errSlowUpload): // net/http has ended the browser's context too
		c.problem(http.StatusGatewayTimeout, "cyoda_timeout", "The request took too long to send. Nothing was changed.")
	case errors.Is(err, errBrowserGone) || c.browser.Err() != nil:
		c.status = statusBrowserGone
		w.WriteHeader(c.status)
		return
	case c.ctx.Err() != nil:
		c.problem(http.StatusGatewayTimeout, "cyoda_timeout", "cyoda did not answer in time."+unsure)
	case errors.Is(err, ErrCredentials):
		c.problem(http.StatusBadGateway, "cyoda_refused", "cyoda does not accept the dashboard's own credentials. The operator of the dashboard has to fix this.")
	default:
		c.problem(http.StatusBadGateway, "cyoda_unreachable", "cyoda can't be reached at the moment."+unsure)
	}
	c.log("the call to cyoda-go failed", err)
}

func (c *call) log(msg string, err error) {
	c.tokens.log.Error(msg, "requestId", c.w.Header().Get("X-Request-Id"), "status", c.status, "err", err)
}

// problem writes the same document as package web, which imports this one.
func (c *call) problem(status int, code, detail string) {
	c.status = status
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
