package main

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"os/signal"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/go-sql-driver/mysql"
)

type settings struct {
	mapsKey, mapsSecret, placesKey                     string
	placesLimit                                        int
	mailTransport, mailFrom, smtpAddress, resendKey    string
	emailBase, emailWebOrigin, appleTeam, rpID, rpName string
	corsOrigins, passkeyOrigins                        []string
	trustedProxy                                       netip.Addr
	sessionTTL, linkTTL                                time.Duration
}

func env(key, fallback string) string {
	if value, ok := os.LookupEnv(key); ok {
		return value
	}
	return fallback
}

func origins(value string) []string {
	var result []string
	for _, origin := range strings.Split(value, ",") {
		if origin = strings.TrimSpace(origin); origin != "" {
			result = append(result, origin)
		}
	}
	return result
}

func loadSettings() (settings, error) {
	s := settings{
		mapsKey: os.Getenv("GOOGLE_MAPS_API_KEY"), mapsSecret: os.Getenv("GOOGLE_MAPS_URL_SIGNING_SECRET"),
		placesKey: os.Getenv("GOOGLE_PLACES_API_KEY"), mailTransport: env("MAIL_TRANSPORT", "smtp"),
		mailFrom:  env("MAIL_FROM", "よりみちライド <auth@yorimichi.test>"),
		resendKey: os.Getenv("RESEND_API_KEY"), emailBase: env("EMAIL_LINK_BASE_URL", "http://localhost:8081"),
		emailWebOrigin: os.Getenv("EMAIL_WEB_APP_ORIGIN"), appleTeam: os.Getenv("APPLE_TEAM_ID"),
		rpID: env("PASSKEY_RP_ID", "localhost"), rpName: env("PASSKEY_RP_NAME", "よりみちライド"),
		corsOrigins: origins(os.Getenv("CORS_ORIGINS")), passkeyOrigins: origins(os.Getenv("PASSKEY_ALLOWED_ORIGINS")),
	}
	numbers := []struct {
		key, fallback string
		min, max      int
	}{
		{"GOOGLE_PLACES_MONTHLY_REQUEST_LIMIT", "40", 0, 500},
		{"SMTP_PORT", "1025", 1, 65535},
		{"SESSION_TTL_HOURS", "336", 1, 720},
		{"MAGIC_LINK_TTL_MINUTES", "15", 1, 60},
	}
	values := make([]int, len(numbers))
	for i, setting := range numbers {
		n, err := strconv.Atoi(env(setting.key, setting.fallback))
		if err != nil || n < setting.min || n > setting.max {
			return s, fmt.Errorf("invalid %s", setting.key)
		}
		values[i] = n
	}
	s.placesLimit = values[0]
	s.smtpAddress = net.JoinHostPort(env("SMTP_HOST", "127.0.0.1"), strconv.Itoa(values[1]))
	s.sessionTTL = time.Duration(values[2]) * time.Hour
	s.linkTTL = time.Duration(values[3]) * time.Minute
	if s.mailTransport != "resend" && s.mailTransport != "smtp" {
		return s, errors.New("invalid MAIL_TRANSPORT")
	}
	if s.appleTeam != "" && !regexp.MustCompile("^[A-Z0-9]{10}$").MatchString(s.appleTeam) {
		return s, errors.New("invalid APPLE_TEAM_ID")
	}
	if s.emailWebOrigin != "" {
		u, err := url.Parse(s.emailWebOrigin)
		if err != nil || u.Hostname() == "" || u.User != nil || strings.HasSuffix(u.Host, ":") ||
			strings.ContainsAny(s.emailWebOrigin, "?#\\") ||
			strings.IndexFunc(s.emailWebOrigin, func(r rune) bool { return r < 33 || r >= 127 }) >= 0 ||
			(u.Path != "" && u.Path != "/") {
			return s, errors.New("invalid EMAIL_WEB_APP_ORIGIN")
		}
		if port := u.Port(); port != "" {
			if n, err := strconv.ParseUint(port, 10, 16); err != nil || n == 0 {
				return s, errors.New("invalid EMAIL_WEB_APP_ORIGIN")
			}
		}
		ip, _ := netip.ParseAddr(u.Hostname())
		if u.Scheme != "https" && !(u.Scheme == "http" && (u.Hostname() == "localhost" || ip.IsLoopback())) {
			return s, errors.New("invalid EMAIL_WEB_APP_ORIGIN")
		}
		s.emailWebOrigin = strings.TrimSuffix(s.emailWebOrigin, "/")
	}
	if peer := os.Getenv("FORWARDED_ALLOW_IPS"); peer != "" {
		var err error
		s.trustedProxy, err = netip.ParseAddr(peer)
		if err != nil {
			return s, errors.New("FORWARDED_ALLOW_IPS must be one trusted proxy IP")
		}
	}
	return s, nil
}

func (s settings) photosConfigured() bool   { return s.placesKey != "" && s.placesLimit >= 2 }
func (s settings) passkeysConfigured() bool { return s.rpID != "" && len(s.passkeyOrigins) > 0 }

func openDatabase(raw string) (*sql.DB, error) {
	// Accept the URL used by existing Compose environments.
	u, err := url.Parse(raw)
	if err != nil || u.User == nil || u.Hostname() == "" || len(u.Path) <= 1 ||
		(u.Scheme != "mysql+pymysql" && u.Scheme != "mysql" && u.Scheme != "mariadb") {
		return nil, errors.New("DATABASE_URL must be a MariaDB URL")
	}
	config := mysql.NewConfig()
	config.User = u.User.Username()
	config.Passwd, _ = u.User.Password()
	port := u.Port()
	if port == "" {
		port = "3306"
	}
	config.Net = "tcp"
	config.Addr = net.JoinHostPort(u.Hostname(), port)
	config.DBName = strings.TrimPrefix(u.Path, "/")
	config.ParseTime = true
	config.Loc = time.UTC
	config.Timeout = 4 * time.Second
	config.ReadTimeout = 8 * time.Second
	config.WriteTimeout = 8 * time.Second
	if err := config.Apply(mysql.Charset("utf8mb4", "")); err != nil {
		return nil, err
	}
	connector, err := mysql.NewConnector(config)
	if err != nil {
		return nil, errors.New("invalid database configuration")
	}
	db := sql.OpenDB(connector)
	db.SetMaxOpenConns(16)
	db.SetMaxIdleConns(5)
	db.SetConnMaxIdleTime(2 * time.Minute)
	db.SetConnMaxLifetime(30 * time.Minute)
	return db, nil
}

type application struct {
	db                       *sql.DB
	settings                 settings
	mailClient, placesClient *http.Client
	resendURL, placesURL     string
	metrics                  chan metricEvent
}

func newApplication(db *sql.DB, s settings) *application {
	noRedirect := func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &application{
		db: db, settings: s,
		mailClient: &http.Client{Timeout: 5 * time.Second, CheckRedirect: noRedirect},
		placesClient: &http.Client{
			Timeout: 4 * time.Second, CheckRedirect: noRedirect,
			Transport: &http.Transport{
				DialContext:     (&net.Dialer{Timeout: 2 * time.Second}).DialContext,
				IdleConnTimeout: 60 * time.Second, MaxIdleConnsPerHost: 8,
			},
		},
		resendURL: "https://api.resend.com/emails", placesURL: "https://places.googleapis.com/v1",
		metrics: make(chan metricEvent, 256),
	}
}

func main() {
	if err := run(os.Args[1:]); err != nil {
		log.Fatal(err)
	}
}

func run(args []string) error {
	command := "serve"
	if len(args) == 1 {
		command = args[0]
	}
	if len(args) > 1 {
		return errors.New("usage: yorimichi-api [serve|migrate|seed|cleanup-sessions|healthcheck]")
	}
	if command == "healthcheck" {
		client := &http.Client{Timeout: 3 * time.Second}
		response, err := client.Get("http://127.0.0.1:8000/healthz")
		if err != nil {
			return err
		}
		defer response.Body.Close()
		if response.StatusCode != http.StatusOK {
			return errors.New("API unavailable")
		}
		return nil
	}
	db, err := openDatabase(os.Getenv("DATABASE_URL"))
	if err != nil {
		return err
	}
	defer db.Close()
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	switch command {
	case "migrate":
		return migrate(ctx, db)
	case "seed":
		return seed(ctx, db)
	case "cleanup-sessions":
		n, err := cleanupSessions(ctx, db, time.Now().UTC())
		if err == nil {
			fmt.Printf("expired_sessions_deleted=%d\n", n)
		}
		return err
	case "serve":
		s, err := loadSettings()
		if err != nil {
			return err
		}
		app := newApplication(db, s)
		return app.serve(ctx, env("HTTP_ADDR", ":8000"))
	default:
		return errors.New("unknown API command")
	}
}

func (a *application) serve(ctx context.Context, address string) error {
	listener, err := net.Listen("tcp", address)
	if err != nil {
		return err
	}
	server := &http.Server{
		Handler: a.routes(), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second,
		WriteTimeout: 25 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 32 << 10,
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		a.writeMetrics()
	}()
	result := make(chan error, 1)
	go func() { result <- server.Serve(listener) }()
	select {
	case err = <-result:
	case <-ctx.Done():
		deadline, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		err = server.Shutdown(deadline)
		if err != nil {
			return err
		}
	}
	close(a.metrics)
	select {
	case <-done:
	case <-time.After(2 * time.Second):
	}
	return err
}

func randomHex(n int) string { return hex.EncodeToString(randomBytes(n)) }

func randomBytes(n int) []byte {
	b := make([]byte, n)
	rand.Read(b)
	return b
}
