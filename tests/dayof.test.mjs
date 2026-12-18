// "Before you tee off" day-of card helpers (FL-22).
// Run: node tests/dayof.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanTime, cleanDate, timeLabel, dateLabel, startInfo, dayOf, icsEscape, icsFor } from '../functions/_dayof.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };

t('times: HH:MM only, padded, null for empty, undefined for junk', () => {
  assert.equal(cleanTime('08:10'), '08:10');
  assert.equal(cleanTime('8:10'), '08:10');
  assert.equal(cleanTime(''), null);
  assert.equal(cleanTime(null), null);
  assert.equal(cleanTime('24:00'), undefined);
  assert.equal(cleanTime('9am'), undefined);
  assert.equal(cleanTime("08:10'; DROP TABLE events"), undefined);
  assert.equal(timeLabel('08:10'), '8:10 AM');
  assert.equal(timeLabel('00:05'), '12:05 AM');
  assert.equal(timeLabel('13:30'), '1:30 PM');
  assert.equal(timeLabel('12:00'), '12:00 PM');
});

t('dates: real calendar days only', () => {
  assert.equal(cleanDate('2026-12-20'), '2026-12-20');
  assert.equal(cleanDate('2026-02-30'), null);
  assert.equal(cleanDate('12/20/2026'), null);
  assert.equal(dateLabel('2026-12-19'), 'Sat Dec 19');
});

t('start labels: standard, tee times with and without a team time, shotgun', () => {
  assert.equal(startInfo({ start_type: 'standard' }).label, 'First tee');
  assert.equal(startInfo({ start_type: 'standard', start_time: '09:00' }).label, 'Tee time 9:00 AM');
  assert.equal(startInfo({ start_type: 'tee_times' }, { tee_time: '08:10' }).label, 'Tee time 8:10 AM');
  assert.equal(startInfo({ start_type: 'tee_times', start_time: '07:30' }, { tee_time: null }).label, 'Tee time 7:30 AM');
  assert.equal(startInfo({ start_type: 'shotgun' }, { starting_hole: 7 }).label, 'Shotgun start, hole 7');
  assert.equal(startInfo({ shotgun_start: 1, start_time: '13:00' }, { starting_hole: 3 }).label, 'Shotgun start, hole 3 at 1:00 PM');
  assert.equal(startInfo({ start_type: 'tee_times' }, { tee_time: 'junk' }).label, 'First tee');
});

t('dayOf: people trimmed, holes 9 or 18, only the listed fields', () => {
  const d = dayOf({ date: '2026-12-20', holes: 9, start_time: '09:00', start_type: 'standard', scorer_token: 'secret' },
    { course: 'Weaver Ridge', people: [' Al ', '', null, 'Bo'] });
  assert.deepEqual(d.people, ['Al', 'Bo']);
  assert.equal(d.holes, 9);
  assert.equal(d.course, 'Weaver Ridge');
  assert.equal(d.time_label, '9:00 AM');
  assert.equal(d.date_label, 'Sun Dec 20');
  assert.deepEqual(Object.keys(d).sort(), ['course', 'date', 'date_label', 'event_time', 'holes', 'people', 'start_label', 'time', 'time_label']);
  assert.ok(!JSON.stringify(d).includes('secret'));
});

t('ics escaping: commas, semicolons, backslashes, newlines', () => {
  assert.equal(icsEscape('a,b;c\\d\ne\r\nf'), 'a\\,b\\;c\\\\d\\ne\\nf');
});

t('ics: CRLF lines, 18 holes = 4h30, 9 holes = 2h30, floating time', () => {
  const now = new Date('2026-12-18T06:00:00Z');
  const ics = icsFor({ name: 'Charity Open', course: 'Weaver Ridge', date: '2026-12-20', time: '08:10', holes: 18, url: 'https://fairwayslive.com/score/abc' }, now);
  assert.ok(ics.endsWith('\r\n'));
  assert.ok(!/[^\r]\n/.test(ics), 'bare LF line ending');
  assert.ok(ics.includes('\r\nDTSTART:20261220T081000\r\n'));
  assert.ok(ics.includes('\r\nDTEND:20261220T124000\r\n'));
  assert.ok(ics.includes('\r\nDTSTAMP:20261218T060000Z\r\n'));
  assert.ok(/\r\nUID:[0-9a-f]{24}@fairwayslive\.com\r\n/.test(ics));
  const nine = icsFor({ name: 'x', date: '2026-12-20', time: '23:00', holes: 9 }, now);
  assert.ok(nine.includes('DTEND:20261221T013000'), 'crosses midnight');
});

t('ics: all-day when no time; null without a date', () => {
  const ics = icsFor({ name: 'x', date: '2026-12-31' });
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20261231'));
  assert.ok(ics.includes('DTEND;VALUE=DATE:20270101'));
  assert.equal(icsFor({ name: 'x', date: null }), null);
  assert.equal(icsFor({ name: 'x', date: 'soon' }), null);
});

t('ics: a team name cannot add calendar fields', () => {
  const ics = icsFor({ name: 'Evil\r\nATTENDEE:mailto:x@example.com\nDTSTART:19990101T000000', date: '2026-12-20', time: '08:00' });
  const lines = ics.split('\r\n');
  assert.ok(!lines.some((l) => l.startsWith('ATTENDEE')));
  assert.equal(lines.filter((l) => l.startsWith('DTSTART')).length, 1);
});

t('ics: long lines folded under 75 characters', () => {
  const ics = icsFor({ name: 'N'.repeat(190), date: '2026-12-20', time: '08:00' });
  for (const l of ics.split('\r\n')) assert.ok(l.length <= 75, `line ${l.length}`);
});

t('pages wire the card in; migration is additive only', () => {
  const se = readFileSync(new URL('../src/pages/ScoreEntry.jsx', import.meta.url), 'utf8');
  const ms = readFileSync(new URL('../src/pages/MatchScorer.jsx', import.meta.url), 'utf8');
  assert.ok(se.includes('<DayOfCard') && /status === 'draft' && ctx\.day_of/.test(se));
  assert.ok(ms.includes('<DayOfCard') && ms.includes('<TeeTimeEditor') && ms.includes("'set_time'"));
  const sql = readFileSync(new URL('../migrations/0026_event_start_time.sql', import.meta.url), 'utf8')
    .split('\n').filter((l) => !l.trim().startsWith('--') && l.trim()).join(' ');
  assert.match(sql, /^ALTER TABLE events ADD COLUMN start_time TEXT;$/);
});
