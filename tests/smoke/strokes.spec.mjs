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

async function round(org, { games = ['match_play'], teams, hcp = true, holes = 18, mode = 'single', starts = null, size = 1 }) {
  const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `zz-st ${RUN} ${++n}`, pars: Object.fromEntries(PARS.slice(0, holes).map((p, i) => [i + 1, p])), holes, force_new: true } });
  const slug = `zz-st-${RUN}-${n}`;
  const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, { body: { name: `zz-st ${n}`, slug, holes, course_id: course.id || course.course.id, enabled_games: games, scoring_mode: mode, use_handicaps: hcp, team_size: size, ...(starts ? { start_type: 'shotgun', shotgun_start: true } : {}) } });
  trackEvent(ev.id);
  ev.teams = [];
  for (const [i, [name, strokes]] of teams.entries()) ev.teams.push(await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: name, players: size > 1 ? Array.from({ length: size }, (_, k) => `${name} ${k + 1}`) : [name], handicap_strokes: strokes || 0, ...(starts ? { starting_hole: starts[i] } : {}) } }));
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

test('ST08 only Nassau picked: the one who won the Nassau is on top of every board', async ({ page }) => {
  const errors = watchErrors(page);
  const org = await seedOrg('st8', { plan: 'foursome' });
  const ev = await round(org, { games: ['nassau'], teams: [['Mike'], ['Dave']], hcp: false });
  // Mike takes fewer strokes, Dave wins more holes.
  for (let h = 1; h <= 18; h++) await save(ev, h, { Mike: PARS[h - 1], Dave: h < 4 ? PARS[h - 1] - 1 : h === 7 ? 9 : PARS[h - 1] });
  await page.goto(ev.board);
  await expect(page.getByText('Ranked by the overall match of the Nassau.')).toBeVisible();
  await expect(page.locator('.lb-row').first()).toContainText(/Dave[\s\S]*2 up[\s\S]*\+3/);
  await expect(page.locator('.lb-row').nth(1)).toContainText(/Mike[\s\S]*2 down/);
  // "2 down" stays on one line, here and on the TV.
  const tall = (sel) => page.locator(sel).evaluateAll((l) => l.map((x) => Math.round(x.getBoundingClientRect().height))).then((l) => l[1] - l[0]);
  expect(await tall('.lb-jm-pts-val')).toBe(0);
  await page.goto(ev.tv); await expect(page.locator('.tv-row').first()).toContainText(/Dave[\s\S]*2 up/); expect(await tall('.tv-topar')).toBe(0);
  await page.goto(ev.embed); await expect(page.locator('.emb-table tbody tr').first()).toContainText('2 up');
  await must('POST', `/owner/api/events/${ev.id}/status`, { body: { status: 'completed' } });
  await expect.poll(async () => { await page.goto(`${ev.board}/results`); return flat(page.locator('.rr-page')); }, { timeout: 20000, intervals: [1000] }).toContain('FINAL RESULTS');
  await expect(page.locator('.rr-podium-spot').first()).toContainText(/Dave[\s\S]*2 up/);
  await expect(page.locator('.rr-winners')).toContainText('Back 9: halved');
  errors.check();
});

test('ST09 nine holes after eighteen: the start page says all the strokes fall on them, and the group changes it', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const org = await seedOrg('st9', { plan: 'crew' });
  const ev = await round(org, { teams: [['Mike'], ['Dave', 14]] });
  await save(ev, 1, { Mike: 4, Dave: 5 }); await must('POST', `/owner/api/events/${ev.id}/status`, { body: { status: 'completed' } });
  await page.goto(`/group/${ev.scorer_token}/start`);
  const note = page.locator('.gh-nine'); const course = page.locator('.ev-row').filter({ hasText: 'Course, holes and strokes' });
  await expect(course).toBeVisible(); await expect(note).toHaveCount(0);
  await course.click(); await page.getByRole('button', { name: '9 holes', exact: true }).click(); await course.click();
  await expect(note).toContainText('Nine holes, and all the strokes fall on them'); await expect(note).toContainText('Dave 14. That\u2019s from 18 holes last time.');
  expect(await unreadable(page, '.gh-nine')).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await note.getByRole('button', { name: 'Change the strokes' }).click(); await page.getByLabel('Dave strokes').fill('7');
  await expect(note).toContainText('Dave 7.'); await expect(note).not.toContainText('last time');
  await page.getByRole('button', { name: 'Start our round' }).click(); await expect(onHole(page, 1)).toBeVisible({ timeout: 15000 });
  const c = await must('GET', `/api/score/match/${/\/match\/([^/?#]+)/.exec(page.url())[1]}/context`); trackEvent(c.event.id);
  expect([c.event.holes, ...c.teams.map((t) => `${t.team_name} ${t.handicap_strokes}`)]).toEqual([9, 'Dave 7', 'Mike 0']);
});

test('ST10 a trip\'s next day on nine holes: says so, and takes the strokes they type', async ({ page }) => {
  const org = await seedOrg('st10', { plan: 'trip' });
  const ev = await round(org, { teams: [['Mike'], ['Dave', 14]] });
  await save(ev, 1, { Mike: 4, Dave: 5 }); await must('POST', `/owner/api/events/${ev.id}/status`, { body: { status: 'completed' } });
  await page.goto(ev.card); await page.getByLabel('Playing a different course').check();
  await expect(page.getByText('all the strokes fall on them')).toHaveCount(0);
  await page.getByLabel('Course name').fill('zz Short nine'); await page.getByLabel('Day 2 holes').selectOption('9');
  await expect(page.getByText('Day 2 is 9 holes, and all the strokes fall on them.')).toBeVisible();
  await expect(page.getByLabel('Dave strokes')).toHaveValue('14'); await expect(page.getByLabel('Mike strokes')).toHaveCount(0);
  await page.getByLabel('Dave strokes').fill('7'); await page.getByRole('button', { name: 'Start Day 2' }).click();
  await page.waitForURL((u) => u.pathname.startsWith('/match/') && !u.pathname.includes(ev.scorer_token), { timeout: 15000 });
  await expect(strokes(page)).toContainText('Dave gets a stroke on', { timeout: 15000 });
  const c = await must('GET', `/api/score/match/${/\/match\/([^/?#]+)/.exec(page.url())[1]}/context`); trackEvent(c.event.id);
  expect([c.event.holes, c.teams.find((t) => t.team_name === 'Dave').handicap_strokes]).toEqual([9, 7]);
});

test('ST11 finishing decides a match: both finish questions say so, and the event page has the right winner at once', async ({ page }) => {
  const org = await seedOrg('st11', { plan: 'foursome' });
  const ev = await round(org, { teams: [['Ann'], ['Ben']], hcp: false, holes: 9 });
  // Ben leads 4 to 3 and has no score on 8 and 9.
  for (let h = 1; h <= 9; h++) await save(ev, h, { Ann: h < 5 ? 5 : 4, ...(h > 7 ? {} : { Ben: h < 5 ? 4 : 5 }) });
  const words = 'Holes 8 and 9 have no score for Ben. They count as lost in the match.';
  await page.goto(ev.card);
  const asked = new Promise((done) => page.once('dialog', async (d) => { done(d.message()); await d.dismiss(); }));
  await page.getByRole('button', { name: 'Finish round' }).click(); expect(await asked).toContain(words);
  // Somebody has the leaderboard open, so the public answer is kept and old.
  const watch = async () => { await page.request.get(`/api/public/org/${org.slug}/event/${ev.board.split('/').pop()}/leaderboard`); };
  const as = `zz-smoke-st11-${RUN}@example.com`; await must('POST', '/owner/api/members', { body: { org_id: org.id, email: as } }); await siteHeader(page, 'x-dev-email', as);
  await page.goto(`/manage/event/${ev.id}`); await expect(page.getByText('1. Ben')).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'Finish the event' }).click(); await expect(page.locator('.sc-sheet')).toContainText(words);
  await watch(); await expect(page.locator('.sc-sheet .ev-yes')).toBeEnabled(); await page.waitForTimeout(1100); await page.locator('.sc-sheet .ev-yes').click();
  await expect(page.getByText('Pass it on')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.evp h2').first()).toHaveText('Ann wins');
});

test('ST12 an outing, stroke play: a team with a hole missing hears it first, and its score still shows', async ({ page }) => {
  const org = await seedOrg('st12', { plan: 'full' });
  const ev = await round(org, { games: ['stroke_play'], teams: [['Oak'], ['Elm'], ['Birch']], hcp: false, holes: 9, mode: 'distributed' });
  // Oak is lowest, and has no score on 5.
  const own = (i, h, v) => must('POST', `/api/score/${ev.teams[i].access_token}/hole`, { body: { hole_number: h, strokes: v } });
  for (let h = 1; h <= 9; h++) { if (h !== 5) await own(0, h, PARS[h - 1]); await own(1, h, PARS[h - 1] + (h < 3 ? 1 : 0)); await own(2, h, PARS[h - 1] + (h < 4 ? 1 : 0)); }
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(`/score/${ev.teams[0].access_token}`);
  await expect(page.locator('.sc-blank')).toHaveText('Hole 5 has no score. Without one you get no place in stroke play.', { timeout: 15000 });
  await page.goto(`/score/${ev.teams[1].access_token}`); await expect(page.locator('.sc-entry')).toBeVisible({ timeout: 15000 }); await expect(page.locator('.sc-blank')).toHaveCount(0);
  await page.goto(ev.board); await expect(page.locator('.lb-row').first()).toContainText('Oak'); await expect(page.locator('.lb-missed')).toHaveCount(0);
  const as = `zz-smoke-st12-${RUN}@example.com`; await must('POST', '/owner/api/members', { body: { org_id: org.id, email: as } }); await siteHeader(page, 'x-dev-email', as);
  await page.goto(`/manage/event/${ev.id}`); await page.getByRole('button', { name: 'Finish the event' }).click({ timeout: 15000 });
  await expect(page.locator('.sc-sheet')).toContainText('Hole 5 has no score for Oak. Without one Oak gets no place in stroke play.');
  await page.waitForTimeout(1100); await page.locator('.sc-sheet .ev-yes').click(); await expect(page.getByText('Pass it on')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.evp h2').first()).toHaveText('Elm wins');
  const note = 'Oak has no place: no score on hole 5. Stroke play needs a score on every hole.';
  await expect(page.getByText(note)).toBeVisible();
  await page.waitForTimeout(6000); // the public answer is kept for five seconds
  await page.goto(ev.board); const rows = page.locator('.lb-row');
  await expect(rows.first()).toContainText('Elm'); await expect(rows.last()).toContainText('Oak'); await expect(rows.last()).toContainText('E'); await expect(page.locator('.lb-missed')).toHaveText(note);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.goto(`${ev.board}/results`); await expect(page.locator('.rr-podium-spot')).toHaveCount(2); await expect(page.locator('.rr-page')).toContainText(note);
  await page.goto(ev.embed); await expect(page.locator('tbody tr').last()).toContainText('–');
});

test('ST13 the start page says which game decides when a main game and a side game are picked', async ({ page }) => {
  const org = await seedOrg('st13', { plan: 'crew' });
  const ev = await round(org, { games: ['stroke_play'], teams: [['Mike'], ['Dave']], hcp: false, holes: 9 });
  await save(ev, 1, { Mike: 4, Dave: 5 }); await must('POST', `/owner/api/events/${ev.id}/status`, { body: { status: 'completed' } });
  await page.setViewportSize({ width: 320, height: 700 }); await page.goto(`/group/${ev.scorer_token}/start`);
  const games = page.getByRole('group', { name: 'Game' }); const line = page.getByText('Stroke play decides who won. Nassau is on the side.');
  await games.getByRole('button', { name: 'Nassau', exact: true }).click({ timeout: 15000 }); await expect(line).toBeVisible();
  await games.getByRole('button', { name: 'Stroke play' }).click(); await expect(page.getByText('on the side')).toHaveCount(0);
  await games.getByRole('button', { name: 'Stroke play' }).click(); await expect(line).toBeVisible();
});

test('ST14 eighteen teams in a shotgun, one hole each: no false lines on the card, and both answers of the finish question are on the screen', async ({ page }) => {
  const org = await seedOrg('st14', { plan: 'trip' }); const names = Array.from({ length: 18 }, (_, i) => [`The Long Name Team ${i + 1}`]);
  const ev = await round(org, { games: ['stroke_play', 'skins'], teams: names, hcp: false, starts: names.map((_, i) => i + 1) });
  for (const [i, [name]] of names.entries()) await save(ev, i + 1, { [name]: 4 });
  await page.goto(ev.card); await expect(page.locator('.sc-entry')).toBeVisible({ timeout: 15000 }); await expect(page.locator('.sc-blank')).toHaveCount(0);
  const asked = new Promise((done) => page.once('dialog', async (d) => { done(d.message()); await d.dismiss(); }));
  await page.getByRole('button', { name: 'Finish round' }).click(); const q = await asked;
  expect(q).toContain('and 15 more have holes without a score. They count as the worst score in Skins.'); expect(q.length).toBeLessThan(330);
  const as = `zz-smoke-st14-${RUN}@example.com`; await must('POST', '/owner/api/members', { body: { org_id: org.id, email: as } }); await siteHeader(page, 'x-dev-email', as);
  for (const [width, height] of [[412, 839], [320, 568]]) {
    await page.setViewportSize({ width, height }); await page.goto(`/manage/event/${ev.id}`); await page.getByRole('button', { name: 'Finish the event' }).click({ timeout: 15000 });
    const sheet = page.locator('.sc-sheet'); await expect(sheet).toContainText('holes without a score.'); await expect(sheet).toContainText('15 more');
    await sheet.locator('> div').evaluate((el) => { el.scrollTop = el.scrollHeight; });
    expect(await sheet.locator('.sc-sheet-actions').evaluate((el) => el.getBoundingClientRect().top - el.previousElementSibling.getBoundingClientRect().bottom), 'the last line is clear of the buttons').toBeGreaterThanOrEqual(0);
    for (const b of await sheet.locator('.sc-sheet-actions button').all()) { const r = await b.boundingBox(); expect(r.y).toBeGreaterThan(0); expect(r.y + r.height).toBeLessThanOrEqual(height); }
  }
});

const EARLY = 'The round stopped early. Places go by score to par on the holes played.';
test('ST15 an outing stopped by rain at different holes: the best score to par wins, whoever got further', async ({ page }) => {
  const org = await seedOrg('st15', { plan: 'full' });
  const ev = await round(org, { games: ['stroke_play'], teams: [['Reds'], ['Blues'], ['Greens']], hcp: false, holes: 18, mode: 'distributed' });
  for (const [i, went, under] of [[0, 16, 0], [1, 13, 3], [2, 11, 5]]) for (let h = 1; h <= went; h++) await must('POST', `/api/score/${ev.teams[i].access_token}/hole`, { body: { hole_number: h, strokes: PARS[h - 1] - (h <= under ? 1 : 0) } });
  await page.setViewportSize({ width: 320, height: 700 });
  const as = `zz-smoke-st15-${RUN}@example.com`; await must('POST', '/owner/api/members', { body: { org_id: org.id, email: as } }); await siteHeader(page, 'x-dev-email', as);
  await page.goto(`/manage/event/${ev.id}`); await page.getByRole('button', { name: 'Finish the event' }).click({ timeout: 15000 });
  await expect(page.locator('.sc-sheet')).toBeVisible(); await expect(page.locator('.sc-sheet')).not.toContainText('no place');
  await page.waitForTimeout(1100); await page.locator('.sc-sheet .ev-yes').click(); await expect(page.getByText('Pass it on')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.evp h2').first()).toHaveText('Greens wins'); await expect(page.getByText(EARLY)).toBeVisible();
  await page.waitForTimeout(6000); // the public answer is kept for five seconds
  await page.goto(ev.board); const rows = page.locator('.lb-row'); await expect(page.locator('.lb-missed')).toHaveText(EARLY, { timeout: 15000 });
  for (const [i, name] of ['Greens', 'Blues', 'Reds'].entries()) await expect(rows.nth(i)).toContainText(name);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.goto(`${ev.board}/results`); await expect(page.locator('.rr-podium-spot')).toHaveCount(3); await expect(page.locator('.rr-podium-spot').first()).toContainText('Greens'); await expect(page.locator('.rr-page')).toContainText(EARLY);
});

test('ST16 dark on 8, and Cat went home after 5: the card says who has no place, before and after', async ({ page }) => {
  const org = await seedOrg('st16', { plan: 'foursome' });
  const ev = await round(org, { games: ['stroke_play'], teams: [['Ann'], ['Ben'], ['Cat']], hcp: false, holes: 9 });
  for (let h = 1; h <= 8; h++) await save(ev, h, { ...(h < 8 ? { Ann: PARS[h - 1] } : {}), Ben: PARS[h - 1] + (h < 4 ? 1 : 0), ...(h < 6 ? { Cat: PARS[h - 1] - (h < 3 ? 1 : 0) } : {}) });
  await page.goto(ev.card); await expect(page.locator('.sc-entry')).toBeVisible({ timeout: 15000 });
  const asked = new Promise((done) => page.once('dialog', async (d) => { done(d.message()); await d.accept(); }));
  await page.getByRole('button', { name: 'Finish round' }).click(); const q = await asked;
  expect(q).toContain('Holes 6 and 7 have no score for Cat. Without them Cat gets no place in stroke play.'); expect(q).not.toContain('Ann');
  await expect(page.getByText('Round complete')).toBeVisible({ timeout: 15000 });
  if (!(await page.locator('.ms-standings').count())) await page.locator('button.sc-strip').last().click();
  const at = page.locator('.ms-standings'); await expect(at).toContainText(EARLY); await expect(page.locator('.sc-blank')).toHaveText('Holes 6 and 7 have no score for Cat. Without them Cat gets no place in stroke play.');
  await expect(at.locator('.ms-standing-row').first()).toContainText('Ann'); await expect(at.locator('.ms-standing-row').last()).toContainText('–');
});

test('ST17 a shotgun nobody finishes: whoever went home early does not win, and the event page still shows the scores', async ({ page }) => {
  const org = await seedOrg('st17', { plan: 'trip' });
  const ev = await round(org, { games: ['stroke_play'], teams: [['Ann'], ['Ben'], ['Dan']], hcp: false, starts: [10, 10, 10] });
  const order = Array.from({ length: 18 }, (_, i) => (i + 9) % 18 + 1);
  // Ann and Ben play to the end and pick up once each, Dan goes home after six.
  for (const [i, h] of order.entries()) await save(ev, h, { ...(h !== 3 ? { Ann: PARS[h - 1] + (i < 1 ? 1 : 0) } : {}), ...(h !== 5 ? { Ben: PARS[h - 1] + (i < 2 ? 1 : 0) } : {}), ...(i < 6 ? { Dan: PARS[h - 1] } : {}) });
  const as = `zz-smoke-st17-${RUN}@example.com`; await must('POST', '/owner/api/members', { body: { org_id: org.id, email: as } }); await siteHeader(page, 'x-dev-email', as);
  await page.goto(`/manage/event/${ev.id}`); await page.getByRole('button', { name: 'Finish the event' }).click({ timeout: 15000 });
  for (const who of ['Ann gets', 'Ben gets', 'Dan gets']) await expect(page.locator('.sc-sheet')).toContainText(`${who} no place in stroke play.`);
  await page.waitForTimeout(1100); await page.locator('.sc-sheet .ev-yes').click(); await expect(page.getByText('Pass it on')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.evp h2').first()).toHaveText('Finished'); await expect(page.getByText('Nobody has a score on every hole, so nobody has a place in stroke play.')).toBeVisible();
  const list = page.locator('.evp h2').first().locator('xpath=following-sibling::*[1]');
  for (const who of ['Ann', 'Ben', 'Dan']) await expect(list).toContainText(who);
  await expect(list).toContainText('+1'); await expect(list).toContainText('+2'); await expect(list).not.toContainText('1.');
});

test('ST18 five on one card, rain: the finish question names who stopped before the others, on the card and on the event page', async ({ page }) => {
  const org = await seedOrg('st18', { plan: 'trip' });
  const ev = await round(org, { games: ['stroke_play'], teams: [['Ann'], ['Ben'], ['Cat'], ['Dan'], ['Eve']], hcp: false, holes: 9 });
  for (let h = 1; h <= 7; h++) await save(ev, h, { Ann: PARS[h - 1] + (h < 2 ? 1 : 0), Ben: PARS[h - 1] + (h < 3 ? 1 : 0), Cat: PARS[h - 1] + (h < 4 ? 1 : 0), Dan: PARS[h - 1] + (h < 5 ? 1 : 0), ...(h < 5 ? { Eve: PARS[h - 1] } : {}) });
  const line = 'Stopped before the others: Eve after hole 4. Nobody played to the end, so Eve keeps a place in stroke play.';
  const as = `zz-smoke-st18-${RUN}@example.com`; await must('POST', '/owner/api/members', { body: { org_id: org.id, email: as } }); await siteHeader(page, 'x-dev-email', as);
  await page.setViewportSize({ width: 320, height: 568 }); await page.goto(`/manage/event/${ev.id}`); await page.getByRole('button', { name: 'Finish the event' }).click({ timeout: 15000 });
  const sheet = page.locator('.sc-sheet'); await expect(sheet).toContainText(line); await expect(sheet).not.toContainText('gets no place');
  for (const b of await sheet.locator('.sc-sheet-actions button').all()) { const r = await b.boundingBox(); expect(r.y + r.height).toBeLessThanOrEqual(568); }
  await page.goto(ev.card); await expect(page.locator('.sc-entry')).toBeVisible({ timeout: 15000 }); await expect(page.getByText('Stopped before')).toHaveCount(0);
  const asked = new Promise((done) => page.once('dialog', async (d) => { done(d.message()); await d.accept(); }));
  await page.getByRole('button', { name: 'Finish round' }).click(); expect(await asked).toContain(line);
  await expect(page.getByText('Round complete')).toBeVisible({ timeout: 15000 });
  await page.goto(`/manage/event/${ev.id}`); await expect(page.locator('.evp h2').first()).toHaveText('Eve wins', { timeout: 15000 });
});

test('ST19 a trip, two teams of four on one card, rain at different holes: the best score to par wins (Games Guy\'s L1)', async ({ page }) => {
  const org = await seedOrg('st19', { plan: 'trip' });
  const ev = await round(org, { games: ['stroke_play'], teams: [['Team 1'], ['Team 2']], hcp: false, holes: 9, size: 4 });
  for (let h = 1; h <= 7; h++) await save(ev, h, { 'Team 1': PARS[h - 1] + (h < 4 ? 1 : 0), ...(h < 6 ? { 'Team 2': PARS[h - 1] - (h < 4 ? 1 : 0) } : {}) });
  await page.goto(ev.card); await expect(page.locator('.sc-entry')).toBeVisible({ timeout: 15000 });
  const asked = new Promise((done) => page.once('dialog', async (d) => { done(d.message()); await d.accept(); }));
  await page.getByRole('button', { name: 'Finish round' }).click(); expect(await asked).toContain('Stopped before the others: Team 2 after hole 5. Nobody played to the end, so Team 2 keeps a place in stroke play.');
  await expect(page.getByText('Round complete')).toBeVisible({ timeout: 15000 });
  await page.goto(`${ev.board}/results`); const rows = page.locator('.rr-table').first().locator('tbody tr');
  await expect(rows.first()).toContainText('Team 2', { timeout: 20000 }); await expect(rows.nth(1)).toContainText('Team 1'); await expect(page.locator('.rr-page')).not.toContainText('no place');
});

test('ST20 a trip of two days, level, one more putt in the dark on day 2: both are first in the total (L2)', async ({ page }) => {
  const org = await seedOrg('st20', { plan: 'trip' });
  const ev = await round(org, { games: ['stroke_play'], teams: [['Ann'], ['Ben']], hcp: false, holes: 9 });
  const play = async (token, went) => { const c = await must('GET', `/api/score/match/${token}/context`); for (let h = 1; h <= 9; h++) { const scores = c.teams.filter((t) => h <= went[t.team_name]).map((t) => ({ team_id: t.id, strokes: PARS[h - 1] + (h < 3 ? 1 : 0) })); if (scores.length) await must('POST', `/api/score/match/${token}/hole`, { body: { hole_number: h, scores } }); } return c.event.id; };
  await play(ev.scorer_token, { Ann: 9, Ben: 9 }); await must('POST', `/api/score/match/${ev.scorer_token}/round`, { body: { action: 'finish' } });
  const next = await must('POST', `/api/score/match/${ev.scorer_token}/round`, { body: { action: 'next_day' } }); const two = next.scorer_url.split('/').pop();
  trackEvent(await play(two, { Ann: 6, Ben: 7 })); await must('POST', `/api/score/match/${two}/round`, { body: { action: 'finish' } });
  const url = (await must('GET', `/api/score/match/${two}/context`)).links.leaderboard_url; await page.goto(`${url}/results`);
  const total = page.locator('.rr-table').first().locator('tbody tr'); await expect(total).toHaveCount(2, { timeout: 20000 });
  for (const i of [0, 1]) { await expect(total.nth(i)).toContainText('T1'); await expect(total.nth(i)).toContainText('+4'); }
});
