-- FL-38: state of the fairways-ops site monitor, one row per check
-- (home, board, admin, sweep, mail). Additive: a new table, nothing else
-- changes. No personal data: status, counts, times and a short reason.
CREATE TABLE IF NOT EXISTS monitor_state (
  check_id     TEXT PRIMARY KEY,
  status       TEXT NOT NULL,
  fails        INTEGER NOT NULL DEFAULT 0,
  last_ok_at   TEXT,
  last_fail_at TEXT,
  last_detail  TEXT,
  updated_at   TEXT NOT NULL
);
