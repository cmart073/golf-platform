-- FL-34: which outing's "Live scoring by Fairways Live" link sent a booking
-- request. Additive only: two nullable columns on leads, nothing changed or
-- removed. Stores the referring organization's public slug and where the link
-- was (lb, recap, embed). No visitor IP, device id or cookie.
ALTER TABLE leads ADD COLUMN ref_org TEXT;
ALTER TABLE leads ADD COLUMN ref_via TEXT;
