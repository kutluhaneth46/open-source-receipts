-- Raw GitHub answers, reused for 24 hours so a popular receipt costs one fetch a day.
CREATE TABLE github_cache (
  cache_key   TEXT PRIMARY KEY,
  payload     JSONB NOT NULL,
  fetched_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Per visitor limits. Addresses are stored only as salted SHA-256 hashes.
CREATE TABLE rate_events (
  id          BIGSERIAL PRIMARY KEY,
  ip_hash     TEXT NOT NULL,
  action      TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX rate_events_lookup_idx ON rate_events (ip_hash, action, created_at DESC);
