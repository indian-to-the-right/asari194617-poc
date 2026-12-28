package main

import (
	"context"
	"database/sql"
	"errors"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
)

type postSpot struct {
	ID        int64   `json:"id"`
	Name      string  `json:"name"`
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
}

type post struct {
	ID        int64      `json:"id"`
	Body      string     `json:"body"`
	Author    publicUser `json:"author"`
	Spot      *postSpot  `json:"spot"`
	CreatedAt apiTime    `json:"created_at"`
	LikeCount int        `json:"like_count"`
	Liked     bool       `json:"liked"`
}

const postSelect = `SELECT p.id,p.body,u.id,u.username,u.display_name,s.id,s.name,s.latitude,s.longitude,p.created_at,
	(SELECT COUNT(*) FROM post_likes l WHERE l.post_id=p.id),
	EXISTS(SELECT 1 FROM post_likes l WHERE l.post_id=p.id AND l.user_id=?)
	FROM posts p JOIN users u ON u.id=p.user_id LEFT JOIN spots s ON s.id=p.spot_id`

func scanPost(row scanner) (post, error) {
	var p post
	var spotID *int64
	var name *string
	var lat, lon *float64
	err := row.Scan(&p.ID, &p.Body, &p.Author.ID, &p.Author.Username, &p.Author.DisplayName, &spotID, &name, &lat, &lon, &p.CreatedAt.Time, &p.LikeCount, &p.Liked)
	if err == nil && spotID != nil {
		p.Spot = &postSpot{*spotID, *name, *lat, *lon}
	}
	return p, err
}

func (a *application) listPosts(w http.ResponseWriter, r *http.Request) error {
	ctx, q := r.Context(), r.URL.Query()
	u, err := findViewer(ctx, a.db, bearer(r))
	if err != nil {
		return err
	}
	id, err := queryInt(q, "spot_id", 1, math.MaxInt32, 0)
	if err != nil {
		return err
	}
	located, err := queryBool(q, "located")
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
	for _, direction := range []string{"before", "after"} {
		if err := filters.cursor(q, "p", direction, offset); err != nil {
			return err
		}
	}
	if id != 0 {
		filters.add("p.spot_id=?", id)
	}
	if located {
		filters.add("p.spot_id IS NOT NULL")
	}
	args := append([]any{u.ID}, filters.args...)
	rows, err := a.db.QueryContext(ctx, postSelect+filters.where()+" ORDER BY p.created_at DESC,p.id DESC LIMIT ? OFFSET ?", append(args, limit, offset)...)
	if err != nil {
		return err
	}
	defer rows.Close()
	posts := []post{}
	for rows.Next() {
		p, err := scanPost(rows)
		if err != nil {
			return err
		}
		posts = append(posts, p)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	return sendJSON(w, 200, posts)
}

type postCreate struct {
	Body   string `json:"body"`
	SpotID *int64 `json:"spot_id"`
}

func (a *application) replayPost(ctx context.Context, userID int64, key string, payload postCreate) (post, error) {
	prior, err := scanPost(a.db.QueryRowContext(ctx, postSelect+" WHERE p.user_id=? AND p.request_key=?", userID, userID, key))
	if err != nil {
		return prior, err
	}
	sameSpot := prior.Spot == nil && payload.SpotID == nil ||
		prior.Spot != nil && payload.SpotID != nil && prior.Spot.ID == *payload.SpotID
	if prior.Body != payload.Body || !sameSpot {
		return prior, problem(409, "Idempotency key already used for another post")
	}
	return prior, nil
}

func (a *application) createPost(w http.ResponseWriter, r *http.Request) error {
	u, err := a.requireUser(r)
	if err != nil {
		return err
	}
	var payload postCreate
	if err := readJSON(w, r, &payload, false); err != nil {
		return err
	}
	payload.Body = strings.TrimSpace(payload.Body)
	if err := length(payload.Body, 1, 1000, "body", "body"); err != nil {
		return err
	}
	if err := validBodyID(payload.SpotID, "spot_id"); err != nil {
		return err
	}
	ctx := r.Context()
	var key *string
	if raw := r.Header.Get("Idempotency-Key"); raw != "" {
		value, err := uuid.Parse(raw)
		if err != nil {
			return invalid("Idempotency-Key", "header", "uuid_parsing", "Input should be a valid UUID")
		}
		canonical := value.String()
		key = &canonical
		prior, err := a.replayPost(ctx, u.ID, *key, payload)
		if err == nil {
			return sendJSON(w, 201, prior)
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
	}
	tx, err := a.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if payload.SpotID != nil {
		if err := requireSpot(ctx, tx, *payload.SpotID); err != nil {
			return err
		}
	}
	result, err := tx.ExecContext(ctx, "INSERT INTO posts (body,user_id,spot_id,request_key,created_at) VALUES (?,?,?,?,?)",
		payload.Body, u.ID, payload.SpotID, key, time.Now().UTC())
	if err != nil {
		_ = tx.Rollback()
		if key != nil && mysqlCode(err, 1062) {
			prior, err := a.replayPost(ctx, u.ID, *key, payload)
			if err != nil {
				return err
			}
			return sendJSON(w, 201, prior)
		}
		if payload.SpotID != nil && mysqlCode(err, 1452) {
			if missing := requireSpot(ctx, a.db, *payload.SpotID); missing != nil {
				return missing
			}
		}
		return err
	}
	id, err := result.LastInsertId()
	if err != nil {
		return err
	}
	created, err := scanPost(tx.QueryRowContext(ctx, postSelect+" WHERE p.id=?", u.ID, id))
	if err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	return sendJSON(w, 201, created)
}

type postMutation func(context.Context, *sql.Tx, user, int64, int64) (string, error)

func (a *application) mutatePost(w http.ResponseWriter, r *http.Request, mutate postMutation) error {
	id, err := idValue(r.PathValue("post_id"), "post_id", "path", math.MaxInt32)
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
	var author int64
	err = tx.QueryRowContext(ctx, "SELECT user_id FROM posts WHERE id=? FOR UPDATE", id).Scan(&author)
	if errors.Is(err, sql.ErrNoRows) {
		return problem(404, "Post not found")
	}
	if err != nil {
		return err
	}
	event, err := mutate(ctx, tx, u, id, author)
	if err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	if event != "" {
		a.count(event)
	}
	return noContent(w, 204)
}

func (a *application) deletePost(w http.ResponseWriter, r *http.Request) error {
	return a.mutatePost(w, r, func(ctx context.Context, tx *sql.Tx, viewer user, id, author int64) (string, error) {
		if viewer.ID != author {
			return "", problem(403, "Only the author can delete this post")
		}
		_, err := tx.ExecContext(ctx, "DELETE FROM posts WHERE id=?", id)
		return "", err
	})
}

func (a *application) likePost(w http.ResponseWriter, r *http.Request) error {
	return a.mutatePost(w, r, func(ctx context.Context, tx *sql.Tx, viewer user, id, _ int64) (string, error) {
		if r.Method == http.MethodPut {
			_, err := tx.ExecContext(ctx, "INSERT INTO post_likes (user_id,post_id) VALUES (?,?)", viewer.ID, id)
			if mysqlCode(err, 1062) {
				return "", nil
			}
			return "like_added", err
		}
		removed, err := changed(tx.ExecContext(ctx, "DELETE FROM post_likes WHERE user_id=? AND post_id=?", viewer.ID, id))
		if removed {
			return "like_removed", err
		}
		return "", err
	})
}

func (a *application) reportPost(w http.ResponseWriter, r *http.Request) error {
	var payload struct {
		Reason string `json:"reason"`
	}
	if err := readJSON(w, r, &payload, false); err != nil {
		return err
	}
	reason := strings.TrimSpace(payload.Reason)
	if err := length(reason, 1, 300, "reason", "body"); err != nil {
		return err
	}
	return a.mutatePost(w, r, func(ctx context.Context, tx *sql.Tx, viewer user, id, _ int64) (string, error) {
		_, err := tx.ExecContext(ctx, `INSERT INTO post_reports (user_id,post_id,reason,created_at)
			VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE post_id=post_id`, viewer.ID, id, reason, time.Now().UTC())
		return "", err
	})
}
