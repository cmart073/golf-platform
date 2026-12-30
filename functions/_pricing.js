// FL-56: pricing rules the product holds itself to, shared by the server
// (functions/) and the pages (src/). Pure: no database, no fetch.
//
// What a buyer reads on the plan cards matches what the app does and what the
// invoice will say (prices from the Dec 19, 2026 CFO review, live Dec 20):
//   - Outing $299 (nonprofit $249), Outing + On-site $499 (nonprofit $449)
//   - a Course Season includes 1 on-site event day; extra days are $250 each
//   - an Outing is one event (one course, one date; a multi-day event is one)
//   - a Course Season runs April 1 to October 31, then goes read-only until
//     it is renewed
//   - the founding course rate is $995 for the 2027 season when booked by
//     March 1, 2027 (Central time), and is hidden after that day

export const FOUNDING = { price: 995, standard: 1500, bookBy: '2027-03-01', season: 2027 };

export const FOUNDING_LINE = 'Founding course rate: $995 for the 2027 season when you book by March 1, 2027.';
export const ONSITE_LINE = 'On-site for local events; farther away by arrangement when you book.';
export const OUTING_INCLUDES = 'One event: one course, one date. A multi-day event counts as one.';
export const SEASON_INCLUDES = 'Renews at $1,500. Your events and results stay viewable after the season.';

// Course Season on-site days: 1 included, more by arrangement at $250 a day.
export const SEASON_ONSITE_DAYS = 1;
export const EXTRA_ONSITE_DAY = 250;
export const SEASON_ONSITE_LINE = `One on-site event day included, extra days $${EXTRA_ONSITE_DAY} each`;

// The pricing section's nonprofit line.
export const NONPROFIT_LINE = 'Nonprofits and park districts get $50 off outings and 20% off the standard Course Season.';

// Today's date in Central time as YYYY-MM-DD. Intl handles daylight saving.
export function ctToday(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

// True through the end of March 1, 2027, Central time.
export function foundingOpen(now = new Date()) {
  return ctToday(now) <= FOUNDING.bookBy;
}

// Nonprofit and park district price for the plans it applies to: a flat $50
// off each outing plan, 20% off the standard Course Season. Group plans get
// none, and it never stacks with the founding rate.
const NONPROFIT = { outing: 249, outing_onsite: 449, course_season: 1200 };
export function nonprofitPrice(planId) {
  return Object.prototype.hasOwnProperty.call(NONPROFIT, planId) ? NONPROFIT[planId] : null;
}

// YYYY-MM-DD that is a real calendar date, or null.
export function cleanDate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : null;
}

// The Course Season end to use when the owner moves an org onto it without
// a date: October 31 of this Central-time year, or next year's after Oct 31.
export function defaultSeasonEnd(now = new Date()) {
  const today = ctToday(now);
  const year = Number(today.slice(0, 4));
  return today > `${year}-10-31` ? `${year + 1}-10-31` : `${year}-10-31`;
}

function addDays(ymd, n) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// 'on', 'ending' (within 61 days, so from Sept 1 for an Oct 31 end) or
// 'ended' (the day after the end). No end date means 'on'.
export function seasonState(endsOn, now = new Date()) {
  const end = cleanDate(endsOn);
  if (!end) return 'on';
  const today = ctToday(now);
  if (today > end) return 'ended';
  if (today >= addDays(end, -60)) return 'ending';
  return 'on';
}

// True when the season ends within `days` days from today (and hasn't yet).
export function endsWithin(endsOn, days, now = new Date()) {
  const end = cleanDate(endsOn);
  if (!end) return false;
  const today = ctToday(now);
  return today <= end && end <= addDays(today, days);
}

// "Oct 31, 2027" for messages.
export function longDate(ymd) {
  const d = cleanDate(ymd);
  if (!d) return '';
  const [y, m, day] = d.split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[m - 1]} ${day}, ${y}`;
}

// "Oct 31" for short labels.
export function shortDate(ymd) {
  return longDate(ymd).replace(/, \d{4}$/, '');
}

// FL-54: an organization's EIN. Spaces are dropped; 9 digits with or without
// the dash. Returns 'NN-NNNNNNN', or null when it doesn't look like one.
export function cleanEin(v) {
  if (v == null) return null;
  const s = String(v).replace(/\s+/g, '');
  if (!/^\d{2}-?\d{7}$/.test(s)) return null;
  const digits = s.replace('-', '');
  return `${digits.slice(0, 2)}-${digits.slice(2)}`;
}

// FL-54: the plans a nonprofit can say so on, by booking-form package label.
export const NONPROFIT_PACKAGES = ['Outing', 'Outing + On-site', 'Course Season'];

// FL-56/FL-54: what the home page shows for the Course Season, by date.
// The plan card's note, and the booking form's choice.
export function seasonCardNote(now = new Date()) {
  return foundingOpen(now) ? FOUNDING_LINE : null;
}
// FL-92: the form and the plan card lead with the same price, and both say
// what the season costs after the founding year.
export function seasonOption(now = new Date()) {
  return foundingOpen(now)
    ? { price: '$995', sub: 'for 2027 if you book by March 1, then $1,500' }
    : { price: '$1,500', sub: 'April 1 to October 31' };
}
export function seasonCardPrice(now = new Date()) {
  return foundingOpen(now)
    ? { price: '$995', per: 'April 1 to October 31, 2027, then $1,500 a season' }
    : { price: '$1,500', per: 'April 1 to October 31' };
}
