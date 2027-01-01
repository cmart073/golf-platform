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

test('L1 match with strokes', async ({ page }) => {
  const org = await seedOrg('lk1', { plan: 'foursome' });
  const ev = await round(org, { teams: [['Mike'], ['Dave', 2]] });
  await page.goto(ev.card); await page.locator('.sc-strokes').waitFor();
  await shot(page, 'L1a-before-start');
  await page.locator('#sc-full').getByRole('button', { name: 'Hole 4', exact: true }).click();
  await onHole(page, 4).waitFor(); await shot(page, 'L1b-hole-4', { full: false });
  for (let h = 1; h <= 5; h++) await save(ev, h, { Mike: PARS[h - 1], Dave: PARS[h - 1] });
  await page.reload(); await strip(page); await shot(page, 'L1c-standings');
  await page.setViewportSize({ width: 320, height: 640 }); await page.goto(ev.board); await page.locator('.lb-row').first().waitFor(); await shot(page, 'L1f-board-320'); await page.setViewportSize({ width: 412, height: 839 }); await page.goto(ev.card); await page.locator('.sc-strokes').waitFor();
  await page.locator('.sc-strokes summary').click();
  await page.getByRole('button', { name: "Does your club's card say other holes?" }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await shot(page, 'L1d-hole-handicaps', { full: false });
  await page.goto(ev.board); await page.locator('.lb-row').first().waitFor(); await shot(page, 'L1e-board');
});

test('L2 foursome, every game and presses', async ({ page }) => {
  const org = await seedOrg('lk2', { plan: 'foursome' });
  const ev = await round(org, { games: ['match_play', 'skins', 'net_skins', 'nassau', 'nine_points'], teams: [['Ann Longfellow'], ['Benjamin Carrington', 20], ['Cat', 3], ['Dan', 7]] });
  await page.goto(ev.card); await page.locator('.sc-strokes').waitFor(); await shot(page, 'L2a-before-start');
  for (let h = 1; h <= 12; h++) await save(ev, h, { 'Ann Longfellow': PARS[h - 1] - (h % 5 === 0 ? 1 : 0), 'Benjamin Carrington': PARS[h - 1] + 1, Cat: PARS[h - 1] + (h % 3 === 0 ? 1 : 0), Dan: PARS[h - 1] });
  await press(ev, 1, 'nassau_back', 11); await press(ev, 2, 'skins', 6); await press(ev, 3, 'match_play', 8);
  await page.reload(); await shot(page, 'L2b-hole', { full: false });
  await page.getByRole('button', { name: /press/i }).first().click().catch(() => {});
  await shot(page, 'L2c-press', { full: false });
  await page.reload(); await strip(page); await page.locator('.sc-strokes summary').click(); await shot(page, 'L2d-standings');
  await page.setViewportSize({ width: 320, height: 640 }); await page.reload(); await strip(page); await shot(page, 'L2e-standings-320');
  await page.setViewportSize({ width: 412, height: 839 });
  await page.goto(ev.board); await page.locator('.lb-row').first().waitFor(); await shot(page, 'L2f-board');
  for (let h = 13; h <= 18; h++) await save(ev, h, { 'Ann Longfellow': PARS[h - 1], 'Benjamin Carrington': PARS[h - 1] + 1, Cat: PARS[h - 1], Dan: PARS[h - 1] - (h === 15 ? 1 : 0) });
  await finish(ev);
  await page.goto(ev.card); await page.waitForTimeout(800); await shot(page, 'L2g-card-finished');
  await page.goto(`${ev.board}/results`); await page.locator('.rr-podium-spot').first().waitFor(); await shot(page, 'L2h-results');
  await as(page, org);
  await page.goto(`/manage/event/${ev.id}`); await page.waitForTimeout(1500); await page.getByText('Side games').first().click(); await shot(page, 'L2i-organizer');
  await page.setViewportSize({ width: 1000, height: 1200 });
  await page.goto(`/manage/event/${ev.id}/print`); await page.waitForTimeout(1500); await shot(page, 'L2j-print');
});

test('L3 wolf', async ({ page }) => {
  const org = await seedOrg('lk3', { plan: 'foursome' });
  const ev = await round(org, { games: ['stroke_play', 'wolf'], teams: [['Zed'], ['Amy', 4], ['Bob'], ['Cal', 9]] });
  await page.goto(ev.card); await page.locator('.sc-entry').waitFor(); await shot(page, 'L3a-before-start');
  const pick = (h, w, p) => must('POST', `/api/score/match/${ev.scorer_token}/wolf`, { body: { hole_number: h, wolf_team_id: ev.teams[w].id, partner_team_id: p == null ? null : ev.teams[p].id } });
  for (let h = 1; h <= 7; h++) { await pick(h, (h - 1) % 4, h % 3 === 0 ? null : h % 4); await save(ev, h, { Zed: PARS[h - 1], Amy: PARS[h - 1] + (h % 2), Bob: PARS[h - 1] + (h % 3 === 0 ? 1 : 0), Cal: PARS[h - 1] + 1 }); }
  await page.reload(); await shot(page, 'L3b-hole', { full: false }); await strip(page); await shot(page, 'L3c-standings');
  await page.goto(ev.board); await page.locator('.lb-row').first().waitFor(); await shot(page, 'L3d-board');
  for (let h = 8; h <= 18; h++) { await pick(h, (h - 1) % 4, h % 4); await save(ev, h, { Zed: PARS[h - 1], Amy: PARS[h - 1], Bob: PARS[h - 1] + 1, Cal: PARS[h - 1] }); }
  await finish(ev);
  await page.goto(`${ev.board}/results`); await page.locator('.rr-podium-spot').first().waitFor(); await shot(page, 'L3e-results');
});

test('L4 a blank hole, the TV and the embed', async ({ page }) => {
  const org = await seedOrg('lk4', { plan: 'foursome' });
  const ev = await round(org, { teams: [['Ann'], ['Ben']], hcp: false, holes: 9 });
  for (let h = 1; h <= 7; h++) await save(ev, h, { Ann: PARS[h - 1], ...(h === 3 || h === 5 ? {} : { Ben: PARS[h - 1] + (h === 2 ? 1 : 0) }) });
  await page.goto(ev.card); await page.locator('.sc-blank').first().waitFor(); await shot(page, 'L4a-blank-on');
  await strip(page); await shot(page, 'L4b-blank-standings');
  await page.goto(ev.embed); await page.locator('.emb-table').waitFor(); await shot(page, 'L4c-embed');
  await page.setViewportSize({ width: 1280, height: 720 }); await page.goto(ev.tv); await page.locator('.tv-row').first().waitFor(); await shot(page, 'L4d-tv', { full: false });
  await page.setViewportSize({ width: 412, height: 839 });
  for (let h = 8; h <= 9; h++) await save(ev, h, { Ann: PARS[h - 1], Ben: PARS[h - 1] });
  await finish(ev);
  await page.goto(ev.card); await page.locator('.sc-blank').first().waitFor(); await shot(page, 'L4e-blank-finished');
  await page.goto(`${ev.board}/results`); await page.locator('.rr-podium-spot').first().waitFor(); await shot(page, 'L4f-results');
});

test('L5 each on their own phone, and the event page', async ({ page }) => {
  const org = await seedOrg('lk5');
  const ev = await round(org, { games: ['stroke_play', 'net_skins'], mode: 'distributed', teams: [['Mike'], ['Dave', 5], ['Sam', 11]] });
  const full = await must('GET', `/owner/api/events/${ev.id}`);
  const t = (full.teams || []).find((x) => x.team_name === 'Dave');
  await page.goto(`/score/${t.access_token}`); await page.waitForTimeout(1500); await shot(page, 'L5a-own-card'); await page.locator('#sc-full').getByRole('button', { name: 'Hole 4', exact: true }).click(); await shot(page, 'L5a2-own-card-4', { full: false });
  const off = await round(org, { teams: [['Ann'], ['Ben', 3]], hcp: false });
  await as(page, org);
  await page.goto(`/manage/event/${off.id}?tab=teams&team=${off.teams[1].id}`); await page.getByText('not counted yet').first().waitFor();
  await page.getByText(/not counted yet/).first().click(); await shot(page, 'L5b-strokes-off');
  await page.goto(`/manage/event/${off.id}`); await page.waitForTimeout(1200); await shot(page, 'L5c-overview'); await page.goto(`/manage/event/${ev.id}?tab=teams&team=${t.id}`); await page.waitForTimeout(1200); await shot(page, 'L5d-team'); await page.goto(`/o/${org.slug}/season`); await page.waitForTimeout(1200); await shot(page, 'L5e-season');
});
