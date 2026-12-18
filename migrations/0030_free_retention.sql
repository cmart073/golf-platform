-- FL-19: Free rounds keep their data 72 hours (functions/_free_retention.js).
-- Additive only: one tombstone table and two indexes. No drop, rename or
-- column change.
--
-- removed_rounds keeps, for 90 days, just enough for an old link to say
-- "this Free round was cleared": the group and round slugs, a SHA-256 hash
-- of the scorer link and the time. No names, no scores.
CREATE TABLE IF NOT EXISTS removed_rounds (
  org_slug TEXT NOT NULL,
  event_slug TEXT NOT NULL,
  scorer_hash TEXT,
  removed_at TEXT NOT NULL,
  PRIMARY KEY (org_slug, event_slug)
);
CREATE INDEX IF NOT EXISTS idx_removed_rounds_scorer ON removed_rounds(scorer_hash);
CREATE INDEX IF NOT EXISTS idx_org_group_plan ON organizations(group_plan);
CREATE INDEX IF NOT EXISTS idx_events_org_created ON events(org_id, created_at);
