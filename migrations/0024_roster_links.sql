-- Migration 0024: roster fill-in links (FL-6)
-- Additive only. One new nullable column on teams; existing rows are
-- unchanged (no team has a link until an organizer makes one).
-- The token opens a page where a team captain types player names. It never
-- opens scoring (teams.access_token is untouched).
-- ALTER ADD COLUMN is not idempotent in SQLite: run once
-- (node scripts/migrate.mjs --remote --from 0024), before the code ships.

ALTER TABLE teams ADD COLUMN roster_token TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_teams_roster_token ON teams(roster_token);
