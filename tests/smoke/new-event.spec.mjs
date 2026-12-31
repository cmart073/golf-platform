// FL-103: a new event in three questions, used as an organizer uses it, at
// phone size. Results are what the server saved.
import { test as base, expect } from '@playwright/test';
import { RUN, HOLES, checkServer, seedOrg, must, siteHeader, trackEvent, cleanup, watchErrors } from './helpers.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let who; let n = 0;
const test = base.extend({
  page: async ({ page }, use) => {
    await siteHeader(page, 'x-dev-email', who);
    // Never ask the course databases on the internet from a test.
    await page.route(/\/manage\/api\/courses\/(scorecard|catalog|search)\?/, (r) => r.fulfill({ json: { found: false, configured: true, candidates: [], results: [] } }));
    const errs = watchErrors(page, [/Refused to load the image/i, /net::ERR_/i, /127\.0\.0\.1:9\/sign-in/]);
    await use(page);
    errs.check();
  },
});
test.beforeAll(async () => { await checkServer(); who = `zz-smoke-new-${test.info().workerIndex}-${RUN}@example.com`; });
test.afterAll(cleanup);

// Someone who runs one organization, with one saved course (par 71).
async function start(page, { plan, holes = 18 } = {}) {
  n += 1; const tag = `new${test.info().workerIndex}x${n}`;
  const org = await seedOrg(tag, { plan }); await must('POST', '/owner/api/members', { body: { org_id: org.id, email: who } });
  const course = `Willow ${tag} ${RUN}`;
  await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: course, city: 'Springfield', state: 'IL', holes, pars: Object.fromEntries(HOLES.slice(0, holes).map((h) => [h.hole_number, h.hole_number === 2 ? 3 : 4])), force_new: true } });
  await page.goto(`/manage/wizard?org=${org.id}`); await expect(heading(page, 'What kind of day is it?')).toBeVisible({ timeout: 15000 });
  return { org, course };
}
const heading = (page, name) => page.getByRole('heading', { name });
const row = (page, name) => page.locator('.ev-row').filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) });
const next = (page) => page.getByRole('button', { name: /^Next/ }).click();
const pick = (page, group, name) => page.getByRole('group', { name: group, exact: true }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
const make = (page) => page.getByRole('button', { name: 'Make the event' }).click();
const events = async (org) => { const l = await must('GET', `/owner/api/orgs/${org.id}/events`); l.forEach((e) => trackEvent(e.id)); return l; };
async function where(page, course, { name = 'Riverbend Scramble', time } = {}) {
  await next(page); await expect(heading(page, 'Where and when?')).toBeVisible();
  await page.getByLabel('Name of the event').fill(name);
  await page.getByLabel('Course', { exact: true }).fill(course.slice(0, 12)); await row(page, course).click(); await expect(page.getByText('Par 71, 18 holes')).toBeVisible();
  if (time) await page.getByLabel(/time$/).fill(time);
}
// What the server has for the event this page landed on.
async function landed(page) {
  await expect(page).toHaveURL(/\/manage\/event\/[^/?]+$/, { timeout: 15000 }); const id = /event\/([^/?]+)/.exec(page.url())[1]; trackEvent(id);
  await expect(page.locator('.evp h1')).toBeVisible({ timeout: 15000 });
  return must('GET', `/owner/api/events/${id}`);
}
const names = (d) => d.teams.map((t) => t.team_name).sort();

test('N18 the first press gets there after the page looked: pressing again makes no second event; changed answers are told', async ({ page }) => {
  // The page hears that it failed; late() lets it arrive.
  const slow = async () => { let go; let used = false; await page.route('**/manage/api/orgs/*/events', async (r) => { const q = r.request(); if (used || q.method() !== 'POST') return r.fallback(); used = true; go = async () => { const x = await fetch(q.url(), { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-dev-email': who }, body: q.postData() }); expect(x.ok).toBe(true); }; return r.abort('connectionreset'); }); return () => go(); };
  const said = page.getByRole('alert'); let { org, course } = await start(page); await where(page, course); await next(page); await page.getByLabel('One team a line').fill('Oak: Ann\nElm: Ben');
  let late = await slow(); await make(page); await expect(said).toContainText("It won't be made twice"); await late(); await make(page);
  let d = await landed(page); expect(names(d)).toEqual(['Elm', 'Oak']); expect(await events(org)).toHaveLength(1);
  ({ org, course } = await start(page)); await where(page, course, { name: 'Spring Day' }); await next(page); await page.getByLabel('One team a line').fill('Oak: Ann'); late = await slow(); await make(page); await expect(said).toContainText("We can't tell"); await late();
  await page.goBack(); await page.getByLabel('Name of the event').fill('Autumn Day'); await next(page); await make(page); await expect(said).toContainText('Spring Day is made'); await expect(said).toContainText('Your first press got through after all');
  await page.getByRole('button', { name: 'Add the teams again' }).click(); d = await landed(page); expect(d.event.name).toBe('Spring Day'); expect(names(d)).toEqual(['Oak']); expect(await events(org)).toHaveLength(1);
});

test('N19 a nine-hole course picked by mistake, then an 18-hole one: 18 holes again; nine picked on purpose stays', async ({ page }) => {
  const { org, course } = await start(page); const short = `Alder ${RUN}${n}`; await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: short, holes: 9, pars: Object.fromEntries(HOLES.slice(0, 9).map((h) => [h.hole_number, 4])), force_new: true } });
  await page.reload(); await next(page); await page.getByLabel('Name of the event').fill('Outing'); const box = page.getByLabel('Course', { exact: true }); const nine = page.getByRole('button', { name: /^9 holes/ }); const all = page.getByRole('button', { name: /^18 holes/ });
  const to = async (name) => { await box.fill(name.slice(0, 12)); await row(page, name).click(); }; const change = () => page.getByRole('button', { name: /Change it$/ }).click();
  await to(short); await expect(nine).toHaveAttribute('aria-pressed', 'true'); await expect(all).toBeDisabled(); await change(); await to(course); await expect(page.getByText('Par 71, 18 holes')).toBeVisible(); await expect(all).toHaveAttribute('aria-pressed', 'true');
  await nine.click(); await change(); await to(course); await expect(nine).toHaveAttribute('aria-pressed', 'true'); await expect(page.getByText('9 holes').first()).toBeVisible();
  await all.click(); await next(page); await pick(page, "Who's playing", 'Later'); await make(page); expect((await landed(page)).event.holes).toBe(18);
});
