package main

import (
	"bytes"
	"context"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/protocol/webauthncose"
)

const challengeLifetime = 5 * time.Minute
const maxCredentials = 12

var passkeyAlgorithms = []protocol.CredentialParameter{
	{Type: protocol.PublicKeyCredentialType, Algorithm: webauthncose.AlgES256},
	{Type: protocol.PublicKeyCredentialType, Algorithm: webauthncose.AlgRS256},
}

type ceremony struct {
	Challenge  string          `json:"challenge_id"`
	Credential json.RawMessage `json:"credential"`
	Name       *string         `json:"name"`
}

var challengePattern = regexp.MustCompile("^[A-Za-z0-9_-]{43}$")

func readCeremony(w http.ResponseWriter, r *http.Request, registration bool) (ceremony, error) {
	var payload ceremony
	if err := readJSON(w, r, &payload, false); err != nil {
		return payload, err
	}
	if !challengePattern.MatchString(payload.Challenge) {
		return payload, invalid("challenge_id", "body", "string_pattern_mismatch", "Invalid passkey challenge")
	}
	if len(payload.Credential) == 0 || payload.Credential[0] != '{' || len(payload.Credential) > 32768 {
		return payload, invalid("credential", "body", "value_error", "Invalid passkey credential")
	}
	if registration && payload.Name != nil {
		name := strings.TrimSpace(*payload.Name)
		if err := length(name, 1, 80, "name", "body"); err != nil {
			return payload, err
		}
		payload.Name = &name
	}
	return payload, nil
}

func (a *application) requirePasskeys() error {
	if !a.settings.passkeysConfigured() {
		return problem(503, "Passkeys are unavailable")
	}
	return nil
}

func issueChallenge(ctx context.Context, tx *sql.Tx, purpose string, userID *int64) (string, error) {
	now := time.Now().UTC()
	if _, err := tx.ExecContext(ctx, "DELETE FROM passkey_challenges WHERE expires_at<=? ORDER BY expires_at LIMIT 50", now); err != nil {
		return "", err
	}
	challenge := randomBytes(32)
	_, err := tx.ExecContext(ctx, `INSERT INTO passkey_challenges
		(challenge_digest,purpose,user_id,expires_at) VALUES (?,?,?,?)`, digest(challenge), purpose, userID, now.Add(challengeLifetime))
	return base64.RawURLEncoding.EncodeToString(challenge), err
}

func (a *application) consumeChallenge(ctx context.Context, challenge, purpose string, userID *int64, scope string, limit int) error {
	b, err := base64.RawURLEncoding.Strict().DecodeString(challenge)
	if err != nil {
		return unauthorized("Invalid or expired passkey request")
	}
	tx, err := a.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := throttle(ctx, tx, scope, limit, time.Minute); err != nil {
		return err
	}
	now := time.Now().UTC()
	ok, err := changed(tx.ExecContext(ctx, `UPDATE passkey_challenges SET consumed_at=?
		WHERE challenge_digest=? AND expires_at>? AND consumed_at IS NULL AND purpose=? AND user_id <=> ?`,
		now, digest(b), now, purpose, userID))
	if err != nil {
		return err
	}
	// Persist the single use before parsing or verifying any credential.
	if err := tx.Commit(); err != nil {
		return err
	}
	if !ok {
		return unauthorized("Invalid or expired passkey request")
	}
	return nil
}

func lockedEmailUser(ctx context.Context, tx *sql.Tx, id int64) (user, error) {
	u, err := scanUser(tx.QueryRowContext(ctx, "SELECT "+userColumns+" FROM users WHERE id=? FOR UPDATE", id))
	if errors.Is(err, sql.ErrNoRows) || (err == nil && u.email == nil) {
		return u, problem(403, "Verify an email address before adding a passkey")
	}
	return u, err
}

func passkeyDescriptors(ctx context.Context, tx *sql.Tx, userID int64) ([]protocol.CredentialDescriptor, error) {
	rows, err := tx.QueryContext(ctx, "SELECT credential_id,transports FROM passkey_credentials WHERE user_id=? ORDER BY id LIMIT 12", userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	descriptors := []protocol.CredentialDescriptor{}
	for rows.Next() {
		desc := protocol.CredentialDescriptor{Type: protocol.PublicKeyCredentialType}
		var transports []byte
		if err := rows.Scan(&desc.CredentialID, &transports); err != nil {
			return nil, err
		}
		if len(transports) != 0 {
			if err := json.Unmarshal(transports, &desc.Transport); err != nil {
				return nil, err
			}
		}
		descriptors = append(descriptors, desc)
	}
	if len(descriptors) >= maxCredentials {
		return nil, problem(409, "Remove a passkey before adding another")
	}
	return descriptors, rows.Err()
}

func sendPasskeyOptions(w http.ResponseWriter, challenge string, options any) error {
	return sendJSON(w, 200, map[string]any{"challenge_id": challenge, "options": options})
}

func (a *application) passkeyRegisterOptions(w http.ResponseWriter, r *http.Request) error {
	if err := a.requirePasskeys(); err != nil {
		return err
	}
	viewer, err := a.requireUser(r)
	if err != nil {
		return err
	}
	ctx := r.Context()
	tx, err := a.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := throttle(ctx, tx, "passkey:register-options:"+strconv.FormatInt(viewer.ID, 10), 15, time.Minute); err != nil {
		return err
	}
	u, err := lockedEmailUser(ctx, tx, viewer.ID)
	if err != nil {
		return err
	}
	credentials, err := passkeyDescriptors(ctx, tx, u.ID)
	if err != nil {
		return err
	}
	if u.passkeyHandle == nil {
		handle := randomHex(32)
		if _, err := tx.ExecContext(ctx, "UPDATE users SET passkey_user_handle=? WHERE id=?", handle, u.ID); err != nil {
			return err
		}
		u.passkeyHandle = &handle
	}
	handle, err := hex.DecodeString(*u.passkeyHandle)
	if err != nil {
		return err
	}
	challenge, err := issueChallenge(ctx, tx, "register", &u.ID)
	if err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	options := map[string]any{
		"rp":        map[string]string{"id": a.settings.rpID, "name": a.settings.rpName},
		"user":      map[string]string{"id": base64.RawURLEncoding.EncodeToString(handle), "name": u.Username, "displayName": u.DisplayName},
		"challenge": challenge, "pubKeyCredParams": passkeyAlgorithms, "timeout": challengeLifetime.Milliseconds(),
		"excludeCredentials": credentials, "attestation": "none",
		"authenticatorSelection": map[string]any{"residentKey": "required", "requireResidentKey": true, "userVerification": "required"},
	}
	return sendPasskeyOptions(w, challenge, options)
}

func (a *application) passkeyRegisterVerify(w http.ResponseWriter, r *http.Request) error {
	if err := a.requirePasskeys(); err != nil {
		return err
	}
	viewer, err := a.requireUser(r)
	if err != nil {
		return err
	}
	payload, err := readCeremony(w, r, true)
	if err != nil {
		return err
	}
	ctx := r.Context()
	if err := a.consumeChallenge(ctx, payload.Challenge, "register", &viewer.ID,
		"passkey:register-verify:"+strconv.FormatInt(viewer.ID, 10), 15); err != nil {
		return err
	}
	failed := unauthorized("Invalid passkey registration")
	parsed, err := protocol.ParseCredentialCreationResponseBytes(payload.Credential)
	if err != nil {
		return failed
	}
	authData := parsed.Response.AttestationObject.AuthData
	credential := authData.AttData
	if len(credential.CredentialID) == 0 || len(credential.CredentialID) > 1024 ||
		len(credential.CredentialPublicKey) == 0 || len(credential.CredentialPublicKey) > 2048 ||
		!bytes.Equal(credential.CredentialID, parsed.RawID) {
		return failed
	}
	if _, err := parsed.Verify(payload.Challenge, a.settings.rpID, a.settings.passkeyOrigins, nil, nil,
		protocol.TopOriginExplicitVerificationMode, false, true, true, nil, passkeyAlgorithms,
		protocol.AttestationPolicy{}, protocol.SignaturePolicy{}); err != nil {
		return failed
	}
	tx, err := a.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := lockedEmailUser(ctx, tx, viewer.ID); err != nil {
		return err
	}
	if _, err := passkeyDescriptors(ctx, tx, viewer.ID); err != nil {
		return err
	}
	var transports []protocol.AuthenticatorTransport
	for _, item := range parsed.Response.Transports {
		switch item {
		case "usb", "nfc", "ble", "internal", "hybrid", "smart-card", "cable":
			if !slices.Contains(transports, item) {
				transports = append(transports, item)
			}
		}
	}
	var encoded []byte
	if len(transports) > 0 {
		encoded, err = json.Marshal(transports)
		if err != nil {
			return err
		}
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO passkey_credentials
		(user_id,credential_id_hash,credential_id,public_key,sign_count,name,transports,created_at)
		VALUES (?,?,?,?,?,?,?,?)`, viewer.ID, digest(credential.CredentialID), credential.CredentialID, credential.CredentialPublicKey,
		authData.Counter, payload.Name, encoded, time.Now().UTC())
	if mysqlCode(err, 1062) {
		return problem(409, "This passkey is already registered")
	}
	if err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	return noContent(w, 204)
}

func (a *application) passkeyLoginOptions(w http.ResponseWriter, r *http.Request) error {
	if err := a.requirePasskeys(); err != nil {
		return err
	}
	ctx := r.Context()
	tx, err := a.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := throttle(ctx, tx, "passkey:login-options:"+a.clientIP(r), 30, time.Minute); err != nil {
		return err
	}
	challenge, err := issueChallenge(ctx, tx, "login", nil)
	if err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	return sendPasskeyOptions(w, challenge, map[string]any{
		"challenge": challenge, "rpId": a.settings.rpID, "timeout": challengeLifetime.Milliseconds(),
		"allowCredentials": []any{}, "userVerification": "required",
	})
}

func (a *application) passkeyLoginVerify(w http.ResponseWriter, r *http.Request) error {
	if err := a.requirePasskeys(); err != nil {
		return err
	}
	payload, err := readCeremony(w, r, false)
	if err != nil {
		return err
	}
	ctx := r.Context()
	if err := a.consumeChallenge(ctx, payload.Challenge, "login", nil, "passkey:login-verify:"+a.clientIP(r), 30); err != nil {
		return err
	}
	failed := unauthorized("Passkey sign-in failed")
	parsed, err := protocol.ParseCredentialRequestResponseBytes(payload.Credential)
	if err != nil || len(parsed.Response.UserHandle) != 32 || len(parsed.RawID) > 1024 {
		return failed
	}
	tx, err := a.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	credentialHash := digest(parsed.RawID)
	var userID int64
	err = tx.QueryRowContext(ctx, "SELECT user_id FROM passkey_credentials WHERE credential_id_hash=?", credentialHash).Scan(&userID)
	if errors.Is(err, sql.ErrNoRows) {
		return failed
	}
	if err != nil {
		return err
	}
	u, err := scanUser(tx.QueryRowContext(ctx, "SELECT "+userColumns+" FROM users WHERE id=? FOR UPDATE", userID))
	if errors.Is(err, sql.ErrNoRows) {
		return failed
	}
	if err != nil {
		return err
	}
	if u.passkeyHandle == nil {
		return failed
	}
	handle, err := hex.DecodeString(*u.passkeyHandle)
	if err != nil || subtle.ConstantTimeCompare(handle, parsed.Response.UserHandle) != 1 {
		return failed
	}
	var id int64
	var current uint32
	var rawID, publicKey []byte
	err = tx.QueryRowContext(ctx, `SELECT id,credential_id,public_key,sign_count
		FROM passkey_credentials WHERE credential_id_hash=? AND user_id=? FOR UPDATE`, credentialHash, u.ID).
		Scan(&id, &rawID, &publicKey, &current)
	if errors.Is(err, sql.ErrNoRows) {
		return failed
	}
	if err != nil {
		return err
	}
	if subtle.ConstantTimeCompare(rawID, parsed.RawID) != 1 {
		return failed
	}
	if err := parsed.Verify(payload.Challenge, a.settings.rpID, "", a.settings.passkeyOrigins, nil, nil,
		protocol.TopOriginExplicitVerificationMode, false, true, true, publicKey, protocol.SignaturePolicy{}); err != nil {
		return failed
	}
	counter := parsed.Response.AuthenticatorData.Counter
	if (current != 0 || counter != 0) && counter <= current {
		return failed
	}
	if _, err := tx.ExecContext(ctx, "UPDATE passkey_credentials SET sign_count=?,last_used_at=? WHERE id=?", counter, time.Now().UTC(), id); err != nil {
		return err
	}
	reply, err := a.issueSession(ctx, tx, u)
	if err != nil {
		return err
	}
	return sendJSON(w, 200, reply)
}

type publicPasskey struct {
	ID        int64   `json:"id"`
	Name      *string `json:"name"`
	CreatedAt apiTime `json:"created_at"`
}

func (a *application) listPasskeys(w http.ResponseWriter, r *http.Request) error {
	u, err := a.requireUser(r)
	if err != nil {
		return err
	}
	rows, err := a.db.QueryContext(r.Context(), "SELECT id,name,created_at FROM passkey_credentials WHERE user_id=? ORDER BY created_at DESC,id DESC", u.ID)
	if err != nil {
		return err
	}
	defer rows.Close()
	keys := []publicPasskey{}
	for rows.Next() {
		var key publicPasskey
		if err := rows.Scan(&key.ID, &key.Name, &key.CreatedAt.Time); err != nil {
			return err
		}
		keys = append(keys, key)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	return sendJSON(w, 200, keys)
}

func (a *application) deletePasskey(w http.ResponseWriter, r *http.Request) error {
	id, err := idValue(r.PathValue("credential_id"), "credential_id", "path", math.MaxInt32)
	if err != nil {
		return err
	}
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
	var lockedID int64
	if err := tx.QueryRowContext(ctx, "SELECT id FROM users WHERE id=? FOR UPDATE", u.ID).Scan(&lockedID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return problem(404, "Passkey not found")
		}
		return err
	}
	ok, err := changed(tx.ExecContext(ctx, "DELETE FROM passkey_credentials WHERE id=? AND user_id=?", id, u.ID))
	if err != nil {
		return err
	}
	if !ok {
		return problem(404, "Passkey not found")
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	return noContent(w, 204)
}
