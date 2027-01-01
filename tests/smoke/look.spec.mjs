// THROWAWAY: pictures of the scoring screens for the log. Never release.
import { test, expect } from '@playwright/test';
import { RUN, checkServer, seedOrg, must, trackEvent, cleanup, siteHeader, tapScores, onHole } from './helpers.mjs';

test.beforeAll(checkServer);
test.afterAll(cleanup);
test.setTimeout(150000);
const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
let n = 0;
async function round(org, { games = ['match_play'], teams, hcp = true, holes = 18, mode = 'single' }) {
  const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `Made-up course ${++n} ${RUN}`, pars: Object.fromEntries(PARS.slice(0, holes).map((p, i) => [i + 1, p])), holes, force_new: true } });
  const slug = `zz-lk-${RUN}-${n}`;
  const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, { body: { name: `Saturday round ${n}`, slug, holes, course_id: course.id || course.course.id, enabled_games: games, scoring_mode: mode, use_handicaps: hcp, team_size: 1 } });
  trackEvent(ev.id);
  ev.teams = [];
  for (const [name, s] of teams) ev.teams.push(await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: name, players: [name], handicap_strokes: s || 0 } }));
  await must('POST', `/owner/api/events/${ev.id}/status`, { body: { status: 'live' } });
  return { ...ev, card: `/match/${ev.scorer_token}`, board: `/o/${org.slug}/e/${slug}`, embed: `/embed/o/${org.slug}/e/${slug}`, tv: `/o/${org.slug}/e/${slug}/tv` };
}
const save = (ev, h, row) => must('POST', `/api/score/match/${ev.scorer_token}/hole`, { body: { hole_number: h, scores: ev.teams.filter((t) => row[t.team_name] != null).map((t) => ({ team_id: t.id, strokes: row[t.team_name] })) } });
const press = (ev, i, game_type, hole_number) => must('POST', `/api/score/match/${ev.scorer_token}/press`, { body: { team_id: ev.teams[i].id, game_type, hole_number } });
const finish = (ev) => must('POST', `/api/score/match/${ev.scorer_token}/round`, { body: { action: 'finish' } });
async function shot(page, name, { full = true, h } = {}) {
  await page.waitForTimeout(700);
  const b = (await page.screenshot({ type: 'jpeg', quality: 55, scale: 'css', fullPage: full })).toString('base64');
  for (let i = 0; i < b.length; i += 6000) console.log(`SHOT ${name} ${i / 6000} ${b.slice(i, i + 6000)}`);
}
const strip = (page) => page.locator('button.sc-strip').click();
async function as(page, org) {
  const email = `zz-smoke-lk-${RUN}-${++n}@example.com`;
  await must('POST', '/owner/api/members', { body: { org_id: org.id, email } });
  await siteHeader(page, 'x-dev-email', email);
}
test('L1 only Nassau', async ({ page }) => {
  const org = await seedOrg('lp1', { plan: 'foursome' });
  const ev = await round(org, { games: ['nassau', 'skins'], teams: [['Mike'], ['Dave']], hcp: false });
  for (let h = 1; h <= 18; h++) await save(ev, h, { Mike: PARS[h - 1], ...(h === 9 || h === 18 ? {} : { Dave: h < 5 ? PARS[h - 1] - 1 : h === 7 ? 9 : PARS[h - 1] }) });
  await press(ev, 0, 'nassau_back', 12);
  await page.goto(ev.card); await page.locator('button.sc-strip').waitFor(); await strip(page); await shot(page, 'P1-card');
  await page.goto(ev.board); await page.locator('.lb-row').first().waitFor(); await shot(page, 'P2-board');
  await finish(ev); await page.waitForTimeout(6000); await page.goto(`${ev.board}/results`); await page.locator('.rr-podium-spot').first().waitFor({ timeout: 20000 }); await shot(page, 'P3-results');
  await page.setViewportSize({ width: 1280, height: 720 }); await page.goto(ev.tv); await page.locator('.tv-row').first().waitFor(); await shot(page, 'P4-tv', { full: false });
});
test('L2 start and trip on nine', async ({ page }) => {
  const org = await seedOrg('lp2', { plan: 'crew' });
  const ev = await round(org, { teams: [['Mike', 3], ['Dave', 14]] }); await save(ev, 1, { Mike: 4, Dave: 5 }); await finish(ev);
  await page.goto(`/group/${ev.scorer_token}/start`); await page.getByRole('button', { name: /Course, holes and strokes/ }).click(); await page.getByRole('button', { name: '9 holes', exact: true }).click(); await page.getByRole('button', { name: /Course, holes and strokes/ }).click(); await shot(page, 'P5-start');
  const trip = await seedOrg('lp3', { plan: 'trip' }); const day = await round(trip, { games: ['stroke_play'], teams: [['Ann'], ['Ben', 14], ['Cat']] });
  for (let h = 1; h <= 18; h++) await save(day, h, { Ann: PARS[h - 1], Ben: PARS[h - 1] + 1, Cat: PARS[h - 1] + (h === 1 ? 3 : 0) }); await must('POST', `/owner/api/events/${day.id}/status`, { body: { status: 'completed' } });
  await page.goto(day.card); await page.getByLabel('Playing a different course').check(); await page.getByLabel('Day 2 holes').selectOption('9'); await page.getByText('all the strokes fall').scrollIntoViewIfNeeded(); await shot(page, 'P6-trip');
  await page.getByLabel('Course name').fill('Short nine'); await page.getByRole('button', { name: 'Start Day 2' }).click(); await page.waitForURL((u) => !u.pathname.includes(day.scorer_token)); const t2 = page.url().split('/match/')[1].split(/[?#/]/)[0];
  const c = await must('GET', `/api/score/match/${t2}/context`); trackEvent(c.event.id); for (let h = 1; h <= 9; h++) await must('POST', `/api/score/match/${t2}/hole`, { body: { hole_number: h, scores: c.teams.filter((t) => t.team_name !== 'Cat').map((t) => ({ team_id: t.id, strokes: 4 })) } });
  await must('POST', `/owner/api/events/${c.event.id}/status`, { body: { status: 'completed' } }); await page.waitForTimeout(6000);
  await page.goto(day.board); await page.getByText('Total', { exact: true }).first().click().catch(() => {}); await page.waitForTimeout(800); await shot(page, 'P7-total');
  await page.goto(`${day.board}/results`); await page.locator('.rr-podium-spot').first().waitFor({ timeout: 20000 }); await shot(page, 'P8-results');
});
test('L3 wolf pick-up, skins over, event page question', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const org = await seedOrg('lp4', { plan: 'foursome' });
  const ev = await round(org, { games: ['wolf', 'skins', 'nine_points'], teams: [['Amy'], ['Bob'], ['Cal'], ['Dee']], hcp: false, holes: 9 });
  await must('POST', `/api/score/match/${ev.scorer_token}/wolf`, { body: { hole_number: 1, wolf_team_id: ev.teams[0].id, partner_team_id: ev.teams[1].id } }).catch((e) => console.log('wolf', e.message));
  for (let h = 1; h <= 9; h++) await save(ev, h, h === 1 ? { Bob: 4, Cal: 6, Dee: 5 } : h === 9 ? { Bob: 4 } : { Amy: 4, Bob: 4, Cal: 5, Dee: 5 });
  await page.goto(ev.card); await page.locator('button.sc-strip').waitFor(); await strip(page); await shot(page, 'P9-wolf');
  await as(page, org); await page.goto(`/manage/event/${ev.id}`); await page.getByRole('button', { name: 'Finish the event' }).click(); await shot(page, 'P10-ask', { full: false });
  await page.getByText('Not yet').or(page.getByText('Wait for them')).first().click();
});
test('L4 new event, only side games', async ({ page }) => {
  const org = await seedOrg('lp5', { plan: 'crew' }); await as(page, org); await page.goto(`/manage/wizard?org=${org.id}`); await page.getByText('Skins game').first().click(); await page.getByRole('button', { name: 'Change any of it' }).click(); await shot(page, 'P11-new');
});
