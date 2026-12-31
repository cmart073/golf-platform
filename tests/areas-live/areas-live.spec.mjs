// FL-91, Test Guy: what each person sees and can do on the real addresses,
// in a real browser at phone size. Findings are printed as NOTE lines.
import { test, expect } from '@playwright/test';
import { control, token, send, RUN } from './client.mjs';
const OWNER = 'boss@example.com', SITE = 'https://fairwayslive.com', MINE = 'https://owner.fairwayslive.com';
const HOLES = Array.from({ length: 18 }, (_, i) => ({ hole_number: i + 1, par: i % 6 === 2 ? 3 : i % 6 === 4 ? 5 : 4 }));
const cust = (n) => `zz-${n}-${RUN}@example.com`;
const note = (...a) => console.log('NOTE', ...a);
let boss; const D = {};
const own = async (m, p, body) => {
  const r = await send(m, 'owner.fairwayslive.com', `/owner/api${p}`, { cookie: boss, body, headers: { Origin: MINE } });
  if (r.status >= 300) throw new Error(`${m} ${p} ${r.status} ${r.text.slice(0, 200)}`); return r.data;
};
async function seed(k, plan) {
  const org = await own('POST', '/orgs', { name: `zz ${k} ${RUN}`, slug: `zz-${k}-${RUN}` });
  if (plan) await own('PATCH', `/orgs/${org.id}/season`, { group_plan: plan });
  const c = await own('POST', `/orgs/${org.id}/courses`, { name: `zz course ${k} ${RUN}`, holes: HOLES, pars: HOLES.map((h) => h.par), force_new: true });
  return { ...org, slug: org.slug || `zz-${k}-${RUN}`, course: c.id || c.course.id };
}
let evs = 0;
async function event(org, name, { status, teams = ['Hawks', 'Doves'], ...more } = {}) {
  const slug = `ev-${++evs}`;
  const ev = await own('POST', `/orgs/${org.id}/events`, { name: `zz ${name} ${RUN}`, slug, holes: 18, course_id: org.course, enabled_games: ['stroke_play'], leaderboard_visible: true, ...more });
  const made = []; for (const t of teams) made.push(await own('POST', `/events/${ev.id}/teams`, { team_name: t, players: ['Ann', 'Bob'] }));
  if (status) await own('POST', `/events/${ev.id}/status`, { status: 'live' });
  if (status === 'completed') await own('POST', `/events/${ev.id}/status`, { status });
  return { ...ev, slug, teams: made };
}
async function signIn(page, email) {
  await expect(page.getByRole('heading', { name: /SIM sign-in/ })).toBeVisible({ timeout: 15000 });
  await page.getByLabel('Email').fill(email); await page.getByRole('button', { name: 'Sign in' }).click();
}
const body = (page) => page.locator('body').innerText();
const settle = async (page) => { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(250); };
function watch(page) {
  const bad = [];
  page.on('pageerror', (e) => bad.push(`pageerror ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_ABORTED|example\.com|fonts\./.test(m.text())) bad.push(`console ${m.text().slice(0, 200)}`); });
  page.on('response', (r) => { const u = new URL(r.url()); if (/fairwayslive/.test(u.hostname) && r.status() >= 400) bad.push(`${r.status()} ${r.request().method()} ${u.hostname}${u.pathname}`); });
  page.on('request', (r) => { const u = new URL(r.url()); if (u.origin === MINE && !/^\/(owner|brand|favicon|cdn-cgi|$)/.test(u.pathname)) bad.push(`owner page asks ${r.method()} ${u.pathname}`); });
  return bad;
}
// Look at a page: words, every link with its full address, and overflow.
async function look(page, bag) {
  await settle(page);
  const here = page.url();
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (wide > 1) bag.wide.push(`${wide}px ${here.replace(/evt_\w+|org_\w+/g, 'ID')}`);
  for (const h of await page.locator('a[href]').evaluateAll((l) => l.map((a) => a.href))) (bag.links[h] ||= new Set()).add(here);
  for (const v of await page.locator('input[readonly], textarea[readonly], code, .full-url, .god-public-links, pre').evaluateAll((l) => l.map((e) => e.value || e.textContent || ''))) for (const m of v.match(/https?:\/\/[^\s"'<>]+/g) || []) (bag.links[m] ||= new Set()).add(`${here} (text)`);
  const text = await body(page); bag.text += `\n${text}`;
  if (/We can't find that page|Something went wrong/.test(text)) bag.dead.push(here);
}
async function crawl(page, base, org, events) {
  const bag = { links: {}, wide: [], dead: [], text: '' };
  await page.goto(base); await look(page, bag);
  await page.goto(`${base}/org/${org.id}`); await settle(page);
  const tabs = page.locator('.od-tabs button');
  for (let i = 0; i < await tabs.count(); i++) { await tabs.nth(i).click(); await look(page, bag); }
  await page.goto(`${base}/wizard?org=${org.id}`); await look(page, bag);
  for (const e of events) {
    await page.goto(`${base}/event/${e.id}`); await look(page, bag);
    for (const p of ['/audit', '/print', '/sponsor-report', '/qr-pack']) { await page.goto(`${base}/event/${e.id}${p}`); await look(page, bag); }
    const sel = page.locator('select').first(); if (await sel.count()) { await sel.selectOption('cards').catch(() => {}); await look(page, bag); }
  }
  return bag;
}

test.beforeAll(async () => {
  await control('/?step=live'); boss = await token(OWNER, 'owner');
  D.lions = await seed('lions', 'outing_onsite'); D.bears = await seed('bears'); D.crew = await seed('crew', 'crew');
  await own('PATCH', `/orgs/${D.lions.id}/season`, { season_tracking: true }).catch((e) => note('season', e.message));
  await own('PATCH', `/orgs/${D.bears.id}/season`, { season_tracking: true }).catch((e) => note('season', e.message));
  for (const [o, e] of [['lions', 'one'], ['lions', 'two'], ['bears', 'two'], ['bears', 'full'], ['lions', 'gone'], ['crew', 'crew']]) await own('POST', '/members', { org_id: D[o].id, email: cust(e) });
  D.draft = await event(D.bears, 'draft'); D.live = await event(D.bears, 'live', { status: 'live' }); D.done = await event(D.bears, 'done', { status: 'completed' });
  D.lionsEv = await event(D.lions, 'lionsday');
  await own('POST', `/events/${D.live.id}/sponsors`, { logo_url: 'https://example.com/l.png', name: 'Hardware' });
  D.match = await event(D.crew, 'match', { status: 'live', scoring_mode: 'single', teams: ['Ann', 'Bob'] }).catch((e) => { note('match', e.message); return null; });
});

for (const who of ['owner', 'customer']) test(`every screen, link and address: ${who}`, async ({ page }) => {
  const bad = watch(page); const base = who === 'owner' ? `${MINE}/owner` : `${SITE}/manage`;
  await page.goto(base); await signIn(page, who === 'owner' ? OWNER : cust('full')); await expect(page).toHaveURL(base);
  const bag = await crawl(page, base, D.bears, [D.draft, D.live, D.done]);
  if (who === 'owner' && D.match) { await page.goto(`${base}/org/${D.crew.id}?tab=plan`); await look(page, bag); await page.goto(`${base}/event/${D.match.id}`); await look(page, bag); }
  const all = Object.keys(bag.links).filter((h) => /^https/.test(h));
  const pub = new Set();
  for (const h of all) {
    const u = new URL(h);
    if (u.origin === MINE) expect.soft(u.pathname, `dead link on the owner address: ${h} from ${[...bag.links[h]][0]}`).toMatch(/^\/owner/);
    if (who === 'customer') expect.soft(h).not.toMatch(/owner|\/admin/);
    if (u.origin === SITE && !/^\/(owner|manage)/.test(u.pathname)) pub.add(h);
    if (who === 'owner') expect.soft(h, 'owner area links to the customer area').not.toMatch(/fairwayslive\.com\/manage/);
  }
  note(who, 'links', all.length, 'public', pub.size, [...pub].map((h) => new URL(h).pathname.replace(/\/[\w-]{12,}/, '/KEY')).filter((v, i, a) => a.indexOf(v) === i).join(' '));
  note(who, 'WIDE', bag.wide.join(' | ') || 'none'); note(who, 'BAD', [...new Set(bad)].join(' | ') || 'none');
  note(who, 'words', JSON.stringify([...new Set(bag.text.match(/.{0,40}\b(admin|owner)\b.{0,40}/gi) || [])]).slice(0, 900));
  expect.soft(bag.dead).toEqual([]); expect.soft(bad.filter((b) => !/play-groups/.test(b))).toEqual([]);
  // Everything handed to players opens for someone who never signed in.
  const anon = await page.context().browser().newContext({ ignoreHTTPSErrors: true }); const p = await anon.newPage();
  for (const h of pub) { const r = await p.goto(h); const t = await (await settle(p), body(p)); if (r.status() >= 400 || /can't find that page|SIM sign-in|not found/i.test(t)) note(who, 'PUBLIC LINK FAILS', r.status(), h, t.slice(0, 120).replace(/\n/g, ' ')); }
  await anon.close();
});

test('a new organizer on a phone: sign in, make an event, run it, print it', async ({ page, context }) => {
  const bad = watch(page);
  await page.goto(`${SITE}/login`); await page.getByRole('link', { name: 'Organizer sign-in' }).click(); await signIn(page, cust('one'));
  await expect(page).toHaveURL(`${SITE}/manage`); await expect(page.getByText(`Signed in as ${cust('one')}`)).toBeVisible();
  await expect(page.getByText(`zz bears ${RUN}`)).toHaveCount(0);
  await page.getByRole('link', { name: /New Event/ }).click();
  await page.getByText('Charity scramble').click();
  await page.getByLabel('Event name').fill(`zz Wizard Day ${RUN}`);
  await page.getByRole('button', { name: '⭐ Saved' }).click(); await page.locator('.wiz-course-row', { hasText: `zz course lions ${RUN}` }).click();
  await expect(page.getByText('Total par')).toBeVisible();
  await page.getByRole('button', { name: 'Next →' }).click(); await expect(page.locator('.wiz-stepper .current')).toContainText('Games'); await page.getByRole('button', { name: 'Next →' }).click();
  await page.getByLabel('Teams list').fill('Eagles, Al, Bo, Cy, Di\nPars, Ed, Flo, Gus, Hal'); await page.getByRole('button', { name: 'Next →' }).click();
  await page.getByRole('button', { name: /^Create/ }).click();
  await expect(page.getByText('saved as a draft')).toBeVisible({ timeout: 15000 });
  await page.getByRole('link', { name: 'Open event page →' }).click(); await expect(page.getByText('Eagles').first()).toBeVisible();
  const id = /event\/([^/?]+)/.exec(page.url())[1];
  page.on('dialog', (d) => d.accept());
  await page.getByRole('button', { name: /Open scoring/ }).click(); await expect(page.getByRole('button', { name: /Lock & Complete/ })).toBeVisible({ timeout: 15000 });
  const [csv] = await Promise.all([page.waitForEvent('download'), page.locator('a[href*="export?format=csv"]').first().click()]); note('CSV', csv.suggestedFilename(), await csv.failure());
  const score = await page.locator('a[href*="/score/"]').count();
  const key = (await own('GET', `/events/${id}`)).teams[0].access_token; note('score link on page', !!score);
  const anon = await context.browser().newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 800 } }); const g = await anon.newPage();
  await g.goto(`${SITE}/score/${key}`); await g.getByLabel('Strokes on hole 1', { exact: true }).fill('3'); await g.locator('.save-row button').click(); await expect(g.locator('.toast')).toContainText('Saved', { timeout: 15000 }); await anon.close();
  await page.reload(); await settle(page);
  for (const [link, words] of [['/qr-pack', 'QR signs'], ['/audit', 'Audit log'], ['/print', 'Wizard Day']]) {
    await page.goto(`${SITE}/manage/event/${id}`); await settle(page); const l = page.locator(`a[href$="${link}"]`).first(); expect(await l.count(), link).toBe(1);
    const before = context.pages().length; await l.click(); await page.waitForTimeout(800); const t = context.pages().at(-1); await settle(t); note('job', link, context.pages().length > before ? 'opens a new tab' : 'same tab', t.url().replace(id, 'ID')); expect.soft(await body(t), link).toContain(words); if (link === '/qr-pack') expect.soft(await body(t)).toContain('Eagles'); if (t !== page) await t.close();
  }
  await page.goto(`${SITE}/manage/event/${id}`); await page.getByRole('button', { name: /Lock & Complete/ }).click(); await expect(page.getByRole('button', { name: /Reopen/ })).toBeVisible({ timeout: 15000 });
  note('organizer BAD', [...new Set(bad)].join(' | ') || 'none');
});

test('two groups, no group, the owner at /manage, a customer at the owner address', async ({ browser }) => {
  for (const [n, email] of [['two', cust('two')], ['none', cust('none')], ['boss', OWNER]]) {
    const c = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 800 } }); const p = await c.newPage();
    await p.goto(`${SITE}/manage`); await signIn(p, email); await settle(p); note(n, '/manage ->', (await body(p)).replace(/\n+/g, ' / ').slice(0, 260));
    if (n === 'none') { expect(await body(p)).toContain('does not have access'); }
    if (n === 'two') { expect(await body(p)).toContain('lions'); expect(await body(p)).toContain('bears'); expect(await body(p)).not.toContain('crew');
      await p.goto(MINE); await signIn(p, email); await settle(p); note('customer at owner address ->', (await body(p)).replace(/\n+/g, ' / ').slice(0, 160)); expect(await body(p)).toContain('does not have access');
      await p.goto(MINE); await signIn(p, OWNER); await expect(p.getByText('Organizer logins')).toBeVisible();
      await p.goto(`${SITE}/manage`); await settle(p); expect(await body(p)).toContain(email); note('both areas in one browser: each keeps its own sign-in'); }
    await c.close();
  }
});

test('removed while signed in', async ({ page }) => {
  await page.goto(`${SITE}/manage/event/${D.lionsEv.id}`); await signIn(page, cust('gone')); await expect(page.getByText('Hawks').first()).toBeVisible();
  const m = (await own('GET', '/members')); const row = (m.members || m).find((x) => x.email === cust('gone')); await own('DELETE', `/members/${row.id}`);
  page.on('dialog', (d) => d.accept());
  await page.getByRole('button', { name: /Open scoring/ }).click(); await page.waitForTimeout(1500); note('removed, press ->', (await page.locator('.toast, [role=alert]').allInnerTexts()).join(' / '), page.url());
  expect((await own('GET', `/events/${D.lionsEv.id}`)).event.status).toBe('draft');
  await page.reload(); await settle(page); note('removed, reload ->', (await body(page)).replace(/\n+/g, ' / ').slice(0, 200)); expect(await body(page)).not.toContain('Hawks');
  await page.goto(`${SITE}/manage`); await settle(page); note('removed, home ->', (await body(page)).replace(/\n+/g, ' / ').slice(0, 200));
});

for (const [step, base] of [['before', '/admin'], ['live', '/manage']]) test(`session runs out in the middle of saving (${step})`, async ({ page }) => {
  await control(`/?step=${step}`); const who = cust('two');
  try {
    await page.goto(`${SITE}${base}/wizard?org=${D.lions.id}`); await signIn(page, who);
    await page.getByText('Charity scramble').click(); await page.getByLabel('Event name').fill('zz Lost Words'); await control(`/?revoke=${who}`);
    await page.getByRole('button', { name: '✨ Add new' }).click(); await page.getByLabel('Course name', { exact: true }).fill('zz Nowhere'); await page.locator('.wiz-course-pane').getByRole('button', { name: 'Add' }).click();
    await page.waitForTimeout(2500); note(step, 'expired in the wizard ->', page.url().slice(0, 90)); await control(`/?allow=${who}`);
    if (await page.getByRole('heading', { name: /SIM/ }).count()) { await signIn(page, who); await settle(page); note(step, 'back at', page.url(), 'typed name kept:', await page.getByLabel('Event name').count() ? await page.getByLabel('Event name').inputValue() : 'no, wizard starts over'); }
    // A second time inside a minute: no reload loop.
    await page.goto(`${SITE}${base}/event/${D.draft.id}`); await expect(page.getByText('Hawks').first()).toBeVisible(); await control(`/?revoke=${who}`); page.on('dialog', (d) => d.accept());
    await page.getByRole('button', { name: /Open scoring/ }).click(); await page.waitForTimeout(2500); note(step, 'expired again within a minute ->', page.url().slice(0, 80), (await page.locator('.toast, [role=alert]').allInnerTexts()).join(' / '));
    expect((await own('GET', `/events/${D.draft.id}`).catch(() => null))?.event?.status ?? 'draft').toBe('draft');
  } finally { await control(`/?allow=${who}`); await control('/?step=live'); }
});

test('release evening: an organizer has the old page open, then the undo', async ({ page }) => {
  const who = cust('two'); page.on('dialog', (d) => d.accept());
  try {
    await control('/?step=manageapp'); await page.goto(`${SITE}/admin/event/${D.draft.id}`); await signIn(page, who); await expect(page.getByText('Hawks').first()).toBeVisible();
    await control('/?step=live'); await page.getByRole('button', { name: /Open scoring/ }).click(); await page.waitForTimeout(1500);
    note('old page, new site, press ->', (await page.locator('.toast, [role=alert]').allInnerTexts()).join(' / '), page.url());
    await page.reload(); await settle(page); note('old address reloaded ->', (await body(page)).replace(/\n+/g, ' / ').slice(0, 200));
    await page.goto(`${SITE}/manage/event/${D.draft.id}`); await settle(page); expect(await body(page)).toContain('Hawks'); note('same sign-in works at /manage');
    await control('/?step=undo'); await page.getByRole('button', { name: /Open scoring/ }).click(); await page.waitForTimeout(2500); note('new page, old site, press ->', (await page.locator('.toast, [role=alert]').allInnerTexts()).join(' / '), page.url());
    await page.goto(`${SITE}/manage`); await settle(page); note('/manage after the undo ->', (await body(page)).replace(/\n+/g, ' / ').slice(0, 160));
    await page.goto(`${SITE}/admin`); await settle(page); expect(await body(page)).toContain('bears'); note('/admin works after the undo with the same sign-in');
  } finally { await control('/?step=live'); }
});

test('a golfer scores through the release and the undo, on the phone app saved before', async ({ page, context }) => {
  const key = D.live.teams[0].access_token; const saved = async () => { const e = await own('GET', `/events/${D.live.id}`); return e; };
  const put = async (h, v, wait = true) => { await page.getByLabel(`Strokes on hole ${h}`, { exact: true }).fill(String(v)); await page.locator('.save-row button').click(); if (wait) await expect(page.locator('.toast')).toContainText(/Saved/, { timeout: 15000 }); await page.waitForTimeout(700); };
  const server = async () => { const r = await send('GET', 'fairwayslive.com', `/api/score/${key}/context`); return JSON.stringify(Object.entries(r.data.scores || {}).map(([h, s]) => [Number(h), s?.strokes ?? s])); };
  const goto = async (h) => { await page.locator('.hole-selector .hole-btn').nth(h - 1).click(); await page.waitForTimeout(200); };
  try {
    await control('/?step=before'); await page.goto(`${SITE}/score/${key}`); await page.evaluate(() => navigator.serviceWorker.ready.then(() => 1)); await page.reload(); await put(1, 4);
    await context.setOffline(true); await goto(2); await put(2, 5, false); await page.reload().catch((e) => note('offline reload', e.message)); await settle(page); expect(await body(page)).toContain('Hole');
    await control('/?step=live'); await context.setOffline(false); await expect.poll(server, { timeout: 30000 }).toContain('[2,5]');
    // The old saved app on this phone, and the ways in to the areas.
    await page.goto(`${SITE}/login`); note('sign-in link after release', await page.getByRole('link', { name: 'Organizer sign-in' }).getAttribute('href'));
    await page.goto(`${SITE}/manage`); await expect(page.getByRole('heading', { name: /SIM sign-in customer/ })).toBeVisible(); await page.goto(`${MINE}/`); await expect(page.getByRole('heading', { name: /SIM sign-in owner/ })).toBeVisible();
    await context.setOffline(true); for (const u of [`${SITE}/manage`, `${MINE}/owner`]) { const e = await page.goto(u).then(() => 'opened', (x) => x.message.split('\n')[0]); note('no signal', u, '->', e); expect.soft(e).not.toBe('opened'); }
    await context.setOffline(false); await page.goto(`${SITE}/score/${key}`); await settle(page); await goto(3); await put(3, 3); expect(await server()).toContain('[3,3]');
    await control('/?step=undo'); await page.reload(); await settle(page); await goto(4); await put(4, 6); expect(await server()).toContain('[4,6]');
    note('scores', await server());
  } finally { await context.setOffline(false); await control('/?step=live'); }
});

test('approve a booking on the owner address; the new customer gets in by the emailed address', async ({ page, browser }) => {
  const bad = watch(page); const email = cust('buyer');
  const r = await send('POST', 'fairwayslive.com', '/api/public/lead', { body: { name: 'Zz Buyer', email, organization: `zz Buyer Club ${RUN}`, package: 'Outing', event_date: '2027-06-01' }, headers: { Origin: SITE, 'CF-Connecting-IP': '198.18.3.4' } }); expect(r.status, r.text).toBeLessThan(300);
  await page.goto(MINE); await signIn(page, OWNER); await expect(page).toHaveURL(`${MINE}/owner`);
  const card = page.locator('div', { hasText: email }).filter({ has: page.getByRole('button', { name: 'Approve and set up' }) }).last();
  await card.getByRole('button', { name: 'Approve and set up' }).click(); await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.getByText('Account ready:')).toBeVisible({ timeout: 15000 });
  const mail = decodeURIComponent(await page.getByRole('link', { name: 'Send it from your own mail' }).getAttribute('href')); note('welcome text', (mail.match(/.*(manage|admin|owner).*/gi) || []).join(' | ')); expect(mail).toContain('fairwayslive.com/manage'); expect(mail).not.toMatch(/admin|owner/i);
  await page.getByText('Account ready:').getByRole('link').click(); await settle(page); expect(await body(page)).toContain('zz Buyer Club');
  const c = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 800 } }); const p = await c.newPage(); await p.goto(/https:\/\/fairwayslive\.com\/manage/.exec(mail)?.[0] || `${SITE}/manage`); await signIn(p, email); await expect(p.getByText('zz Buyer Club').first()).toBeVisible(); await c.close();
  note('approve BAD', [...new Set(bad)].join(' | ') || 'none');
});

test('Chris helps a customer from the owner area on a phone; the customer sees it', async ({ page, browser }) => {
  const ev = await event(D.lions, 'helpme', { status: 'live' }); page.on('dialog', (d) => d.accept());
  await page.goto(MINE); await signIn(page, OWNER); await page.getByText(`zz lions ${RUN}`).first().click(); await page.getByText(`zz helpme ${RUN}`).first().click(); await settle(page);
  await page.getByRole('button', { name: /Hide Leaderboard/ }).click(); await expect(page.getByRole('button', { name: /Show Leaderboard/ })).toBeVisible({ timeout: 15000 });
  const links = page.getByRole('button', { name: 'Roster link' }).first(); if (await links.count()) { await links.click(); await settle(page); }
  note('roster link shown to Chris', (await page.content()).match(/https?:\/\/[^"<\s]*\/roster\//)?.[0]);
  await page.getByRole('button', { name: /Lock & Complete/ }).click(); await expect(page.getByRole('button', { name: /Reopen/ })).toBeVisible({ timeout: 15000 });
  const c = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 800 } }); const p = await c.newPage(); await p.goto(`${SITE}/manage/event/${ev.id}/audit`); await signIn(p, cust('one')); await settle(p);
  const t = await body(p); note('customer change history', t.replace(/\n+/g, ' / ').slice(0, 500)); expect(t).not.toMatch(/boss@|owner/i); await c.close();
});

test('the same print and QR screens in the version live today, for width', async ({ page }) => {
  try { await control('/?step=before'); await page.goto(`${SITE}/admin`); await signIn(page, OWNER); for (const p of ['print', 'qr-pack']) { await page.goto(`${SITE}/admin/event/${D.live.id}/${p}`); await settle(page); const w = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); note('today', p, 'too wide by', await w()); if (p === 'qr-pack') { await page.locator('select').first().selectOption('cards'); await settle(page); note('today qr cards too wide by', await w()); } } } finally { await control('/?step=live'); }
});

for (const who of ['owner', 'customer']) test(`every page opens with a slash at the end, reloads, goes back and prints: ${who}`, async ({ page }) => {
  const bad = watch(page); const base = who === 'owner' ? `${MINE}/owner` : `${SITE}/manage`; const e = `/event/${D.done.id}`;
  await page.goto(who === 'owner' ? MINE : `${SITE}/manage/`); await signIn(page, who === 'owner' ? OWNER : cust('full')); await settle(page); expect(await body(page)).toContain(`zz bears ${RUN}`);
  const want = { '/': `zz bears ${RUN}`, [`/org/${D.bears.id}/`]: 'done', '/wizard/': 'What are you running?', [`${e}/`]: 'Hawks', [`${e}/qr-pack/`]: 'Hawks', [`${e}/audit/`]: 'Audit log', [`${e}/print/`]: 'Hawks', [`${e}/sponsor-report/`]: 'This event has no sponsors yet' };
  for (const [p, words] of Object.entries(want)) {
    for (const u of [p, p.replace(/\/$/, '')]) { const r = await page.goto(base + u); expect.soft(r.status(), u).toBe(200); await settle(page); expect.soft(await body(page), u).toContain(words); }
    const r = await page.reload(); expect.soft(r.status(), `reload ${p}`).toBe(200); await settle(page); expect.soft(await body(page), `reload ${p}`).toContain(words);
    if (/qr|print|report/.test(p)) { await page.emulateMedia({ media: 'print' }); const t = await body(page); expect.soft(t, `print ${p}`).toContain(words); const pdf = await page.pdf(); note(who, 'prints', p.split('/')[3], (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length, 'pages'); await page.emulateMedia({ media: null }); }
  }
  await page.goBack(); await page.goBack(); await settle(page); expect.soft(await body(page)).not.toContain("can't find that page");
  note(who, 'slash and reload BAD', [...new Set(bad)].filter((b) => !/play-groups/.test(b)).join(' | ') || 'none');
});

for (const who of ['owner', 'customer', 'golfer']) test(`our own fonts, on each address: ${who}`, async ({ page }) => {
  const asked = []; page.on('request', (r) => asked.push(r.url())); const fonts = []; page.on('response', async (r) => { if (/woff2/.test(r.url())) fonts.push(`${r.status()} ${r.headers()['content-type']} ${new URL(r.url()).hostname}${new URL(r.url()).pathname}`); });
  await page.goto(who === 'owner' ? `${MINE}/owner` : who === 'customer' ? `${SITE}/manage` : `${SITE}/score/${D.live.teams[0].access_token}`);
  if (who !== 'golfer') await signIn(page, who === 'owner' ? OWNER : cust('full')); await settle(page);
  const has = await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family); });
  note(who, 'fonts', [...new Set(has)].join(', '), '|', fonts.join(' | ')); expect(has.join()).toMatch(/DM Sans/); expect(fonts.length).toBeGreaterThan(0);
  for (const f of fonts) expect(f).toMatch(/^200 font\/woff2/); expect(asked.filter((u) => /fonts\.(googleapis|gstatic)/.test(u))).toEqual([]);
});

test('public pages with no sign-in', async ({ page }) => {
  const bad = watch(page);
  for (const u of ['/', '/?plan=outing#book', '/golf-groups', '/skins', '/terms', '/privacy', '/login', `/o/${D.bears.slug}/e/${D.live.slug}`, `/o/${D.bears.slug}/e/${D.live.slug}/tv`, `/o/${D.bears.slug}/e/${D.done.slug}/results`, `/o/${D.bears.slug}/season`, `/embed/o/${D.bears.slug}/e/${D.live.slug}`]) {
    const r = await page.goto(SITE + u); await settle(page); const t = await body(page); if (r.status() >= 400 || /can't find that page/.test(t) || t.length < 60) note('PUBLIC', r.status(), u, t.slice(0, 100)); expect.soft(await page.content(), u).not.toMatch(/owner\.fairwayslive|\/admin\b/);
  }
  note('public BAD', [...new Set(bad)].join(' | ') || 'none');
});
