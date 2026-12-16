-- Migration 0017: season standings for groups (any format counts).
-- Run with: wrangler d1 execute golf-db --remote --file=migrations/0017_seasons.sql
-- Applied to production D1 on 2026-12-16.
--
-- Additive only. New table + nullable/defaulted columns, so every existing
-- organization and event keeps working exactly as before (tracking is off
-- until an organizer turns it on).
--
--   organizations.season_tracking   — 1 = this org keeps season standings.
--   organizations.group_plan        — 'free' | 'foursome' | 'crew' | 'league'
--                                      (group plan; sets player limit + extras).
--   organizations.player_aliases_json — {"chris m": "Chris Martin"} name merges,
--                                      so one golfer keeps one history.
--   events.season_counts            — 0 = leave this round out of standings.
--   events.season_weight            — points multiplier (2 = double-points major).
--   events.standings_game           — which game decides finishing order;
--                                      NULL = pick automatically.
--   seasons                         — named date ranges with their points rules.

ALTER TABLE organizations ADD COLUMN season_tracking INTEGER NOT NULL DEFAULT 0;
ALTER TABLE organizations ADD COLUMN player_aliases_json TEXT;
ALTER TABLE organizations ADD COLUMN group_plan TEXT NOT NULL DEFAULT 'free';
ALTER TABLE events ADD COLUMN season_counts INTEGER NOT NULL DEFAULT 1;
ALTER TABLE events ADD COLUMN season_weight REAL NOT NULL DEFAULT 1;
ALTER TABLE events ADD COLUMN standings_game TEXT;

CREATE TABLE IF NOT EXISTS seasons (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  starts_on TEXT,                                   -- YYYY-MM-DD, inclusive; NULL = no start
  ends_on TEXT,                                     -- YYYY-MM-DD, inclusive; NULL = no end
  points_mode TEXT NOT NULL DEFAULT 'beat_field',   -- 'beat_field' | 'place_table'
  points_table_json TEXT NOT NULL DEFAULT '[5,3,2,1]',
  show_up_points REAL NOT NULL DEFAULT 0,
  best_rounds INTEGER NOT NULL DEFAULT 0,           -- 0 = every round counts
  is_public INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_seasons_org ON seasons(org_id);
