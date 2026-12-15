package testkit

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

const (
	postgresImage = "postgres:17.12-alpine"
	postgresStart = 3 * time.Minute // long enough to pull the image once
)

// server is the address of the Postgres server this test binary uses.
var server = sync.OnceValues(func() (string, error) {
	if u := os.Getenv("DASHBOARD_TEST_DATABASE_URL"); u != "" {
		return u, nil
	}
	return startPostgres()
})

// Postgres returns the URL of an empty database that belongs to this test
// alone. All tests of a binary share one server: the one named by
// DASHBOARD_TEST_DATABASE_URL, or else a container of their own.
func Postgres(t *testing.T) string {
	t.Helper()
	admin, err := server()
	if err != nil {
		t.Fatalf("no Postgres for this test: %v", err)
	}
	u, err := url.Parse(admin)
	if err != nil || u.Host == "" {
		t.Fatal("DASHBOARD_TEST_DATABASE_URL must be an address such as postgres://user:password@host:5432/postgres")
	}
	name := "dashboard_test_" + randomHex()
	adminExec(t, admin, "CREATE DATABASE "+name)
	t.Cleanup(func() { adminExec(t, admin, "DROP DATABASE "+name+" WITH (FORCE)") })
	u.Path = "/" + name
	return u.String()
}

func adminExec(t *testing.T, admin, sql string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	conn, err := pgx.Connect(ctx, admin)
	if err != nil {
		t.Fatalf("connect to the test Postgres: %v", err)
	}
	defer conn.Close(ctx)
	if _, err := conn.Exec(ctx, sql); err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
}

// startPostgres ties the container to this process: its main process is a
// shell that reads from a pipe we hold and never write to. However the test
// binary ends, a panic, a timeout or a kill included, the pipe closes, the
// shell ends, and Docker removes the container.
func startPostgres() (string, error) {
	name, password := "dashboard-test-"+randomHex(), randomHex()
	cmd := exec.Command("docker", "run", "--rm", "--interactive", "--name", name,
		"--publish", "127.0.0.1::5432", "--tmpfs", "/var/lib/postgresql/data",
		"--env", "POSTGRES_PASSWORD", "--entrypoint", "sh", postgresImage,
		"-c", "docker-entrypoint.sh postgres -c fsync=off >&2 & cat")
	cmd.Env = append(os.Environ(), "POSTGRES_PASSWORD="+password)
	var output lockedBuffer
	cmd.Stderr = &output
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return "", err
	}
	if err := cmd.Start(); err != nil {
		return "", fmt.Errorf("start %s: %w", postgresImage, err)
	}
	exited := make(chan struct{})
	go func() { _ = cmd.Wait(); close(exited) }()

	giveUp := time.After(postgresStart)
	for {
		if u, err := containerURL(name, password); err == nil {
			return u, nil
		}
		select {
		case <-exited:
			return "", fmt.Errorf("the %s container ended: %s", postgresImage, output.String())
		case <-giveUp:
			stdin.Close()
			return "", fmt.Errorf("%s was not ready after %v: %s", postgresImage, postgresStart, output.String())
		case <-time.After(100 * time.Millisecond):
		}
	}
}

// containerURL answers once the server accepts connections. During its set-up
// the image listens on a Unix socket only, so a connection means it is done.
func containerURL(name, password string) (string, error) {
	out, err := exec.Command("docker", "port", name, "5432/tcp").Output()
	if err != nil {
		return "", err
	}
	addr, _, _ := strings.Cut(string(out), "\n")
	if addr == "" {
		return "", errors.New("no port yet")
	}
	u := fmt.Sprintf("postgres://postgres:%s@%s/postgres?sslmode=disable", password, addr)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	conn, err := pgx.Connect(ctx, u)
	if err != nil {
		return "", err
	}
	return u, conn.Close(ctx)
}

func randomHex() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b) // never fails
	return hex.EncodeToString(b)
}

type lockedBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *lockedBuffer) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *lockedBuffer) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}
