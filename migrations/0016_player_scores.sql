-- Migration 0016: scores for each player (best ball, shamble)
-- Applied to production D1 on 2026-12-16.
-- Run with: wrangler d1 execute golf-db --remote --file=migrations/0016_player_scores.sql
--
-- Additive only. Existing events keep balls_counted NULL, which means the
-- team posts one score per hole exactly as before.
--
--   events.balls_counted      — how many of the lowest player scores make the
--                               team score on each hole (1 = best ball).
--   player_hole_scores         — one row per player per hole. The team's
--                               hole_scores row is still written, so every
--                               leaderboard and game keeps working.

ALTER TABLE events ADD COLUMN balls_counted INTEGER;

CREATE TABLE IF NOT EXISTS player_hole_scores (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  hole_number INTEGER NOT NULL CHECK(hole_number >= 1 AND hole_number <= 18),
  player_index INTEGER NOT NULL CHECK(player_index >= 0 AND player_index <= 7),
  strokes INTEGER NOT NULL CHECK(strokes >= 1 AND strokes <= 20),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(team_id, hole_number, player_index)
);
CREATE INDEX IF NOT EXISTS idx_player_hole_scores_team ON player_hole_scores(team_id);
