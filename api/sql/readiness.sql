SELECT 1 FROM (SELECT `id`, `username`, `display_name`, `email`, `passkey_user_handle`, `password_hash`, `created_at` FROM `users` LIMIT 0) AS probe
UNION ALL
SELECT 1 FROM (SELECT `id`, `token_hash`, `user_id`, `expires_at` FROM `session_tokens` LIMIT 0) AS probe
UNION ALL
SELECT 1 FROM (SELECT `id`, `token_digest`, `email`, `purpose`, `user_id`, `expires_at`, `consumed_at` FROM `auth_links` LIMIT 0) AS probe
UNION ALL
SELECT 1 FROM (SELECT `key`, `window_started_at`, `attempts` FROM `auth_rate_limits` LIMIT 0) AS probe
UNION ALL
SELECT 1 FROM (SELECT `id`, `user_id`, `credential_id_hash`, `credential_id`, `public_key`, `sign_count`, `name`, `transports`, `created_at`, `last_used_at` FROM `passkey_credentials` LIMIT 0) AS probe
UNION ALL
SELECT 1 FROM (SELECT `id`, `challenge_digest`, `purpose`, `user_id`, `expires_at`, `consumed_at` FROM `passkey_challenges` LIMIT 0) AS probe
UNION ALL
SELECT 1 FROM (SELECT `day`, `metric`, `total` FROM `daily_metrics` LIMIT 0) AS probe
UNION ALL
SELECT 1 FROM (SELECT `id`, `term`, `count` FROM `search_terms` LIMIT 0) AS probe
UNION ALL
SELECT 1 FROM (SELECT `month`, `requests` FROM `photo_usage` LIMIT 0) AS probe
UNION ALL
SELECT 1 FROM (SELECT `id`, `name`, `category`, `region`, `description`, `latitude`, `longitude`, `parking`, `illustration`, `google_place_id`, `created_at` FROM `spots` LIMIT 0) AS probe
UNION ALL
SELECT 1 FROM (SELECT `id`, `body`, `user_id`, `spot_id`, `request_key`, `created_at` FROM `posts` LIMIT 0) AS probe
UNION ALL
SELECT 1 FROM (SELECT `user_id`, `spot_id` FROM `favorites` LIMIT 0) AS probe
UNION ALL
SELECT 1 FROM (SELECT `user_id`, `post_id` FROM `post_likes` LIMIT 0) AS probe
UNION ALL
SELECT 1 FROM (SELECT `user_id`, `post_id`, `reason`, `created_at` FROM `post_reports` LIMIT 0) AS probe
UNION ALL
SELECT 1 FROM (SELECT `name` FROM `seed_runs` LIMIT 0) AS probe
