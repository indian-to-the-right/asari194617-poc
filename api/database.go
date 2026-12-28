package main

import (
	"context"
	"database/sql"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

//go:embed sql/*.sql assets/seed.json
var databaseAssets embed.FS

var revisions = []string{"0001", "0002", "0003_spot_order_index", "0004_daily_metrics", "0005_spot_location_index"}

//go:embed sql/readiness.sql
var readinessSQL string

func probeSchema(ctx context.Context, db *sql.DB) error {
	rows, err := db.QueryContext(ctx, readinessSQL)
	if err != nil {
		return err
	}
	return rows.Close()
}

func migrate(ctx context.Context, db *sql.DB) error {
	conn, err := db.Conn(ctx)
	if err != nil {
		return fmt.Errorf("connect to migration database: %w", err)
	}
	defer conn.Close()
	var locked int
	if err := conn.QueryRowContext(ctx, "SELECT GET_LOCK(CONCAT('yorimichi:',MD5(DATABASE())),30)").Scan(&locked); err != nil {
		return err
	}
	if locked != 1 {
		return errors.New("database migration lock unavailable")
	}
	defer func() {
		release, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_, _ = conn.ExecContext(release, "SELECT RELEASE_LOCK(CONCAT('yorimichi:',MD5(DATABASE())))")
	}()

	// Keep the revision table shared with the previous image so an image rollback
	// uses the same schema and the existing backup tooling keeps working.
	var versionTable, existingTables int
	if err := conn.QueryRowContext(ctx, `SELECT COUNT(CASE WHEN TABLE_NAME='alembic_version' THEN 1 END),COUNT(*)
		FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()`).Scan(&versionTable, &existingTables); err != nil {
		return err
	}
	if versionTable == 0 && existingTables != 0 {
		return errors.New("refusing to migrate a non-empty database without a schema revision")
	}
	if _, err := conn.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS alembic_version (
		version_num VARCHAR(32) NOT NULL PRIMARY KEY)`); err != nil {
		return err
	}
	var versionCount int
	var revision string
	if err := conn.QueryRowContext(ctx, "SELECT COUNT(*),COALESCE(MAX(version_num),'') FROM alembic_version").
		Scan(&versionCount, &revision); err != nil {
		return err
	}
	current := slices.Index(revisions, revision)
	if versionCount > 1 || (versionCount == 1 && current < 0) {
		return errors.New("unsupported database schema revision")
	}
	for _, next := range revisions[current+1:] {
		body, err := databaseAssets.ReadFile("sql/" + next + ".sql")
		if err != nil {
			return err
		}
		// MariaDB commits DDL individually. Each step can be retried before
		// recording the revision after its last statement.
		for statement := range strings.SplitSeq(string(body), ";") {
			if statement = strings.TrimSpace(statement); statement != "" {
				if _, err := conn.ExecContext(ctx, statement); err != nil {
					return fmt.Errorf("migration %s: %w", next, err)
				}
			}
		}
		if current < 0 {
			_, err = conn.ExecContext(ctx, "INSERT INTO alembic_version (version_num) VALUES (?)", next)
		} else {
			_, err = conn.ExecContext(ctx, "UPDATE alembic_version SET version_num=? WHERE version_num=?", next, revision)
		}
		if err != nil {
			return err
		}
		current++
		revision = next
	}
	return probeSchema(ctx, db)
}

type spotFixture struct {
	Key, Name, Category, Region, Description string
	Latitude, Longitude                      float64
	Parking                                  *string
	Illustration                             string
	PlaceID                                  string `json:"google_place_id"`
}

type seedFixtures struct {
	Spots  []spotFixture
	Riders map[string]string
	Posts  []struct {
		Hours              int
		Author, Spot, Body string
	}
	SearchTerms map[string]int `json:"search_terms"`
}

func seed(ctx context.Context, db *sql.DB) error {
	data, err := databaseAssets.ReadFile("assets/seed.json")
	if err != nil {
		return err
	}
	var fixtures seedFixtures
	if err := json.Unmarshal(data, &fixtures); err != nil {
		return err
	}
	runs := []struct {
		name     string
		populate func(context.Context, *sql.Tx) error
	}{
		{"niigata-beta-v1", fixtures.seedContent},
		{"niigata-search-v1", fixtures.seedSearch},
		{"niigata-place-ids-v1", fixtures.seedPlaces},
	}
	for _, run := range runs {
		if err := seedOnce(ctx, db, run.name, run.populate); err != nil {
			return fmt.Errorf("seed %s: %w", run.name, err)
		}
	}
	return nil
}

func seedOnce(ctx context.Context, db *sql.DB, name string, populate func(context.Context, *sql.Tx) error) error {
	tx, err := db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, "INSERT INTO seed_runs (name) VALUES (?)", name); err != nil {
		if mysqlCode(err, 1062) {
			return nil
		}
		return err
	}
	if err := populate(ctx, tx); err != nil {
		return err
	}
	return tx.Commit()
}

func (f seedFixtures) seedContent(ctx context.Context, tx *sql.Tx) error {
	now := time.Now().UTC()
	spots, riders := make(map[string]int64), make(map[string]int64)
	for _, s := range f.Spots {
		if _, duplicate := spots[s.Key]; duplicate {
			return errors.New("duplicate seed spot")
		}
		result, err := tx.ExecContext(ctx, `INSERT INTO spots
			(name,category,region,description,latitude,longitude,parking,illustration,google_place_id,created_at)
			VALUES (?,?,?,?,?,?,?,?,?,?)`, s.Name, s.Category, s.Region, s.Description, s.Latitude, s.Longitude, s.Parking, s.Illustration, s.PlaceID, now)
		if err != nil {
			return err
		}
		spots[s.Key], err = result.LastInsertId()
		if err != nil {
			return err
		}
	}
	for _, username := range []string{"sample_nao", "sample_miki", "sample_kei"} {
		result, err := tx.ExecContext(ctx, "INSERT INTO users (username, display_name, created_at) VALUES (?,?,?)",
			username, f.Riders[username], now.Add(-4*24*time.Hour))
		if err != nil {
			return err
		}
		riders[username], err = result.LastInsertId()
		if err != nil {
			return err
		}
	}
	for _, p := range f.Posts {
		var spotID *int64
		if p.Spot != "" {
			id, ok := spots[p.Spot]
			if !ok {
				return errors.New("unknown seed post spot")
			}
			spotID = &id
		}
		if _, err := tx.ExecContext(ctx, "INSERT INTO posts (body,user_id,spot_id,created_at) VALUES (?,?,?,?)",
			p.Body, riders[p.Author], spotID, now.Add(-time.Duration(p.Hours)*time.Hour)); err != nil {
			return err
		}
	}
	return nil
}

func (f seedFixtures) seedSearch(ctx context.Context, tx *sql.Tx) error {
	for term, count := range f.SearchTerms {
		if _, err := tx.ExecContext(ctx, "INSERT INTO search_terms (term,count) VALUES (?,?) ON DUPLICATE KEY UPDATE term=term", term, count); err != nil {
			return err
		}
	}
	return nil
}

func (f seedFixtures) seedPlaces(ctx context.Context, tx *sql.Tx) error {
	for _, s := range f.Spots {
		rows, err := tx.QueryContext(ctx, `SELECT id,google_place_id FROM spots
			WHERE BINARY name=? AND BINARY category=? AND BINARY region=? AND BINARY description=?
			AND latitude=? AND longitude=? AND BINARY parking <=> ? AND BINARY illustration=? LIMIT 2 FOR UPDATE`,
			s.Name, s.Category, s.Region, s.Description, s.Latitude, s.Longitude, s.Parking, s.Illustration)
		if err != nil {
			return err
		}
		var count int
		var id int64
		var place *string
		for rows.Next() {
			count++
			if err := rows.Scan(&id, &place); err != nil {
				rows.Close()
				return err
			}
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		if count == 1 && place == nil {
			if _, err := tx.ExecContext(ctx, "UPDATE spots SET google_place_id=? WHERE id=?", s.PlaceID, id); err != nil {
				return err
			}
		}
	}
	return nil
}

func cleanupSessions(ctx context.Context, db *sql.DB, cutoff time.Time) (int64, error) {
	var deleted int64
	for range 20 {
		result, err := db.ExecContext(ctx, "DELETE FROM session_tokens WHERE expires_at<=? ORDER BY expires_at,id LIMIT 500", cutoff)
		if err != nil {
			return deleted, err
		}
		count, err := result.RowsAffected()
		if err != nil {
			return deleted, err
		}
		deleted += count
		if count < 500 {
			break
		}
	}
	return deleted, nil
}
