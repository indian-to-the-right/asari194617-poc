package main

import (
	"bytes"
	"crypto/sha256"
	_ "embed"
	"encoding/base64"
	"html/template"
	"io"
	"net/http"
)

//go:embed assets/openapi.json
var openAPISpec []byte

//go:embed assets/landing.css
var landingStyle string

//go:embed assets/landing.js
var landingScript string

//go:embed assets/verify.html
var verifyPage string

//go:embed assets/migration.html
var migrationPage string

var verifyTemplate = template.Must(template.New("verify").Parse(verifyPage))
var migrationTemplate = template.Must(template.New("migration").Parse(migrationPage))

func (a *application) association(w http.ResponseWriter, _ *http.Request) error {
	if a.settings.appleTeam == "" {
		return problem(404, "Apple associated domains are not configured")
	}
	apps := []string{a.settings.appleTeam + ".com.asari194617.geekpoc"}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "public, max-age=300")
	return sendJSON(w, 200, map[string]any{
		"applinks": map[string]any{"details": []any{
			map[string]any{"appIDs": apps, "components": []map[string]string{{"/": verificationPath}}},
		}},
		"webcredentials": map[string]any{"apps": apps},
	})
}

func (a *application) emailLanding(w http.ResponseWriter, _ *http.Request) error {
	return a.renderLanding(w, verifyTemplate)
}

func (a *application) migrationGuide(w http.ResponseWriter, _ *http.Request) error {
	return a.renderLanding(w, migrationTemplate)
}

func cspHash(value string) string {
	hash := sha256.Sum256([]byte(value))
	return base64.StdEncoding.EncodeToString(hash[:])
}

func (a *application) renderLanding(w http.ResponseWriter, page *template.Template) error {
	var webURL string
	if a.settings.emailWebOrigin != "" {
		webURL = a.settings.emailWebOrigin + verificationPath
	}
	var result bytes.Buffer
	if err := page.Execute(&result, struct {
		Style      template.CSS
		Script     template.JS
		WebURL     string
		TTLMinutes int
	}{template.CSS(landingStyle), template.JS(landingScript), webURL, int(a.settings.linkTTL.Minutes())}); err != nil {
		return err
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; "+
		"script-src 'sha256-"+cspHash(landingScript)+"'; style-src 'sha256-"+cspHash(landingStyle)+"'")
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = result.WriteTo(w)
	return nil
}

func openAPI(w http.ResponseWriter, _ *http.Request) error {
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(openAPISpec)
	return nil
}

func swagger(w http.ResponseWriter, _ *http.Request) error {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = io.WriteString(w, `<!doctype html><html lang="en"><head><meta charset="utf-8">
	<title>Yorimichi Ride API</title><link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui.css">
	</head><body><div id="swagger-ui"></div><script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
	<script>SwaggerUIBundle({url:'/openapi.json',dom_id:'#swagger-ui'});</script></body></html>`)
	return nil
}

func redoc(w http.ResponseWriter, _ *http.Request) error {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = io.WriteString(w, `<!doctype html><html lang="en"><head><meta charset="utf-8">
	<title>Yorimichi Ride API</title></head><body><redoc spec-url="/openapi.json"></redoc>
	<script src="https://cdn.jsdelivr.net/npm/redoc@2/bundles/redoc.standalone.js"></script></body></html>`)
	return nil
}
