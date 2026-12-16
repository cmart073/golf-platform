-- Migration 0015: automatic scorecards (course data lookup)
-- Applied to production D1 on 2026-12-16.
-- Additive only. New tables and nullable columns; nothing existing changes.
--
--   course_data_cache — answers from the course data services, so each
--                       course is looked up once (free plan: 35 calls a day).
--   app_settings      — small admin settings, e.g. the course data API key.
--   courses.*         — where the card came from, the tee used, rating/slope.
--   course_holes.yardage — hole length for the chosen tee.

CREATE TABLE IF NOT EXISTS course_data_cache (
  key TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

ALTER TABLE courses ADD COLUMN source TEXT;
ALTER TABLE courses ADD COLUMN source_id TEXT;
ALTER TABLE courses ADD COLUMN tee_name TEXT;
ALTER TABLE courses ADD COLUMN course_rating REAL;
ALTER TABLE courses ADD COLUMN slope_rating INTEGER;
ALTER TABLE courses ADD COLUMN lat REAL;
ALTER TABLE courses ADD COLUMN lng REAL;
ALTER TABLE course_holes ADD COLUMN yardage INTEGER;
