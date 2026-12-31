// FL-91: the two signed-in areas in a real browser. A customer sees their
// own organization and nothing of the owner's; the owner can open the same
// customer's screens from the owner area. On this computer x-dev-email says
// who is asking; the sign-in itself is covered by tests/admin-auth.test.mjs.
import { test, expect } from '@playwright/test';
import { checkServer, call, must, cleanup, seedOrg, seedEvent, setStatus, siteHeader, watchErrors, RUN } from './helpers.mjs';

const CUSTOMER = `zz-smoke-areas-${RUN}@example.com`;
let org; let other; let ev;

test.beforeAll(async () => {
  await checkServer();
  org = await seedOrg('areas');
  other = await seedOrg('areas-other');
  await must('POST', '/owner/api/members', { body: { org_id: org.id, email: CUSTOMER } });
  ({ ev } = await seedEvent(org, 'areas', { teams: [{ team_name: `zz-smoke Hawks ${RUN}`, players: ['Ann', 'Bob'] }] }));
  await must('POST', `/owner/api/events/${ev.id}/leaderboard-visibility`, { body: { visible: true } });
  await setStatus(ev.id, 'live');
});
test.afterAll(cleanup);

// Every screen of an area for one organization and one event.
const screens = (area) => [
  area, `${area}/org/${org.id}`, `${area}/wizard`, `${area}/event/${ev.id}`, `${area}/event/${ev.id}/qr-pack`,
  `${area}/event/${ev.id}/audit`, `${area}/event/${ev.id}/print`, `${area}/event/${ev.id}/sponsor-report`,
];

async function open(page, path) {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  await expect(page.locator('#root')).not.toBeEmpty();
  await expect(page.getByText("We can't find that page")).toHaveCount(0);
  const text = await page.locator('body').innerText();
  const html = await page.content();
  const links = await page.locator('a[href]').evaluateAll((l) => l.map((a) => a.getAttribute('href')));
  return { text, html, links };
}

test('a customer sees every screen of their own area and nothing of the owner', async ({ page }) => {
  const errs = watchErrors(page);
  const asked = [];
  page.on('request', (r) => asked.push(new URL(r.url()).pathname));
  await siteHeader(page, 'x-dev-email', CUSTOMER);
  for (const path of screens('/manage')) {
    const { text, html, links } = await open(page, path);
    expect(text, path).not.toMatch(/\badmin\b|\bowner\b|Booking requests|All organizations|New organization|Organizer logins|Course data key|founding rate|Only you can/i);
    expect(html, path).not.toMatch(/\/admin\b|owner\.fairwayslive|"\/owner/);
    expect(html, path).not.toContain(other.name);
    for (const href of links) expect(href, path).not.toMatch(/\/(owner|admin)\b/);
  }
  await page.goto('/manage');
  await page.getByText(org.name).first().click();
  await expect(page).toHaveURL(new RegExp(`/manage/org/${org.id}$`));
  await page.getByText('zz-smoke areas event').first().click();
  await expect(page).toHaveURL(new RegExp(`/manage/event/${ev.id}`));
  await expect(page.getByText(`zz-smoke Hawks ${RUN}`).first()).toBeVisible();
  expect(asked.filter((p) => /^\/(owner|admin|api\/admin)/.test(p))).toEqual([]);
  errs.check();
});

test('a customer who types the owner address gets the ordinary not-found page', async ({ page }) => {
  await siteHeader(page, 'x-dev-email', CUSTOMER);
  for (const path of ['/owner', `/owner/org/${org.id}`]) {
    const res = await page.goto(path);
    expect(res.status()).toBe(404);
    await expect(page.getByText("We can't find that page")).toBeVisible();
    expect(await page.content()).not.toMatch(/owner\//);
  }
  expect((await call('GET', `/owner/api/orgs/${org.id}`, { as: CUSTOMER })).status).toBe(403);
});

test('the owner opens a customer\'s group and event from the owner area', async ({ page }) => {
  const errs = watchErrors(page);
  for (const path of screens('/owner')) {
    const { links } = await open(page, path);
    for (const href of links) expect(href, path).not.toMatch(/\/(manage|admin)\b/);
  }
  await page.goto('/owner');
  await expect(page.getByText('Booking requests').first()).toBeVisible();
  await page.getByText(org.name).first().click();
  await expect(page).toHaveURL(new RegExp(`/owner/org/${org.id}$`));
  await page.getByText('zz-smoke areas event').first().click();
  await expect(page).toHaveURL(new RegExp(`/owner/event/${ev.id}`));
  await expect(page.getByText(`zz-smoke Hawks ${RUN}`).first()).toBeVisible();
  errs.check();
});

test('old admin links show the ordinary not-found page', async ({ page }) => {
  for (const path of ['/admin', '/admin/org/x', `/admin/event/${ev.id}`]) {
    await page.goto(path);
    await expect(page.getByText("We can't find that page")).toBeVisible();
    expect(await page.locator('body').innerText()).not.toMatch(/owner|admin/i);
  }
});
