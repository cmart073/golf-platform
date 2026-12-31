// FL-96: the booking page's own rules, and that they agree with the server's.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BOOKABLE, EMPTY, PLAN_IDS, asks, bookingBody, bookingTrouble, checkBooking, needs, nonprofitLine, planOf, sentRows, twoSteps } from '../src/lib/booking.js';
import { bookFromOldLink, bookLink, movedSection } from '../src/lib/startLinks.js';
import { carryEvent, keepBooking, readBooking } from '../src/lib/bookDraft.js';
import { nonprofitPrice } from '../functions/_pricing.js';
import { packageInfo } from '../functions/_welcome.js';

const t = (name, fn) => { fn(); console.log('ok', name); };
const BEFORE = new Date('2027-01-15T18:00:00Z'); const AFTER = new Date('2027-03-05T18:00:00Z');
const FULL = { ...EMPTY, organization: 'zz Event', event_date: 'June 2027', course: 'zz Course, town', teams: '24', format: 'Scramble', start: 'Shotgun', name: 'zz Al', email: 'a@x.com', phone: '3095550100', notes: 'Hi' };

t('every plan is one the server takes, at the price the server bills', () => {
  for (const id of PLAN_IDS) {
    if (id === 'unsure') continue;
    assert.notEqual(packageInfo(BOOKABLE[id].label).kind, 'other', id);
    if (id === 'season') { assert.equal(packageInfo(BOOKABLE[id].label).founding, 995); continue; }
    assert.equal(planOf(id).price, `$${packageInfo(BOOKABLE[id].label).price}`, id);
  }
  assert.equal(planOf('season', BEFORE).price, '$995');
  assert.match(planOf('season', BEFORE).per, /Then \$1,500 a season/);
  assert.equal(planOf('season', AFTER).price, '$1,500');
  assert.doesNotMatch(planOf('season', AFTER).per, /995|March/);
  for (const bad of ['free', 'constructor', '__proto__', '', null]) assert.equal(planOf(bad), null);
});

t('the nonprofit line shows what they would pay', () => {
  assert.equal(nonprofitLine('outing'), `That\u2019s $${nonprofitPrice('outing')} instead of $299.`);
  assert.match(nonprofitLine('season', BEFORE), /you\u2019d pay \$995/);
  assert.match(nonprofitLine('season', AFTER), /\$1,200 instead of \$1,500/);
  assert.equal(nonprofitLine('crew'), null);
});

t('each step asks only for its own boxes, and says what is missing', () => {
  assert.deepEqual(PLAN_IDS.filter(twoSteps), ['outing', 'outing_onsite', 'season']);
  assert.deepEqual(Object.keys(checkBooking(EMPTY, 'outing', 1)), ['organization']);
  assert.deepEqual(Object.keys(checkBooking(EMPTY, 'outing', 2)), ['name', 'email', 'phone']);
  assert.deepEqual(Object.keys(checkBooking(EMPTY, 'outing_onsite', 1)), ['organization', 'course']);
  assert.deepEqual(Object.keys(checkBooking(EMPTY, 'season', 1)), ['course']);
  assert.deepEqual(Object.keys(checkBooking(EMPTY, 'crew', 1)), ['organization', 'name', 'email']);
  for (const id of PLAN_IDS) for (const s of [1, 2]) assert.deepEqual(checkBooking(FULL, id, s), {}, `${id} ${s}`);
  for (const bad of ['a', 'a@b', 'a b@c.d', '@x.com']) assert.ok(checkBooking({ ...FULL, email: bad }, 'crew', 1).email, bad);
  for (const bad of ['0', '24 teams', '-3', '1.5']) assert.ok(checkBooking({ ...FULL, teams: bad }, 'outing', 1).teams, bad);
  assert.ok(checkBooking({ ...FULL, nonprofit: true, ein: '123' }, 'outing', 1).ein);
  assert.deepEqual(checkBooking({ ...FULL, nonprofit: false, ein: '123' }, 'outing', 1), {});
});

t('only this plan\u2019s boxes are sent', () => {
  const crew = bookingBody({ ...FULL, nonprofit: true, ein: '12-3456789', color: 'Sky' }, 'crew');
  assert.deepEqual(Object.keys(crew).sort(), ['email', 'name', 'organization', 'package', 'website']);
  const outing = bookingBody({ ...FULL, nonprofit: true, ein: '12-3456789', color: 'Sky' }, 'outing', { ref: 'g-x', via: 'lb' });
  assert.equal(outing.format, 'Scramble, Shotgun');
  assert.equal(outing.notes, 'Hi\nTV color: Sky');
  assert.equal(outing.ein, '12-3456789');
  assert.equal(outing.ref, 'g-x');
  assert.ok(!bookingBody({ ...FULL, color: 'Sky' }, 'season').notes.includes('Sky'));
  // The longest a visitor can pick still fits the 80 characters kept.
  assert.ok('Best ball, Not sure yet'.length < 80);
});

t('what they sent, back in the order it was asked', () => {
  assert.deepEqual(sentRows(FULL, 'outing').map(([k]) => k), ['Plan', 'Event', 'Course', 'Date', 'Teams', 'Format', 'Your name', 'Email', 'Phone', 'Note']);
  assert.deepEqual(sentRows(FULL, 'unsure').map(([k]) => k), ['Plan', 'Your name', 'Email', 'Note']);
  assert.deepEqual(sentRows({ ...FULL, nonprofit: true }, 'outing').find(([k]) => k === 'Nonprofit'), ['Nonprofit', 'Yes, letter to follow']);
});

t('every box a plan needs is one it asks for', () => {
  for (const id of PLAN_IDS) {
    const asked = [...asks(id, 1), ...asks(id, 2)];
    for (const k of Object.keys(EMPTY)) if (needs(id, k)) assert.ok(asked.includes(k), `${id} ${k}`);
    assert.equal(new Set(asked).size, asked.length, id);
  }
});

t('old links land on the booking page with the rest kept; links to the plans stay', () => {
  const go = (s, h = '') => bookFromOldLink(s, h, PLAN_IDS);
  assert.equal(go('?plan=outing', '#book'), '/book?plan=outing');
  assert.equal(go('?plan=trip&utm_source=ig'), '/book?plan=trip&utm_source=ig');
  assert.equal(go('', '#book'), '/book');
  assert.equal(go('?utm_source=ig', '#book'), '/book?utm_source=ig');
  for (const [s, h] of [['', ''], ['?plan=crew', '#groups'], ['?plan=season', '#pricing'], ['?plan=nope', ''], ['?utm_source=ig', '']]) assert.equal(go(s, h), null, s + h);
  for (const id of PLAN_IDS) assert.equal(bookLink(id), `/book?plan=${id}`);
});

t('the event tried on the outings page is carried in memory, nothing else touched', () => {
  keepBooking({ ...EMPTY, name: 'zz Al' });
  carryEvent({ name: 'zz <b>Cup</b>', color: 'Coral' });
  assert.deepEqual([readBooking().organization, readBooking().color, readBooking().name], ['zz <b>Cup</b>', 'Coral', 'zz Al']);
  keepBooking(EMPTY);
  for (const f of ['src/lib/bookDraft.js', 'src/pages/Book.jsx', 'src/pages/Outings.jsx', 'src/components/TvBoard.jsx']) {
    assert.doesNotMatch(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /localStorage|sessionStorage|dangerouslySetInnerHTML|innerHTML/, f);
  }
});

t('the sections that left the home page have a page each', () => {
  for (const [h, p] of [['#groups', '/golf-groups'], ['#trips', '/golf-trips'], ['#pricing', '/pricing'], ['#faq', '/golf-groups']]) assert.equal(movedSection(h), p);
  for (const h of ['', null, '#book', '#constructor', '#nope']) assert.equal(movedSection(h), null);
  assert.equal(movedSection('#pricing', '?utm_source=ig&plan=crew'), '/pricing?utm_source=ig');
});

t('a lost answer never says nothing was sent, and a broken site speaks plainly', () => {
  const lost = new TypeError('Failed to fetch');
  assert.match(bookingTrouble(lost, { offline: true }), /nothing was sent/);
  assert.match(bookingTrouble(lost), /may have reached us/);
  assert.match(bookingTrouble(lost, { plays: true }), /may have reached us.*write to me/);
  assert.doesNotMatch(bookingTrouble(lost, { plays: true }), /nothing was sent/);
  assert.doesNotMatch(bookingTrouble(Object.assign(new Error('Expected JSON but received text/html'), { status: 502 })), /JSON|html/i);
  assert.equal(bookingTrouble(Object.assign(new Error('Pick a plan'), { status: 400, fromServer: true })), 'Pick a plan');
});

console.log('booking page tests passed');
