// TEMPORARY (Test Guy, FAIR-86): pictures and sizes of the trip screens, printed
// in the log as text. Made-up data only.
import { test, expect } from '@playwright/test';
import { RUN, testIp, checkServer, must, call, cleanup, trackEvent, siteHeader } from './helpers.mjs';
import { Phone } from './weak-signal.mjs';
test.beforeAll(checkServer);
test.afterAll(cleanup);
const tail = (u) => String(u).split('/').pop();
const context = (tok) => must('GET', `/api/score/match/${tok}/context`);
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
let n = 0;
async function trip(players, more = {}) {
  const ip = { headers: { 'CF-Connecting-IP': testIp() } }; n += 1;
  const lead = await must('POST', '/api/public/lead', { ...ip, body: { name: 'zz look', email: `zz-smoke-look${n}-${RUN}@example.com`, organization: `zz-smoke look ${n} ${RUN}`, package: 'Trip pass' } });
  const s = await must('POST', '/api/public/start-round', { ...ip, body: { players, holes: 18, held_token: lead.start_token, ...more } });
  const c = await context(tail(s.scorer_url)); trackEvent(c.event.id);
  return { token: tail(s.scorer_url), path: s.scorer_url, kind: 'group', eventId: c.event.id, date: c.event.date };
}
const score = async (tok, v) => { const c = await context(tok); await must('POST', `/api/score/match/${tok}/hole`, { body: { hole_number: 1, scores: c.teams.map((t, i) => ({ team_id: t.id, strokes: v + (i % 3) })) } }); };
const rnd = (tok, body) => call('POST', `/api/score/match/${tok}/round`, { headers: { 'CF-Connecting-IP': testIp() }, body });
async function pic(page, name, target) {
  const b = (await (target || page).screenshot({ type: 'jpeg', quality: 55, scale: 'css', ...(target ? {} : { fullPage: true }) })).toString('base64');
  const k = Math.ceil(b.length / 6000);
  for (let i = 0; i < k; i++) console.log(`PIC ${name} ${i + 1}/${k} ${b.slice(i * 6000, (i + 1) * 6000)}`);
}
async function sizes(page, name) {
  const s = await page.evaluate(() => ({ wide: document.documentElement.scrollWidth, screen: window.innerWidth,
    boxes: [...document.querySelectorAll('.ms-self-serve button, .ms-self-serve input, .ms-self-serve select, .ms-self-serve a, .ms-self-serve label')].slice(0, 16).map((e) => { const r = e.getBoundingClientRect(); return [e.tagName, (e.getAttribute('aria-label') || e.innerText || e.type || '').slice(0, 24).replace(/\s+/g, ' '), Math.round(r.x), Math.round(r.width), Math.round(r.height), getComputedStyle(e).fontSize]; }) }));
  console.log(`SIZES ${name} ${JSON.stringify(s)}`);
  expect.soft(s.wide, `${name}: nothing sticks out sideways`).toBeLessThanOrEqual(s.screen);
}
test('look', async ({ page }) => {
  test.setTimeout(120000);
  await siteHeader(page, 'CF-Connecting-IP', testIp());
  page.on('dialog', (d) => d.accept());
  const g = await trip(Array.from({ length: 16 }, (_, i) => `zzGuy ${String.fromCharCode(65 + i)}`), { team_size: 4 });
  await score(g.token, 4);
  await page.goto(g.path);
  const box = page.locator('.ms-self-serve');
  await expect(box).toBeVisible();
  await pic(page, 'day1-live', box);
  await page.getByRole('button', { name: 'Finish round' }).click();
  await expect(page.getByRole('button', { name: 'Start Day 2', exact: true })).toBeVisible();
  await page.waitForTimeout(4000);
  await pic(page, 'day1-done-page'); await sizes(page, 'day1-done');
  await page.getByLabel('Playing a different course').check();
  await page.getByRole('button', { name: 'Start Day 2', exact: true }).click(); // no course name
  await expect(page.getByRole('alert')).toBeVisible();
  await pic(page, 'day2-course', box); await sizes(page, 'day2-course');
  await page.setViewportSize({ width: 320, height: 640 });
  await pic(page, 'day2-course-320', box); await sizes(page, 'day2-course-320');
  await page.setViewportSize({ width: 412, height: 839 });
  await page.getByLabel('Course name').fill('zz Dunes');
  await page.getByRole('button', { name: 'Start Day 2', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save Hole 1' })).toBeVisible();
  await page.waitForTimeout(500);
  await pic(page, 'day2-card-top'); 
  let tok = page.url().split('/match/')[1];
  trackEvent((await context(tok)).event.id);
  await page.goto(g.path);
  await expect(page.getByRole('link', { name: 'Open Day 2' })).toBeVisible();
  await pic(page, 'day1-open-day2', box);
  for (let d = 3; d <= 4; d++) { await score(tok, 4); await rnd(tok, { action: 'finish' }); const r = await rnd(tok, { action: 'next_day' }); tok = tail(r.data.scorer_url); trackEvent((await context(tok)).event.id); }
  await score(tok, 5); await rnd(tok, { action: 'finish' });
  await page.goto(`/match/${tok}`);
  await expect(page.getByText(/all 4 days/i)).toBeVisible();
  await pic(page, 'day4-done', box);
  await page.getByRole('link', { name: 'Leaderboard', exact: true }).click();
  await page.getByRole('tab', { name: 'Total' }).click();
  await page.waitForTimeout(800);
  await pic(page, 'total');
  const w = await trip(['zz Al', 'zz Bo']);
  await score(w.token, 4); await rnd(w.token, { action: 'finish' });
  await must('PATCH', `/api/admin/events/${w.eventId}`, { body: { date: addDays(w.date, -10) } });
  await page.goto(w.path);
  await expect(page.getByText(/within one week/)).toBeVisible();
  await pic(page, 'week-over', box);
});

// 5g: how far off is the phone's idea of the server's time, and what does that do?
const clock = (p) => p.page.evaluate(() => JSON.parse(localStorage.getItem('fl-clock')));
async function fixAfter(browser, { slow, gap }) {
  const g = await trip(['Ann', 'Bob']);
  const p = await Phone.start(browser, g);
  try {
    const rule = slow ? p.air.rule((r) => /\/context$/.test(r.path), 'slow') : null;
    await p.open(); await p.noSignal(); rule?.off();
    const c = await clock(p); // both run on this machine, so any "off" is the phone's mistake
    await p.save(1, 5);
    if (gap) await p.page.waitForTimeout(gap);
    const id = (await context(g.token)).teams[0].id;
    await must('POST', `/api/admin/events/${g.eventId}/teams/${id}/override`, { body: { hole_number: 1, strokes: 7 } });
    const fixed = (await context(g.token)).typed?.[`t:${id}:1`];
    const typed = (await p.waiting())[0]; 
    await p.signalBack(); await p.settle();
    return { off: Math.round(c?.off), err: Math.round(c?.err), counts: (await context(g.token)).teams[0].scores[1], shown: await p.shown(1), fixed, typed: !!typed };
  } finally { await p.end(); }
}
test('5g on a slow first answer', async ({ browser }) => {
  test.setTimeout(120000);
  console.log(`CLOCK slow, fix at once: ${JSON.stringify(await fixAfter(browser, { slow: true, gap: 0 }))}`);
  console.log(`CLOCK slow, fix 3 s later: ${JSON.stringify(await fixAfter(browser, { slow: true, gap: 3000 }))}`);
  for (let i = 0; i < 6; i++) console.log(`CLOCK normal ${i}: ${JSON.stringify(await fixAfter(browser, { slow: false, gap: 0 }))}`);
});
