// Sponsor input checks (FL-1 hole sponsors). Kept free of D1 so they can be
// unit-tested in plain Node.

const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g;
export const SPONSOR_NAME_MAX = 60;

// Display name: plain text, trimmed, control characters removed, at most
// 60 characters. Returns null for empty, or { error } when too long.
export function cleanSponsorName(value) {
  if (value == null) return null;
  if (typeof value !== 'string') return { error: 'Sponsor name must be text' };
  const s = value.replace(CONTROL, '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (s.length > SPONSOR_NAME_MAX) return { error: `Sponsor name can be up to ${SPONSOR_NAME_MAX} characters` };
  return s;
}

// Hole: null/'' = whole event; otherwise a whole number 1..holeCount.
// Returns { value } or { error }.
export function cleanHoleNumber(value, holeCount) {
  if (value == null || value === '' || value === 'event') return { value: null };
  const n = typeof value === 'number' ? value : (/^\s*\d+\s*$/.test(String(value)) ? parseInt(value, 10) : NaN);
  const max = Number(holeCount) > 0 ? Number(holeCount) : 18;
  if (!Number.isInteger(n) || n < 1 || n > max) return { error: `Pick a hole from 1 to ${max}, or the whole event` };
  return { value: n };
}

// Map of hole -> { name, logo_url, link_url } from sponsor rows. Only rows
// tied to a hole; the first by display order wins if a hole has two.
export function holeSponsorMap(rows) {
  const out = {};
  for (const r of rows || []) {
    if (!r || !Number.isInteger(r.hole_number)) continue;
    if (out[r.hole_number]) continue;
    out[r.hole_number] = { name: r.name || null, logo_url: r.logo_url, link_url: r.link_url || null };
  }
  return out;
}
