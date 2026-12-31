// FL-96: what each plan asks for, in which step, and what goes to Chris.
// Plain functions; the page is src/pages/Book.jsx and the server's own rules
// (functions/api/public/lead.js) have the last word. Prices come from
// functions/_season.js and functions/_pricing.js only.
import { GROUP_PLANS } from '../../functions/_season.js';
import { startTrouble } from './startCheck.js';
import { FOUNDING, foundingOpen, cleanEin, nonprofitPrice } from '../../functions/_pricing.js';

const usd = (n) => `$${n.toLocaleString('en-US')}`;

// id: what a link carries (/book?plan=crew). label: the name the server and
// the owner's list know the plan by; never change one without the other.
export const BOOKABLE = {
  foursome: { label: 'Group: Foursome', name: 'Foursome', price: usd(GROUP_PLANS.foursome.price), per: 'a season', kind: 'group' },
  crew: { label: 'Group: Crew', name: 'Crew', price: usd(GROUP_PLANS.crew.price), per: 'a season', kind: 'group' },
  league: { label: 'Group: League', name: 'League', price: usd(GROUP_PLANS.league.price), per: 'a season', kind: 'group' },
  trip: { label: 'Trip pass', name: 'Trip pass', price: usd(GROUP_PLANS.trip.price), per: 'for the trip', kind: 'trip' },
  outing: { label: 'Outing', name: 'Outing', price: usd(GROUP_PLANS.outing.price), per: 'for the event', kind: 'event', nonprofit: 'outing' },
  outing_onsite: { label: 'Outing + On-site', name: 'Outing + On-site', price: usd(GROUP_PLANS.outing_onsite.price), per: 'for the event', kind: 'event', nonprofit: 'outing_onsite' },
  season: { label: 'Course Season', name: 'Course Season', kind: 'season', nonprofit: 'course_season' },
  unsure: { label: 'Not sure yet', name: 'Not sure yet', price: '', per: '', kind: 'unsure' },
};
export const PLAN_IDS = Object.keys(BOOKABLE);

// The plan with today's price. The Course Season has its founding price
// until March 1, 2027.
export function planOf(id, now = new Date()) {
  const p = Object.hasOwn(BOOKABLE, id) ? BOOKABLE[id] : null;
  if (!p) return null;
  if (id !== 'season') return { id, ...p };
  const open = foundingOpen(now);
  return {
    id, ...p, founding: open,
    price: usd(open ? FOUNDING.price : FOUNDING.standard),
    per: open ? `for ${FOUNDING.season}, if you book by March 1. Then ${usd(FOUNDING.standard)} a season` : 'a season, April 1 to October 31',
  };
}

// Plays right after booking, one invoice later (FL-70).
export const playsNow = (id) => ['foursome', 'crew', 'trip'].includes(id);
// Events and seasons take two short steps: the event, then the person.
export const twoSteps = (id) => ['event', 'season'].includes(BOOKABLE[id]?.kind);

export function nonprofitLine(id, now = new Date()) {
  const p = planOf(id, now);
  const price = p?.nonprofit && nonprofitPrice(p.nonprofit);
  if (!price) return null;
  if (p.founding) return `The ${p.price} is lower than the nonprofit rate, so you\u2019d pay ${p.price}.`;
  return `That\u2019s ${usd(price)} instead of ${p.price}.`;
}

export const EMPTY = {
  organization: '', event_date: '', course: '', teams: '', format: '', start: '', color: '',
  nonprofit: false, ein: '', name: '', email: '', phone: '', notes: '', website: '',
};

const ASKS = {
  group: [['organization', 'name', 'email']],
  trip: [['organization', 'event_date', 'name', 'email']],
  event: [['organization', 'event_date', 'course', 'teams', 'format', 'start', 'nonprofit'], ['name', 'email', 'phone', 'notes']],
  season: [['course', 'notes', 'nonprofit'], ['name', 'email', 'phone']],
  unsure: [['name', 'email', 'notes']],
};
const NEEDED = {
  group: ['organization', 'name', 'email'],
  trip: ['organization', 'name', 'email'],
  event: ['organization', 'name', 'email', 'phone'],
  season: ['course', 'name', 'email', 'phone'],
  unsure: ['name', 'email'],
};
export const asks = (id, step) => ASKS[BOOKABLE[id].kind][step - 1] || [];
export const needs = (id, key) => NEEDED[BOOKABLE[id].kind].includes(key) || (id === 'outing_onsite' && key === 'course');

const MISSING = {
  organization: { group: 'What do you call your group?', trip: 'Give the trip a name. Anything works.', event: 'Give your event a name so I know what to call it.' },
  course: { event: 'Add the course and town so I can confirm the on-site day.', season: 'Which course is it?' },
  name: 'I need a name to write back to.',
  email: 'Add an email. It\u2019s how I answer.',
  phone: 'Add a phone number for event-day questions.',
};

// What's wrong in this step, by box. Empty when it can go on.
export function checkBooking(form, id, step) {
  const err = {};
  for (const k of asks(id, step)) {
    const v = String(form[k] ?? '').trim();
    if (needs(id, k) && !v) err[k] = typeof MISSING[k] === 'string' ? MISSING[k] : MISSING[k][BOOKABLE[id].kind];
    else if (k === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) err.email = 'That email looks unfinished. It needs an @ and a dot.';
    else if (k === 'teams' && v && !(/^\d{1,3}$/.test(v) && Number(v) > 0)) err.teams = 'Just the number, like 24. Leave it empty if you don\u2019t know yet.';
    else if (k === 'nonprofit' && form.nonprofit && String(form.ein).trim() && !cleanEin(form.ein)) err.ein = 'An EIN looks like 12-3456789. Leave it empty if you\u2019d rather send your letter.';
  }
  return err;
}

const formatLine = (form) => [form.format, form.start].filter(Boolean).join(', ');
const notesLine = (form) => [String(form.notes || '').trim(), form.color ? `TV color: ${form.color}` : ''].filter(Boolean).join('\n');

// What goes to the server: only the boxes this plan has, so nothing typed
// under another plan slips along.
export function bookingBody(form, id, referral = null) {
  const has = ASKS[BOOKABLE[id].kind].flat();
  const body = { package: BOOKABLE[id].label, website: form.website };
  if (referral) { body.ref = referral.ref; body.via = referral.via; }
  for (const k of ['name', 'email', 'phone', 'organization', 'course', 'event_date', 'teams']) if (has.includes(k)) body[k] = form[k];
  if (has.includes('format')) body.format = formatLine(form);
  if (has.includes('notes')) body.notes = BOOKABLE[id].kind === 'event' ? notesLine(form) : form.notes;
  if (has.includes('nonprofit')) {
    // The server decides the founding rate; the form never sends it (FL-54).
    body.nonprofit = !!form.nonprofit;
    if (form.nonprofit && form.ein.trim()) body.ein = form.ein.trim();
  }
  return body;
}

// "What you sent", in the order it was asked.
export function sentRows(form, id, now = new Date()) {
  const p = planOf(id, now);
  const b = bookingBody(form, id);
  const called = { group: 'Group', trip: 'Trip', event: 'Event' }[p.kind];
  return [
    ['Plan', p.price ? `${p.name}, ${p.price}` : p.name],
    [called, b.organization], ['Course', b.course], ['Date', b.event_date], ['Teams', b.teams], ['Format', b.format],
    ['Nonprofit', b.nonprofit ? (b.ein ? `Yes, EIN ${b.ein}` : 'Yes, letter to follow') : ''],
    ['Your name', b.name], ['Email', b.email], ['Phone', b.phone], ['Note', b.notes],
  ].filter(([k, v]) => k && String(v ?? '').trim());
}

// Why a booking didn't go through. The answer can get lost after the request
// arrived, so "nothing was sent" is only said when the phone was offline.
export function bookingTrouble(ex, { offline = false, plays = false } = {}) {
  const lost = !offline && !ex?.status && ex?.name === 'TypeError';
  // Their link to start came with that answer; a second one isn't given out.
  if (lost && plays) return 'The signal dropped before we heard back, so your booking may have reached us already. Try again when you have a bar. If it says you may already have a group, write to me and I\u2019ll get you started.';
  if (lost) return 'The signal dropped before we heard back, so your request may have reached us already. Try again when you have a bar; twice does no harm.';
  return startTrouble(ex, { offline });
}
