-- FL-30: how player and team names show on public pages.
-- 'full' (default) or 'short' (first name + last initial). Free group rounds
-- always show the short form whatever this says. Additive only.
ALTER TABLE events ADD COLUMN name_display TEXT NOT NULL DEFAULT 'full';
