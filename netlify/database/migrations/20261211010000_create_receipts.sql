-- One printed receipt per GitHub account. The serial number is assigned the
-- first time a receipt is printed and never changes after that.
CREATE TABLE receipts (
  serial        BIGSERIAL PRIMARY KEY,
  login_key     TEXT NOT NULL UNIQUE,
  login         TEXT NOT NULL,
  name          TEXT,
  avatar_url    TEXT,
  year          INTEGER NOT NULL DEFAULT 2026,
  total_prs     INTEGER NOT NULL DEFAULT 0,
  maintainers   INTEGER NOT NULL DEFAULT 0,
  repos         INTEGER NOT NULL DEFAULT 0,
  owners        INTEGER NOT NULL DEFAULT 0,
  skipped_own   INTEGER NOT NULL DEFAULT 0,
  skipped_self  INTEGER NOT NULL DEFAULT 0,
  truncated     BOOLEAN NOT NULL DEFAULT FALSE,
  first_merged  TIMESTAMPTZ,
  last_merged   TIMESTAMPTZ,
  pr_hash       TEXT,
  story         JSONB,
  story_hash    TEXT,
  story_model   TEXT,
  story_at      TIMESTAMPTZ,
  views         INTEGER NOT NULL DEFAULT 0,
  printed_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX receipts_total_prs_idx ON receipts (total_prs);
CREATE INDEX receipts_updated_at_idx ON receipts (updated_at DESC);

-- Every line on a receipt: one merged pull request and the maintainer who merged it.
CREATE TABLE receipt_lines (
  serial      BIGINT NOT NULL REFERENCES receipts(serial) ON DELETE CASCADE,
  repo        TEXT NOT NULL,
  number      INTEGER NOT NULL,
  title       TEXT NOT NULL,
  url         TEXT NOT NULL,
  merged_at   TIMESTAMPTZ NOT NULL,
  merged_by   TEXT NOT NULL,
  merged_by_bot BOOLEAN NOT NULL DEFAULT FALSE,
  additions   INTEGER NOT NULL DEFAULT 0,
  deletions   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (serial, repo, number)
);

CREATE INDEX receipt_lines_merged_by_idx ON receipt_lines (merged_by);
CREATE INDEX receipt_lines_merged_at_idx ON receipt_lines (serial, merged_at);
