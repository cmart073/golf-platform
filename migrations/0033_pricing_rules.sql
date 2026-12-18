-- FL-56 and FL-54: pricing rules and booking form details.
-- Additive only: five new columns with safe defaults. Nothing dropped,
-- renamed, updated or deleted; existing organizations keep their plan and
-- get no end date, existing booking requests read as not founding and not
-- nonprofit.
--   organizations.plan_ends_on   YYYY-MM-DD, when a Course Season ends
--   organizations.plan_founding  1 = founding course rate (2027 season)
--   leads.founding               1 = Course Season booked by March 1, 2027
--   leads.nonprofit              1 = said they're a nonprofit or park district
--   leads.ein                    optional, stored as NN-NNNNNNN
ALTER TABLE organizations ADD COLUMN plan_ends_on TEXT;
ALTER TABLE organizations ADD COLUMN plan_founding INTEGER NOT NULL DEFAULT 0;
ALTER TABLE leads ADD COLUMN founding INTEGER NOT NULL DEFAULT 0;
ALTER TABLE leads ADD COLUMN nonprofit INTEGER NOT NULL DEFAULT 0;
ALTER TABLE leads ADD COLUMN ein TEXT;
