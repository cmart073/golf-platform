// App Designer, Dec 30 2026: pictures and measurements of today's screens,
// with made-up data on the local server. Design branch only, never for main.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { RUN, testIp, checkServer, must, call, siteHeader } from '../smoke/helpers.mjs';

const OUT = 'shots';
fs.mkdirSync(OUT, { recursive: true });
const PARS = [4, 5, 3, 4, 4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5];
const SC = [0, 1, 0, -1, 1, 0, 2, 0, 1, 0, 0, 1, -1, 0, 1, 0, 0, 1];
const TEAMS = ['Bogey Bunch', 'Fairway Friends', 'The Mulligans', 'Sand Baggers', 'Pin Seekers', 'Slice of Life', 'Grip It', 'Par-Tee Time', 'Divot Diggers', 'Back Nine Club', 'Tee Totalers', 'Rough Riders', 'Birdie Hunters', 'Happy Hookers', 'Green Machine', 'Shank You', 'Putt Pirates', 'Loose Impediments'];
const PPL = ['Ann Cole', 'Ben Ortiz', 'Cal Reed', 'Dee Park'];
const facts = {};
const note = (k, v) => { facts[k] = v; fs.writeFileSync(`${OUT}/facts-${process.env.TEST_WORKER_INDEX || 0}.json`, JSON.stringify(facts, null, 1)); console.log('FACT', k, JSON.stringify(v)); };

async function snap(page, name, { full = true } = {}) {
  await page.waitForTimeout(700);
  const buf = await page.screenshot({ type: 'jpeg', quality: 52, fullPage: full });
  fs.writeFileSync(`${OUT}/${name}.jpg`, buf);
  const b = buf.toString('base64'); for (let i = 0, k = 0; i < b.length; i += 3000, k++) console.log(`PIC ${name} ${k} ${b.slice(i, i + 3000)}`);
  const m = await page.evaluate(() => ({
    h: document.documentElement.scrollHeight, vh: window.innerHeight, w: window.innerWidth, sw: document.documentElement.scrollWidth,
    controls: [...document.querySelectorAll('button,a[href],input,select,textarea')].filter((e) => e.offsetParent).length,
    small: [...document.querySelectorAll('button,a.btn')].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 40).length,
    heads: [...document.querySelectorAll('h1,h2,h3')].filter((e) => e.offsetParent).map((e) => `${Math.round(e.getBoundingClientRect().top + scrollY)}: ${e.innerText.slice(0, 50)}`),
  }));
  note(name, { ...m, screens: +(m.h / m.vh).toFixed(1) });
}
const yOf = async (loc) => { const b = await loc.first().boundingBox(); return b ? { y: Math.round(b.y), h: Math.round(b.height), w: Math.round(b.width) } : null; };

async function course(org) {
  const c = await must('POST', `/api/admin/orgs/${org.id}/courses`, { body: { name: 'Willow Bend', city: 'Springfield', state: 'IL', holes: PARS.map((p, i) => ({ hole_number: i + 1, par: p })), pars: PARS, force_new: true } });
  return c.id || c.course?.id;
}
async function org(name, plan) {
  const slug = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${RUN}`;
  const o = await must('POST', '/api/admin/orgs', { body: { name, slug } });
  o.slug = o.slug || slug;
  if (plan) await must('PATCH', `/api/admin/orgs/${o.id}/season`, { body: { group_plan: plan } });
  if (['foursome', 'crew', 'league'].includes(plan)) await must('PATCH', `/api/admin/orgs/${o.id}/season`, { body: { season_tracking: true } });
  return o;
}
async function event(o, cid, name, body, teams) {
  const ev = await must('POST', `/api/admin/orgs/${o.id}/events`, { body: { name, slug: `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${RUN}`, date: '2027-05-15', holes: 18, course_id: cid, ...body } });
  const made = [];
  for (const t of teams) made.push(await must('POST', `/api/admin/events/${ev.id}/teams`, { body: t }));
  return { ev, teams: made };
}
const status = (id, s) => must('POST', `/api/admin/events/${id}/status`, { body: { status: s } });

test.beforeAll(checkServer);

test('outing: admin, team card, board', async ({ page }) => {
  test.setTimeout(240000);
  const o = await org('Riverbend Food Pantry', 'outing');
  const cid = await course(o);
  const { ev, teams } = await event(o, cid, 'Riverbend Scramble', { enabled_games: ['stroke_play', 'skins'], format_preset: 'charity_scramble', team_size: 4, start_type: 'shotgun', scoring_mode: 'distributed', leaderboard_visible: true },
    TEAMS.map((t, i) => ({ team_name: t, players: PPL, starting_hole: i + 1 })));
  const slug = ev.slug;
  await must('PUT', `/api/admin/events/${ev.id}/announcement`, { body: { text: 'Lunch is at the turn.' } });
  await must('POST', '/api/admin/members', { body: { org_id: o.id, email: `dana-${RUN}@example.com` } });
  await siteHeader(page, 'x-dev-email', `dana-${RUN}@example.com`);
  await page.goto(`/admin/event/${ev.id}`);
  await expect(page.getByText('Bogey Bunch').first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'p-event-draft');
  note('event-draft-golive', await yOf(page.getByRole('button', { name: /Open scoring/ })));
  await page.goto(`/admin/org/${o.id}`); await expect(page.getByText('Riverbend Scramble').first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'p-org');
  await page.goto(`/admin/event/${ev.id}/qr-pack`); await expect(page.getByText('Bogey Bunch').first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'p-qr', { full: false });
  const tok = teams[2].access_token;
  await page.goto(`/score/${tok}`); await page.waitForTimeout(1500);
  await snap(page, 'p-team-draft');
  await status(ev.id, 'live');
  for (let i = 0; i < teams.length; i++) {
    const n = 5 + (i % 4);
    for (let k = 0; k < n; k++) {
      const h = ((i + k) % 18) + 1;
      await call('POST', `/api/score/${teams[i].access_token}/hole`, { headers: { 'CF-Connecting-IP': testIp() }, body: { hole_number: h, strokes: Math.max(2, PARS[h - 1] + (i < 6 ? -((k + i) % 2) : SC[(k + i) % 18])) } });
    }
  }
  await page.goto(`/score/${tok}`); await expect(page.getByText('Save').or(page.getByText('Update')).first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'p-team-live');
  note('team-reopen-active-hole', { active: await page.locator('.hole-btn.active').innerText(), startHole: 3, scored: await page.locator('.hole-btn.has-score').allInnerTexts() });
  note('team-hole-btn', await yOf(page.locator('.hole-btn')));
  note('team-save', await yOf(page.getByRole('button', { name: /Save|Update/ })));
  await page.goto(`/o/${o.slug}/e/${slug}`); await expect(page.getByText('Bogey Bunch').first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'p-board');
  await page.goto(`/admin/event/${ev.id}`); await expect(page.getByText('Bogey Bunch').first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'p-event-live');
  note('event-live-teams-y', await yOf(page.getByRole('heading', { name: /Teams \(/ })));
  note('event-live-lock', await yOf(page.getByRole('button', { name: /Lock & Complete/ })));
  await page.setViewportSize({ width: 1280, height: 800 });
  await snap(page, 'd-event-live');
  await page.goto(`/admin/org/${o.id}`); await expect(page.getByText('Riverbend Scramble').first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'd-org');
  await page.goto(`/o/${o.slug}/e/${slug}/tv`); await page.waitForTimeout(2500);
  await snap(page, 'd-tv', { full: false });
  await status(ev.id, 'completed');
  await page.setViewportSize({ width: 412, height: 839 });
  await page.waitForTimeout(6000);
  await page.goto(`/o/${o.slug}/e/${slug}/results`); await expect(page.getByText('Final standings')).toBeVisible({ timeout: 25000 });
  await snap(page, 'p-results');
  await page.goto(`/admin/event/${ev.id}`); await expect(page.getByText('Bogey Bunch').first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'p-event-done');
});

test('crew: group card, offline, season', async ({ page, context }) => {
  test.setTimeout(240000);
  const o = await org('Thursday Dozen', 'crew');
  const cid = await course(o);
  const names = ['Mike', 'Dave', 'Tom', 'Joe'];
  const { ev } = await event(o, cid, 'Thursday night', { enabled_games: ['match_play', 'skins', 'nassau'], scoring_mode: 'single', date: '2026-12-31' }, names.map((n) => ({ team_name: n, players: [n] })));
  const tok = ev.scorer_token; const ip = { 'CF-Connecting-IP': testIp() };
  await page.goto(`/match/${tok}`); await expect(page.getByText('Mike').first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'p-group-draft');
  note('group-draft-text', (await page.locator('.locked-banner').first().innerText()));
  await must('POST', `/api/score/match/${tok}/round`, { headers: ip, body: { action: 'start' } });
  const ctx = await must('GET', `/api/score/match/${tok}/context`);
  for (let h = 1; h <= 7; h++) await must('POST', `/api/score/match/${tok}/hole`, { body: { hole_number: h, scores: ctx.teams.map((t, i) => ({ team_id: t.id, strokes: PARS[h - 1] + SC[(h + i * 5) % 18] })) } });
  await page.goto(`/match/${tok}`); await expect(page.getByRole('button', { name: /Save Hole/ })).toBeVisible({ timeout: 15000 });
  note('group-reopen-active-hole', { active: await page.locator('.hole-btn.active').innerText(), holesIn: 7 });
  await page.getByRole('button', { name: '8', exact: true }).first().click();
  await snap(page, 'p-group-live');
  note('group-save', await yOf(page.getByRole('button', { name: /Save Hole/ })));
  note('group-input', await yOf(page.locator('.ms-score-input')));
  note('group-hole-btn', await yOf(page.locator('.hole-btn')));
  note('group-finish', await yOf(page.getByRole('button', { name: 'Finish round' })));
  note('group-press', await yOf(page.getByRole('button', { name: /Press Overall/ })));
  let dialogs = 0; page.on('dialog', (d) => { dialogs++; d.accept(); });
  await page.getByRole('button', { name: /Press Overall/ }).click();
  await expect(page.getByText(/pressed nassau overall/).first()).toBeVisible({ timeout: 15000 });
  note('press-result', { text: await page.getByText(/pressed nassau overall/).first().innerText(), confirmDialogs: dialogs });
  await page.waitForTimeout(3000);
  await context.setOffline(true);
  for (const [i, n] of names.entries()) await page.getByLabel(`${n} strokes`, { exact: true }).fill(String([5, 5, 6, 4][i]));
  await page.getByRole('button', { name: /Save Hole/ }).click();
  await page.waitForTimeout(2500);
  await snap(page, 'p-group-offline');
  await context.setOffline(false);
  await page.waitForTimeout(4000);
  await page.locator('.ms-standings-toggle').click();
  await snap(page, 'p-group-standings');
  for (let h = 9; h <= 18; h++) await must('POST', `/api/score/match/${tok}/hole`, { body: { hole_number: h, scores: ctx.teams.map((t, i) => ({ team_id: t.id, strokes: PARS[h - 1] + SC[(h + i * 5) % 18] })) } });
  await must('POST', `/api/score/match/${tok}/round`, { headers: ip, body: { action: 'finish' } });
  await page.goto(`/match/${tok}`); await expect(page.getByText('Round complete')).toBeVisible({ timeout: 15000 });
  await snap(page, 'p-group-done');
  note('group-rematch', await yOf(page.getByRole('button', { name: 'Rematch', exact: true })));
  await page.goto(`/o/${o.slug}/season`); await expect(page.getByText('Mike').first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'p-season');
  await page.goto('/match/zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz'); await page.waitForTimeout(1500);
  await snap(page, 'p-badlink');
});

test('login, start, owner admin, wizard', async ({ page }) => {
  test.setTimeout(240000);
  await siteHeader(page, 'CF-Connecting-IP', testIp());
  await page.goto('/login'); await snap(page, 'p-login');
  await page.getByLabel(/group code/).fill('maple-birdie-river-47'); await page.getByRole('button', { name: 'Go to my round' }).click(); await page.waitForTimeout(1500);
  await snap(page, 'p-login-error');
  await page.goto('/?plan=free#book'); await page.waitForTimeout(1500);
  await page.getByLabel('You *', { exact: true }).fill('Mike'); await page.getByLabel('Your buddy *', { exact: true }).fill('Dave');
  await snap(page, 'p-start-form', { full: false });
  note('start-form', await yOf(page.locator('form.lp-book-form')));
  await page.getByRole('button', { name: 'Start our round' }).click();
  await expect(page.getByText("You're on the tee.")).toBeVisible({ timeout: 15000 });
  await snap(page, 'p-start-ready', { full: false });
  const L = [
    ['Outing', { name: 'Dana Reyes', organization: 'Oak Hill Boosters', event_name: 'Boosters Outing', event_date: '2027-06-12', course: 'Willow Bend', teams: 18, notes: 'Shotgun at 9. First time running one.' }],
    ['Group: Crew', { name: 'Sam Lund', organization: 'Sunday Dawn Patrol' }],
    ['Course Season', { name: 'Pat Quinn', organization: 'Cedar Run Golf Club', course: 'Cedar Run', nonprofit: false }],
    ['Outing + On-site', { name: 'Lee Marsh', organization: 'Harbor Rotary', event_date: '2027-07-10', course: 'Lakeview, Springfield', teams: 24, nonprofit: true, ein: '12-3456789' }],
  ];
  for (const [pkg, b] of L) { const r = await call('POST', '/api/public/lead', { headers: { 'CF-Connecting-IP': testIp(), Origin: 'http://127.0.0.1:8788' }, body: { package: pkg, email: `${b.name.split(' ')[0].toLowerCase()}-${RUN}@example.com`, phone: '555-0100', ...b } }); note(`lead-${pkg}`, r.status); }
  await page.goto('/admin'); await expect(page.getByText('Booking requests').first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'p-owner');
  note('owner-first-approve', await yOf(page.getByRole('button', { name: 'Approve and set up' })));
  await page.getByRole('button', { name: 'Approve and set up' }).first().click();
  await snap(page, 'p-owner-approve', { full: false });
  await page.setViewportSize({ width: 1280, height: 800 }); await page.goto('/admin'); await expect(page.getByText('Booking requests').first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'd-owner');
  await page.setViewportSize({ width: 412, height: 839 });
  // An organizer with one event: what /admin looks like for them.
  const o = await org('Maple Street School', 'outing'); const cid = await course(o); await event(o, cid, 'School Scramble', { team_size: 4 }, []);
  await must('POST', '/api/admin/members', { body: { org_id: o.id, email: `org-${RUN}@example.com` } });
  await page.unrouteAll(); await siteHeader(page, 'x-dev-email', `org-${RUN}@example.com`);
  await page.goto('/admin'); await expect(page.getByText('Maple Street School').first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'p-organizer-home');
  await page.goto('/admin/wizard'); await expect(page.getByText('What are you running?')).toBeVisible({ timeout: 15000 });
  await snap(page, 'p-wiz-1');
  await page.locator('.wiz-preset-card').first().click(); await page.waitForTimeout(800);
  await snap(page, 'p-wiz-2');
});
