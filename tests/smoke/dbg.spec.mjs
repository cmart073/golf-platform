// FL-94: the start page. Two names and one button, every old link still
// lands here, and a start that is refused never costs what was typed. Each
// test does what a golfer does, then looks at the screen or at what the
// server saved.
import { test, expect } from '@playwright/test';
import { RUN, HOLES, testIp, checkServer, seedOrg, seedEvent, setStatus, must, cleanup, trackEvent, watchErrors, siteHeader, bookPlan } from './helpers.mjs';

test.use({ actionTimeout: 15000 });
test.beforeAll(checkServer);
test.afterAll(cleanup);

const you = (page) => page.getByLabel('You', { exact: true });
const buddy = (page) => page.getByLabel('Your buddy', { exact: true });
const go = (page) => page.getByRole('button', { name: 'Start our round' });
const ready = (page) => page.getByRole('heading', { name: /on the tee/ });
const more = (page) => page.getByText('Course, holes, strokes and group name');
const visitor = (page) => siteHeader(page, 'CF-Connecting-IP', testIp());

// The round behind the ready screen's button, as the server has it.
async function saved(page) {
  await expect(ready(page)).toBeVisible();
  const href = await page.getByRole('link', { name: 'Open the scorecard' }).getAttribute('href');
  const c = await must('GET', `/api/score/match/${href.split('/match/')[1]}/context`);
  trackEvent(c.event.id);
  return c;
}
// The server lists the players by name.
const teamsOf = (c) => c.teams.map((t) => t.team_name).sort();

async function seedCourse(tag, name, pars) {
  const org = await seedOrg(tag);
  await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name, holes: pars.length, pars: Object.fromEntries(pars.map((p, i) => [i + 1, p])), force_new: true } });
}
const NINE = [5, 3, 4, 4, 5, 3, 4, 4, 5];

test('N19 a picked course, and pars typed by hand, are still there after a look at the Terms', async ({ page }) => {
  const name = `zz Termscourse ${RUN}`;
  await seedCourse('startterms', name, NINE);
  const look = async () => {
    await page.getByRole('main').getByRole('link', { name: 'Terms' }).click();
    await expect(page).toHaveURL(/\/terms$/);
    console.log('DBG terms', await page.evaluate(() => [document.querySelector('h1')?.textContent, performance.getEntriesByType('navigation').length, performance.now()].join('|'))); await page.goBack();
    await expect(you(page)).toHaveValue('zz Mike'); console.log('DBG back', await page.evaluate(() => [document.querySelector('.s-more')?.open, document.querySelector('#course-note')?.textContent, performance.now(), document.querySelector('[name=holes]:checked')?.value].join('|')));
  };
  await visitor(page);
  await page.goto('/start');
  await you(page).fill('zz Mike');
  await buddy(page).fill('zz Dave');
  await more(page).click();
  await page.getByLabel('Course (optional)').fill(name.slice(0, 14));
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await look();
  // The closed part is open, so the course can be seen.
  await expect(page.getByText('par 37, 9 holes', { exact: false })).toBeVisible();
  await go(page).click();
  expect((await saved(page)).holes.map((h) => h.par)).toEqual(NINE);

  await page.getByRole('button', { name: 'Start another round' }).click();
  await you(page).fill('zz Mike');
  await buddy(page).fill('zz Dave');
  await more(page).click();
  await page.getByLabel('9', { exact: true }).check();
  await page.getByRole('button', { name: /Type in your course/ }).click();
  await page.getByLabel('Hole 1 par').selectOption('5');
  await page.getByLabel('Hole 2 par').selectOption('3');
  await look();
  await expect(page.getByLabel('Hole 1 par')).toHaveValue('5');
  await go(page).click();
  expect((await saved(page)).holes.slice(0, 3).map((h) => h.par)).toEqual([5, 3, 3]);
});

