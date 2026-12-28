package main

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"math"
	"net/http"
	"net/mail"
	"regexp"
	"strconv"
	"strings"
	"time"

	"golang.org/x/net/idna"
	"golang.org/x/text/unicode/norm"
)

const signInPurpose = "sign_in"
const linkEmailPurpose = "link_email"
const registerPurpose = "register"
const userColumns = "id, username, display_name, email, passkey_user_handle"

type publicUser struct {
	ID          int64  `json:"id"`
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
}

type user struct {
	publicUser
	email, passkeyHandle *string
}

type publicAccount struct {
	publicUser
	HasEmail bool `json:"has_email"`
}

type sessionReply struct {
	Token string        `json:"token"`
	User  publicAccount `json:"user"`
}

type scanner interface{ Scan(...any) error }

type queryer interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

func scanUser(row scanner) (user, error) {
	var u user
	err := row.Scan(&u.ID, &u.Username, &u.DisplayName, &u.email, &u.passkeyHandle)
	return u, err
}

func (u user) account() publicAccount { return publicAccount{u.publicUser, u.email != nil} }

func digest(value []byte) string {
	hash := sha256.Sum256(value)
	return hex.EncodeToString(hash[:])
}

func tokenDigest(token string) string { return digest([]byte(token)) }
func newToken() string                { return base64.RawURLEncoding.EncodeToString(randomBytes(32)) }

func bearer(r *http.Request) string {
	scheme, token, ok := strings.Cut(r.Header.Get("Authorization"), " ")
	if ok && strings.EqualFold(scheme, "Bearer") {
		return token
	}
	return ""
}

func findViewer(ctx context.Context, q queryer, token string) (user, error) {
	if token == "" {
		return user{}, nil
	}
	u, err := scanUser(q.QueryRowContext(ctx, `SELECT u.id, u.username, u.display_name, u.email, u.passkey_user_handle
		FROM users u JOIN session_tokens s ON s.user_id=u.id WHERE s.token_hash=? AND s.expires_at>?`,
		tokenDigest(token), time.Now().UTC()))
	if errors.Is(err, sql.ErrNoRows) {
		return user{}, unauthorized("Invalid or expired session")
	}
	return u, err
}

func (a *application) requireUser(r *http.Request) (user, error) {
	return requiredViewer(findViewer(r.Context(), a.db, bearer(r)))
}

func requiredViewer(u user, err error) (user, error) {
	if err == nil && u.ID == 0 {
		return u, unauthorized("Authentication required")
	}
	return u, err
}

func (a *application) issueSession(ctx context.Context, tx *sql.Tx, u user) (sessionReply, error) {
	now := time.Now().UTC()
	if _, err := tx.ExecContext(ctx, "DELETE FROM session_tokens WHERE user_id=? AND expires_at<=?", u.ID, now); err != nil {
		return sessionReply{}, err
	}
	token := newToken()
	if _, err := tx.ExecContext(ctx, "INSERT INTO session_tokens (token_hash,user_id,expires_at) VALUES (?,?,?)",
		tokenDigest(token), u.ID, now.Add(a.settings.sessionTTL)); err != nil {
		return sessionReply{}, err
	}
	return sessionReply{token, u.account()}, tx.Commit()
}

func throttle(ctx context.Context, tx *sql.Tx, key string, maximum int, window time.Duration) error {
	now := time.Now().UTC()
	key = tokenDigest(key)
	// The upsert takes the lock even when concurrent requests initialize this bucket.
	if _, err := tx.ExecContext(ctx, "INSERT INTO auth_rate_limits (`key`,window_started_at,attempts) VALUES (?,?,0) ON DUPLICATE KEY UPDATE `key`=`key`", key, now); err != nil {
		return err
	}
	var started time.Time
	var attempts int
	if err := tx.QueryRowContext(ctx, "SELECT window_started_at, attempts FROM auth_rate_limits WHERE `key`=? FOR UPDATE", key).Scan(&started, &attempts); err != nil {
		return err
	}
	remaining := started.Add(window).Sub(now)
	if remaining <= 0 {
		started, attempts = now, 0
	} else if attempts >= maximum {
		return &apiError{status: 429, detail: "Too many requests",
			headers: map[string]string{"Retry-After": strconv.Itoa(int(math.Ceil(remaining.Seconds())))}}
	}
	_, err := tx.ExecContext(ctx, "UPDATE auth_rate_limits SET window_started_at=?, attempts=? WHERE `key`=?", started, attempts+1, key)
	return err
}

func (a *application) requestEmail(w http.ResponseWriter, r *http.Request) error {
	return a.deliverLink(w, r, signInPurpose, nil)
}

func (a *application) linkEmail(w http.ResponseWriter, r *http.Request) error {
	u, err := a.requireUser(r)
	if err != nil {
		return err
	}
	if u.email != nil {
		return problem(409, "An email address is already linked")
	}
	return a.deliverLink(w, r, linkEmailPurpose, &u.ID)
}

func normalizeEmail(raw string) (string, error) {
	bad := invalid("email", "body", "value_error", "Input should be a valid email address")
	display, err := mail.ParseAddress(raw)
	if err != nil {
		return "", bad
	}
	local, domain, ok := strings.Cut(display.Address, "@")
	ascii, err := idna.Lookup.ToASCII(domain)
	if err != nil || !ok || local == "" || len(local) > 64 || strings.ContainsAny(local, " @\"\\") ||
		!strings.Contains(ascii, ".") || strings.HasSuffix(ascii, ".") || strings.HasPrefix(ascii, "[") ||
		strings.HasSuffix(strings.ToLower(ascii), ".localhost") ||
		strings.HasSuffix(strings.ToLower(ascii), ".invalid") ||
		strings.HasSuffix(strings.ToLower(ascii), ".test") ||
		strings.HasSuffix(strings.ToLower(ascii), ".example") {
		return "", bad
	}
	if err := length(local+"@"+ascii, 1, 254, "email", "body"); err != nil {
		return "", err
	}
	unicodeDomain, err := idna.Lookup.ToUnicode(ascii)
	if err != nil {
		return "", bad
	}
	return strings.ToLower(norm.NFC.String(local) + "@" + unicodeDomain), nil
}

func (a *application) createLink(ctx context.Context, tx *sql.Tx, email, purpose string, userID *int64) (string, error) {
	token := newToken()
	_, err := tx.ExecContext(ctx, `INSERT INTO auth_links (token_digest,email,purpose,user_id,expires_at)
		VALUES (?,?,?,?,?)`, tokenDigest(token), email, purpose, userID, time.Now().UTC().Add(a.settings.linkTTL))
	return token, err
}

func (a *application) deliverLink(w http.ResponseWriter, r *http.Request, purpose string, userID *int64) error {
	var payload struct {
		Email string `json:"email"`
	}
	if err := readJSON(w, r, &payload, false); err != nil {
		return err
	}
	email, err := normalizeEmail(payload.Email)
	if err != nil {
		return err
	}
	ctx := r.Context()
	now := time.Now().UTC()
	if _, err := a.db.ExecContext(ctx, "DELETE FROM auth_rate_limits WHERE window_started_at<=? ORDER BY window_started_at LIMIT 100", now.Add(-24*time.Hour)); err != nil {
		return err
	}
	if _, err := a.db.ExecContext(ctx, "DELETE FROM auth_links WHERE expires_at<=? ORDER BY expires_at LIMIT 100", now); err != nil {
		return err
	}
	tx, err := a.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := throttle(ctx, tx, "mail:email:"+email, 3, 10*time.Minute); err != nil {
		return err
	}
	if err := throttle(ctx, tx, "mail:ip:"+a.clientIP(r), 20, 10*time.Minute); err != nil {
		return err
	}
	token, err := a.createLink(ctx, tx, email, purpose, userID)
	if err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	if err := a.sendSignInLink(ctx, email, token); err != nil {
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
		defer cancel()
		if _, err := a.db.ExecContext(cleanup, "DELETE FROM auth_links WHERE token_digest=? AND consumed_at IS NULL", tokenDigest(token)); err != nil {
			return err
		}
		return problem(503, "Email temporarily unavailable")
	}
	return noContent(w, 202)
}

type authLink struct {
	id             int64
	email, purpose string
	userID         sql.NullInt64
}

func invalidLink() *apiError { return problem(400, "Invalid or expired link") }

func readLink(ctx context.Context, tx *sql.Tx, token, purpose, otherPurpose string) (authLink, error) {
	var link authLink
	err := tx.QueryRowContext(ctx, `SELECT id,email,purpose,user_id FROM auth_links
		WHERE token_digest=? AND purpose IN (?,?) AND consumed_at IS NULL AND expires_at>?`,
		tokenDigest(token), purpose, otherPurpose, time.Now().UTC()).
		Scan(&link.id, &link.email, &link.purpose, &link.userID)
	if errors.Is(err, sql.ErrNoRows) {
		return link, invalidLink()
	}
	return link, err
}

func consumeLink(ctx context.Context, tx *sql.Tx, id int64) error {
	now := time.Now().UTC()
	ok, err := changed(tx.ExecContext(ctx, "UPDATE auth_links SET consumed_at=? WHERE id=? AND consumed_at IS NULL AND expires_at>?", now, id, now))
	if err == nil && !ok {
		return invalidLink()
	}
	return err
}

func (a *application) verifyEmail(w http.ResponseWriter, r *http.Request) error {
	var payload struct {
		Token string `json:"token"`
	}
	if err := readJSON(w, r, &payload, false); err != nil {
		return err
	}
	if err := length(payload.Token, 1, 256, "token", "body"); err != nil {
		return err
	}
	ctx := r.Context()
	tx, err := a.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	link, err := readLink(ctx, tx, payload.Token, signInPurpose, linkEmailPurpose)
	if err != nil {
		return err
	}
	var u user
	if link.purpose == linkEmailPurpose {
		u, err = requiredViewer(findViewer(ctx, tx, bearer(r)))
		if err != nil {
			return err
		}
		if !link.userID.Valid || u.ID != link.userID.Int64 {
			return problem(403, "Sign in to the account that requested this link")
		}
		// Lock the account before its link, matching the order of cascading deletes.
		ok, err := changed(tx.ExecContext(ctx, "UPDATE users SET email=? WHERE id=? AND email IS NULL", link.email, u.ID))
		if mysqlCode(err, 1062) {
			return problem(409, "Email address already in use")
		}
		if err != nil {
			return err
		}
		if !ok {
			return problem(409, "An email address is already linked")
		}
		u.email = &link.email
		if err := consumeLink(ctx, tx, link.id); err != nil {
			return err
		}
	} else {
		u, err = scanUser(tx.QueryRowContext(ctx, "SELECT "+userColumns+" FROM users WHERE email=? FOR UPDATE", link.email))
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if err := consumeLink(ctx, tx, link.id); err != nil {
			return err
		}
		if u.ID == 0 {
			ticket, err := a.createLink(ctx, tx, link.email, registerPurpose, nil)
			if err != nil {
				return err
			}
			if err := tx.Commit(); err != nil {
				return err
			}
			return sendJSON(w, 200, map[string]string{"registration_ticket": ticket})
		}
	}
	reply, err := a.issueSession(ctx, tx, u)
	if err != nil {
		return err
	}
	return sendJSON(w, 200, reply)
}

var usernamePattern = regexp.MustCompile("^[a-z0-9][a-z0-9_-]+$")

func (a *application) register(w http.ResponseWriter, r *http.Request) error {
	var payload struct {
		Ticket      *string `json:"registration_ticket"`
		Username    string  `json:"username"`
		DisplayName string  `json:"display_name"`
	}
	if err := readJSON(w, r, &payload, false); err != nil {
		return err
	}
	if payload.Ticket == nil {
		return invalid("registration_ticket", "body", "missing", "Field required")
	}
	if err := length(*payload.Ticket, 1, 256, "registration_ticket", "body"); err != nil {
		return err
	}
	name := strings.ToLower(strings.TrimSpace(payload.Username))
	display := strings.TrimSpace(payload.DisplayName)
	if err := length(name, 3, 32, "username", "body"); err != nil {
		return err
	}
	if !usernamePattern.MatchString(name) {
		return invalid("username", "body", "string_pattern_mismatch", "Invalid username")
	}
	if err := length(display, 1, 50, "display_name", "body"); err != nil {
		return err
	}
	ctx := r.Context()
	tx, err := a.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	link, err := readLink(ctx, tx, *payload.Ticket, registerPurpose, registerPurpose)
	if err != nil {
		return err
	}
	if err := consumeLink(ctx, tx, link.id); err != nil {
		return err
	}
	result, err := tx.ExecContext(ctx, "INSERT INTO users (username, display_name, email, created_at) VALUES (?,?,?,?)",
		name, display, link.email, time.Now().UTC())
	if mysqlCode(err, 1062) {
		return problem(409, "Email address or username already in use")
	}
	if err != nil {
		return err
	}
	id, err := result.LastInsertId()
	if err != nil {
		return err
	}
	reply, err := a.issueSession(ctx, tx, user{publicUser: publicUser{id, name, display}, email: &link.email})
	if err != nil {
		return err
	}
	return sendJSON(w, 201, reply)
}

func (a *application) logout(w http.ResponseWriter, r *http.Request) error {
	if token := bearer(r); token != "" {
		if _, err := a.db.ExecContext(r.Context(), "DELETE FROM session_tokens WHERE token_hash=?", tokenDigest(token)); err != nil {
			return err
		}
	}
	return noContent(w, 204)
}

func (a *application) logoutOthers(w http.ResponseWriter, r *http.Request) error {
	token := bearer(r)
	u, err := a.requireUser(r)
	if err != nil {
		return err
	}
	ctx := r.Context()
	tx, err := a.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// Serialize simultaneous session cleanup with one account lock.
	var uid int64
	if err := tx.QueryRowContext(ctx, "SELECT id FROM users WHERE id=? FOR UPDATE", u.ID).Scan(&uid); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return unauthorized("Invalid or expired session")
		}
		return err
	}
	digest := tokenDigest(token)
	if err := tx.QueryRowContext(ctx, "SELECT user_id FROM session_tokens WHERE token_hash=? AND expires_at>? FOR UPDATE",
		digest, time.Now().UTC()).Scan(&uid); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return unauthorized("Invalid or expired session")
		}
		return err
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM session_tokens WHERE user_id=? AND token_hash<>?", uid, digest); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	return noContent(w, 204)
}

func (a *application) me(w http.ResponseWriter, r *http.Request) error {
	u, err := a.requireUser(r)
	if err != nil {
		return err
	}
	return sendJSON(w, 200, u.account())
}

func (a *application) deleteAccount(w http.ResponseWriter, r *http.Request) error {
	u, err := a.requireUser(r)
	if err != nil {
		return err
	}
	if _, err := a.db.ExecContext(r.Context(), "DELETE FROM users WHERE id=?", u.ID); err != nil {
		return err
	}
	return noContent(w, 204)
}
