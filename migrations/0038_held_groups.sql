-- FL-70: a Foursome or Crew booking can start playing on the spot, held
-- for 14 days while Chris approves and invoices it. Additive only: three
-- new columns, no data changed or removed.
--   organizations.plan_pending    the plan the group asked for (set while held)
--   organizations.plan_hold_until end of the hold; after it with no approval,
--                                 the group locks (read-only, nothing deleted)
--   leads.start_token_hash        hash of the one-time link that starts the group
ALTER TABLE organizations ADD COLUMN plan_pending TEXT;
ALTER TABLE organizations ADD COLUMN plan_hold_until TEXT;
ALTER TABLE leads ADD COLUMN start_token_hash TEXT;
