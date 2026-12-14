package testkit

import (
	"net"
	"net/url"
	"sync"
	"testing"
)

// Proxy stands between a store and its Postgres. While stalled it accepts
// connections and keeps them open but passes nothing on, like a server that
// hangs. Afterwards it delivers what it held back.
type Proxy struct {
	URL string // the database URL by way of the proxy

	mu   sync.Mutex
	open chan struct{} // closed while data may pass
	done chan struct{} // closed at the end of the test
}

func NewProxy(t *testing.T, databaseURL string) *Proxy {
	t.Helper()
	u, err := url.Parse(databaseURL)
	if err != nil {
		t.Fatal("the database URL is not valid")
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	server := u.Host
	u.Host = ln.Addr().String()
	p := &Proxy{URL: u.String(), open: make(chan struct{}), done: make(chan struct{})}
	close(p.open)
	go func() {
		for {
			client, err := ln.Accept()
			if err != nil {
				return
			}
			go p.serve(client, server)
		}
	}()
	t.Cleanup(func() { close(p.done); ln.Close() })
	return p
}

func (p *Proxy) Stall() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.open = make(chan struct{})
}

// Resume ends a Stall.
func (p *Proxy) Resume() {
	p.mu.Lock()
	defer p.mu.Unlock()
	close(p.open)
}

func (p *Proxy) serve(client net.Conn, address string) {
	defer client.Close()
	server, err := net.Dial("tcp", address)
	if err != nil {
		return
	}
	defer server.Close()
	ended := make(chan struct{}, 2)
	go func() { p.pass(server, client); ended <- struct{}{} }()
	go func() { p.pass(client, server); ended <- struct{}{} }()
	select {
	case <-ended:
	case <-p.done:
	}
}

func (p *Proxy) pass(to, from net.Conn) {
	b := make([]byte, 32<<10)
	for {
		n, err := from.Read(b)
		if err != nil {
			return
		}
		p.mu.Lock()
		open := p.open
		p.mu.Unlock()
		select {
		case <-open:
		case <-p.done:
			return
		}
		if _, err := to.Write(b[:n]); err != nil {
			return
		}
	}
}
