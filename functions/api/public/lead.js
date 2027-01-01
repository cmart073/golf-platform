// POST /api/public/lead — booking request from the landing page.
// Stores the request in D1 (the owner area lists it) and, when request
// emails are switched on, emails Chris the details (FL-31). Nothing goes to
// an outside webhook, and error alerts carry errors only.
import { newToken, json, err, now } from '../../_shared.js';
import { leadSummary } from '../../_alert.js';
import { termsLine } from '../../_terms.js';
import { OWNER_URL } from '../../_areas.js';
import { emailChris } from '../../_mail.js';
import { hit, clientIp, sameOrigin, readJson } from '../../_rate_limit.js';
import { resolveReferral } from '../../_referral.js';
import { foundingOpen, cleanEin, NONPROFIT_PACKAGES } from '../../_pricing.js';
import { mayStartNow, startedByEmail, tokenHash, HOLD_DAYS, STARTABLE } from '../../_plan_hold.js';
import { cleanKey, idFor, isFresh, isTaken, startTokenFor } from '../../_once.js';

const MAX = { name: 120, email: 160, phone: 40, organization: 160, event_name: 160, event_date: 40, course: 160, format: 80, package: 40, notes: 2000 };

function clean(v, max) {
  if (v == null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

// FL-54: { founding, nonprofit, ein } for a booking, or { error }.
export function leadExtras(pkg, body, now = new Date()) {
  const founding = pkg === 'Course Season' && foundingOpen(now) ? 1 : 0;
  const nonprofit = body.nonprofit === true && NONPROFIT_PACKAGES.includes(pkg) ? 1 : 0;
  let ein = null;
  if (nonprofit && body.ein != null && String(body.ein).trim() !== '') {
    ein = cleanEin(body.ein);
    if (!ein) return { error: "EIN looks like 12-3456789. Leave it empty if you'd rather send your letter." };
  }
  const course = typeof body.course === 'string' ? body.course.trim() : '';
  if (pkg === 'Outing + On-site' && !course) {
    return { error: 'Add the course name and town so I can confirm the on-site day.' };
  }
  return { founding, nonprofit, ein };
}

// Notes line used when the FL-54 columns aren't there yet.
function extrasNote(extra) {
  const parts = [];
  if (extra.founding) parts.push('[Founding rate 2027]');
  if (extra.nonprofit) parts.push(extra.ein ? `[Nonprofit, EIN ${extra.ein}]` : '[Nonprofit, letter to follow]');
  return parts.join(' ');
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!sameOrigin(request)) return err('Please use the form on fairwayslive.com', 403);
  const body = await readJson(request, 20000);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return err('Invalid request');

  // Honeypot: real people never fill the hidden "website" field.
  if (body.website) return json({ ok: true });

  const lead = {};
  for (const [k, max] of Object.entries(MAX)) lead[k] = clean(body[k], max);
  const teams = parseInt(body.teams, 10);
  lead.teams = Number.isFinite(teams) && teams > 0 && teams < 1000 ? teams : null;

  // Free groups start their own round on the page now (/api/public/start-round),
  // so a Free "sign-up" here would only sit in the leads table with nobody
  // answering it. A page loaded before that change still posts here: tell it
  // to refresh instead of saving a request that promises a reply.
  if (lead.package === 'Group: Free') {
    return err('Free groups now start their round right on the page. Refresh the page, tap Start free and enter your names (up to four players).', 409);
  }
  if (!lead.name) return err('Please add your name');
  if (!lead.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)) return err('Please add a valid email');

  // FL-54: founding, nonprofit and EIN. The server decides the founding rate
  // from its own clock (Central time); a request can't claim it.
  const extra = leadExtras(lead.package, body);
  if (extra.error) return err(extra.error);

  // FL-106: pressed again because the answer got lost? The same phone sends the
  // same long random key (functions/_once.js), so this is the booking it made
  // before. It has the same id, and its start link follows from the key.
  const sent = cleanKey(body.once);
  const key = sent || newToken(40);
  const id = await idFor('lead_', key);
  const ask = { db: env.DB, ip: clientIp(request), id, key, lead, extra };
  const before = sent && await sentBefore(env.DB, id);
  if (before && !changes(before, lead, extra, body)) return answer(ask, before);

  // Per-address limit: 5 requests from one network every 10 minutes.
  const ipLimit = await hit(env.DB, `lead:${ask.ip}`, 5, 600);
  if (!ipLimit.allowed) {
    return err('Too many requests from your network. Please try again in a few minutes, or email chris@fairwayslive.com.', 429);
  }
  if (before) return change(context, ask, before);

  // Flood guard: three requests per email every 10 minutes, and at most
  // 60 requests site-wide in any 10 minutes.
  const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const recent = await env.DB.prepare(
    `SELECT COUNT(*) AS total, SUM(CASE WHEN lower(email) = lower(?) THEN 1 ELSE 0 END) AS same
       FROM leads WHERE created_at >= ?`
  ).bind(lead.email, since).first();
  if (recent?.same >= 3) {
    return json({ ok: true, duplicate: true });
  }
  if (recent?.total >= 60) {
    return err('We are getting a lot of requests right now. Please try again in a few minutes.', 429);
  }

  const source = clean(request.headers.get('referer'), 300);
  const created = now();
  // FL-34: which outing's "Live scoring by Fairways Live" link sent them.
  // Saved only for an organization that exists; junk is dropped, never blocks.
  const { ref_org, ref_via } = await resolveReferral(env.DB, body.ref, body.via);
  // FL-70: a Foursome or Crew group can start playing now, held for Chris's
  // approval. Only within the abuse limits; otherwise saved as before. Its
  // start link is saved in the same step as the booking, so whoever finds the
  // booking finds the link.
  const { may, token } = await startLink(ask);
  const base = [
    id, lead.name, lead.email, lead.phone, lead.organization, lead.event_name, lead.event_date,
    lead.course, lead.teams, lead.format, lead.package, lead.notes,
  ];
  const save = async (sql, ...values) => {
    const row = env.DB.prepare(sql).bind(...values);
    if (!token) return row.run();
    return env.DB.batch([row, env.DB.prepare('UPDATE leads SET start_token_hash = ? WHERE id = ?').bind(await tokenHash(token), id)]);
  };
  const missingColumn = (e) => /no such column|has no column|no column named/i.test(String(e?.message || e));
  try {
    try {
      await save(
        `INSERT INTO leads (id, name, email, phone, organization, event_name, event_date, course, teams, format, package, notes, status, source, created_at, ref_org, ref_via, founding, nonprofit, ein)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, ?, ?)`,
        ...base, source, created, ref_org, ref_via, extra.founding, extra.nonprofit, extra.ein);
    } catch (e0) {
      if (!missingColumn(e0)) throw e0;
      // Before the FL-54 migration runs: keep founding and nonprofit in the
      // notes so a booking never breaks.
      const note = extrasNote(extra);
      if (note) base[11] = (lead.notes ? `${lead.notes}\n${note}` : note).slice(0, MAX.notes + 80);
      try {
        await save(
          `INSERT INTO leads (id, name, email, phone, organization, event_name, event_date, course, teams, format, package, notes, status, source, created_at, ref_org, ref_via)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?)`,
          ...base, source, created, ref_org, ref_via);
      } catch (e) {
        // Before migration 0029 runs on a database the two columns don't exist:
        // save the booking the old way so a request is never lost.
        if (!missingColumn(e)) throw e;
        await save(
          `INSERT INTO leads (id, name, email, phone, organization, event_name, event_date, course, teams, format, package, notes, status, source, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`,
          ...base, source, created);
      }
    }
  } catch (e) {
    // The same press got here twice at once: the other one saved it.
    const there = isTaken(e) && await sentBefore(env.DB, id);
    if (!there) throw e;
    return changes(there, lead, extra, body) ? change(context, ask, there) : answer(ask, there);
  }

  tellChris(context, 'New booking request', lead, extra, token);
  return reply(ask, token, may.reason === 'email' && STARTABLE[lead.package]);
}

// May this booking start playing now, and with which link?
async function startLink({ db, ip, id, key, lead }, has = false) {
  try {
    const may = await mayStartNow(db, { pkg: lead.package, email: lead.email, ip, leadId: id, has });
    return { may, token: may.ok ? await startTokenFor(key) : null };
  } catch (e) {
    console.error('[held-start]', String(e?.message || e).slice(0, 200));
    return { may: { ok: false }, token: null };
  }
}

// FL-76: plan tells the start form its player cap (the server checks it again).
// FL-77: a repeat booking from the same email (30 days) gets no new link; its
// thanks screen says how to get back to a group already started. The reply is
// the same whether or not a group exists.
function reply({ id, lead }, token, repeat, more = {}) {
  return json({
    ok: true, id, ...more,
    ...(token ? { start_token: token, hold_days: HOLD_DAYS, plan: STARTABLE[lead.package] } : {}),
    ...(repeat ? { start_note: 'repeat' } : {}),
  }, more.existing ? 200 : 201);
}

function tellChris(context, subject, lead, extra, token, was = null) {
  emailChris(context, {
    subject,
    lines: [
      ['', leadSummary(lead)],
      ['Sent first as', was],
      ['Email', lead.email],
      ['Phone', lead.phone],
      ['Founding rate', extra.founding ? 'yes ($995, 2027 season)' : null],
      ['Nonprofit', extra.nonprofit ? (extra.ein ? `yes, EIN ${extra.ein}` : 'yes, letter to follow') : null],
      ['Format', lead.format],
      ['Play now', token ? `Offered: the group can start playing now, held ${HOLD_DAYS} days for your approval (approve or close it on your owner page).` : null],
      ['Note', lead.notes],
      ['', termsLine()],
      ['', `Open ${OWNER_URL} to answer it.`],
    ],
  });
}

// ── FL-106: the same booking, sent again ─────────────────────────────

const sentBefore = (db, id) => db.prepare('SELECT * FROM leads WHERE id = ?').bind(id).first();

// What's different now, as { box: what it said before }, or null. Only when the
// phone says something was changed between the two presses: a first press that
// arrives late must not put old words back. Nothing changes any more once the
// booking has its group.
const WORDS = { name: 'name', email: 'email', phone: 'phone', organization: 'group or event', event_date: 'date', course: 'course', teams: 'teams', format: 'format', package: 'plan', notes: 'note', nonprofit: 'nonprofit', ein: 'EIN' };
function changes(row, lead, extra, body) {
  if (body.changed !== true || row.org_id || !isFresh(row.created_at)) return null;
  const next = { ...lead, nonprofit: extra.nonprofit, ein: extra.ein };
  const was = {};
  for (const k of Object.keys(WORDS)) {
    const old = k === 'notes' ? splitNote(row.notes).note : row[k] ?? null;
    if (String(old ?? '') !== String(next[k] ?? '') && !(k === 'nonprofit' && row[k] === undefined)) was[k] = old;
  }
  return Object.keys(was).length ? was : null;
}

// The words it had first stay under the note, so a second event typed into the
// same form never wipes out the one before.
const MARK = '[Sent first as] ';
function splitNote(notes) {
  const all = String(notes ?? ''); const at = all.startsWith(MARK) ? 0 : all.indexOf(`\n${MARK}`);
  return at < 0 ? { note: all || null, was: null } : { note: all.slice(0, at) || null, was: all.slice(at).trim().slice(MARK.length) };
}
const wasLine = (was) => Object.entries(was).map(([k, v]) => `${WORDS[k]}: ${k === 'nonprofit' ? (v ? 'yes' : 'no') : v ?? 'empty'}`).join('; ');

async function change(context, ask, row) {
  const { db, id, lead, extra } = ask;
  // Each change is an email to Chris.
  if (!(await hit(db, `lead:change:${id}`, 5, 86400)).allowed) return err('This booking was changed a few times already. Please email chris@fairwayslive.com with the rest.', 429);
  const was = wasLine(changes(row, lead, extra, { changed: true }));
  const { may, token } = await startLink(ask, !!row.start_token_hash);
  const first = [splitNote(row.notes).was, was].filter(Boolean).join(' / ');
  const notes = [lead.notes, MARK + first].filter(Boolean).join('\n').slice(0, MAX.notes * 2);
  const set = { ...lead, notes, status: 'new', start_token_hash: token ? await tokenHash(token) : null };
  for (const [k, v] of Object.entries({ founding: extra.founding, nonprofit: extra.nonprofit, ein: extra.ein })) if (row[k] !== undefined) set[k] = v;
  if (row.start_token_hash === undefined) delete set.start_token_hash; // before migration 0038
  const done = await db.prepare(`UPDATE leads SET ${Object.keys(set).map((k) => `${k} = ?`).join(', ')} WHERE id = ? AND org_id IS NULL`)
    .bind(...Object.values(set), id).run();
  if (!Number(done?.meta?.changes)) return answer(ask, await sentBefore(db, id)); // its group just started
  tellChris(context, 'Booking request changed', lead, extra, token, was);
  return reply(ask, token, may.reason === 'email' && STARTABLE[lead.package], { existing: true, changed: true });
}

// What the first press was told.
async function answer(ask, row) {
  const { db, key, lead } = ask;
  if (!isFresh(row.created_at)) return err('This page has been open for a while. Send it once more, please.', 409);
  const token = row.start_token_hash && !row.org_id ? await startTokenFor(key) : null;
  const same = token && await tokenHash(token) === row.start_token_hash;
  const playsNow = STARTABLE[row.package];
  const repeat = playsNow && !same && (!!row.org_id || await startedByEmail(db, row.email, row.id).catch(() => false));
  return reply({ ...ask, lead: { ...lead, package: row.package } }, same ? token : null, repeat, { existing: true });
}
