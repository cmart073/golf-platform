-- Migration 0025: organizer announcements (FL-7)
-- Additive only. Two new nullable columns on events; existing rows are
-- unchanged (no announcement until an organizer posts one).
-- ALTER ADD COLUMN is not idempotent in SQLite: run once
-- (node scripts/migrate.mjs --remote --from 0025), before or right after
-- the code ships. Without it the site works; posting a note says
-- "not switched on yet" and no banner shows.

ALTER TABLE events ADD COLUMN announcement TEXT;
ALTER TABLE events ADD COLUMN announcement_updated_at TEXT;
