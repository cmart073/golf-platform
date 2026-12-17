-- Migration 0022: hole sponsors (FL-1)
-- Additive only. Two new nullable columns on sponsors; existing rows are
-- unchanged and stay event-wide (hole_number NULL).
-- ALTER ADD COLUMN is not idempotent in SQLite: run once
-- (node scripts/migrate.mjs --remote --from 0022), before the code ships.
--
--   hole_number — the hole this sponsor is tied to; NULL = whole event.
--   name        — optional display name ("Acme Hardware").

ALTER TABLE sponsors ADD COLUMN hole_number INTEGER;
ALTER TABLE sponsors ADD COLUMN name TEXT;
CREATE INDEX IF NOT EXISTS idx_sponsors_event_hole ON sponsors(event_id, hole_number);
