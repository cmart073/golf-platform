-- FL-36: hold the 72-hour Free delete while a group's upgrade request is open.
-- Additive only: one nullable column and one index on leads. Nothing dropped,
-- renamed or deleted. The backfill ties earlier upgrade requests to their
-- group through the notes line FL-15 writes ("Upgrade request for existing
-- group /o/<slug>/season ...") and only touches season_upgrade rows.
-- FL-59: the backfill is a prefix compare, not LIKE (D1 caps LIKE patterns at
-- 50 bytes, so a built pattern with a long slug failed on fresh databases).
-- Prod already has 0031 recorded; never re-run it there (--from 0031).
ALTER TABLE leads ADD COLUMN org_id TEXT;
CREATE INDEX IF NOT EXISTS idx_leads_org_source ON leads(org_id, source, status);
UPDATE leads SET org_id = (
  SELECT o.id FROM organizations o
   WHERE substr(leads.notes, 1, length('Upgrade request for existing group /o/' || o.slug || '/season'))
         = 'Upgrade request for existing group /o/' || o.slug || '/season'
   LIMIT 1
) WHERE source = 'season_upgrade' AND org_id IS NULL;
