package session

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/testkit"
)

var (
	testKey    = [32]byte{1, 2, 3}
	testLimits = Limits{Idle: 30 * time.Minute, Max: 8 * time.Hour, Recheck: 5 * time.Minute}
)

type clock struct {
	mu    sync.Mutex
	start time.Time
	t     time.Time
}

func newClock() *clock {
	start := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	return &clock{start: start, t: start}
}

func (c *clock) now() time.Time { c.mu.Lock(); defer c.mu.Unlock(); return c.t }

// at moves the clock to d after its start.
func (c *clock) at(d time.Duration) { c.mu.Lock(); defer c.mu.Unlock(); c.t = c.start.Add(d) }

// provider is a Check that answers as told and remembers what it was asked.
type provider struct {
	mu      sync.Mutex
	verdict Verdict
	renewed string
	tokens  []string // the refresh token of every call
}

func (p *provider) answer(v Verdict, renewed string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.verdict, p.renewed = v, renewed
}

func (p *provider) check(_ context.Context, sub, token string) (Verdict, string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if sub != "alice" {
		return Refused, ""
	}
	p.tokens = append(p.tokens, token)
	return p.verdict, p.renewed
}

func (p *provider) calls() int { p.mu.Lock(); defer p.mu.Unlock(); return len(p.tokens) }

func (p *provider) lastToken() string {
	p.mu.Lock()
	defer p.mu.Unlock()
	if len(p.tokens) == 0 {
		return "(never asked)"
	}
	return p.tokens[len(p.tokens)-1]
}

func mustNotCheck(t *testing.T) Check {
	return func(context.Context, string, string) (Verdict, string) {
		t.Error("the provider was asked")
		return Unknown, ""
	}
}

func openStore(t *testing.T, databaseURL string, c *clock) *Store {
	t.Helper()
	s, err := Open(t.Context(), databaseURL, testKey, testLimits, c.now)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	return s
}

func signIn(t *testing.T, s *Store, refreshToken string) string {
	t.Helper()
	cookie, err := s.Create(t.Context(), "alice", "Alice A.", refreshToken)
	if err != nil {
		t.Fatal(err)
	}
	return cookie
}

func wantSession(t *testing.T, s *Store, cookie string, check Check) {
	t.Helper()
	got, err := s.Current(t.Context(), cookie, check)
	if err != nil {
		t.Fatalf("Current: %v, want a session", err)
	}
	if *got != (Session{Sub: "alice", DisplayName: "Alice A."}) {
		t.Fatalf("Current = %+v", *got)
	}
}

func wantError(t *testing.T, s *Store, cookie string, check Check, want error) {
	t.Helper()
	got, err := s.Current(t.Context(), cookie, check)
	if !errors.Is(err, want) || got != nil {
		t.Fatalf("Current = %v, %v; want %v", got, err, want)
	}
}

// wantPassingError wants an error that does not sign the person out.
func wantPassingError(t *testing.T, err, cause error) {
	t.Helper()
	if !errors.Is(err, cause) || errors.Is(err, ErrNotFound) || errors.Is(err, ErrEnded) {
		t.Fatalf("error = %v; want %v, and neither ErrNotFound nor ErrEnded", err, cause)
	}
}

func connect(t *testing.T, databaseURL string) *pgx.Conn {
	t.Helper()
	conn, err := pgx.Connect(t.Context(), databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close(context.Background()) })
	return conn
}

func countRows(t *testing.T, conn *pgx.Conn) (n int) {
	t.Helper()
	if err := conn.QueryRow(t.Context(), "SELECT count(*) FROM dashboard_session").Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestCookieIsNotInTheDatabase(t *testing.T) {
	db := testkit.Postgres(t)
	s := openStore(t, db, newClock())
	cookie := signIn(t, s, "plain-refresh-token")
	raw, err := base64.RawURLEncoding.DecodeString(cookie)
	if err != nil || len(raw) != 32 {
		t.Fatalf("cookie is %d bytes, %v; want 32 bytes as base64url without padding", len(raw), err)
	}
	if signIn(t, s, "plain-refresh-token") == cookie {
		t.Fatal("two sign-ins got the same cookie")
	}

	conn := connect(t, db)
	rows, err := conn.Query(t.Context(), "SELECT * FROM dashboard_session")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	n := 0
	for rows.Next() {
		n++
		values, err := rows.Values()
		if err != nil {
			t.Fatal(err)
		}
		for i, v := range values {
			text := fmt.Sprint(v)
			if b, ok := v.([]byte); ok {
				text = string(b)
			}
			for _, secret := range []string{cookie, string(raw), "plain-refresh-token"} {
				if strings.Contains(text, secret) {
					t.Errorf("column %s holds the cookie or the refresh token", rows.FieldDescriptions()[i].Name)
				}
			}
		}
	}
	if rows.Err() != nil || n != 2 {
		t.Fatalf("read %d rows, %v; want 2", n, rows.Err())
	}
}

func TestIdleAndMaximum(t *testing.T) {
	db := testkit.Postgres(t)
	p := &provider{}

	t.Run("idle", func(t *testing.T) {
		c := newClock()
		s := openStore(t, db, c)
		cookie := signIn(t, s, "r")
		c.at(29 * time.Minute)
		wantSession(t, s, cookie, p.check)
		c.at(29*time.Minute + 31*time.Minute)
		wantError(t, s, cookie, mustNotCheck(t), ErrNotFound)
	})
	t.Run("maximum", func(t *testing.T) {
		c := newClock()
		s := openStore(t, db, c)
		cookie := signIn(t, s, "r")
		for d := 20 * time.Minute; d < 7*time.Hour+50*time.Minute; d += 20 * time.Minute {
			c.at(d)
			wantSession(t, s, cookie, p.check)
		}
		c.at(7*time.Hour + 50*time.Minute)
		wantSession(t, s, cookie, p.check)
		c.at(8*time.Hour + time.Minute)
		wantError(t, s, cookie, mustNotCheck(t), ErrNotFound)
	})
	t.Run("use without a recheck keeps the session", func(t *testing.T) {
		c := newClock()
		s, err := Open(t.Context(), db, testKey, Limits{Idle: 30 * time.Minute, Max: 8 * time.Hour, Recheck: 4 * time.Hour}, c.now)
		if err != nil {
			t.Fatal(err)
		}
		defer s.Close()
		cookie := signIn(t, s, "r")
		for d := 20 * time.Minute; d <= 2*time.Hour; d += 20 * time.Minute {
			c.at(d)
			wantSession(t, s, cookie, mustNotCheck(t))
		}
	})
}

func TestLastSeenIsWrittenAtMostOnceAMinute(t *testing.T) {
	db := testkit.Postgres(t)
	c := newClock()
	s := openStore(t, db, c)
	cookie := signIn(t, s, "r")
	conn := connect(t, db)
	for _, step := range []struct{ at, want time.Duration }{
		{59 * time.Second, 0},
		{60 * time.Second, 60 * time.Second},
		{119 * time.Second, 60 * time.Second},
		{120 * time.Second, 120 * time.Second},
	} {
		c.at(step.at)
		wantSession(t, s, cookie, mustNotCheck(t))
		var seen time.Time
		if err := conn.QueryRow(t.Context(), "SELECT last_seen_at FROM dashboard_session").Scan(&seen); err != nil {
			t.Fatal(err)
		}
		if got := seen.Sub(c.start); got != step.want {
			t.Errorf("at %v: last_seen_at is %v, want %v", step.at, got, step.want)
		}
	}
}

func TestRecheckTable(t *testing.T) {
	db := testkit.Postgres(t)
	conn := connect(t, db)

	// Each case starts with a new session and an empty table.
	start := func(t *testing.T) (*Store, *clock, *provider, string) {
		if _, err := conn.Exec(t.Context(), "TRUNCATE dashboard_session"); err != nil {
			t.Fatal(err)
		}
		c := newClock()
		s := openStore(t, db, c)
		return s, c, &provider{}, signIn(t, s, "first")
	}
	openStore(t, db, newClock()) // creates the table
	wantCalls := func(t *testing.T, p *provider, n int) {
		t.Helper()
		if p.calls() != n {
			t.Fatalf("the provider was asked %d times, want %d", p.calls(), n)
		}
	}

	t.Run("allowed", func(t *testing.T) {
		s, c, p, cookie := start(t)
		c.at(4*time.Minute + 59*time.Second)
		wantSession(t, s, cookie, mustNotCheck(t))
		p.answer(Allowed, "second")
		c.at(5 * time.Minute)
		wantSession(t, s, cookie, p.check)
		wantCalls(t, p, 1)
		if p.lastToken() != "first" {
			t.Fatalf("asked with %q, want the token from the sign-in", p.lastToken())
		}
		c.at(9*time.Minute + 59*time.Second)
		wantSession(t, s, cookie, mustNotCheck(t))
		p.answer(Allowed, "")
		c.at(10 * time.Minute)
		wantSession(t, s, cookie, p.check)
		if p.lastToken() != "second" {
			t.Fatalf("asked with %q, want the new token", p.lastToken())
		}
		c.at(15 * time.Minute)
		wantSession(t, s, cookie, p.check)
		if p.lastToken() != "second" {
			t.Fatalf("asked with %q, want the stored token kept when no new one came", p.lastToken())
		}
	})
	t.Run("refused", func(t *testing.T) {
		s, c, p, cookie := start(t)
		p.answer(Refused, "")
		c.at(5 * time.Minute)
		wantError(t, s, cookie, p.check, ErrEnded)
		if countRows(t, conn) != 0 {
			t.Fatal("the row is still there")
		}
		wantError(t, s, cookie, mustNotCheck(t), ErrNotFound)
	})
	t.Run("unknown, then refused", func(t *testing.T) {
		s, c, p, cookie := start(t)
		p.answer(Unknown, "")
		c.at(5 * time.Minute)
		wantSession(t, s, cookie, p.check)
		p.answer(Refused, "")
		c.at(5*time.Minute + 15*time.Second)
		wantError(t, s, cookie, p.check, ErrEnded)
	})
	t.Run("unknown just inside the second interval", func(t *testing.T) {
		s, c, p, cookie := start(t)
		p.answer(Unknown, "")
		c.at(9*time.Minute + 59*time.Second)
		wantSession(t, s, cookie, p.check)
		wantCalls(t, p, 1)
		c.at(10 * time.Minute) // the next recheck is still ahead
		wantError(t, s, cookie, mustNotCheck(t), ErrUnknown)
	})
	t.Run("unknown after the second interval, then allowed", func(t *testing.T) {
		s, c, p, cookie := start(t)
		p.answer(Unknown, "second")
		c.at(10 * time.Minute)
		wantError(t, s, cookie, p.check, ErrUnknown)
		wantCalls(t, p, 1)
		p.answer(Allowed, "")
		c.at(10*time.Minute + 15*time.Second)
		wantSession(t, s, cookie, p.check)
		if p.lastToken() != "second" {
			t.Fatalf("asked with %q, want the token returned with Unknown", p.lastToken())
		}
		c.at(15*time.Minute + 14*time.Second)
		wantSession(t, s, cookie, mustNotCheck(t))
	})
	t.Run("no refresh token", func(t *testing.T) {
		s, c, p, _ := start(t)
		cookie := signIn(t, s, "")
		wantSession(t, s, cookie, mustNotCheck(t))
		c.at(5 * time.Minute)
		wantSession(t, s, cookie, p.check)
		if p.lastToken() != "" {
			t.Fatalf("asked with %q, want the empty token", p.lastToken())
		}
	})
}

func TestOutageAsksTheProviderOncePer15Seconds(t *testing.T) {
	c := newClock()
	s := openStore(t, testkit.Postgres(t), c)
	cookie := signIn(t, s, "r")
	p := &provider{verdict: Unknown}
	// One request a second from 5:00 to 40:00: longer than the idle limit, and
	// a person who keeps trying stays signed in.
	const first, last = 5 * 60, 40 * 60
	for sec := first; sec < last; sec++ {
		c.at(time.Duration(sec) * time.Second)
		if sec < 10*60 {
			wantSession(t, s, cookie, p.check)
		} else {
			wantError(t, s, cookie, p.check, ErrUnknown)
		}
		if want := (sec-first)/15 + 1; p.calls() != want {
			t.Fatalf("at %ds: asked %d times, want %d", sec, p.calls(), want)
		}
	}
	p.answer(Allowed, "")
	c.at(last * time.Second)
	wantSession(t, s, cookie, p.check)
}

func TestHangingProviderBlocksNobodyElse(t *testing.T) {
	db := testkit.Postgres(t)
	c := newClock()
	s := openStore(t, db, c)
	type dueSession struct {
		cookie string
		want   error // nil: a session
	}
	var due []dueSession
	for range 6 {
		due = append(due, dueSession{signIn(t, s, "r"), ErrUnknown}) // two intervals old below
	}
	c.at(5 * time.Minute)
	for range 6 {
		due = append(due, dueSession{signIn(t, s, "r"), nil})
	}
	c.at(9 * time.Minute)
	notDue := signIn(t, s, "r")
	c.at(10 * time.Minute)

	var asked atomic.Int64
	hang := make(chan struct{})
	letGo := sync.OnceFunc(func() { close(hang) })
	defer letGo() // a failed test must not hang
	answered := make(chan struct{}, len(due))
	for _, d := range due {
		go func() {
			defer func() { answered <- struct{}{} }()
			got, err := s.Current(t.Context(), d.cookie, func(context.Context, string, string) (Verdict, string) {
				asked.Add(1)
				<-hang
				return Unknown, ""
			})
			if !errors.Is(err, d.want) || (got != nil) != (d.want == nil) {
				t.Errorf("due session: %v, %v; want error %v", got, err, d.want)
			}
		}()
	}
	for began := time.Now(); asked.Load() < 3 && time.Since(began) < 5*time.Second; {
		time.Sleep(10 * time.Millisecond)
	}
	time.Sleep(100 * time.Millisecond) // lets more checks start, if they can

	ctx, cancel := context.WithTimeout(t.Context(), time.Second)
	defer cancel()
	if _, err := s.Current(ctx, notDue, mustNotCheck(t)); err != nil {
		t.Errorf("session that is not due: %v", err)
	}
	ctx, cancel = context.WithTimeout(t.Context(), time.Second)
	defer cancel()
	if err := s.Ping(ctx); err != nil {
		t.Errorf("Ping: %v", err)
	}

	// All but the three that are being checked get their answer while the provider hangs.
	timeout := time.After(3 * time.Second)
	n := 0
	for ; n < len(due)-3; n++ {
		select {
		case <-answered:
			continue
		case <-timeout:
			t.Errorf("only %d due sessions were answered while the provider hangs, want %d", n, len(due)-3)
		}
		break
	}
	letGo()
	for ; n < len(due); n++ {
		<-answered
	}
	if asked.Load() != 3 {
		t.Errorf("the provider was asked %d times, want 3", asked.Load())
	}
	var untouched int
	if err := connect(t, db).QueryRow(t.Context(), `SELECT count(*) FROM dashboard_session
		WHERE last_seen_at = created_at AND checked_at = created_at AND recheck_at = created_at + interval '5 minutes'`).Scan(&untouched); err != nil {
		t.Fatal(err)
	}
	if untouched != len(due)-3 {
		t.Errorf("%d rows are as they were, want those of the %d sessions without a check", untouched, len(due)-3)
	}
}

func TestParallelRequestsWithoutASlotWaitTogether(t *testing.T) {
	c := newClock()
	s := openStore(t, testkit.Postgres(t), c)
	cookie := signIn(t, s, "r")
	c.at(5 * time.Minute)
	for range maxRechecks {
		s.slots <- struct{}{}
	}
	began := time.Now()
	var wg sync.WaitGroup
	for range 10 {
		wg.Go(func() {
			if _, err := s.Current(t.Context(), cookie, mustNotCheck(t)); err != nil {
				t.Errorf("Current: %v", err)
			}
		})
	}
	wg.Wait()
	if took := time.Since(began); took < slotWait || took > 3*slotWait {
		t.Errorf("answered after %v, want about %v", took, slotWait)
	}
}

func TestRequestWithoutASlotSeesTheRefusalItWaitedFor(t *testing.T) {
	c := newClock()
	s := openStore(t, testkit.Postgres(t), c)
	cookie := signIn(t, s, "r")
	c.at(5 * time.Minute)
	for range maxRechecks - 1 {
		s.slots <- struct{}{}
	}
	waited := make(chan error, 1)
	wantError(t, s, cookie, func(context.Context, string, string) (Verdict, string) {
		go func() { s.slots <- struct{}{} }() // first in line for this recheck's slot
		time.Sleep(100 * time.Millisecond)
		go func() {
			_, err := s.Current(t.Context(), cookie, mustNotCheck(t))
			waited <- err
		}()
		time.Sleep(100 * time.Millisecond)
		return Refused, ""
	}, ErrEnded)
	if err := <-waited; !errors.Is(err, ErrNotFound) {
		t.Errorf("the request that waited got %v, want ErrNotFound", err)
	}
}

func TestSlotIsAlwaysReleased(t *testing.T) {
	db := testkit.Postgres(t)
	c := newClock()
	s := openStore(t, db, c)
	cookie := signIn(t, s, "r")
	c.at(5 * time.Minute)

	for range maxRechecks + 1 {
		func() {
			defer func() {
				if recover() == nil {
					t.Error("the panic of the check was swallowed")
				}
			}()
			_, _ = s.Current(t.Context(), cookie, func(context.Context, string, string) (Verdict, string) { panic("check") })
		}()
	}

	tx, err := connect(t, db).Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(t.Context(), "SELECT 1 FROM dashboard_session FOR UPDATE"); err != nil {
		t.Fatal(err)
	}
	for range maxRechecks + 1 {
		ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
		_, err := s.Current(ctx, cookie, mustNotCheck(t))
		cancel()
		wantPassingError(t, err, context.DeadlineExceeded)
	}
	if err := tx.Rollback(t.Context()); err != nil {
		t.Fatal(err)
	}

	p := &provider{}
	wantSession(t, s, cookie, p.check)
	if p.calls() != 1 || len(s.slots) != 0 {
		t.Errorf("asked %d times, %d slots still taken; want 1 and 0", p.calls(), len(s.slots))
	}
}

func TestTwoInstancesRefreshOnce(t *testing.T) {
	db := testkit.Postgres(t)
	c := newClock()
	stores := []*Store{openStore(t, db, c), openStore(t, db, c)}
	cookie := signIn(t, stores[0], "first")
	c.at(5 * time.Minute)

	var calls atomic.Int64
	check := func(context.Context, string, string) (Verdict, string) {
		calls.Add(1)
		time.Sleep(100 * time.Millisecond)
		return Allowed, "rotated"
	}
	var wg sync.WaitGroup
	for i := range 20 {
		wg.Go(func() {
			got, err := stores[i%2].Current(t.Context(), cookie, check)
			if err != nil || got.Sub != "alice" {
				t.Errorf("Current = %v, %v; want a session", got, err)
			}
		})
	}
	wg.Wait()
	if calls.Load() != 1 {
		t.Errorf("the provider was asked %d times, want once", calls.Load())
	}
	c.at(10 * time.Minute)
	p := &provider{}
	wantSession(t, stores[1], cookie, p.check)
	if p.lastToken() != "rotated" {
		t.Errorf("the stored token is %q, want the rotated one", p.lastToken())
	}
}

func TestCancelledRequestStillSavesTheRotatedToken(t *testing.T) {
	db := testkit.Postgres(t)
	for name, verdict := range map[string]Verdict{"allowed": Allowed, "unknown": Unknown} {
		t.Run(name, func(t *testing.T) {
			c := newClock()
			s := openStore(t, db, c)
			cookie := signIn(t, s, "first")
			c.at(5 * time.Minute)
			ctx, cancel := context.WithCancel(t.Context())
			_, _ = s.Current(ctx, cookie, func(checkCtx context.Context, _, _ string) (Verdict, string) {
				cancel()
				if checkCtx.Err() != nil {
					t.Error("the end of the request ended the recheck")
				}
				return verdict, "rotated"
			})
			c.at(10 * time.Minute)
			p := &provider{}
			wantSession(t, s, cookie, p.check)
			if p.lastToken() != "rotated" {
				t.Errorf("asked with %q, want the rotated token", p.lastToken())
			}
		})
	}
}

func TestCheckThatUsesAllItsTimeStillSavesTheRotatedToken(t *testing.T) {
	c := newClock()
	s := openStore(t, testkit.Postgres(t), c)
	s.limit = 2 * time.Second
	cookie := signIn(t, s, "first")
	c.at(5 * time.Minute)
	wantSession(t, s, cookie, func(ctx context.Context, _, _ string) (Verdict, string) {
		<-ctx.Done()
		return Unknown, "rotated"
	})
	c.at(6 * time.Minute)
	p := &provider{}
	wantSession(t, s, cookie, p.check)
	if p.lastToken() != "rotated" {
		t.Errorf("asked with %q, want the rotated token", p.lastToken())
	}
}

func TestWaitingRequestGivesUpWithoutHarm(t *testing.T) {
	db := testkit.Postgres(t)
	c := newClock()
	a, b := openStore(t, db, c), openStore(t, db, c)
	for name, waiter := range map[string]*Store{"same instance": a, "other instance": b} {
		t.Run(name, func(t *testing.T) {
			c.at(0)
			cookie := signIn(t, a, "first")
			c.at(5 * time.Minute)
			started, finish, done := make(chan struct{}), make(chan struct{}), make(chan error, 1)
			letFinish := sync.OnceFunc(func() { close(finish) })
			defer letFinish() // a failed test must not hang
			go func() {
				_, err := a.Current(t.Context(), cookie, func(context.Context, string, string) (Verdict, string) {
					close(started)
					<-finish
					return Allowed, "rotated"
				})
				done <- err
			}()
			<-started
			ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
			defer cancel()
			_, err := waiter.Current(ctx, cookie, mustNotCheck(t))
			wantPassingError(t, err, context.DeadlineExceeded)
			letFinish()
			if err := <-done; err != nil {
				t.Fatalf("the recheck itself failed: %v", err)
			}
			c.at(10 * time.Minute)
			p := &provider{}
			wantSession(t, waiter, cookie, p.check)
			if p.lastToken() != "rotated" {
				t.Errorf("asked with %q, want the rotated token", p.lastToken())
			}
		})
	}
}

func TestRequestsWaitingForOneSessionLeaveThePoolToOthers(t *testing.T) {
	c := newClock()
	s := openStore(t, testkit.Postgres(t), c)
	slow := signIn(t, s, "first")
	otherDue := signIn(t, s, "first")
	c.at(4 * time.Minute)
	other := signIn(t, s, "first")
	c.at(5 * time.Minute)

	started, finish := make(chan struct{}), make(chan struct{})
	var wg sync.WaitGroup
	for range 2 * poolSize {
		wg.Go(func() {
			if _, err := s.Current(t.Context(), slow, func(context.Context, string, string) (Verdict, string) {
				close(started) // a second call panics
				<-finish
				return Allowed, ""
			}); err != nil {
				t.Errorf("Current: %v", err)
			}
		})
	}
	<-started
	time.Sleep(200 * time.Millisecond) // lets the others reach the point where they wait
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	if _, err := s.Current(ctx, other, mustNotCheck(t)); err != nil {
		t.Errorf("another session meanwhile: %v", err)
	}
	p := &provider{}
	if _, err := s.Current(ctx, otherDue, p.check); err != nil || p.calls() != 1 {
		t.Errorf("another due session meanwhile: %v, the provider was asked %d times, want once", err, p.calls())
	}
	close(finish)
	wg.Wait()
}

func TestRowLockHeldTooLongSignsNobodyOut(t *testing.T) {
	db := testkit.Postgres(t)
	c := newClock()
	s := openStore(t, db, c)
	s.limit = time.Second
	cookie := signIn(t, s, "first")
	c.at(5 * time.Minute)

	// hold locks the row, as another instance does, until the returned function is called.
	hold := func() func() {
		tx, err := connect(t, db).Begin(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(t.Context(), "SELECT 1 FROM dashboard_session FOR UPDATE"); err != nil {
			t.Fatal(err)
		}
		return func() { _ = tx.Rollback(context.Background()) }
	}

	release := hold()
	began := time.Now()
	_, err := s.Current(t.Context(), cookie, mustNotCheck(t))
	wantPassingError(t, err, context.DeadlineExceeded)
	if took := time.Since(began); took > 3*time.Second {
		t.Errorf("gave up after %v, want about the limit of 1s", took)
	}
	release()

	// Freed so late that a check would be cut off half-way: it must not start,
	// because the provider could use up the refresh token without us saving the new one.
	release = hold()
	released := make(chan struct{})
	time.AfterFunc(700*time.Millisecond, func() { release(); close(released) })
	_, err = s.Current(t.Context(), cookie, mustNotCheck(t))
	<-released
	wantPassingError(t, err, context.DeadlineExceeded)

	s.limit = recheckLimit
	p := &provider{}
	wantSession(t, s, cookie, p.check)
	if p.lastToken() != "first" {
		t.Errorf("asked with %q, want the stored token", p.lastToken())
	}
}

func TestFrozenInstanceDoesNotKeepTheRowLocked(t *testing.T) {
	db := testkit.Postgres(t)
	c := newClock()
	frozen, healthy := openStore(t, db, c), openStore(t, db, c)
	frozen.limit = time.Second
	cookie := signIn(t, frozen, "first")
	c.at(5 * time.Minute)

	started, thaw, done := make(chan struct{}), make(chan struct{}), make(chan error, 1)
	letThaw := sync.OnceFunc(func() { close(thaw) })
	defer letThaw() // a failed test must not hang
	go func() {
		_, err := frozen.Current(t.Context(), cookie, func(context.Context, string, string) (Verdict, string) {
			close(started)
			<-thaw // past every limit, as when the platform stops the process
			return Allowed, "late"
		})
		done <- err
	}()
	<-started
	p := &provider{renewed: "second"}
	wantSession(t, healthy, cookie, p.check)
	letThaw()
	if err := <-done; err == nil || errors.Is(err, ErrNotFound) || errors.Is(err, ErrEnded) {
		t.Errorf("the frozen instance answered %v, want an error that signs nobody out", err)
	}
	c.at(10 * time.Minute)
	wantSession(t, healthy, cookie, p.check)
	if p.lastToken() != "second" {
		t.Errorf("asked with %q, want the token saved by the healthy instance", p.lastToken())
	}
}

func TestLogoutDuringARecheckStaysLoggedOut(t *testing.T) {
	db := testkit.Postgres(t)
	c := newClock()
	a, b := openStore(t, db, c), openStore(t, db, c)
	for name, other := range map[string]*Store{"same instance": a, "other instance": b} {
		t.Run(name, func(t *testing.T) {
			c.at(0)
			cookie := signIn(t, a, "first")
			c.at(5 * time.Minute)
			deleted := make(chan error, 1)
			wantSession(t, a, cookie, func(context.Context, string, string) (Verdict, string) {
				go func() {
					sub, err := other.Delete(context.Background(), cookie)
					if err == nil && sub != "alice" {
						err = fmt.Errorf("sub = %q", sub)
					}
					deleted <- err
				}()
				select {
				case err := <-deleted:
					t.Errorf("Delete did not wait for the recheck: %v", err)
					deleted <- err
				case <-time.After(200 * time.Millisecond):
				}
				return Allowed, "rotated"
			})
			if err := <-deleted; err != nil {
				t.Fatalf("Delete: %v", err)
			}
			wantError(t, a, cookie, mustNotCheck(t), ErrNotFound)
			wantError(t, b, cookie, mustNotCheck(t), ErrNotFound)
		})
	}
}

func TestDelete(t *testing.T) {
	s := openStore(t, testkit.Postgres(t), newClock())
	gone, kept := signIn(t, s, "r"), signIn(t, s, "r")
	if sub, err := s.Delete(t.Context(), gone); err != nil || sub != "alice" {
		t.Fatalf("Delete = %q, %v", sub, err)
	}
	if sub, err := s.Delete(t.Context(), gone); !errors.Is(err, ErrNotFound) || sub != "" {
		t.Fatalf("second Delete = %q, %v; want ErrNotFound", sub, err)
	}
	wantError(t, s, gone, mustNotCheck(t), ErrNotFound)
	wantSession(t, s, kept, mustNotCheck(t))
}

func TestMalformedCookieNeedsNoDatabase(t *testing.T) {
	s := openStore(t, testkit.Postgres(t), newClock())
	cookie := signIn(t, s, "r")
	s.Close()
	for _, bad := range []string{"", "x", cookie + "=", cookie + "A", cookie[:42], "!" + cookie[1:], cookie[:20] + "\n" + cookie[20:]} {
		wantError(t, s, bad, mustNotCheck(t), ErrNotFound)
		if _, err := s.Delete(t.Context(), bad); !errors.Is(err, ErrNotFound) {
			t.Errorf("Delete(%q): %v, want ErrNotFound", bad, err)
		}
	}
	// The proof that the pool is closed: a well-formed cookie does need it.
	if _, err := s.Current(t.Context(), cookie, mustNotCheck(t)); err == nil || errors.Is(err, ErrNotFound) {
		t.Errorf("well-formed cookie on a closed store: %v, want a database error", err)
	}
	if s.Ping(t.Context()) == nil {
		t.Error("Ping on a closed store succeeds")
	}
}

func TestChangedKeyMeansSignInAgain(t *testing.T) {
	db := testkit.Postgres(t)
	conn := connect(t, db)
	for name, at := range map[string]time.Duration{"not due": time.Minute, "due": 5 * time.Minute} {
		t.Run(name, func(t *testing.T) {
			c := newClock()
			cookie := signIn(t, openStore(t, db, c), "r")
			c.at(at)
			s, err := Open(t.Context(), db, [32]byte{9}, testLimits, c.now)
			if err != nil {
				t.Fatal(err)
			}
			defer s.Close()
			if countRows(t, conn) != 1 {
				t.Fatal("no row to start with")
			}
			wantError(t, s, cookie, mustNotCheck(t), ErrNotFound)
			if countRows(t, conn) != 0 {
				t.Fatal("the row is still there")
			}
		})
	}
}

func TestSealedTokenBelongsToItsRow(t *testing.T) {
	db := testkit.Postgres(t)
	s := openStore(t, db, newClock())
	conn := connect(t, db)
	cookie := signIn(t, s, "r")
	if _, err := conn.Exec(t.Context(), "UPDATE dashboard_session SET sub = 'bob'"); err != nil {
		t.Fatal(err)
	}
	wantError(t, s, cookie, mustNotCheck(t), ErrNotFound)
}

func TestOpenTwiceAtOnce(t *testing.T) {
	db := testkit.Postgres(t)
	c := newClock()
	var wg sync.WaitGroup
	for range 5 {
		wg.Go(func() {
			s, err := Open(t.Context(), db, testKey, testLimits, c.now)
			if err != nil {
				t.Errorf("Open: %v", err)
				return
			}
			defer s.Close()
			if err := s.Ping(t.Context()); err != nil {
				t.Errorf("Ping: %v", err)
			}
		})
	}
	wg.Wait()
}

func TestExpiredRowsGoAtSignIn(t *testing.T) {
	db := testkit.Postgres(t)
	c := newClock()
	s := openStore(t, db, c)
	conn := connect(t, db)
	p := &provider{}

	tooOld := signIn(t, s, "r")
	for d := 20 * time.Minute; d < 8*time.Hour; d += 20 * time.Minute {
		c.at(d)
		wantSession(t, s, tooOld, p.check) // last used at 7h40m, so not idle at 8h
	}
	c.at(7*time.Hour + 29*time.Minute)
	signIn(t, s, "r") // idle at 8h
	c.at(7*time.Hour + 45*time.Minute)
	live := signIn(t, s, "r")
	if n := countRows(t, conn); n != 3 {
		t.Fatalf("%d rows before, want 3", n)
	}
	c.at(8 * time.Hour)
	fresh := signIn(t, s, "r")
	if n := countRows(t, conn); n != 2 {
		t.Errorf("%d rows after the sign-in, want the live one and the new one", n)
	}
	wantSession(t, s, live, p.check)
	wantSession(t, s, fresh, p.check)
}

// everyText is each way a careless log line could print err or what it wraps.
func everyText(err error) string {
	if err == nil {
		return ""
	}
	text := fmt.Sprintf("%v\n%+v\n%#v\n", err, err, err)
	switch e := err.(type) {
	case interface{ Unwrap() error }:
		text += everyText(e.Unwrap())
	case interface{ Unwrap() []error }:
		for _, inner := range e.Unwrap() {
			text += everyText(inner)
		}
	}
	return text
}

func TestErrorsNeverHoldTheDatabaseURL(t *testing.T) {
	good, err := url.Parse(testkit.Postgres(t))
	if err != nil {
		t.Fatal(err)
	}
	closed, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	unused := closed.Addr().String()
	closed.Close()

	for name, databaseURL := range map[string]string{
		"port not a number":        "postgres://dashuser:hunter2@dbhost.invalid:port/dashdb",
		"unescaped slash":          "postgres://dashuser:1/hunter2@dbhost.invalid/dashdb",
		"unescaped hash":           "postgres://dashuser:1#hunter2@dbhost.invalid/dashdb",
		"bad escape":               "postgres://dashuser:%zzhunter2@dbhost.invalid/dashdb",
		"password as a parameter":  "postgres://dbhost.invalid/dashdb?user=dashuser&password=hunter2&sslmode=wrong",
		"bad pool setting":         "postgres://dashuser:hunter2@dbhost.invalid/dashdb?pool_max_conns=hunter2",
		"key and value, unclosed":  "host=dbhost.invalid user=dashuser password='hunter2",
		"key and value, two words": "host=dbhost.invalid user=dashuser password=x hunter2",
		"not an address":           "hunter2",
		"unknown host":             "postgres://dashuser:hunter2@dbhost.invalid/dashdb",
		"nothing listens":          "postgres://dashuser:hunter2@" + unused + "/dashdb",
		"wrong password":           "postgres://dashuser:hunter2@" + good.Host + "/dashdb?sslmode=disable",
		"password as the user":     "postgres://hunter2@" + good.Host + "/dashdb?sslmode=disable",
		"password as the database": "postgres://" + good.User.String() + "@" + good.Host + "/hunter2?sslmode=disable",
		"server without TLS":       "postgres://dashuser:hunter2@" + good.Host + "/dashdb?sslmode=require",
	} {
		t.Run(name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
			defer cancel()
			s, err := Open(ctx, databaseURL, testKey, testLimits, time.Now)
			if err == nil {
				s.Close()
				t.Fatal("Open succeeds")
			}
			if text := everyText(err); strings.Contains(text, "hunter2") {
				t.Errorf("the error holds the password:\n%s", text)
			}
			for _, part := range []string{"dashuser", "dashdb", "dbhost", unused, good.Host} {
				if strings.Contains(err.Error(), part) {
					t.Errorf("the error holds %q, a part of the URL: %v", part, err)
				}
			}
		})
	}
}

// A database that keeps its connections open but stops answering.
func TestHangingDatabase(t *testing.T) {
	t.Parallel()
	proxy := testkit.NewProxy(t, testkit.Postgres(t))
	s := openStore(t, proxy.URL, newClock())
	cookie := signIn(t, s, "r1")

	proxy.Stall()
	ctx, cancel := context.WithTimeout(t.Context(), 9*time.Second)
	defer cancel()
	calls := map[string]func() error{
		"Create": func() error { _, err := s.Create(ctx, "bob", "Bob", "r2"); return err },
		"Ping":   func() error { return s.Ping(ctx) },
	}
	// More than there are connections, so that some wait for one.
	for i := range 2 * poolSize {
		calls[fmt.Sprint("Current ", i)] = func() error { _, err := s.Current(ctx, cookie, mustNotCheck(t)); return err }
	}
	var wg sync.WaitGroup
	start := time.Now()
	for name, call := range calls {
		wg.Go(func() {
			err := call()
			if d := time.Since(start); d > 6*time.Second {
				t.Errorf("%s returned after %v", name, d)
			}
			if !errors.Is(err, context.DeadlineExceeded) || errors.Is(err, ErrNotFound) {
				t.Errorf("%s: %v, want out of time", name, err)
			}
		})
	}
	wg.Wait()

	proxy.Resume()
	wantSession(t, s, cookie, mustNotCheck(t))
	signIn(t, s, "r3")
	if err := s.Ping(t.Context()); err != nil {
		t.Error(err)
	}
}

func TestConnectingGivesUp(t *testing.T) {
	t.Parallel()
	proxy := testkit.NewProxy(t, testkit.Postgres(t))
	proxy.Stall()
	ctx, cancel := context.WithTimeout(t.Context(), 9*time.Second)
	defer cancel()
	start := time.Now()
	s, err := Open(ctx, proxy.URL, testKey, testLimits, newClock().now)
	if err == nil {
		s.Close()
		t.Fatal("connected to a database that does not answer")
	}
	if d := time.Since(start); d > 6*time.Second {
		t.Errorf("gave up after %v", d)
	}
}

// Another instance may hold the row for a whole recheck.
func TestDeleteWaitsLongerThanAPlainStatement(t *testing.T) {
	t.Parallel()
	databaseURL := testkit.Postgres(t)
	s := openStore(t, databaseURL, newClock())
	cookie := signIn(t, s, "r1")
	conn := connect(t, databaseURL)
	tx, err := conn.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(t.Context(), "SELECT 1 FROM dashboard_session FOR UPDATE"); err != nil {
		t.Fatal(err)
	}
	released := make(chan error, 1)
	time.AfterFunc(statementLimit+time.Second, func() { released <- tx.Commit(context.Background()) })
	sub, err := s.Delete(t.Context(), cookie)
	if err != nil || sub != "alice" {
		t.Errorf("Delete = %q, %v", sub, err)
	}
	if err := <-released; err != nil {
		t.Fatal(err)
	}
	if n := countRows(t, conn); n != 0 {
		t.Errorf("%d sessions left", n)
	}
}
