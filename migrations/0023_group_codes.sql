-- Migration 0023: Free group codes (FL-14)
-- Additive only. One new nullable column on organizations; existing rows
-- are unchanged (no code until the group asks for one on its scorecard).
-- Only a SHA-256 hash of the code is kept, never the code itself.
-- ALTER ADD COLUMN is not idempotent in SQLite: run once
-- (node scripts/migrate.mjs --remote --from 0023), before or right after
-- the code ships. Without it the site works and simply shows no codes.

ALTER TABLE organizations ADD COLUMN access_code_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_org_access_code ON organizations(access_code_hash);
