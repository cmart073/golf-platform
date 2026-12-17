// Organizer announcements (FL-7): one short plain-text note per event,
// shown as a banner on scoring screens, the leaderboard and TV mode.

export const ANNOUNCEMENT_MAX = 200;

// Returns { value } with the cleaned text (null = clear), or { error }.
// Plain text only: control characters go, runs of blank lines shrink to one
// line break, and the result is capped at ANNOUNCEMENT_MAX characters.
export function cleanAnnouncement(v) {
  if (v === null || v === undefined) return { value: null };
  if (typeof v !== 'string') return { error: 'text must be a string' };
  let s = v.replace(/\r\n?/g, '\n');
  // eslint-disable-next-line no-control-regex
  s = s.replace(/[\u0000-\u0009\u000B-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '');
  s = s.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).join('\n');
  s = s.replace(/\n{2,}/g, '\n').trim();
  if (!s) return { value: null };
  if (s.length > ANNOUNCEMENT_MAX) s = s.slice(0, ANNOUNCEMENT_MAX).trim();
  return { value: s };
}

// The public shape: only the text and when it was posted.
export function publicAnnouncement(event) {
  if (!event || typeof event.announcement !== 'string' || !event.announcement) return null;
  return { text: event.announcement, updated_at: event.announcement_updated_at || null };
}
