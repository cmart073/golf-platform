-- Migration 0019: multi-day events
-- Applied to production D1 on 2026-12-16.
-- Additive only. Two new columns on events; existing rows are unchanged.
--
--   parent_event_id — on round 2 and later, the id of round 1. Round 1 keeps NULL.
--   round_number    — 2, 3, ... on later rounds. NULL on round 1 and on
--                     single-day events, which both count as round 1.

ALTER TABLE events ADD COLUMN parent_event_id TEXT;
ALTER TABLE events ADD COLUMN round_number INTEGER;
CREATE INDEX IF NOT EXISTS idx_events_parent ON events(parent_event_id);
