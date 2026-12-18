-- FL-51: more than one league table per course.
-- A league is a season that counts only the rounds picked for it
-- (seasons.picked_only = 1). A round can belong to one league
-- (events.season_id). Additive only: every existing season keeps
-- picked_only = 0 and every existing round keeps season_id NULL, so
-- nothing changes until an organizer makes a league.
ALTER TABLE seasons ADD COLUMN picked_only INTEGER NOT NULL DEFAULT 0;
ALTER TABLE events ADD COLUMN season_id TEXT;
CREATE INDEX IF NOT EXISTS idx_events_season ON events(season_id);
