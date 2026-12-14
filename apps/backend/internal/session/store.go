// Package session keeps the signed-in sessions in Postgres, where all
// instances of the dashboard share them.
package session

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"sync"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	// ErrURL: Open can't succeed with this database URL, however often it is tried.
	ErrURL = errors.New("the database URL is not valid")
	// ErrNotFound: there is no such session, or it is over. Sign in again.
	ErrNotFound = errors.New("session not found")
	// ErrEnded: the recheck just refused access, and the session is gone.
	ErrEnded = errors.New("session ended: access refused")
	// ErrUnknown: access could not be confirmed for too long. The session is
	// kept and works again when the provider is back.
	ErrUnknown = errors.New("access cannot be confirmed at the moment")
)

const (
	poolSize = 5
	// A recheck keeps a connection while it asks the provider. Fewer rechecks
	// than connections, so that a hanging provider holds up nobody else.
	maxRechecks = 3
	slotWait    = time.Second
	// recheckLimit covers a whole recheck: waiting for the row, the check and the commit.
	recheckLimit = 15 * time.Second
	// statementLimit covers connecting, and a statement outside a recheck with
	// its wait for a connection. A database that hangs would otherwise keep
	// requests, and with them the few connections, for as long as it likes.
	statementLimit = 5 * time.Second
	// deleteLimit is longer than a recheck, which Delete waits for.
	deleteLimit = 20 * time.Second
	retryAfter  = 15 * time.Second // pause after a check without an answer
	touchEvery  = time.Minute
	schemaLock  = 0x64617368626f6172 // any fixed number; "dashboar"
)

const schema = `CREATE TABLE IF NOT EXISTS dashboard_session (
	id_hash       bytea       PRIMARY KEY,
	sub           text        NOT NULL,
	display_name  text        NOT NULL,
	refresh_token text        NOT NULL,
	created_at    timestamptz NOT NULL,
	last_seen_at  timestamptz NOT NULL,
	checked_at    timestamptz NOT NULL,
	recheck_at    timestamptz NOT NULL
)`

// Limits are the idle limit, the total lifetime, and the time between two
// checks of a person's access.
type Limits struct{ Idle, Max, Recheck time.Duration }

// Session is who is signed in.
type Session struct{ Sub, DisplayName string }

// Verdict is the outcome of a Check.
type Verdict int

const (
	Allowed Verdict = iota
	Refused
	Unknown // the provider gave no answer
)

// Check asks the provider whether the person still has access. It returns the
// refresh token to store from now on, with any verdict; "" keeps the stored
// one. It must end when ctx does.
type Check func(ctx context.Context, sub, refreshToken string) (v Verdict, newRefreshToken string)

// Store holds the sessions of all instances that use the same database.
type Store struct {
	pool   *pgxpool.Pool
	key    [32]byte
	limits Limits
	now    func() time.Time
	limit  time.Duration // recheckLimit, shorter in tests
	locks  locks
	slots  chan struct{} // holds one element for each recheck under way
}

// Open connects to the database and creates the table if it is missing.
func Open(ctx context.Context, databaseURL string, key [32]byte, l Limits, now func() time.Time) (*Store, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		// Not wrapped: the error holds the URL, and masks the password only where it recognises it.
		return nil, ErrURL
	}
	cfg.MaxConns = poolSize
	cfg.ConnConfig.ConnectTimeout = statementLimit
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, databaseError("open the session database", err)
	}
	s := &Store{pool: pool, key: key, limits: l, now: now, limit: recheckLimit, slots: make(chan struct{}, maxRechecks)}
	if err := s.createTable(ctx); err != nil {
		pool.Close()
		return nil, databaseError("create the session table", err)
	}
	return s, nil
}

// createTable takes a lock first, because CREATE TABLE IF NOT EXISTS fails
// when two instances run it at the same moment.
func (s *Store) createTable(ctx context.Context) error {
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", int64(schemaLock)); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, schema)
		return err
	})
}

func (s *Store) Close() { s.pool.Close() }

func (s *Store) Ping(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, statementLimit)
	defer cancel()
	if err := s.pool.Ping(ctx); err != nil {
		return databaseError("ping the session database", err)
	}
	return nil
}

// Create starts a session and returns the value for its cookie. It also
// removes the sessions that are over.
func (s *Store) Create(ctx context.Context, sub, displayName, refreshToken string) (cookie string, err error) {
	secret := make([]byte, sha256.Size)
	if _, err := rand.Read(secret); err != nil {
		return "", fmt.Errorf("random source: %w", err)
	}
	id := sessionID(sha256.Sum256(secret))
	sealed, err := Seal(s.key, tokenPurpose(id, sub), []byte(refreshToken))
	if err != nil {
		return "", fmt.Errorf("seal the refresh token: %w", err)
	}
	now := s.now()
	// Rows in use elsewhere are skipped: the next sign-in gets them.
	if err := s.write(ctx, `DELETE FROM dashboard_session WHERE id_hash IN (
		SELECT id_hash FROM dashboard_session WHERE last_seen_at <= $1 OR created_at <= $2 FOR UPDATE SKIP LOCKED)`,
		now.Add(-s.limits.Idle), now.Add(-s.limits.Max)); err != nil {
		return "", databaseError("remove expired sessions", err)
	}
	if err := s.write(ctx, `INSERT INTO dashboard_session
		(id_hash, sub, display_name, refresh_token, created_at, last_seen_at, checked_at, recheck_at)
		VALUES ($1, $2, $3, $4, $5, $5, $5, $6)`,
		id[:], sub, displayName, sealed, now, now.Add(s.limits.Recheck)); err != nil {
		return "", databaseError("store the session", err)
	}
	return encoding.EncodeToString(secret), nil
}

// Current returns the session of a cookie. When the person's access is due for
// a recheck it calls check first; one request at a time does so for a session,
// on any instance, and the others wait for its result.
func (s *Store) Current(ctx context.Context, cookie string, check Check) (*Session, error) {
	id, ok := parseCookie(cookie)
	if !ok {
		return nil, ErrNotFound
	}
	r, err := s.read(ctx, id)
	if err == nil && s.due(r) {
		r, err = s.recheck(ctx, id, check)
	}
	if errors.Is(err, errSeal) {
		if err := s.write(ctx, "DELETE FROM dashboard_session WHERE id_hash = $1", id[:]); err != nil {
			return nil, databaseError("delete the session", err)
		}
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	now := s.now()
	// A session that is still due got no slot for its recheck: nothing is written.
	if !s.due(r) && s.touchDue(r, now) {
		// A row locked by a recheck is skipped rather than waited for.
		if err := s.write(ctx, `UPDATE dashboard_session SET last_seen_at = $2 WHERE id_hash IN (
			SELECT id_hash FROM dashboard_session WHERE id_hash = $1 AND last_seen_at = $3 FOR UPDATE SKIP LOCKED)`,
			id[:], now, r.lastSeen); err != nil {
			return nil, databaseError("update the session", err)
		}
	}
	if !now.Before(r.checked.Add(2 * s.limits.Recheck)) {
		return nil, ErrUnknown
	}
	return &Session{Sub: r.sub, DisplayName: r.displayName}, nil
}

// recheck locks the row, looks again and, if the recheck is still due, calls
// check and stores the outcome. Waiting ends with the request. From the check
// on nothing does but the time limit, because the provider may already have
// replaced the refresh token, and losing the new one would sign the person out.
// When too many other rechecks are under way, it returns the row still due.
func (s *Store) recheck(ctx context.Context, id sessionID, check Check) (row, error) {
	work, cancel := context.WithTimeout(context.WithoutCancel(ctx), s.limit)
	defer cancel()
	deadline, _ := work.Deadline()
	wait, cancelWait := context.WithDeadline(ctx, deadline)
	defer cancelWait()
	// Counted from here, so that parallel requests for one session wait for a
	// slot together and not one after the other.
	slotCtx, cancelSlot := context.WithTimeout(wait, slotWait)
	defer cancelSlot()

	release, err := s.locks.acquire(wait, id)
	if err != nil {
		return row{}, databaseError("wait for the session", err)
	}
	defer release()

	if !s.takeSlot(slotCtx) {
		// Looks again, because the recheck this request waited for may have
		// ended the session.
		return s.read(wait, id)
	}
	defer func() { <-s.slots }()

	tx, err := s.pool.Begin(wait)
	if err != nil {
		return row{}, databaseError("begin the recheck", err)
	}
	defer func() { _ = tx.Rollback(work) }() // does nothing after a commit
	// An instance that is frozen or cut off during the check cannot keep the limit
	// itself, so the server ends its transaction and frees the row.
	if _, err := tx.Exec(wait, fmt.Sprintf("SET LOCAL idle_in_transaction_session_timeout = %d", s.limit.Milliseconds())); err != nil {
		return row{}, databaseError("begin the recheck", err)
	}
	r, err := s.look(wait, tx, id, "FOR UPDATE")
	if err != nil || !s.due(r) {
		return r, err
	}
	// A check cut short could use up the refresh token without giving us the new one.
	if time.Until(deadline) < s.limit/2 {
		return row{}, databaseError("recheck: too little time left to start the check", context.DeadlineExceeded)
	}

	// Some time is kept back to store the outcome of a check that uses all of its own.
	checkCtx, cancelCheck := context.WithDeadline(work, deadline.Add(-s.limit/8))
	verdict, renewed := check(checkCtx, r.sub, r.token)
	cancelCheck()

	now := s.now()
	switch verdict {
	case Refused:
		if _, err := s.delete(work, tx, id); err != nil {
			return row{}, err
		}
		if err := tx.Commit(work); err != nil {
			return row{}, databaseError("end the session", err)
		}
		return row{}, ErrEnded
	case Allowed:
		r.checked, r.recheck = now, now.Add(s.limits.Recheck)
	default:
		r.recheck = now.Add(min(retryAfter, s.limits.Recheck))
	}
	if renewed != "" {
		if r.sealed, err = Seal(s.key, tokenPurpose(id, r.sub), []byte(renewed)); err != nil {
			return row{}, fmt.Errorf("seal the refresh token: %w", err)
		}
	}
	if s.touchDue(r, now) {
		r.lastSeen = now
	}
	if _, err := tx.Exec(work, `UPDATE dashboard_session
		SET refresh_token = $2, checked_at = $3, recheck_at = $4, last_seen_at = $5 WHERE id_hash = $1`,
		id[:], r.sealed, r.checked, r.recheck, r.lastSeen); err != nil {
		return row{}, databaseError("store the recheck", err)
	}
	if err := tx.Commit(work); err != nil {
		return row{}, databaseError("store the recheck", err)
	}
	return r, nil
}

// takeSlot reports whether it got a slot before ctx ended. A free slot is
// taken even then.
func (s *Store) takeSlot(ctx context.Context) bool {
	select {
	case s.slots <- struct{}{}:
		return true
	default:
	}
	select {
	case s.slots <- struct{}{}:
		return true
	case <-ctx.Done():
		return false
	}
}

// Delete ends a session and returns whose it was. It waits for a recheck that
// is under way, so that the recheck cannot bring the session back, and gives up
// after 20 seconds.
func (s *Store) Delete(ctx context.Context, cookie string) (sub string, err error) {
	id, ok := parseCookie(cookie)
	if !ok {
		return "", ErrNotFound
	}
	ctx, cancel := context.WithTimeout(ctx, deleteLimit)
	defer cancel()
	release, err := s.locks.acquire(ctx, id)
	if err != nil {
		return "", databaseError("wait for the session", err)
	}
	defer release()
	return s.delete(ctx, s.pool, id)
}

// querier is the pool or a transaction.
type querier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

func (s *Store) delete(ctx context.Context, q querier, id sessionID) (sub string, err error) {
	err = q.QueryRow(ctx, "DELETE FROM dashboard_session WHERE id_hash = $1 RETURNING sub", id[:]).Scan(&sub)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", databaseError("delete the session", err)
	}
	return sub, nil
}

// row is a live session with its refresh token opened.
type row struct {
	sub, displayName, sealed, token     string
	created, lastSeen, checked, recheck time.Time
}

func (s *Store) due(r row) bool { return !s.now().Before(r.recheck) }

// touchDue keeps the writes of last_seen_at to one a minute, or to what an
// idle limit of a few minutes or less needs.
func (s *Store) touchDue(r row, now time.Time) bool {
	return now.Sub(r.lastSeen) >= min(touchEvery, s.limits.Idle/4)
}

// write runs one statement outside a recheck.
func (s *Store) write(ctx context.Context, sql string, args ...any) error {
	ctx, cancel := context.WithTimeout(ctx, statementLimit)
	defer cancel()
	_, err := s.pool.Exec(ctx, sql, args...)
	return err
}

// read looks at a session outside a recheck.
func (s *Store) read(ctx context.Context, id sessionID) (row, error) {
	ctx, cancel := context.WithTimeout(ctx, statementLimit)
	defer cancel()
	return s.look(ctx, s.pool, id, "")
}

// look reads a session. It answers ErrNotFound if there is none or it is over,
// and errSeal if our key does not open its refresh token.
func (s *Store) look(ctx context.Context, q querier, id sessionID, lock string) (row, error) {
	var r row
	err := q.QueryRow(ctx, `SELECT sub, display_name, refresh_token, created_at, last_seen_at, checked_at, recheck_at
		FROM dashboard_session WHERE id_hash = $1 `+lock, id[:]).
		Scan(&r.sub, &r.displayName, &r.sealed, &r.created, &r.lastSeen, &r.checked, &r.recheck)
	if errors.Is(err, pgx.ErrNoRows) {
		return row{}, ErrNotFound
	}
	if err != nil {
		return row{}, databaseError("read the session", err)
	}
	now := s.now()
	if !now.Before(r.lastSeen.Add(s.limits.Idle)) || !now.Before(r.created.Add(s.limits.Max)) {
		return row{}, ErrNotFound
	}
	token, err := Unseal(s.key, tokenPurpose(id, r.sub), r.sealed)
	if err != nil {
		return row{}, errSeal
	}
	r.token = string(token)
	return r, nil
}

// sessionID is the SHA-256 of the cookie's random bytes: what the table holds.
type sessionID [sha256.Size]byte

func parseCookie(cookie string) (sessionID, bool) {
	if len(cookie) != encoding.EncodedLen(sha256.Size) {
		return sessionID{}, false
	}
	secret, err := encoding.DecodeString(cookie)
	if err != nil || len(secret) != sha256.Size {
		return sessionID{}, false
	}
	return sha256.Sum256(secret), true
}

// tokenPurpose ties a sealed refresh token to its session and person, so that
// someone who can only write to the table cannot move it or change whose it is.
func tokenPurpose(id sessionID, sub string) string {
	return "session refresh token " + hex.EncodeToString(id[:]) + " " + sub
}

// locks lets one request at a time work on a session inside this process. The
// others wait here, without a database connection.
type locks struct {
	mu sync.Mutex
	m  map[sessionID]*lock
}

type lock struct {
	held  chan struct{} // holds one element while taken
	users int           // the holder and everyone waiting
}

func (l *locks) acquire(ctx context.Context, id sessionID) (release func(), err error) {
	l.mu.Lock()
	k := l.m[id]
	if k == nil {
		if l.m == nil {
			l.m = map[sessionID]*lock{}
		}
		k = &lock{held: make(chan struct{}, 1)}
		l.m[id] = k
	}
	k.users++
	l.mu.Unlock()

	leave := func() {
		l.mu.Lock()
		defer l.mu.Unlock()
		if k.users--; k.users == 0 {
			delete(l.m, id)
		}
	}
	select {
	case k.held <- struct{}{}:
		return func() { <-k.held; leave() }, nil
	case <-ctx.Done():
		leave()
		return nil, ctx.Err()
	}
}

// dbError says what failed in words of our own. The driver's text can hold
// parts of the database URL, and with a mistyped URL even of its password.
type dbError struct {
	text  string
	cause error
}

func (e *dbError) Error() string { return e.text }
func (e *dbError) Unwrap() error { return e.cause }

// sqlState is the part of a database's answer that cannot hold the URL. Its
// message can: it names the user or the database, and in a mistyped URL the
// password may stand in their place.
type sqlState string

func (c sqlState) Error() string { return "SQLSTATE " + string(c) }

// databaseError wraps only causes that cannot hold the URL.
func databaseError(doing string, err error) error {
	var answer *pgconn.PgError
	var dns *net.DNSError
	switch {
	case errors.As(err, &answer):
		return &dbError{doing + ": the database answered " + sqlState(answer.Code).Error(), sqlState(answer.Code)}
	case errors.Is(err, context.Canceled):
		return &dbError{doing + ": the request ended", context.Canceled}
	case errors.Is(err, context.DeadlineExceeded):
		return &dbError{doing + ": out of time", context.DeadlineExceeded}
	case errors.As(err, &dns):
		return &dbError{doing + ": the database host name cannot be resolved", nil}
	case errors.Is(err, syscall.ECONNREFUSED):
		return &dbError{doing + ": the database refused the connection", syscall.ECONNREFUSED}
	}
	return &dbError{doing + ": the connection to the database failed", nil}
}
