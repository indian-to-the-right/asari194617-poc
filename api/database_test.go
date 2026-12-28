package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/fxamacker/cbor/v2"
)

func integrationDB(t *testing.T, variable string) *sql.DB {
	t.Helper()
	raw := os.Getenv(variable)
	if raw == "" {
		t.Skip(variable + " is unset")
	}
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() != "127.0.0.1" ||
		(u.Path != "/yorimichi_test" && u.Path != "/yorimichi_migration") {
		t.Fatal("integration tests require a dedicated loopback MariaDB database")
	}
	db, err := openDatabase(raw)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	if err := db.Ping(); err != nil {
		t.Fatal(err)
	}
	return db
}

func execTestSQL(t *testing.T, db *sql.DB, statement string, args ...any) sql.Result {
	t.Helper()
	result, err := db.Exec(statement, args...)
	if err != nil {
		t.Fatal(err)
	}
	return result
}

func countRows(t *testing.T, db *sql.DB, query string, args ...any) int {
	t.Helper()
	var n int
	if err := db.QueryRow(query, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestMariaDBMigrationFromPythonRevision(t *testing.T) {
	db := integrationDB(t, "TEST_MIGRATION_DATABASE_URL")
	ctx := t.Context()
	// Set up the schema and revision written by the first production Alembic release.
	execTestSQL(t, db, "CREATE TABLE IF NOT EXISTS alembic_version (version_num VARCHAR(32) PRIMARY KEY)")
	var version string
	if err := db.QueryRow("SELECT COALESCE(MAX(version_num),'') FROM alembic_version").Scan(&version); err != nil {
		t.Fatal(err)
	}
	if version != "" {
		t.Fatal("the migration fixture database must be empty before this test")
	}
	schema, err := databaseAssets.ReadFile("sql/0001.sql")
	if err != nil {
		t.Fatal(err)
	}
	for statement := range strings.SplitSeq(string(schema), ";") {
		if statement = strings.TrimSpace(statement); statement != "" {
			execTestSQL(t, db, statement)
		}
	}
	execTestSQL(t, db, "INSERT INTO alembic_version (version_num) VALUES ('0001')")
	now := time.Now().UTC()
	execTestSQL(t, db, "INSERT INTO seed_runs (name) VALUES ('niigata-beta-v1')")
	result := execTestSQL(t, db, "INSERT INTO users (username,display_name,password_hash,created_at) VALUES (?,?,?,?)",
		"sample_nao", "ナオ（サンプル）", "legacy-fixture-only", now)
	id, err := result.LastInsertId()
	if err != nil {
		t.Fatal(err)
	}
	token := newToken()
	execTestSQL(t, db, "INSERT INTO session_tokens (token_hash,user_id,expires_at) VALUES (?,?,?)", tokenDigest(token), id, now.Add(time.Hour))
	execTestSQL(t, db, "INSERT INTO posts (body,user_id,created_at) VALUES (?,?,?)", "移行前の投稿", id, now)
	app := newApplication(db, settings{})
	handler := app.routes()
	expectStatus(t, exchange(handler, "GET", "/livez", "", nil, nil), 200)
	expectStatus(t, exchange(handler, "GET", "/healthz", "", nil, nil), 503)
	for range 2 {
		if err := migrate(ctx, db); err != nil {
			t.Fatal(err)
		}
		if err := seed(ctx, db); err != nil {
			t.Fatal(err)
		}
	}
	me := decodeResponse[publicAccount](t, exchange(handler, "GET", "/v1/me", token, nil, nil), 200)
	if me.ID != id || me.DisplayName != "ナオ" || me.HasEmail {
		t.Fatalf("legacy session lost account data: %+v", me)
	}
	posts := decodeResponse[[]post](t, exchange(handler, "GET", "/v1/posts", "", nil, nil), 200)
	if len(posts) != 1 || posts[0].Body != "移行前の投稿" {
		t.Fatal(posts)
	}
	if countRows(t, db, "SELECT COUNT(*) FROM alembic_version WHERE version_num='0005_spot_location_index'") != 1 {
		t.Fatal("migration did not retain the shared revision marker")
	}
	expectStatus(t, exchange(handler, "GET", "/healthz", "", nil, nil), 200)
}

func TestMariaDBAPI(t *testing.T) {
	db := integrationDB(t, "TEST_DATABASE_URL")
	ctx := t.Context()
	if err := migrate(ctx, db); err != nil {
		t.Fatal(err)
	}
	if err := seed(ctx, db); err != nil {
		t.Fatal(err)
	}
	if err := seed(ctx, db); err != nil {
		t.Fatal(err)
	}
	mail := make(chan struct{ to, text string }, 12)
	delivery := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var message struct {
			To   []string
			Text string
		}
		err := json.NewDecoder(r.Body).Decode(&message)
		if err != nil || len(message.To) != 1 || r.Header.Get("Authorization") != "Bearer fixture-key" {
			http.Error(w, "bad request", 400)
			return
		}
		mail <- struct{ to, text string }{message.To[0], message.Text}
		w.WriteHeader(201)
	}))
	defer delivery.Close()
	app := newApplication(db, settings{mailTransport: "resend", resendKey: "fixture-key",
		sessionTTL: time.Hour, linkTTL: 15 * time.Minute, emailBase: "https://ride.example.com",
		rpID: "localhost", rpName: "よりみちライド", passkeyOrigins: []string{"http://localhost:8081"}})
	app.resendURL = delivery.URL
	handler := app.routes()
	suffix := randomHex(5)
	email := "rider-" + suffix + "@example.com"
	name := "rider-" + suffix
	execTestSQL(t, db, "DELETE FROM auth_rate_limits WHERE `key` IN (?,?,?,?)", tokenDigest("mail:ip:192.0.2.1"),
		tokenDigest("passkey:login-options:192.0.2.1"), tokenDigest("passkey:login-verify:192.0.2.1"), tokenDigest("mail:email:"+email))

	verifyPath := "/v1/auth/email/verify"
	parent := t
	t.Run("email registration and concurrent single use", func(t *testing.T) {
		expectStatus(t, exchange(handler, "POST", "/v1/auth/email/request", "", map[string]string{"email": strings.ToUpper(email)}, nil), 202)
		var message struct{ to, text string }
		select {
		case message = <-mail:
		case <-time.After(time.Second):
			t.Fatal("mail was not delivered")
		}
		match := regexp.MustCompile(`#token=([A-Za-z0-9_-]{43})`).FindStringSubmatch(message.text)
		if len(match) != 2 || message.to != email {
			t.Fatal("delivery omitted a valid link or used the wrong address")
		}
		var group sync.WaitGroup
		replies := make(chan *httptest.ResponseRecorder, 6)
		for range cap(replies) {
			group.Go(func() {
				replies <- exchange(handler, "POST", verifyPath, "", map[string]string{"token": match[1]}, nil)
			})
		}
		group.Wait()
		close(replies)
		var ticket string
		for response := range replies {
			if response.Code == 200 && ticket == "" {
				ticket = decodeResponse[map[string]string](t, response, 200)["registration_ticket"]
			} else {
				expectStatus(t, response, 400)
			}
		}
		if ticket == "" {
			t.Fatal("no request could consume the link")
		}
		payload := map[string]string{"registration_ticket": ticket, "username": "sample_nao", "display_name": " ライダー "}
		expectStatus(t, exchange(handler, "POST", "/v1/auth/register", "", payload, nil), 409)
		payload["username"] = " " + strings.ToUpper(name) + " "
		reply := decodeResponse[sessionReply](t, exchange(handler, "POST", "/v1/auth/register", "", payload, nil), 201)
		if reply.User.Username != name || reply.User.DisplayName != "ライダー" || !reply.User.HasEmail ||
			countRows(t, db, "SELECT COUNT(*) FROM session_tokens WHERE token_hash=?", tokenDigest(reply.Token)) != 1 {
			t.Fatal("registration lost the account or persisted a wrong session digest")
		}
		expectStatus(t, exchange(handler, "POST", "/v1/auth/register", "", payload, nil), 400)
		parent.Cleanup(func() { _, _ = db.Exec("DELETE FROM users WHERE id=?", reply.User.ID) })
	})
	var uid int64
	if err := db.QueryRow("SELECT id FROM users WHERE username=?", name).Scan(&uid); err != nil {
		t.Fatal(err)
	}
	token := newToken()
	execTestSQL(t, db, "INSERT INTO session_tokens (token_hash,user_id,expires_at) VALUES (?,?,?)", tokenDigest(token), uid, time.Now().UTC().Add(time.Hour))

	t.Run("nearby cursor posts and reactions", func(t *testing.T) {
		spots := decodeResponse[[]spot](t, exchange(handler, "GET", "/v1/spots?near_latitude=37.797217&near_longitude=138.824920&radius_km=1", "", nil, nil), 200)
		if len(spots) != 1 || spots[0].Name != "角田浜" {
			t.Fatal(spots)
		}
		expectStatus(t, exchange(handler, "GET", "/v1/spots?near_latitude=37", "", nil, nil), 422)
		expectStatus(t, exchange(handler, "GET", "/v1/spots?before_id=12", "", nil, nil), 422)
		expectStatus(t, exchange(handler, "GET", "/v1/spots?saved=true", "", nil, nil), 401)
		id := spots[0].ID
		favorite := fmt.Sprintf("/v1/spots/%d/favorite", id)
		for range 2 {
			expectStatus(t, exchange(handler, "PUT", favorite, token, nil, nil), 204)
		}
		saved := decodeResponse[[]spot](t, exchange(handler, "GET", "/v1/spots?saved=yes", token, nil, nil), 200)
		if len(saved) != 1 || saved[0].ID != id || !saved[0].Saved {
			t.Fatal(saved)
		}
		key := map[string]string{"Idempotency-Key": "f335893c-94da-4449-b9c9-7862c47fb04e"}
		payload := postCreate{Body: "  ツーリングの記録  ", SpotID: &id}
		results := make(chan *httptest.ResponseRecorder, 4)
		var concurrent sync.WaitGroup
		for range cap(results) {
			concurrent.Go(func() { results <- exchange(handler, "POST", "/v1/posts", token, payload, key) })
		}
		concurrent.Wait()
		close(results)
		var newPost post
		for response := range results {
			p := decodeResponse[post](t, response, 201)
			if p.ID == 0 || p.Body != "ツーリングの記録" || (newPost.ID != 0 && newPost.ID != p.ID) {
				t.Fatal(p)
			}
			newPost = p
		}
		payload.Body = "別の投稿"
		expectStatus(t, exchange(handler, "POST", "/v1/posts", token, payload, key), 409)
		path := "/v1/posts/" + fmt.Sprint(newPost.ID)
		for range 2 {
			expectStatus(t, exchange(handler, "PUT", path+"/like", token, nil, nil), 204)
			expectStatus(t, exchange(handler, "POST", path+"/report", token, map[string]string{"reason": " duplicate fixture "}, nil), 204)
		}
		prefix := "/v1/posts?limit=1&located=true"
		latest := decodeResponse[[]post](t, exchange(handler, "GET", prefix, token, nil, nil), 200)
		if len(latest) != 1 || latest[0].LikeCount != 1 || !latest[0].Liked || latest[0].Spot.ID != id {
			t.Fatal(latest)
		}
		anchor := url.QueryEscape(latest[0].CreatedAt.Format(time.RFC3339Nano))
		older := decodeResponse[[]post](t, exchange(handler, "GET", prefix+"&before_id="+fmt.Sprint(newPost.ID)+"&before_created_at="+anchor, token, nil, nil), 200)
		if len(older) != 1 || older[0].ID == newPost.ID {
			t.Fatal(older)
		}
		expectStatus(t, exchange(handler, "DELETE", path+"/like", token, nil, nil), 204)
		expectStatus(t, exchange(handler, "DELETE", path, token, nil, nil), 204)
		expectStatus(t, exchange(handler, "DELETE", favorite, token, nil, nil), 204)
		if n := len(app.metrics); n != 4 {
			t.Fatalf("want exactly four committed reaction metrics, got %d", n)
		}
		close(app.metrics)
		app.writeMetrics()
	})
	t.Run("legacy COSE passkey and challenge replay", func(t *testing.T) {
		testPasskey(t, db, handler, uid, token)
	})
	t.Run("legacy email linking and session revocation", func(t *testing.T) {
		rider := execTestSQL(t, db, "INSERT INTO users (username,display_name,created_at) VALUES (?,?,?)",
			"legacy-"+suffix, "メール未登録", time.Now().UTC())
		legacyID, err := rider.LastInsertId()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _, _ = db.Exec("DELETE FROM users WHERE id=?", legacyID) })
		legacyToken := newToken()
		execTestSQL(t, db, "INSERT INTO session_tokens (token_hash,user_id,expires_at) VALUES (?,?,?)",
			tokenDigest(legacyToken), legacyID, time.Now().UTC().Add(time.Hour))
		address := "legacy-" + suffix + "@example.com"
		expectStatus(t, exchange(handler, "POST", "/v1/auth/email/link", legacyToken, map[string]string{"email": address}, nil), 202)
		message := <-mail
		match := regexp.MustCompile(`#token=([A-Za-z0-9_-]{43})`).FindStringSubmatch(message.text)
		if len(match) != 2 || message.to != address {
			t.Fatal("legacy email linking sent an invalid message")
		}
		body := map[string]string{"token": match[1]}
		expectStatus(t, exchange(handler, "POST", verifyPath, token, body, nil), 403)
		newSession := decodeResponse[sessionReply](t, exchange(handler, "POST", verifyPath, legacyToken, body, nil), 200)
		if !newSession.User.HasEmail || newSession.User.ID != legacyID {
			t.Fatal("email linking did not preserve the legacy account")
		}
		expectStatus(t, exchange(handler, "POST", "/v1/auth/logout-others", newSession.Token, nil, nil), 204)
		expectStatus(t, exchange(handler, "GET", "/v1/me", legacyToken, nil, nil), 401)
		expectStatus(t, exchange(handler, "GET", "/v1/me", token, nil, nil), 200)
		expectStatus(t, exchange(handler, "POST", "/v1/auth/logout", newSession.Token, nil, nil), 204)
		expectStatus(t, exchange(handler, "GET", "/v1/me", newSession.Token, nil, nil), 401)
	})
	t.Run("map signing and bounded photo lookups", func(t *testing.T) {
		testMapServices(t, db, token)
	})

	t.Run("bounded expired session cleanup", func(t *testing.T) {
		expired := newToken()
		execTestSQL(t, db, "INSERT INTO session_tokens (token_hash,user_id,expires_at) VALUES (?,?,?)",
			tokenDigest(expired), uid, time.Now().UTC().Add(-time.Minute))
		n, err := cleanupSessions(ctx, db, time.Now().UTC())
		if err != nil || n < 1 {
			t.Fatalf("cleanup removed %d: %v", n, err)
		}
		expectStatus(t, exchange(handler, "GET", "/v1/me", token, nil, nil), 200)
		expectStatus(t, exchange(handler, "GET", "/v1/me", expired, nil, nil), 401)
	})
}

type passkeyOptions struct {
	Challenge string `json:"challenge_id"`
	Options   struct {
		User struct{ ID string }
	}
}

func rawBase64(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

func testPasskey(t *testing.T, db *sql.DB, handler http.Handler, uid int64, token string) {
	t.Helper()
	prefix := "/v1/auth/passkeys"
	options := decodeResponse[passkeyOptions](t, exchange(handler, "POST", prefix+"/register/options", token, nil, nil), 200)
	handle, err := base64.RawURLEncoding.DecodeString(options.Options.User.ID)
	if err != nil || len(handle) != 32 {
		t.Fatal("incorrect discoverable credential handle")
	}
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	cose, err := cbor.Marshal(map[int]any{1: 2, 3: -7, -1: 1, -2: key.X.FillBytes(make([]byte, 32)), -3: key.Y.FillBytes(make([]byte, 32))})
	if err != nil {
		t.Fatal(err)
	}
	clientData := func(kind, challenge string) []byte {
		b, err := json.Marshal(map[string]any{"type": kind, "challenge": challenge, "origin": "http://localhost:8081", "crossOrigin": false})
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	header := func(flags byte, counter uint32) []byte {
		sum := sha256.Sum256([]byte("localhost"))
		return binary.BigEndian.AppendUint32(append(sum[:], flags), counter)
	}
	credential := func(id []byte, response map[string]any) map[string]any {
		return map[string]any{"id": rawBase64(id), "rawId": rawBase64(id), "type": "public-key", "response": response}
	}
	newID := randomBytes(32)
	authData := binary.BigEndian.AppendUint16(append(header(0x45, 0), make([]byte, 16)...), uint16(len(newID)))
	authData = append(append(authData, newID...), cose...)
	attestation, err := cbor.Marshal(map[string]any{"fmt": "none", "attStmt": map[string]any{}, "authData": authData})
	if err != nil {
		t.Fatal(err)
	}
	enrollment := map[string]any{"challenge_id": options.Challenge, "credential": credential(newID, map[string]any{
		"clientDataJSON": rawBase64(clientData("webauthn.create", options.Challenge)), "attestationObject": rawBase64(attestation),
		"transports": []string{"internal"},
	}), "name": " Chrome "}
	expectStatus(t, exchange(handler, "POST", prefix+"/register/verify", token, enrollment, nil), 204)
	expectStatus(t, exchange(handler, "POST", prefix+"/register/verify", token, enrollment, nil), 401)
	keys := decodeResponse[[]publicPasskey](t, exchange(handler, "GET", prefix, token, nil, nil), 200)
	if len(keys) != 1 || keys[0].Name == nil || *keys[0].Name != "Chrome" {
		t.Fatal(keys)
	}
	var stored string
	if err := db.QueryRow("SELECT passkey_user_handle FROM users WHERE id=?", uid).Scan(&stored); err != nil || stored != hex.EncodeToString(handle) {
		t.Fatal("passkey handle is not in legacy format", err)
	}
	// The earlier Python server wrote these same raw COSE keys and hex handles.
	legacy := randomBytes(32)
	execTestSQL(t, db, `INSERT INTO passkey_credentials
		(user_id,credential_id_hash,credential_id,public_key,sign_count,created_at) VALUES (?,?,?,?,?,?)`,
		uid, digest(legacy), legacy, cose, 3, time.Now().UTC())
	login := func(id []byte, counter uint32, status int) {
		t.Helper()
		options := decodeResponse[passkeyOptions](t, exchange(handler, "POST", prefix+"/login/options", "", nil, nil), 200)
		data := clientData("webauthn.get", options.Challenge)
		auth := header(0x05, counter)
		sum := sha256.Sum256(data)
		message := sha256.Sum256(append(append([]byte{}, auth...), sum[:]...))
		signature, err := ecdsa.SignASN1(rand.Reader, key, message[:])
		if err != nil {
			t.Fatal(err)
		}
		request := map[string]any{"challenge_id": options.Challenge, "credential": credential(id, map[string]any{
			"clientDataJSON": rawBase64(data), "authenticatorData": rawBase64(auth),
			"signature": rawBase64(signature), "userHandle": rawBase64(handle),
		})}
		reply := exchange(handler, "POST", prefix+"/login/verify", "", request, nil)
		expectStatus(t, reply, status)
		if status == 200 && decodeResponse[sessionReply](t, reply, 200).User.ID != uid {
			t.Fatal("passkey authenticated the wrong account")
		}
		expectStatus(t, exchange(handler, "POST", prefix+"/login/verify", "", request, nil), 401)
	}
	login(newID, 1, 200)
	login(legacy, 4, 200)
	login(legacy, 4, 401)
	expectStatus(t, exchange(handler, "DELETE", prefix+"/"+fmt.Sprint(keys[0].ID), token, nil, nil), 204)
	login(newID, 2, 401)
}

func testMapServices(t *testing.T, db *sql.DB, token string) {
	t.Helper()
	var spotID int64
	var placeID string
	if err := db.QueryRow("SELECT id,google_place_id FROM spots WHERE name='角田浜'").Scan(&spotID, &placeID); err != nil {
		t.Fatal(err)
	}
	s := settings{
		mapsKey: "maps-fixture", mapsSecret: "MDEyMzQ1Njc4OWFiY2RlZg",
		placesKey: "places-fixture", placesLimit: 2,
	}
	app := newApplication(db, s)
	handler := app.routes()
	path := fmt.Sprintf("/v1/maps/static?spot_id=%d&dark=true", spotID)
	expectStatus(t, exchange(handler, "GET", path, "", nil, nil), 401)
	signed := decodeResponse[map[string]string](t, exchange(handler, "GET", path, token, nil, nil), 200)
	if !strings.Contains(signed["url"], "maps.googleapis.com/maps/api/staticmap") {
		t.Fatal(signed)
	}
	requests := make(chan string, 4)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Goog-Api-Key") != s.placesKey {
			http.Error(w, "missing API key", 401)
			return
		}
		requests <- r.URL.Path
		switch r.URL.Path {
		case "/places/" + placeID:
			if r.Header.Get("X-Goog-FieldMask") != "photos" {
				http.Error(w, "missing field mask", 400)
				return
			}
			_ = sendJSON(w, 200, map[string]any{"photos": []any{map[string]any{
				"name":               "places/" + placeID + "/photos/fixture",
				"googleMapsUri":      "https://maps.google.com/photolink",
				"authorAttributions": []any{map[string]string{"displayName": "Photo Provider", "uri": "https://www.google.com/author", "photoUri": "https://lh3.googleusercontent.com/avatar?key=places-fixture"}},
			}}})
		case "/places/" + placeID + "/photos/fixture/media":
			if r.URL.Query().Get("maxWidthPx") != "400" || r.URL.Query().Get("skipHttpRedirect") != "true" {
				http.Error(w, "incorrect media parameters", 400)
				return
			}
			_ = sendJSON(w, 200, map[string]string{"photoUri": "https://lh3.googleusercontent.com/photo"})
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	app.placesURL = server.URL
	month := time.Now().UTC().Format("2006-01")
	execTestSQL(t, db, "DELETE FROM photo_usage WHERE month=?", month)
	path = fmt.Sprintf("/v1/spot-photos/%d?max_width=400", spotID)
	picture := decodeResponse[placePhoto](t, exchange(handler, "GET", path, "", nil, nil), 200)
	if picture.URL != "https://lh3.googleusercontent.com/photo" || len(picture.Attributions) != 1 ||
		picture.Attributions[0].PhotoURI != nil || picture.Attributions[0].URI == nil {
		t.Fatal("photo attribution was missing or a credential-bearing URI was returned")
	}
	expectStatus(t, exchange(handler, "GET", path, "", nil, nil), 503)
	if len(requests) != 2 || countRows(t, db, "SELECT requests FROM photo_usage WHERE month=?", month) != 2 {
		t.Fatal("photo budget was not reserved for both upstream attempts")
	}
}
