// Organizer announcements (FL-7).
// Run: node tests/announcement.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanAnnouncement, publicAnnouncement, ANNOUNCEMENT_MAX } from '../functions/_announcement.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };

t('trims and keeps a normal note', () => {
  assert.deepEqual(cleanAnnouncement('  Lunch at the turn  '), { value: 'Lunch at the turn' });
});

t('empty, blank and null clear the note', () => {
  assert.deepEqual(cleanAnnouncement(''), { value: null });
  assert.deepEqual(cleanAnnouncement('   \n  '), { value: null });
  assert.deepEqual(cleanAnnouncement(null), { value: null });
  assert.deepEqual(cleanAnnouncement(undefined), { value: null });
});

t('non-strings are refused', () => {
  assert.ok(cleanAnnouncement(42).error);
  assert.ok(cleanAnnouncement({ text: 'x' }).error);
  assert.ok(cleanAnnouncement(['x']).error);
});

t('caps at 200 characters', () => {
  const r = cleanAnnouncement('a'.repeat(500));
  assert.equal(ANNOUNCEMENT_MAX, 200);
  assert.equal(r.value.length, 200);
});

t('strips control and direction-override characters', () => {
  assert.equal(cleanAnnouncement('Shot\u0000gun\u202E 1:15\u0007').value, 'Shotgun 1:15');
});

t('keeps at most one line break in a row, collapses spaces', () => {
  assert.equal(cleanAnnouncement('Lunch\n\n\n\nat   the turn\r\n\r\nthanks').value, 'Lunch\nat the turn\nthanks');
});

t('markup is kept as plain text (React escapes it)', () => {
  assert.equal(cleanAnnouncement('<script>x</script>').value, '<script>x</script>');
});

t('public shape carries only text and time', () => {
  assert.equal(publicAnnouncement({}), null);
  assert.equal(publicAnnouncement({ announcement: '' }), null);
  assert.equal(publicAnnouncement(null), null);
  assert.deepEqual(publicAnnouncement({ announcement: 'Hi', announcement_updated_at: '2026-12-17T20:00:00Z', id: 'ev_1' }),
    { text: 'Hi', updated_at: '2026-12-17T20:00:00Z' });
});

t('banner never renders HTML or links', () => {
  const src = readFileSync(new URL('../src/components/AnnouncementBanner.jsx', import.meta.url), 'utf8');
  assert.ok(!src.includes('dangerouslySetInnerHTML'));
  assert.ok(!/<a\s/.test(src));
});

t('leaderboard and scorecard context send the announcement', () => {
  const lb = readFileSync(new URL('../functions/api/public/org/[orgSlug]/event/[eventSlug]/leaderboard.js', import.meta.url), 'utf8');
  assert.equal((lb.match(/announcement: publicAnnouncement\(event\)/g) || []).length, 3);
  const ctx = readFileSync(new URL('../functions/api/score/[accessToken]/context.js', import.meta.url), 'utf8');
  assert.ok(ctx.includes('announcement: publicAnnouncement(event)'));
});

t('migration is additive only', () => {
  const sql = readFileSync(new URL('../migrations/0025_announcements.sql', import.meta.url), 'utf8')
    .split('\n').filter((l) => !l.startsWith('--')).join('\n');
  assert.ok(!/\b(DROP|DELETE|UPDATE|RENAME)\b/i.test(sql));
  assert.equal((sql.match(/ALTER TABLE events ADD COLUMN/g) || []).length, 2);
});
