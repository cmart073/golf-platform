// THROWAWAY: pictures of the new screens, printed into the run's log.
import { test } from '@playwright/test';
import { HOLES, RUN, testIp, seedOrg, must, setStatus, siteHeader } from './helpers.mjs';
test.setTimeout(120000);
const shot = async (page, name, el) => { const b = (await (el || page).screenshot({ type: 'jpeg', quality: 45, ...(el ? {} : { fullPage: true }), scale: 'css' })).toString('base64'); for (let i = 0; i * 3000 < b.length; i++) console.log(`SHOT ${name} ${i} ${b.slice(i * 3000, (i + 1) * 3000)}`); };
const FOUR = ['Mike', 'Dave', 'Tom', 'Joe'];
test('pictures', async ({ page }) => {
  await siteHeader(page, 'CF-Connecting-IP', testIp()); await page.setViewportSize({ width: 375, height: 740 });
  await page.goto('/start'); for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Add a player' }).click();
  for (const [i, p] of FOUR.entries()) await page.getByLabel(['You', 'Your buddy'][i] || `Player ${i + 1} (optional)`, { exact: true }).fill(p);
  await page.getByText('2 v 2', { exact: true }).click(); await shot(page, 'start');
  const org = await seedOrg('shots', { plan: 'crew' }); const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `Pine ${RUN}`, holes: HOLES, pars: HOLES.map((h) => h.par), force_new: true } });
  const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, { body: { name: 'Saturday', slug: `zz-shots-${RUN}`, holes: 18, course_id: course.id || course.course?.id, enabled_games: ['nassau', 'skins'], scoring_mode: 'single', team_size: 1, use_handicaps: true } });
  const ids = {}; for (const p of FOUR) ids[p] = (await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: p, players: [p], handicap_strokes: p === 'Joe' ? 5 : 0 } })).id; await setStatus(ev.id, 'live');
  await must('PUT', `/api/score/match/${ev.scorer_token}/partners`, { body: { sides: [[ids.Mike, ids.Dave], [ids.Tom, ids.Joe]] } });
  const save = (h, r) => must('POST', `/api/score/match/${ev.scorer_token}/hole`, { body: { hole_number: h, scores: FOUR.map((p, i) => ({ team_id: ids[p], strokes: r[i] })) } });
  await save(1, [4, 5, 5, 6]); await save(2, [4, 5, 4, 5]); await save(3, [5, 5, 6, 5]); await must('POST', `/api/score/match/${ev.scorer_token}/press`, { body: { team_id: ids.Joe, game_type: 'nassau_overall', hole_number: 4, op_id: `shots-${RUN}` } }); await save(4, [5, 5, 4, 6]);
  await page.goto(`/match/${ev.scorer_token}`); await page.waitForTimeout(1200); await page.locator('.sc-card th[data-hole="4"] button').click(); await shot(page, 'card');
  for (let h = 5; h <= 18; h++) await save(h, [4, 5, h === 7 ? 3 : 5, 5]); await setStatus(ev.id, 'completed');
  for (const [name, path] of [['board', `/o/${org.slug}/e/${ev.slug}`], ['results', `/o/${org.slug}/e/${ev.slug}/results`], ['next', `/group/${ev.scorer_token}/start`], ['tv', `/o/${org.slug}/e/${ev.slug}/tv`]]) { await page.goto(path); await page.waitForTimeout(1200); await shot(page, name); }
});
