-- Migration 0018: organizer logins
-- Applied to production D1 on 2026-12-16.
-- Additive only. New tables; nothing existing changes.
--
--   admin_users  — who runs the whole site (role 'owner'). The first person
--                  to open the admin after this ships is saved as the owner,
--                  so the site keeps working as before for Chris.
--   org_members  — which email may manage which organization. An organizer
--                  sees only the organizations listed for their email.

CREATE TABLE IF NOT EXISTS admin_users (
  email TEXT PRIMARY KEY,
  role TEXT NOT NULL DEFAULT 'owner',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS org_members (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'organizer',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(org_id, email)
);
CREATE INDEX IF NOT EXISTS idx_org_members_email ON org_members(email);
