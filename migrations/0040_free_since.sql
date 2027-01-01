-- FL-115: when a paid group is set to Free, its rounds from before get 30 days
-- instead of Free's 72 hours (functions/_free_retention.js). Additive only: one
-- new column, no data changed or removed.
--   organizations.free_since  when the group moved from a paid plan to Free.
--                             Empty for a group that started on Free, and
--                             emptied again when it goes back to a paid plan.
ALTER TABLE organizations ADD COLUMN free_since TEXT;
