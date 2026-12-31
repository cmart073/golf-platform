// FL-103: a new event in three questions, used as an organizer uses it, at
// phone size. Results are what the server saved.
import { test as base, expect } from '@playwright/test';
import { RUN, HOLES, checkServer, seedOrg, must, siteHeader, trackEvent, cleanup, watchErrors } from './helpers.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let who; let n = 0;
const test = base.extend({
  page: async ({ page }, use) => {
    if (0) who;
    // Never ask the course databases on the internet from a test.
    await page.route(/\/(manage|owner)\/api\/courses\/(scorecard|catalog|search)\?/, (r) => r.fulfill({ json: { found: false, configured: true, candidates: [], results: [] } }));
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


test('O1 the owner makes an event in the five steps, with a saved course', async ({ page }) => {
  const org = await seedOrg('own'); const course = `Willow own ${RUN}`;
  await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: course, holes: 18, pars: Object.fromEntries(HOLES.map((h) => [h.hole_number, h.hole_number === 2 ? 3 : 4])), force_new: true } });
  await page.goto(`/owner/wizard?org=${org.id}`); await expect(heading(page, 'Set up an event')).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: /Charity scramble/ }).click(); await page.getByLabel('Event name').fill('Owner Day'); await page.getByRole('button', { name: /Saved/ }).click(); await page.locator('.wiz-course-row', { hasText: course }).click();
  await expect(page.getByText('Total par 71')).toBeVisible(); await page.getByLabel('Hole 5 par').selectOption('5'); await page.getByRole('button', { name: /^Next/ }).click(); await page.getByRole('button', { name: /^Next/ }).click();
  await page.getByLabel('Teams list').fill('Oak, Ann, Ben\nElm, Cal, Dee'); await page.getByRole('button', { name: /^Next/ }).click(); await page.getByRole('button', { name: 'Create event' }).click(); await expect(heading(page, 'Owner Day is saved as a draft')).toBeVisible({ timeout: 15000 });
  const [ev] = await events(org); const d = await must('GET', `/owner/api/events/${ev.id}`); expect(names(d)).toEqual(['Elm', 'Oak']); expect(d.holes.find((h) => h.hole_number === 5).par).toBe(5); expect(d.event.start_type).toBe('shotgun');
});
test('O2 the owner adds a course by hand', async ({ page }) => {
  const org = await seedOrg('own2'); const name = `Fern ${RUN}`; await page.goto(`/owner/wizard?org=${org.id}`); await page.getByRole('button', { name: /Texas scramble/ }).click(); await page.getByLabel('Event name').fill('Owner Two');
  await page.getByPlaceholder('Course name, e.g. Kellogg').fill(name); await page.getByRole('button', { name: 'Search', exact: true }).click(); await page.getByRole('button', { name: 'add it by hand' }).click(); await page.getByRole('button', { name: 'Add', exact: true }).click(); await expect(page.getByText('Total par 72')).toBeVisible(); await expect(page.getByText(/We could not find this scorecard/)).toBeVisible();
});
