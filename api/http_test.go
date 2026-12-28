package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"time"
)

func exchange(handler http.Handler, method, path, token string, payload any, headers map[string]string) *httptest.ResponseRecorder {
	var body string
	if payload != nil {
		b, err := json.Marshal(payload)
		if err != nil {
			panic(err)
		}
		body = string(b)
	}
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	if payload != nil {
		r.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	for name, value := range headers {
		r.Header.Set(name, value)
	}
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	return w
}

func expectStatus(t *testing.T, response *httptest.ResponseRecorder, status int) {
	t.Helper()
	if response.Code != status {
		t.Fatalf("status %d, want %d: %s", response.Code, status, response.Body.String())
	}
}

func decodeResponse[T any](t *testing.T, response *httptest.ResponseRecorder, status int) T {
	t.Helper()
	expectStatus(t, response, status)
	var value T
	if err := json.Unmarshal(response.Body.Bytes(), &value); err != nil {
		t.Fatal(err)
	}
	return value
}

func TestPublicContract(t *testing.T) {
	app := newApplication(nil, settings{
		mailTransport: "smtp", rpID: "localhost", passkeyOrigins: []string{"http://localhost:8081"},
		appleTeam: "AB12345678", emailWebOrigin: "http://localhost:8081", linkTTL: 15 * time.Minute,
		corsOrigins: []string{"http://localhost:8081"},
	})
	handler := app.routes()
	probe := exchange(handler, "GET", "/v1/capabilities", "", nil, map[string]string{"X-Request-ID": "unsafe-id"})
	if !requestIDPattern.MatchString(probe.Header().Get("X-Request-ID")) || probe.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatalf("unexpected API headers: %v", probe.Header())
	}
	capabilities := decodeResponse[map[string][]string](t, probe, 200)["capabilities"]
	if strings.Join(capabilities, ",") != "spots-v1,posts-v1,nearby-v1,email-sign-in-v1,open-registration-v1,passkeys-v1" {
		t.Fatal(capabilities)
	}
	origin := map[string]string{
		"Origin": "http://localhost:8081", "Access-Control-Request-Method": "POST",
		"Access-Control-Request-Headers": "Authorization,Idempotency-Key",
	}
	allowed := exchange(handler, "OPTIONS", "/v1/posts", "", nil, origin)
	expectStatus(t, allowed, 200)
	if allowed.Header().Get("Access-Control-Allow-Origin") != origin["Origin"] {
		t.Fatal(allowed.Header())
	}
	origin["Origin"] = "https://other.example.com"
	expectStatus(t, exchange(handler, "OPTIONS", "/v1/posts", "", nil, origin), 400)
	expectStatus(t, exchange(handler, "GET", "/livez", "", nil, nil), 200)
	expectStatus(t, exchange(handler, "GET", "/does-not-exist", "", nil, nil), 404)
	expectStatus(t, exchange(handler, "POST", "/livez", "", nil, nil), 405)

	for _, path := range []string{"/.well-known/apple-app-site-association", "/apple-app-site-association"} {
		association := exchange(handler, "GET", path, "", nil, nil)
		expectStatus(t, association, 200)
		if !strings.Contains(association.Body.String(), "AB12345678.com.asari194617.geekpoc") {
			t.Fatal(association.Body.String())
		}
	}
	landing := exchange(handler, "GET", "/auth/verify", "", nil, nil)
	expectStatus(t, landing, 200)
	for _, tag := range []string{"script", "style"} {
		contents := regexp.MustCompile("(?s)<" + tag + ">(.*?)</" + tag + ">").FindStringSubmatch(landing.Body.String())
		if len(contents) != 2 || !strings.Contains(landing.Header().Get("Content-Security-Policy"), "'sha256-"+cspHash(contents[1])+"'") {
			t.Fatalf("CSP does not cover rendered %s", tag)
		}
	}
	if !strings.Contains(landing.Body.String(), `href="http://localhost:8081/auth/verify"`) ||
		landing.Header().Get("Referrer-Policy") != "no-referrer" {
		t.Fatal("email landing lost web fallback or referrer policy")
	}
	spec := decodeResponse[struct {
		Paths map[string]map[string]json.RawMessage
	}](t,
		exchange(handler, "GET", "/openapi.json", "", nil, nil), 200)
	mux := app.routeMux()
	for path, methods := range spec.Paths {
		for method := range methods {
			request := httptest.NewRequest(strings.ToUpper(method),
				regexp.MustCompile(`\{[^}]+\}`).ReplaceAllString(path, "0"), nil)
			if _, pattern := mux.Handler(request); pattern == "" {
				t.Errorf("OpenAPI path missing: %s %s", method, path)
			}
		}
	}
}

func TestInvalidInputDoesNotEchoSecrets(t *testing.T) {
	app := newApplication(nil, settings{})
	handler := app.routes()
	ticket := strings.Repeat("secret-registration-ticket", 16)
	w := exchange(handler, "POST", "/v1/auth/register", "", map[string]string{"registration_ticket": ticket}, nil)
	expectStatus(t, w, 422)
	if strings.Contains(w.Body.String(), ticket) || !strings.Contains(w.Body.String(), "registration_ticket") {
		t.Fatal(w.Body.String())
	}
	expectStatus(t, exchange(handler, "POST", "/v1/spots/search-events", "", map[string]string{"query": ""}, nil), 422)
	expectStatus(t, exchange(handler, "POST", "/v1/metrics/directions", "", map[string]any{
		"event": "detail_view", "count": 99,
	}, nil), 422)
	expectStatus(t, exchange(handler, "POST", "/v1/auth/passkeys/login/options", "", nil, nil), 503)
}

func TestSigningAndPhotoURLs(t *testing.T) {
	signed, err := signedMapURL(37.79721727, 138.8249198, true, "test-key", "MDEyMzQ1Njc4OWFiY2RlZg")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(signed, "center=37.797217%2C138.824920") || strings.Count(signed, "&style=") != 5 ||
		!strings.HasSuffix(signed, "&signature=icf2JYwM3r7x0fO6rvtaYs9o1Ls%3D") {
		t.Fatal(signed)
	}
	for _, raw := range []string{
		"http://lh3.googleusercontent.com/photo", "https://lh3.googleusercontent.com:443/photo",
		"https://lh3.googleusercontent.com@googleusercontent.com/photo",
		"https://lh3.googleusercontent.com/photo?tag=%41PI_SECRET", "https://lh3.googleusercontent.com/photo?Key=hidden",
	} {
		if safeGoogleURL(raw, imageHost, "API_SECRET") != nil {
			t.Errorf("accepted unsafe Google URL: %s", raw)
		}
	}
	if safeGoogleURL("//lh3.googleusercontent.com/photo", imageHost, "API_SECRET") == nil {
		t.Fatal("rejected supported Google photo URL")
	}
}

func TestTrustedProxy(t *testing.T) {
	t.Setenv("FORWARDED_ALLOW_IPS", "192.0.2.10")
	s, err := loadSettings()
	if err != nil {
		t.Fatal(err)
	}
	app := newApplication(nil, s)
	r := httptest.NewRequest("GET", "/", nil)
	r.Header.Set("X-Forwarded-For", "203.0.113.20")
	r.RemoteAddr = "192.0.2.11:1001"
	if got := app.clientIP(r); got != "192.0.2.11" {
		t.Fatal(got)
	}
	r.RemoteAddr = "192.0.2.10:1001"
	if got := app.clientIP(r); got != "203.0.113.20" {
		t.Fatal(got)
	}
}
