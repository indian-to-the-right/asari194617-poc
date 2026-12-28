ALTER TABLE users ADD COLUMN IF NOT EXISTS email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

ALTER TABLE users ADD COLUMN IF NOT EXISTS passkey_user_handle VARCHAR(64);

ALTER TABLE users MODIFY password_hash VARCHAR(255) NULL;

ALTER TABLE users ADD UNIQUE INDEX IF NOT EXISTS uq_users_email (email);

ALTER TABLE users ADD UNIQUE INDEX IF NOT EXISTS uq_users_passkey_user_handle (passkey_user_handle);

ALTER TABLE spots ADD COLUMN IF NOT EXISTS google_place_id VARCHAR(255);

CREATE TABLE IF NOT EXISTS auth_links (
    id INTEGER NOT NULL AUTO_INCREMENT,
    token_digest VARCHAR(64) NOT NULL,
    email VARCHAR(254) NOT NULL,
    purpose VARCHAR(32) NOT NULL,
    user_id INTEGER,
    expires_at DATETIME(6) NOT NULL,
    consumed_at DATETIME(6),
    PRIMARY KEY (id),
    UNIQUE (token_digest),
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS ix_auth_links_expires_at ON auth_links (expires_at);

CREATE INDEX IF NOT EXISTS ix_auth_links_user_id ON auth_links (user_id);

CREATE TABLE IF NOT EXISTS auth_rate_limits (
    `key` VARCHAR(64) NOT NULL,
    window_started_at DATETIME(6) NOT NULL,
    attempts INTEGER NOT NULL,
    PRIMARY KEY (`key`)
);

CREATE INDEX IF NOT EXISTS ix_auth_rate_limits_window_started_at ON auth_rate_limits (window_started_at);

CREATE TABLE IF NOT EXISTS passkey_challenges (
    id INTEGER NOT NULL AUTO_INCREMENT,
    challenge_digest VARCHAR(64) NOT NULL,
    purpose VARCHAR(32) NOT NULL,
    user_id INTEGER,
    expires_at DATETIME(6) NOT NULL,
    consumed_at DATETIME(6),
    PRIMARY KEY (id),
    UNIQUE (challenge_digest),
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS ix_passkey_challenges_expires_at ON passkey_challenges (expires_at);

CREATE INDEX IF NOT EXISTS ix_passkey_challenges_user_id ON passkey_challenges (user_id);

CREATE TABLE IF NOT EXISTS passkey_credentials (
    id INTEGER NOT NULL AUTO_INCREMENT,
    user_id INTEGER NOT NULL,
    credential_id_hash VARCHAR(64) NOT NULL,
    credential_id BLOB(1024) NOT NULL,
    public_key BLOB(2048) NOT NULL,
    sign_count BIGINT NOT NULL,
    name VARCHAR(80),
    transports JSON,
    created_at DATETIME(6) NOT NULL,
    last_used_at DATETIME(6),
    PRIMARY KEY (id),
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE,
    UNIQUE (credential_id_hash)
);

CREATE INDEX IF NOT EXISTS ix_passkey_credentials_user_id ON passkey_credentials (user_id);

CREATE TABLE IF NOT EXISTS search_terms (
    id INTEGER NOT NULL AUTO_INCREMENT,
    term VARCHAR(120) NOT NULL,
    count INTEGER NOT NULL,
    PRIMARY KEY (id),
    UNIQUE (term)
);

CREATE TABLE IF NOT EXISTS photo_usage (
    month VARCHAR(7) NOT NULL,
    requests INTEGER NOT NULL,
    PRIMARY KEY (month)
);

UPDATE users SET display_name='ナオ', password_hash=NULL WHERE (EXISTS (SELECT seed_runs.name
FROM seed_runs
WHERE seed_runs.name = 'niigata-beta-v1')) AND users.username = 'sample_nao' AND CAST(users.display_name AS BINARY) = CAST('ナオ（サンプル）' AS BINARY);

UPDATE users SET display_name='ミキ', password_hash=NULL WHERE (EXISTS (SELECT seed_runs.name
FROM seed_runs
WHERE seed_runs.name = 'niigata-beta-v1')) AND users.username = 'sample_miki' AND CAST(users.display_name AS BINARY) = CAST('ミキ（サンプル）' AS BINARY);

UPDATE users SET display_name='ケイ', password_hash=NULL WHERE (EXISTS (SELECT seed_runs.name
FROM seed_runs
WHERE seed_runs.name = 'niigata-beta-v1')) AND users.username = 'sample_kei' AND CAST(users.display_name AS BINARY) = CAST('ケイ（サンプル）' AS BINARY);
