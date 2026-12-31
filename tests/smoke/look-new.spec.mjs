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
  n += 1; const tag = `pic${test.info().workerIndex}x${n}`;
  const org = await seedOrg(tag, { plan }); await must('POST', '/owner/api/members', { body: { org_id: org.id, email: who } });
  const course = `Willow ${tag} ${RUN}`;
  await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: course, city: 'Springfield', state: 'IL', holes: HOLES.slice(0, holes), pars: Object.fromEntries(HOLES.slice(0, holes).map((h) => [h.hole_number, h.hole_number === 2 ? 3 : 4])), force_new: true } });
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


const shot = async (page, name) => { await sleep(400); const b = (await page.screenshot({ type: 'jpeg', quality: 40, scale: 'css', fullPage: true })).toString('base64'); for (let i = 0; i < b.length; i += 6000) console.log(`SHOT ${name} ${i / 6000} ${b.slice(i, i + 6000)}`); };
test('P2 new event pictures', async ({ page }) => {
  const { course } = await start(page); await shot(page, 'new1'); await row(page, 'More formats').click(); await shot(page, 'new1-more'); await page.getByRole('button', { name: 'Change any of it' }).click(); await shot(page, 'new1-change'); await next(page); await next(page); await shot(page, 'new2-bad');
  await page.getByLabel('Name of the event').fill('Riverbend Scramble'); await page.getByLabel('Course', { exact: true }).fill(course.slice(0, 12)); await shot(page, 'new2-search'); await row(page, course).click(); await expect(page.getByText('Par 71, 18 holes')).toBeVisible(); await page.getByLabel(/time$/).fill('09:00'); await shot(page, 'new2'); await page.getByRole('button', { name: 'See the pars' }).click(); await shot(page, 'new2-pars'); await page.getByRole('button', { name: 'Add the hole handicaps' }).click(); await shot(page, 'new2-hcp');
  await next(page); await page.getByLabel('One team a line').fill('Magnolia: Mike, Dave, Tom, Joe\nCypress: Cal, Dee, Ray, Lou\nRedbud\nHickory: Ann, Ben'); await shot(page, 'new3'); await pick(page, "Who's playing", 'Type them in'); await shot(page, 'new3-type');
  await page.setViewportSize({ width: 1200, height: 800 }); await shot(page, 'new3-wide'); await page.goBack(); await shot(page, 'new2-wide'); await page.goForward(); await pick(page, "Who's playing", 'Paste a list'); await make(page); await landed(page); await sleep(800); await page.setViewportSize({ width: 412, height: 839 }); await shot(page, 'made');
});
