-- Migration 0012: Booking requests from the public landing page.
-- Run with: wrangler d1 execute golf-db --remote --file=migrations/0012_leads.sql
CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  organization TEXT,
  event_name TEXT,
  event_date TEXT,
  course TEXT,
  teams INTEGER,
  format TEXT,
  package TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'new',
  source TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_leads_created ON leads(created_at);
