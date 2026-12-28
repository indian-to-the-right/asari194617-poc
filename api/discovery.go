package main

import (
	"context"
	"database/sql"
	"errors"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"golang.org/x/text/cases"
	"golang.org/x/text/unicode/norm"
)

type predicates struct {
	conditions []string
	args       []any
}

func (p *predicates) add(condition string, args ...any) {
	p.conditions = append(p.conditions, condition)
	p.args = append(p.args, args...)
}

func (p predicates) where() string {
	if len(p.conditions) == 0 {
		return ""
	}
	return " WHERE " + strings.Join(p.conditions, " AND ")
}

func queryInt(q url.Values, key string, min, max, fallback int64) (int64, error) {
	if !q.Has(key) {
		return fallback, nil
	}
	return intValue(q.Get(key), key, "query", min, max)
}

func queryBool(q url.Values, key string) (bool, error) {
	if !q.Has(key) {
		return false, nil
	}
	switch strings.ToLower(q.Get(key)) {
	case "1", "t", "true", "on", "y", "yes":
		return true, nil
	case "0", "f", "false", "off", "n", "no":
		return false, nil
	}
	return false, invalid(key, "query", "bool_parsing", "Input should be a valid boolean")
}

func queryFloat(q url.Values, key string, min, max, fallback float64) (float64, error) {
	if !q.Has(key) {
		return fallback, nil
	}
	v, err := strconv.ParseFloat(strings.TrimSpace(q.Get(key)), 64)
	if err != nil || math.IsNaN(v) || v < min || v > max {
		return 0, invalid(key, "query", "value_error", "Number outside the allowed range")
	}
	return v, nil
}

func (p *predicates) nearby(q url.Values) error {
	lat, err := queryFloat(q, "near_latitude", -90, 90, 0)
	if err != nil {
		return err
	}
	lon, err := queryFloat(q, "near_longitude", -180, 180, 0)
	if err != nil {
		return err
	}
	radius, err := queryFloat(q, "radius_km", 1, 100, 30)
	if err != nil {
		return err
	}
	if !q.Has("near_latitude") || !q.Has("near_longitude") {
		if q.Has("near_latitude") || q.Has("near_longitude") || q.Has("radius_km") {
			return problem(422, "Provide near_latitude and near_longitude together")
		}
		return nil
	}
	const radians = math.Pi / 180
	arc := radius / 6371.0088
	south := math.Max(-90, lat-arc/radians)
	north := math.Min(90, lat+arc/radians)
	p.add("s.latitude BETWEEN ? AND ?", south, north)
	cosLat := math.Cos(lat * radians)
	if south > -90 && north < 90 {
		delta := math.Asin(math.Min(1, math.Sin(arc)/cosLat)) / radians
		west, east := lon-delta, lon+delta
		switch {
		case west <= -180:
			p.add("(s.longitude >= ? OR s.longitude <= ?)", west+360, east)
		case east >= 180:
			p.add("(s.longitude >= ? OR s.longitude <= ?)", west, east-360)
		default:
			p.add("s.longitude BETWEEN ? AND ?", west, east)
		}
	}
	// Filter the indexed bounding box using a haversine comparison.
	p.add("POW(SIN((s.latitude-?)*?),2) + ?*COS(s.latitude*?)*POW(SIN((s.longitude-?)*?),2) <= ?",
		lat, radians/2, cosLat, radians, lon, radians/2, math.Pow(math.Sin(arc/2), 2))
	return nil
}

func (p *predicates) cursor(q url.Values, alias, direction string, offset int64) error {
	dateKey, idKey := direction+"_created_at", direction+"_id"
	id, err := queryInt(q, idKey, 1, math.MaxInt32, 0)
	if err != nil {
		return err
	}
	if !q.Has(dateKey) && id == 0 {
		return nil
	}
	if !q.Has(dateKey) || id == 0 || (alias == "s" && offset != 0) {
		if alias == "s" {
			return problem(422, "Provide before_created_at and before_id together without offset")
		}
		return problem(422, "Provide "+idKey+" and "+dateKey+" together")
	}
	t, err := time.Parse(time.RFC3339Nano, q.Get(dateKey))
	if err != nil {
		return invalid(dateKey, "query", "datetime_parsing", "Input should be a valid timezone-aware datetime")
	}
	t = t.UTC().Truncate(time.Microsecond)
	if t.Year() < 1 || t.Year() > 9999 {
		return problem(422, "Invalid "+dateKey)
	}
	operator := "<"
	if direction == "after" {
		operator = ">"
	}
	created, identifier := alias+".created_at", alias+".id"
	p.add("("+created+" "+operator+" ? OR ("+created+"=? AND "+identifier+" "+operator+" ?))", t, t, id)
	return nil
}

func pagination(q url.Values) (limit, offset int64, err error) {
	limit, err = queryInt(q, "limit", 1, 100, 40)
	if err == nil {
		offset, err = queryInt(q, "offset", 0, 10000, 0)
	}
	return
}

type spot struct {
	ID           int64   `json:"id"`
	Name         string  `json:"name"`
	Category     string  `json:"category"`
	Region       string  `json:"region"`
	Description  string  `json:"description"`
	Latitude     float64 `json:"latitude"`
	Longitude    float64 `json:"longitude"`
	Parking      *string `json:"parking"`
	Illustration *string `json:"illustration"`
	CreatedAt    apiTime `json:"created_at"`
	HasPhoto     bool    `json:"has_photo"`
	Saved        bool    `json:"saved"`
	PostCount    int     `json:"post_count"`
}

const savedExpr = "EXISTS(SELECT 1 FROM favorites f WHERE f.spot_id=s.id AND f.user_id=?)"
const spotSelect = `SELECT s.id,s.name,s.category,s.region,s.description,s.latitude,s.longitude,
	s.parking,s.illustration,s.created_at,s.google_place_id, ` + savedExpr +
	`, (SELECT COUNT(*) FROM posts p WHERE p.spot_id=s.id) FROM spots s`

func (a *application) scanSpot(row scanner) (spot, error) {
	var s spot
	var place *string
	err := row.Scan(&s.ID, &s.Name, &s.Category, &s.Region, &s.Description, &s.Latitude, &s.Longitude,
		&s.Parking, &s.Illustration, &s.CreatedAt.Time, &place, &s.Saved, &s.PostCount)
	s.HasPhoto = place != nil && *place != "" && a.settings.photosConfigured()
	return s, err
}

var categories = map[string]string{"景色": "viewpoint", "カフェ": "cafe", "休憩": "rest", "温泉": "onsen"}

func normalizeSearch(value string) string {
	return strings.Join(strings.Fields(cases.Fold().String(norm.NFKC.String(value))), " ")
}

func (a *application) listSpots(w http.ResponseWriter, r *http.Request) error {
	ctx, q := r.Context(), r.URL.Query()
	viewer, err := findViewer(ctx, a.db, bearer(r))
	if err != nil {
		return err
	}
	saved, err := queryBool(q, "saved")
	if err != nil {
		return err
	}
	limit, offset, err := pagination(q)
	if err != nil {
		return err
	}
	var filters predicates
	if err := filters.nearby(q); err != nil {
		return err
	}
	if err := filters.cursor(q, "s", "before", offset); err != nil {
		return err
	}
	if saved {
		if viewer.ID == 0 {
			return unauthorized("Authentication required")
		}
		filters.add(savedExpr, viewer.ID)
	}
	if q.Has("category") {
		category := q.Get("category")
		switch category {
		case "viewpoint", "cafe", "rest", "onsen":
			filters.add("s.category=?", category)
		default:
			return invalid("category", "query", "literal_error", "Invalid spot category")
		}
	}
	if raw := q.Get("region"); raw != "" {
		if err := length(raw, 0, 100, "region", "query"); err != nil {
			return err
		}
		if region := strings.TrimSpace(raw); region != "" {
			filters.add("s.region=?", region)
		}
	}
	if raw := q.Get("q"); raw != "" {
		if err := length(raw, 0, 120, "q", "query"); err != nil {
			return err
		}
		if keyword := strings.TrimSpace(raw); keyword != "" {
			escaped := "%" + strings.NewReplacer("/", "//", "%", "/%", "_", "/_").Replace(keyword) + "%"
			match := "(LOWER(s.name) LIKE LOWER(?) ESCAPE '/' OR LOWER(s.description) LIKE LOWER(?) ESCAPE '/' OR LOWER(s.region) LIKE LOWER(?) ESCAPE '/'"
			args := []any{escaped, escaped, escaped}
			if category := categories[normalizeSearch(keyword)]; category != "" {
				match += " OR s.category=?"
				args = append(args, category)
			}
			filters.add(match+")", args...)
		}
	}
	args := append([]any{viewer.ID}, filters.args...)
	rows, err := a.db.QueryContext(ctx, spotSelect+filters.where()+" ORDER BY s.created_at DESC,s.id DESC LIMIT ? OFFSET ?", append(args, limit, offset)...)
	if err != nil {
		return err
	}
	defer rows.Close()
	spots := []spot{}
	for rows.Next() {
		item, err := a.scanSpot(rows)
		if err != nil {
			return err
		}
		spots = append(spots, item)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	return sendJSON(w, 200, spots)
}

func (a *application) readSpot(w http.ResponseWriter, r *http.Request) error {
	id, err := idValue(r.PathValue("spot_id"), "spot_id", "path", math.MaxInt32)
	if err != nil {
		return err
	}
	ctx := r.Context()
	viewer, err := findViewer(ctx, a.db, bearer(r))
	if err != nil {
		return err
	}
	item, err := a.scanSpot(a.db.QueryRowContext(ctx, spotSelect+" WHERE s.id=?", viewer.ID, id))
	if errors.Is(err, sql.ErrNoRows) {
		return problem(404, "Spot not found")
	}
	if err != nil {
		return err
	}
	return sendJSON(w, 200, item)
}

func (a *application) searchSuggestions(w http.ResponseWriter, r *http.Request) error {
	rows, err := a.db.QueryContext(r.Context(), "SELECT term FROM search_terms ORDER BY count DESC,id LIMIT 8")
	if err != nil {
		return err
	}
	defer rows.Close()
	popular := []string{}
	for rows.Next() {
		var term string
		if err := rows.Scan(&term); err != nil {
			return err
		}
		popular = append(popular, term)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	return sendJSON(w, 200, map[string][]string{"popular": popular})
}

func (a *application) searchEvent(w http.ResponseWriter, r *http.Request) error {
	var payload struct {
		Query string `json:"query"`
	}
	if err := readJSON(w, r, &payload, false); err != nil {
		return err
	}
	if err := length(payload.Query, 1, 120, "query", "body"); err != nil {
		return err
	}
	query := normalizeSearch(payload.Query)
	if query == "" {
		return noContent(w, 204)
	}
	ctx := r.Context()
	rows, err := a.db.QueryContext(ctx, "SELECT id,term FROM search_terms ORDER BY id")
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var term string
		if err := rows.Scan(&id, &term); err != nil {
			return err
		}
		// Only the ID of an approved term is sent to the database.
		if normalizeSearch(term) == query {
			if err := rows.Close(); err != nil {
				return err
			}
			if _, err := a.db.ExecContext(ctx, "UPDATE search_terms SET count=count+1 WHERE id=?", id); err != nil {
				return err
			}
			break
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	return noContent(w, 204)
}

func requireSpot(ctx context.Context, q queryer, id int64) error {
	var found int64
	err := q.QueryRowContext(ctx, "SELECT id FROM spots WHERE id=?", id).Scan(&found)
	if errors.Is(err, sql.ErrNoRows) {
		return problem(404, "Spot not found")
	}
	return err
}

func (a *application) favorite(w http.ResponseWriter, r *http.Request) error {
	id, err := idValue(r.PathValue("spot_id"), "spot_id", "path", math.MaxInt32)
	if err != nil {
		return err
	}
	u, err := a.requireUser(r)
	if err != nil {
		return err
	}
	ctx := r.Context()
	if err := requireSpot(ctx, a.db, id); err != nil {
		return err
	}
	var didChange bool
	event := "favorite_removed"
	if r.Method == http.MethodPut {
		event = "favorite_added"
		didChange, err = changed(a.db.ExecContext(ctx, "INSERT INTO favorites (user_id,spot_id) VALUES (?,?)", u.ID, id))
		if mysqlCode(err, 1062) {
			err = nil
		}
	} else {
		didChange, err = changed(a.db.ExecContext(ctx, "DELETE FROM favorites WHERE user_id=? AND spot_id=?", u.ID, id))
	}
	if err != nil {
		return err
	}
	if didChange {
		a.count(event)
	}
	return noContent(w, 204)
}
