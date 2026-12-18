-- Migration 0028: page-open counts for the sponsor exposure report (FL-32)
-- Additive only: one new table, nothing existing is changed or removed.
-- Counts only: one row per event, day (UTC) and page, holding a number.
-- No IP address, device id, team or browser details are stored.
-- (0026 is FL-22's events.start_time, 0027 is FL-30's events.name_display.)
-- Run once on prod, before or right after the code ships. Without it the
-- site works: page opens are not counted and the admin card says
-- "not switched on yet".

CREATE TABLE IF NOT EXISTS event_view_counts (
  event_id TEXT NOT NULL,
  day TEXT NOT NULL,
  page TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (event_id, day, page)
);
