package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/netip"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-sql-driver/mysql"
)

type endpoint func(http.ResponseWriter, *http.Request) error

type apiTime struct{ time.Time }

func (t apiTime) MarshalJSON() ([]byte, error) {
	// Mobile pagination compares timestamps as strings. Keep fixed microseconds.
	return json.Marshal(t.UTC().Format("2006-01-02T15:04:05.000000Z"))
}

type apiError struct {
	status  int
	detail  any
	headers map[string]string
}

func (e *apiError) Error() string { return http.StatusText(e.status) }

func problem(status int, detail string) *apiError {
	return &apiError{status: status, detail: detail}
}

func unauthorized(detail string) *apiError {
	return &apiError{status: 401, detail: detail, headers: map[string]string{"WWW-Authenticate": "Bearer"}}
}

func invalid(field, location, kind, message string) *apiError {
	return &apiError{status: 422, detail: []map[string]any{
		{"loc": []string{location, field}, "msg": message, "type": kind},
	}}
}

func sendJSON(w http.ResponseWriter, status int, body any) error {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(body); err != nil {
		return http.ErrAbortHandler
	}
	return nil
}

func noContent(w http.ResponseWriter, status int) error {
	w.WriteHeader(status)
	return nil
}

var requestIDPattern = regexp.MustCompile("^[a-f0-9]{32}$")

func (a *application) routeMux() *http.ServeMux {
	mux := http.NewServeMux()
	routes := map[string]endpoint{
		"GET /livez": a.live, "GET /healthz": a.health, "GET /v1/capabilities": a.capabilities,
		"GET /openapi.json": openAPI, "GET /docs": swagger, "GET /redoc": redoc,
		"GET /.well-known/apple-app-site-association": a.association, "GET /apple-app-site-association": a.association,
		"GET /auth/verify": a.emailLanding, "GET /auth/migration": a.migrationGuide,
		"POST /v1/auth/email/request": a.requestEmail, "POST /v1/auth/email/link": a.linkEmail,
		"POST /v1/auth/email/verify": a.verifyEmail, "POST /v1/auth/register": a.register,
		"POST /v1/auth/logout": a.logout, "POST /v1/auth/logout-others": a.logoutOthers,
		"GET /v1/me": a.me, "DELETE /v1/me": a.deleteAccount,
		"POST /v1/auth/passkeys/register/options": a.passkeyRegisterOptions,
		"POST /v1/auth/passkeys/register/verify":  a.passkeyRegisterVerify,
		"POST /v1/auth/passkeys/login/options":    a.passkeyLoginOptions,
		"POST /v1/auth/passkeys/login/verify":     a.passkeyLoginVerify,
		"GET /v1/auth/passkeys":                   a.listPasskeys, "DELETE /v1/auth/passkeys/{credential_id}": a.deletePasskey,
		"GET /v1/spots": a.listSpots, "GET /v1/spots/{spot_id}": a.readSpot,
		"GET /v1/spots/search-suggestions": a.searchSuggestions, "POST /v1/spots/search-events": a.searchEvent,
		"PUT /v1/spots/{spot_id}/favorite": a.favorite, "DELETE /v1/spots/{spot_id}/favorite": a.favorite,
		"GET /v1/posts": a.listPosts, "POST /v1/posts": a.createPost, "DELETE /v1/posts/{post_id}": a.deletePost,
		"PUT /v1/posts/{post_id}/like": a.likePost, "DELETE /v1/posts/{post_id}/like": a.likePost,
		"POST /v1/posts/{post_id}/report": a.reportPost,
		"GET /v1/maps/static":             a.staticMap, "GET /v1/spot-photos/{spot_id}": a.spotPhoto,
		"POST /v1/metrics/directions": a.reportDirection,
	}
	for pattern, handler := range routes {
		mux.Handle(pattern, handleErrors(handler))
	}
	return mux
}

func (a *application) routes() http.Handler {
	mux := a.routeMux()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := r.Header.Get("X-Request-ID")
		if !requestIDPattern.MatchString(id) {
			id = randomHex(16)
		}
		w.Header().Set("X-Request-ID", id)
		if strings.HasPrefix(r.URL.Path, "/v1/") {
			w.Header().Set("Cache-Control", "private, no-store")
		}
		if a.cors(w, r) {
			return
		}
		_, pattern := mux.Handler(r)
		if pattern == "" {
			if path := strings.TrimSuffix(r.URL.Path, "/"); path != r.URL.Path && path != "" {
				next := *r.URL
				next.Path, next.RawPath = path, ""
				probe := r.Clone(r.Context())
				probe.URL = &next
				if _, found := mux.Handler(probe); found != "" {
					http.Redirect(w, r, next.RequestURI(), http.StatusTemporaryRedirect)
					return
				}
			}
			var allowed []string
			for _, method := range []string{"GET", "POST", "PUT", "DELETE"} {
				probe := r.Clone(r.Context())
				probe.Method = method
				if _, found := mux.Handler(probe); found != "" {
					allowed = append(allowed, method)
				}
			}
			if len(allowed) > 0 {
				w.Header().Set("Allow", strings.Join(allowed, ", "))
				_ = sendJSON(w, 405, map[string]string{"detail": "Method Not Allowed"})
			} else {
				_ = sendJSON(w, 404, map[string]string{"detail": "Not Found"})
			}
			return
		}
		mux.ServeHTTP(w, r)
	})
}

func handleErrors(handler endpoint) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		err := handler(w, r)
		if err == nil {
			return
		}
		if errors.Is(err, http.ErrAbortHandler) {
			panic(http.ErrAbortHandler)
		}
		var reply *apiError
		if !errors.As(err, &reply) {
			// Driver errors may contain user data. Record only the type and database error code.
			var dbError *mysql.MySQLError
			if errors.As(err, &dbError) {
				log.Printf("request_id=%s database_error=%d", w.Header().Get("X-Request-ID"), dbError.Number)
			} else {
				log.Printf("request_id=%s error_type=%T", w.Header().Get("X-Request-ID"), err)
			}
			reply = problem(500, "Internal Server Error")
		}
		for key, value := range reply.headers {
			w.Header().Set(key, value)
		}
		_ = sendJSON(w, reply.status, map[string]any{"detail": reply.detail})
	})
}

func (a *application) cors(w http.ResponseWriter, r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" || len(a.settings.corsOrigins) == 0 {
		return false
	}
	const methods = "GET, POST, PUT, DELETE"
	const headers = "Accept, Accept-Language, Authorization, Content-Language, Content-Type, Idempotency-Key"
	allowAll := slices.Contains(a.settings.corsOrigins, "*")
	allowed := allowAll || slices.Contains(a.settings.corsOrigins, origin)
	if allowed {
		if allowAll && r.Header.Get("Cookie") == "" {
			w.Header().Set("Access-Control-Allow-Origin", "*")
		} else {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Add("Vary", "Origin")
		}
	}
	if method := r.Header.Get("Access-Control-Request-Method"); r.Method == http.MethodOptions && method != "" {
		w.Header().Set("Access-Control-Allow-Methods", methods)
		w.Header().Set("Access-Control-Allow-Headers", headers)
		w.Header().Set("Access-Control-Max-Age", "600")
		if !allowed || !slices.Contains(strings.Split(methods, ", "), method) {
			http.Error(w, "Disallowed CORS origin or method", 400)
			return true
		}
		for _, header := range strings.Split(r.Header.Get("Access-Control-Request-Headers"), ",") {
			if header = strings.TrimSpace(header); header != "" &&
				!slices.Contains(strings.Split(strings.ToLower(headers), ", "), strings.ToLower(header)) {
				http.Error(w, "Disallowed CORS headers", 400)
				return true
			}
		}
		_, _ = io.WriteString(w, "OK")
		return true
	}
	w.Header().Set("Access-Control-Expose-Headers", "X-Request-ID")
	return false
}

func (a *application) clientIP(r *http.Request) string {
	peer, err := netip.ParseAddrPort(r.RemoteAddr)
	if err != nil {
		return "unknown"
	}
	if peer.Addr().Unmap() == a.settings.trustedProxy {
		if forwarded, err := netip.ParseAddr(r.Header.Get("X-Forwarded-For")); err == nil {
			return forwarded.Unmap().String()
		}
	}
	return peer.Addr().Unmap().String()
}

func (a *application) live(w http.ResponseWriter, _ *http.Request) error {
	return sendJSON(w, 200, map[string]string{"status": "ok"})
}

func (a *application) health(w http.ResponseWriter, r *http.Request) error {
	if err := probeSchema(r.Context(), a.db); err != nil {
		return problem(503, "database unavailable")
	}
	return a.live(w, r)
}

func (a *application) capabilities(w http.ResponseWriter, _ *http.Request) error {
	result := []string{"spots-v1", "posts-v1", "nearby-v1"}
	if a.settings.mailTransport == "smtp" || a.settings.resendKey != "" {
		result = append(result, "email-sign-in-v1", "open-registration-v1")
	}
	if a.settings.passkeysConfigured() {
		result = append(result, "passkeys-v1")
	}
	return sendJSON(w, 200, map[string][]string{"capabilities": result})
}

func readJSON(w http.ResponseWriter, r *http.Request, target any, strict bool) error {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10))
	if strict {
		decoder.DisallowUnknownFields()
	}
	if err := decoder.Decode(target); err != nil {
		var field *json.UnmarshalTypeError
		if errors.As(err, &field) && field.Field != "" {
			return invalid(field.Field, "body", "type_error", "Invalid field type")
		}
		return invalid("", "body", "json_invalid", "Invalid JSON body")
	}
	if err := decoder.Decode(new(json.RawMessage)); err != io.EOF {
		return invalid("", "body", "json_invalid", "Invalid JSON body")
	}
	return nil
}

func length(value string, min, max int, field, location string) error {
	size := utf8.RuneCountInString(value)
	if size < min {
		return invalid(field, location, "string_too_short", fmt.Sprintf("String should have at least %d characters", min))
	}
	if size > max {
		return invalid(field, location, "string_too_long", fmt.Sprintf("String should have at most %d characters", max))
	}
	return nil
}

func idValue(raw, field, location string, maximum int64) (int64, error) {
	return intValue(raw, field, location, 1, maximum)
}

func intValue(raw, field, location string, min, max int64) (int64, error) {
	number, err := strconv.ParseInt(strings.TrimSpace(raw), 10, 64)
	if err != nil {
		return 0, invalid(field, location, "int_parsing", "Input should be a valid integer")
	}
	if number < min || number > max {
		return 0, invalid(field, location, "value_error", "Integer outside the allowed range")
	}
	return number, nil
}

func validBodyID(id *int64, field string) error {
	if id != nil && (*id < 1 || *id > math.MaxInt32) {
		return invalid(field, "body", "value_error", "Integer outside the allowed range")
	}
	return nil
}

func changed(result sql.Result, err error) (bool, error) {
	if err != nil {
		return false, err
	}
	n, err := result.RowsAffected()
	return n == 1, err
}

func mysqlCode(err error, code uint16) bool {
	var dbError *mysql.MySQLError
	return errors.As(err, &dbError) && dbError.Number == code
}
