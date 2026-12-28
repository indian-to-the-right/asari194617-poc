CREATE TABLE IF NOT EXISTS seed_runs (
    name VARCHAR(64) NOT NULL,
    PRIMARY KEY (name)
);

CREATE TABLE IF NOT EXISTS spots (
    id INTEGER NOT NULL AUTO_INCREMENT,
    name VARCHAR(120) NOT NULL,
    category VARCHAR(20) NOT NULL,
    region VARCHAR(100) NOT NULL,
    description TEXT NOT NULL,
    latitude DOUBLE NOT NULL,
    longitude DOUBLE NOT NULL,
    parking VARCHAR(200),
    illustration VARCHAR(80),
    created_at DATETIME(6) NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT spot_valid_category CHECK (category IN ('viewpoint', 'cafe', 'rest', 'onsen')),
    CONSTRAINT spot_valid_latitude CHECK (latitude >= -90 AND latitude <= 90),
    CONSTRAINT spot_valid_longitude CHECK (longitude >= -180 AND longitude <= 180)
);

CREATE INDEX IF NOT EXISTS ix_spots_category_region ON spots (category, region);

CREATE TABLE IF NOT EXISTS users (
    id INTEGER NOT NULL AUTO_INCREMENT,
    username VARCHAR(32) NOT NULL,
    display_name VARCHAR(50) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    created_at DATETIME(6) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE (username)
);

CREATE TABLE IF NOT EXISTS favorites (
    user_id INTEGER NOT NULL,
    spot_id INTEGER NOT NULL,
    PRIMARY KEY (user_id, spot_id),
    FOREIGN KEY(spot_id) REFERENCES spots (id) ON DELETE CASCADE,
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS ix_favorites_spot_id ON favorites (spot_id);

CREATE TABLE IF NOT EXISTS posts (
    id INTEGER NOT NULL AUTO_INCREMENT,
    body VARCHAR(1000) NOT NULL,
    user_id INTEGER NOT NULL,
    spot_id INTEGER,
    request_key VARCHAR(36),
    created_at DATETIME(6) NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(spot_id) REFERENCES spots (id) ON DELETE SET NULL,
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT uq_posts_user_request_key UNIQUE (user_id, request_key)
);

CREATE INDEX IF NOT EXISTS ix_posts_created_at_id ON posts (created_at, id);

CREATE INDEX IF NOT EXISTS ix_posts_spot_id ON posts (spot_id);

CREATE INDEX IF NOT EXISTS ix_posts_user_id ON posts (user_id);

CREATE TABLE IF NOT EXISTS session_tokens (
    id INTEGER NOT NULL AUTO_INCREMENT,
    token_hash VARCHAR(64) NOT NULL,
    user_id INTEGER NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE,
    UNIQUE (token_hash)
);

CREATE INDEX IF NOT EXISTS ix_session_tokens_expires_at ON session_tokens (expires_at);

CREATE INDEX IF NOT EXISTS ix_session_tokens_user_id ON session_tokens (user_id);

CREATE TABLE IF NOT EXISTS post_likes (
    user_id INTEGER NOT NULL,
    post_id INTEGER NOT NULL,
    PRIMARY KEY (user_id, post_id),
    FOREIGN KEY(post_id) REFERENCES posts (id) ON DELETE CASCADE,
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS ix_post_likes_post_id ON post_likes (post_id);

CREATE TABLE IF NOT EXISTS post_reports (
    user_id INTEGER NOT NULL,
    post_id INTEGER NOT NULL,
    reason VARCHAR(400) NOT NULL,
    created_at DATETIME(6) NOT NULL,
    PRIMARY KEY (user_id, post_id),
    FOREIGN KEY(post_id) REFERENCES posts (id) ON DELETE CASCADE,
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS ix_post_reports_post_id ON post_reports (post_id);
