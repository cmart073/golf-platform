-- FL-84: when two phones change the same box on a scorecard, the score
-- typed last wins (Chris, Dec 26, 2026), even if the older one arrives later.
-- This table keeps, for each box on a card, the time its current score was
-- typed. Additive only: one new table. No existing table or row is changed,
-- and a box with no row here takes the next score that arrives, as before.
--   cell      which box: see functions/_cells.js
--   typed_at  when it was typed, in the server's time (ms since 1970)
--   claim     id of the save that set it (used inside that save only)
CREATE TABLE IF NOT EXISTS score_stamps (
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  cell TEXT NOT NULL,
  typed_at INTEGER NOT NULL,
  claim TEXT NOT NULL,
  PRIMARY KEY (event_id, cell)
);
