-- FL-50: playing groups inside one round, each with its own scorer link.
-- A league round of 40 splits into foursomes; each foursome scores on its
-- own phone and sees only its own players, while the leaderboard, games and
-- season table stay one event. Additive only: one new table, one nullable
-- column and two indexes. Nothing dropped, renamed or changed.
CREATE TABLE IF NOT EXISTS play_groups (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  scorer_token TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_play_groups_event ON play_groups(event_id);
ALTER TABLE teams ADD COLUMN play_group_id TEXT;
CREATE INDEX IF NOT EXISTS idx_teams_play_group ON teams(play_group_id);
