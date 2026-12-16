-- Applied to production D1 (golf-db) on 2026-12-16. Additive only.
-- Migration 0013: guided setup (presets, hole handicaps, start types, flights)
-- Run with: wrangler d1 execute golf-db --remote --file=migrations/0013_setup_v3.sql
--
-- Additive only. Every new column is nullable or has a default, so existing
-- events, teams and courses keep working exactly as before.
--
--   course_holes.hcp_index  — hole handicap / stroke index (1 = hardest). NULL = not entered.
--   course_holes.par_checked — 1 once an organizer has reviewed the pars.
--   event_holes.hcp_index   — copied from the course when the event is made.
--   events.format_preset    — wizard preset id (e.g. 'charity_scramble'), drives rules text.
--   events.team_size        — players per team the organizer planned (1 = individual).
--   events.use_handicaps    — 1 when the organizer wants net scoring shown.
--   events.start_type       — 'standard' | 'shotgun' | 'tee_times'.
--   teams.flight            — optional flight / division label.
--   teams.tee_time          — optional "HH:MM" tee time (24h) for tee-time starts.

ALTER TABLE course_holes ADD COLUMN hcp_index INTEGER;
ALTER TABLE course_holes ADD COLUMN par_checked INTEGER NOT NULL DEFAULT 0;
ALTER TABLE event_holes ADD COLUMN hcp_index INTEGER;
ALTER TABLE events ADD COLUMN format_preset TEXT;
ALTER TABLE events ADD COLUMN team_size INTEGER;
ALTER TABLE events ADD COLUMN use_handicaps INTEGER NOT NULL DEFAULT 0;
ALTER TABLE events ADD COLUMN start_type TEXT NOT NULL DEFAULT 'standard';
ALTER TABLE teams ADD COLUMN flight TEXT;
ALTER TABLE teams ADD COLUMN tee_time TEXT;
