// FL-107 and FL-108 on the real screens: who gets a stroke where, moving the
// strokes to the club's own holes, a hole left blank, a match on every board,
// and strokes on the event page. Made-up data, local server only.
import { test, expect } from '@playwright/test';
import { RUN, checkServer, seedOrg, must, trackEvent, cleanup, siteHeader, tapScores, onHole, watchErrors, unreadable } from './helpers.mjs';

test.beforeAll(checkServer);
test.afterAll(cleanup);
test.setTimeout(90000);
const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
let n = 0;

async function round(org, { games = ['match_play'], teams, hcp = true, holes = 18 }) {
  const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `zz-st ${RUN} ${++n}`, pars: Object.fromEntries(PARS.slice(0, holes).map((p, i) => [i + 1, p])), holes, force_new: true } });
  const slug = `zz-st-${RUN}-${n}`;
  const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, { body: { name: `zz-st ${n}`, slug, holes, course_id: course.id || course.course.id, enabled_games: games, scoring_mode: 'single', use_handicaps: hcp, team_size: 1 } });
  trackEvent(ev.id);
  ev.teams = [];
  for (const [name, strokes] of teams) ev.teams.push(await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: name, players: [name], handicap_strokes: strokes || 0 } }));
  await must('POST', `/owner/api/events/${ev.id}/status`, { body: { status: 'live' } });
  return { ...ev, card: `/match/${ev.scorer_token}`, board: `/o/${org.slug}/e/${slug}`, embed: `/embed/o/${org.slug}/e/${slug}`, tv: `/o/${org.slug}/e/${slug}/tv` };
}
const save = (ev, h, row) => must('POST', `/api/score/match/${ev.scorer_token}/hole`, { body: { hole_number: h, scores: ev.teams.filter((t) => row[t.team_name] != null).map((t) => ({ team_id: t.id, strokes: row[t.team_name] })) } });
const strokes = (page) => page.locator('.sc-strokes');
const flat = async (l) => (await l.innerText()).replace(/\s+/g, ' ');

test('ST01 the card says who gets a stroke where, before the first score and on the hole', async ({ page }) => {
  const errors = watchErrors(page);
  const org = await seedOrg('st1', { plan: 'foursome' });
  const ev = await round(org, { teams: [['Mike'], ['Dave', 2]] });
  await page.goto(ev.card);
  await expect(strokes(page).getByText('Dave gets a stroke on 4 and 13.')).toBeVisible();
  await expect(page.getByText('stroke here')).toHaveCount(0);
  await expect(page.locator('#sc-full td.sc-dot')).toHaveCount(2);
  await page.locator('#sc-full').getByRole('button', { name: 'Hole 4', exact: true }).click();
  await expect(onHole(page, 4)).toBeVisible();
  await expect(page.locator('.sc-player').filter({ hasText: 'Dave' })).toContainText('a stroke here');
  await expect(page.locator('.sc-player').filter({ hasText: 'Mike' })).not.toContainText('stroke');
  await tapScores(page, 4, { Mike: 5, Dave: 5 });
  await page.locator('button.sc-strip').click();
  await expect.poll(() => flat(page.locator('.ms-standings'))).toContain('Dave 1 hole won');
  await expect(strokes(page).getByText('Dave gets a stroke on 4 and 13.')).toBeHidden(); // behind its heading now
  await strokes(page).getByText('Strokes: who gets them, and where').click();
  await expect(strokes(page).getByText('Dave gets a stroke on 4 and 13.')).toBeVisible();
  errors.check();
});

test('ST02 the group moves the strokes to its club\'s holes: says what is wrong, then it counts everywhere', async ({ page }) => {
  const org = await seedOrg('st2', { plan: 'foursome' });
  const ev = await round(org, { teams: [['Mike'], ['Dave', 1]], holes: 9 });
  await save(ev, 1, { Mike: 4, Dave: 4 });
  await page.goto(ev.card);
  await strokes(page).getByText('Strokes: who gets them, and where').click();
  await page.getByRole('button', { name: "Does your club's card say other holes?" }).click();
  const sheet = page.getByRole('dialog', { name: 'Hole handicaps' });
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet.getByRole('alert')).toHaveText('Hole 1 needs a number from 1 to 18.');
  for (let h = 1; h <= 9; h++) await sheet.getByLabel(`Hole ${h}`, { exact: true }).fill(String(h === 9 ? 1 : h));
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet.getByRole('alert')).toHaveText('Holes 1 and 9 both have 1. Each number is used once.');
  await sheet.getByLabel('Hole 9', { exact: true }).fill('17');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  await expect(strokes(page).getByText('Dave gets a stroke on 1.')).toBeVisible();
  await page.reload();
  await page.locator('button.sc-strip').click();
  await expect.poll(() => flat(page.locator('.ms-standings'))).toContain('Dave 1 hole won');
  await page.goto(ev.board);
  await expect(page.locator('.lb-row').first()).toContainText('Dave');
});

test('ST03 a hole left blank: said on the card while the round is on, lost when it is finished', async ({ page }) => {
  const org = await seedOrg('st3', { plan: 'foursome' });
  const ev = await round(org, { teams: [['Ann'], ['Ben']], hcp: false, holes: 9 });
  for (let h = 1; h <= 9; h++) await save(ev, h, { Ann: PARS[h - 1], ...(h === 5 ? {} : { Ben: PARS[h - 1] }) });
  await page.goto(ev.card);
  await expect(page.getByText('Hole 5 has no score for Ben. It counts as lost in the match when the round is finished.')).toBeVisible();
  await page.locator('button.sc-strip').click();
  expect(await flat(page.locator('.ms-standings'))).toContain('Ann 4 holes won');
  await must('POST', `/api/score/match/${ev.scorer_token}/round`, { body: { action: 'finish' } });
  await page.reload();
  await expect(page.getByText('Hole 5 has no score for Ben. It counts as lost in the match.')).toBeVisible();
  await page.goto(`${ev.board}/results`);
  await expect(page.locator('.rr-podium-spot').first()).toContainText('Ann');
  await expect(page.locator('.rr-podium-spot').first()).toContainText('5 holes won');
});

test('ST04 a match on the leaderboard, the TV and the embed: most holes won is first, not fewest strokes', async ({ page }) => {
  const errors = watchErrors(page);
  const org = await seedOrg('st4', { plan: 'foursome' });
  const ev = await round(org, { teams: [['Ben'], ['Ann']], hcp: false, holes: 9 });
  for (let h = 1; h <= 9; h++) await save(ev, h, { Ben: PARS[h - 1], Ann: h < 3 ? PARS[h - 1] - 1 : h === 3 ? 7 : PARS[h - 1] });
  await page.goto(ev.board);
  await expect(page.getByText('Ranked by holes won. A halved hole is half.')).toBeVisible();
  await expect(page.locator('.lb-row').first()).toContainText(/Ann[\s\S]*5[\s\S]*\+2/);
  await page.goto(ev.tv);
  await expect(page.locator('.tv-row').first()).toContainText('Ann');
  await expect(page.getByText('HOLES WON')).toBeVisible();
  await page.goto(ev.embed);
  await expect(page.locator('.emb-table tbody tr').first()).toContainText('5 holes won');
  errors.check();
});

test('ST05 the event page: strokes that don\'t count say so, and one tap counts them', async ({ page }) => {
  const org = await seedOrg('st5', { plan: 'foursome' });
  const ev = await round(org, { teams: [['Ann'], ['Ben', 1]], hcp: false, holes: 9 });
  await save(ev, 4, { Ann: 5, Ben: 5 });
  const as = `zz-smoke-st-${RUN}@example.com`;
  await must('POST', '/owner/api/members', { body: { org_id: org.id, email: as } });
  await siteHeader(page, 'x-dev-email', as);
  await page.goto(`/manage/event/${ev.id}?tab=teams&team=${ev.teams[1].id}`);
  await page.getByText('1 stroke, not counted yet').click();
  await page.getByRole('button', { name: 'Count strokes' }).click();
  await expect(page.getByText('1 stroke, not counted yet')).toHaveCount(0);
  await page.goto(ev.card);
  await expect(strokes(page)).toBeVisible();
  await page.locator('button.sc-strip').click();
  await expect.poll(() => flat(page.locator('.ms-standings'))).toContain('Ben 1 hole won');
});

test('ST06 small phone: the new parts fit, can be read and can be hit', async ({ page }) => {
  const org = await seedOrg('st6', { plan: 'foursome' });
  const ev = await round(org, { games: ['match_play', 'skins', 'net_skins', 'nassau', 'nine_points'], teams: [['Ann Longfellow'], ['Benjamin Carrington', 20], ['Cat', 3], ['Dan', 7]] });
  for (let h = 1; h <= 11; h++) await save(ev, h, { 'Ann Longfellow': PARS[h - 1], 'Benjamin Carrington': PARS[h - 1] + 1, Cat: PARS[h - 1], Dan: PARS[h - 1] });
  await must('POST', `/api/score/match/${ev.scorer_token}/press`, { body: { team_id: ev.teams[1].id, game_type: 'nassau_back', hole_number: 11 } });
  for (const width of [320, 412]) {
    await page.setViewportSize({ width, height: 740 });
    await page.goto(ev.card);
    await page.locator('button.sc-strip').click();
    await strokes(page).getByText('Strokes: who gets them, and where').click();
    await expect(strokes(page).getByText(/Benjamin Carrington gets a stroke on every hole, and one more on/).first()).toBeVisible();
    await expect(page.locator('.ms-standings').getByText('Press by Benjamin Carrington: Back 9, holes 11 to 18')).toBeVisible();
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(await fits(), `card at ${width}`).toBeLessThanOrEqual(0);
    const mine = (await page.locator('.ms-standings, .sc-strokes, .sc-player-name, .sc-dot-key').allInnerTexts()).join(' ');
    expect((await unreadable(page)).filter((x) => { const text = x.replace(/: [\d.]+$/, ''); return text.length > 1 && mine.includes(text); }), `readable at ${width}`).toEqual([]);
    await page.getByRole('button', { name: "Does your club's card say other holes?" }).click();
    const small = await page.evaluate(() => [...document.querySelectorAll('.sc-strokes summary, .sc-link, .sc-order input, .sc-sheet button')].map((e) => [e.innerText || e.tagName, e.getBoundingClientRect()]).filter(([, r]) => r.height < 44 || r.width < 44).map(([t, r]) => `${t} ${Math.round(r.width)}x${Math.round(r.height)}`));
    expect(small, `big enough at ${width}`).toEqual([]);
    expect(await page.locator('.sc-sheet > div').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    await page.getByRole('button', { name: 'Not now' }).click();
    await page.goto(ev.board);
    await expect(page.getByText('Press by Benjamin Carrington: Back 9, holes 11 to 18')).toBeVisible();
    expect(await fits(), `board at ${width}`).toBeLessThanOrEqual(0);
  }
});

test('ST07 the printout: every press stands under its own game', async ({ page }) => {
  const org = await seedOrg('st7', { plan: 'foursome' });
  const ev = await round(org, { games: ['match_play', 'skins'], teams: [['Ann'], ['Ben']], hcp: false, holes: 9 });
  for (let h = 1; h <= 9; h++) await save(ev, h, { Ann: PARS[h - 1], Ben: PARS[h - 1] + (h === 7 ? 1 : 0) });
  await must('POST', `/api/score/match/${ev.scorer_token}/press`, { body: { team_id: ev.teams[1].id, game_type: 'skins', hole_number: 6 } });
  await must('POST', `/api/score/match/${ev.scorer_token}/press`, { body: { team_id: ev.teams[1].id, game_type: 'match_play', hole_number: 5 } });
  const as = `zz-smoke-st7-${RUN}@example.com`;
  await must('POST', '/owner/api/members', { body: { org_id: org.id, email: as } });
  await siteHeader(page, 'x-dev-email', as);
  await page.goto(`/manage/event/${ev.id}/print`);
  await expect(page.getByRole('heading', { name: 'Match Play' })).toBeVisible();
  const text = (await page.locator('.print-page').innerText()).toLowerCase();
  const at = ['\nskins\n', 'press by ben: holes 6 to 9', '\nmatch play\n', 'press by ben: holes 5 to 9'].map((x) => text.indexOf(x));
  expect(at.every((x) => x >= 0), `all there: ${at}`).toBe(true);
  expect(at, 'in this order').toEqual([...at].sort((a, b) => a - b));
});
