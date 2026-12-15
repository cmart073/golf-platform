-- Migration 0012: demo / booking requests from the marketing site.
-- Run with: wrangler d1 execute golf-db --remote --file=migrations/0012_inquiries.sql
CREATE TABLE IF NOT EXISTS inquiries (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  organization TEXT,
  event_date TEXT,
  expected_players INTEGER,
  message TEXT,
  status TEXT NOT NULL DEFAULT 'new',      -- new | contacted | booked | closed
  source_ip_hash TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inquiries_created ON inquiries(created_at);
CREATE INDEX IF NOT EXISTS idx_inquiries_ip ON inquiries(source_ip_hash, created_at);
