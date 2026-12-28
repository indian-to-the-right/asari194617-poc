package main

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"net/http"
	"time"
)

type metricEvent struct {
	day  time.Time
	name string
}

var jst = time.FixedZone("JST", 9*60*60)

func (a *application) reportDirection(w http.ResponseWriter, r *http.Request) error {
	var payload struct {
		Event string `json:"event"`
	}
	if err := readJSON(w, r, &payload, true); err != nil {
		return err
	}
	switch payload.Event {
	case "detail_view", "directions_first", "directions_repeat", "directions_success", "directions_failure":
		a.count(payload.Event)
		return noContent(w, 204)
	default:
		return invalid("event", "body", "literal_error", "Unknown directions metric")
	}
}

func (a *application) count(name string) {
	event := metricEvent{day: time.Now().In(jst), name: name}
	select {
	case a.metrics <- event:
	default:
		// Prefer serving riders if the best-effort metrics writer is saturated.
	}
}

func (a *application) writeMetrics() {
	for event := range a.metrics {
		if err := a.storeMetric(event); err != nil {
			log.Printf("daily metric unavailable: %s", event.name)
		}
	}
}

func (a *application) storeMetric(event metricEvent) error {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	tx, err := a.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	day := event.day.Format(time.DateOnly)
	cutoff := event.day.AddDate(0, 0, -90).Format(time.DateOnly)
	if _, err := tx.ExecContext(ctx, "INSERT INTO daily_metrics (day,metric,total) VALUES (?,?,1) ON DUPLICATE KEY UPDATE total=total+1", day, event.name); err != nil {
		return err
	}
	var stale int
	err = tx.QueryRowContext(ctx, "SELECT 1 FROM daily_metrics WHERE day<=? LIMIT 1", cutoff).Scan(&stale)
	if err == nil {
		if _, err := tx.ExecContext(ctx, "DELETE FROM daily_metrics WHERE day<=?", cutoff); err != nil {
			return err
		}
	} else if !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	return tx.Commit()
}
