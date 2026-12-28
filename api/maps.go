package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha1"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
)

var darkStyles = []string{
	"feature:all|element:geometry|color:0x253143",
	"feature:all|element:labels.text.fill|color:0xdbe5f2",
	"feature:all|element:labels.text.stroke|color:0x253143",
	"feature:road|element:geometry|color:0x485b72",
	"feature:water|element:geometry|color:0x11243a",
}

func signedMapURL(latitude, longitude float64, dark bool, key, encodedSecret string) (string, error) {
	secret, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(encodedSecret, "="))
	if err != nil || len(secret) < 16 || strings.ContainsAny(encodedSecret, "\r\n") {
		return "", errors.New("invalid map signing secret")
	}
	coordinates := fmt.Sprintf("%.6f,%.6f", latitude, longitude)
	resource := "/maps/api/staticmap?center=" + url.QueryEscape(coordinates) +
		"&zoom=14&size=480x300&scale=2&maptype=roadmap&language=ja&region=JP&markers=" +
		url.QueryEscape("color:0x2152b5|"+coordinates) + "&key=" + url.QueryEscape(key)
	if dark {
		for _, style := range darkStyles {
			resource += "&style=" + url.QueryEscape(style)
		}
	}
	mac := hmac.New(sha1.New, secret) // Google Maps Static API specifies HMAC-SHA1.
	_, _ = io.WriteString(mac, resource)
	return "https://maps.googleapis.com" + resource + "&signature=" +
		url.QueryEscape(base64.URLEncoding.EncodeToString(mac.Sum(nil))), nil
}

func (a *application) staticMap(w http.ResponseWriter, r *http.Request) error {
	started := time.Now()
	if _, err := a.requireUser(r); err != nil {
		return err
	}
	q := r.URL.Query()
	if !q.Has("spot_id") {
		return invalid("spot_id", "query", "missing", "Field required")
	}
	id, err := queryInt(q, "spot_id", 1, math.MaxInt32, 0)
	if err != nil {
		return err
	}
	dark, err := queryBool(q, "dark")
	if err != nil {
		return err
	}
	var latitude, longitude float64
	err = a.db.QueryRowContext(r.Context(), "SELECT latitude,longitude FROM spots WHERE id=?", id).Scan(&latitude, &longitude)
	if errors.Is(err, sql.ErrNoRows) {
		return problem(404, "Spot not found")
	}
	if err != nil {
		return err
	}
	fail := func(reason string) error {
		log.Printf("request_id=%s reason=%s status=503 duration_ms=%d", w.Header().Get("X-Request-ID"), reason, time.Since(started).Milliseconds())
		return problem(503, "Map images are unavailable")
	}
	if a.settings.mapsKey == "" || a.settings.mapsSecret == "" {
		return fail("maps_config_missing")
	}
	signed, err := signedMapURL(latitude, longitude, dark, a.settings.mapsKey, a.settings.mapsSecret)
	if err != nil {
		return fail("maps_signing_secret_invalid")
	}
	return sendJSON(w, 200, map[string]string{"url": signed})
}

var (
	resourceSegment = regexp.MustCompile("^[A-Za-z0-9_-]+$")
	imageHost       = regexp.MustCompile(`^lh[0-9]+\.googleusercontent\.com$`)
	mapsLinkHost    = regexp.MustCompile(`^(www\.google\.com|maps\.google\.com|maps\.app\.goo\.gl)$`)
)

type photoAuthor struct {
	DisplayName string  `json:"display_name"`
	URI         *string `json:"uri"`
	PhotoURI    *string `json:"photo_uri"`
}

type placePhoto struct {
	URL          string        `json:"url"`
	Attributions []photoAuthor `json:"attributions"`
	MapsURI      string        `json:"google_maps_uri"`
}

func unavailablePhoto(status int) *apiError {
	if status == 404 {
		return problem(404, "Photo not available")
	}
	return problem(503, "Photo service unavailable")
}

func safeGoogleURL(value string, allowed *regexp.Regexp, key string) *string {
	if value == "" || strings.Contains(value, key) ||
		strings.IndexFunc(value, func(r rune) bool { return unicode.IsSpace(r) || r < 32 }) >= 0 {
		return nil
	}
	if strings.HasPrefix(value, "//") {
		value = "https:" + value
	}
	u, err := url.Parse(value)
	if err != nil || u.Scheme != "https" || u.User != nil || !allowed.MatchString(u.Host) ||
		strings.Count(u.RawQuery, "&") >= 40 {
		return nil
	}
	query, err := url.ParseQuery(u.RawQuery)
	if err != nil {
		return nil
	}
	for name, values := range query {
		switch strings.ToLower(name) {
		case "key", "api_key", "x-goog-api-key":
			return nil
		}
		for _, param := range values {
			if strings.Contains(param, key) {
				return nil
			}
		}
	}
	return &value
}

func (a *application) placesGet(ctx context.Context, path, mask string, result any) error {
	request, err := http.NewRequestWithContext(ctx, "GET", a.placesURL+path, nil)
	if err != nil {
		return unavailablePhoto(503)
	}
	request.Header.Set("X-Goog-Api-Key", a.settings.placesKey)
	if mask != "" {
		request.Header.Set("X-Goog-FieldMask", mask)
	}
	resp, err := a.placesClient.Do(request)
	if err != nil {
		return unavailablePhoto(503)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return unavailablePhoto(resp.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(result); err != nil {
		return unavailablePhoto(503)
	}
	return nil
}

func (a *application) lookupPhoto(ctx context.Context, id, width string) (placePhoto, error) {
	var place struct {
		Photos []struct {
			Name    string
			MapsURI string `json:"googleMapsUri"`
			Authors []struct {
				DisplayName string
				URI         string
				PhotoURI    string `json:"photoUri"`
			} `json:"authorAttributions"`
		}
	}
	if err := a.placesGet(ctx, "/places/"+id, "photos", &place); err != nil {
		return placePhoto{}, err
	}
	key := a.settings.placesKey
	prefix := "places/" + id + "/photos/"
	for _, p := range place.Photos {
		source := safeGoogleURL(p.MapsURI, mapsLinkHost, key)
		suffix, ok := strings.CutPrefix(p.Name, prefix)
		if source == nil || !ok || !resourceSegment.MatchString(suffix) {
			continue
		}
		var media struct {
			PhotoURI string `json:"photoUri"`
		}
		params := url.Values{"maxWidthPx": {width}, "maxHeightPx": {width}, "skipHttpRedirect": {"true"}}
		if err := a.placesGet(ctx, "/"+p.Name+"/media?"+params.Encode(), "", &media); err != nil {
			return placePhoto{}, err
		}
		image := safeGoogleURL(media.PhotoURI, imageHost, key)
		if image == nil {
			return placePhoto{}, unavailablePhoto(503)
		}
		result := placePhoto{URL: *image, MapsURI: *source, Attributions: []photoAuthor{}}
		for _, author := range p.Authors {
			if author.DisplayName == "" || strings.Contains(author.DisplayName, key) {
				return placePhoto{}, unavailablePhoto(503)
			}
			result.Attributions = append(result.Attributions, photoAuthor{
				DisplayName: author.DisplayName, URI: safeGoogleURL(author.URI, mapsLinkHost, key),
				PhotoURI: safeGoogleURL(author.PhotoURI, imageHost, key),
			})
		}
		return result, nil
	}
	return placePhoto{}, unavailablePhoto(404)
}

func (a *application) spotPhoto(w http.ResponseWriter, r *http.Request) error {
	id, err := idValue(r.PathValue("spot_id"), "spot_id", "path", math.MaxInt64)
	if err != nil {
		return err
	}
	width, err := queryInt(r.URL.Query(), "max_width", 400, 960, 960)
	if err != nil || (width != 400 && width != 960) {
		return invalid("max_width", "query", "enum", "Input should be 400 or 960")
	}
	if !a.settings.photosConfigured() {
		return unavailablePhoto(404)
	}
	ctx := r.Context()
	var place *string
	err = a.db.QueryRowContext(ctx, "SELECT google_place_id FROM spots WHERE id=?", id).Scan(&place)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && (place == nil || !resourceSegment.MatchString(*place))) {
		return unavailablePhoto(404)
	}
	if err != nil {
		return err
	}
	reserved, err := a.reservePhotos(ctx)
	if err != nil {
		return err
	}
	if !reserved {
		return unavailablePhoto(503)
	}
	result, err := a.lookupPhoto(ctx, *place, strconv.FormatInt(width, 10))
	if err != nil {
		return err
	}
	return sendJSON(w, 200, result)
}

func (a *application) reservePhotos(ctx context.Context) (bool, error) {
	tx, err := a.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	month := time.Now().UTC().Format("2006-01")
	if _, err := tx.ExecContext(ctx, "INSERT INTO photo_usage (month,requests) VALUES (?,0) ON DUPLICATE KEY UPDATE month=month", month); err != nil {
		return false, err
	}
	ok, err := changed(tx.ExecContext(ctx, "UPDATE photo_usage SET requests=requests+2 WHERE month=? AND requests<=?", month, a.settings.placesLimit-2))
	if err != nil {
		return false, err
	}
	return ok, tx.Commit()
}
