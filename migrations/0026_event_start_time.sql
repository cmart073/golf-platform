-- Migration 0026: optional start time for an event (FL-22 day-of card)
-- Additive only. One new nullable column on events ("HH:MM", 24h, local
-- course time). Existing rows are unchanged (no start time).
-- ALTER ADD COLUMN is not idempotent in SQLite: run once
-- (node scripts/migrate.mjs --remote, or this ALTER via the D1 tool),
-- before or right after the code ships. Without it the site works; the
-- day-of card shows "First tee" and saving a time says "not switched on yet".

ALTER TABLE events ADD COLUMN start_time TEXT;
