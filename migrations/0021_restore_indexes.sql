-- Migration 0021: put back the indexes from 0001 that production lost
-- Run with: wrangler d1 execute golf-db --remote --file=migrations/0021_restore_indexes.sql
--
-- Production was missing six indexes that 0001_schema.sql creates (they went
-- away when some tables were rebuilt). Indexes only speed up lookups; they do
-- not change any row. Every line uses IF NOT EXISTS, so it is safe to run again.
-- Applied to production D1 (golf-db) on 2026-12-16.

CREATE INDEX IF NOT EXISTS idx_courses_org ON courses(org_id);
CREATE INDEX IF NOT EXISTS idx_events_org ON events(org_id);
CREATE INDEX IF NOT EXISTS idx_teams_event ON teams(event_id);
CREATE INDEX IF NOT EXISTS idx_teams_token ON teams(access_token);
CREATE INDEX IF NOT EXISTS idx_hole_scores_team ON hole_scores(team_id);
CREATE INDEX IF NOT EXISTS idx_event_holes_event ON event_holes(event_id);
