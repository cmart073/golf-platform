-- FL-42: onboarding checklist on a booking request.
-- Additive only: one nullable column on leads holding a small JSON object of
-- fixed step keys -> { done, at }. Nothing dropped, renamed or deleted.
-- (0032 is left for FL-38's monitor table.)
ALTER TABLE leads ADD COLUMN onboarding_json TEXT;
