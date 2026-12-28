CREATE TABLE IF NOT EXISTS daily_metrics (
    day DATE NOT NULL,
    metric VARCHAR(32) NOT NULL,
    total BIGINT NOT NULL,
    PRIMARY KEY (day, metric)
);
