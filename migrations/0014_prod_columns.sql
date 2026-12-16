-- Migration 0014: columns production already has but no earlier migration created
-- Run with: wrangler d1 execute golf-db --local --file=migrations/0014_prod_columns.sql
--
-- Production (golf-db) gained these two columns by hand before migration 0013.
-- This file records them so a fresh database matches production.
-- Do NOT run it against production: both columns already exist there and
-- SQLite would stop with "duplicate column name". Nothing in it changes data.
--
--   event_holes.tee                     — tee colour for the hole (red, white or blue); NULL = not set.
--   events.leaderboard_show_side_games  — 1 shows side games on the public leaderboard (default).

ALTER TABLE event_holes ADD COLUMN tee TEXT CHECK(tee IN ('red','white','blue'));
ALTER TABLE events ADD COLUMN leaderboard_show_side_games INTEGER NOT NULL DEFAULT 1;
