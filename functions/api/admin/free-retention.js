// FL-19: Free rounds past 72 hours. Owner only (default admin scope).
//   GET  -> whether the delete is on, and what would go next: round and
//           group slugs, last activity, team counts. No player names.
//           FL-36: also the groups held by an open upgrade request
//           (group slug, hold end, round count).
//   POST -> run one pass now (up to 50 rounds), only when
//           FREE_RETENTION_ENABLED is "1". Counts back, and to the Worker log.
import { json, err } from '../../_shared.js';
import { findExpired, findEmptyFreeOrgs, heldGroups, runSweep, logCounts, retentionEnabled, FREE_TTL_HOURS, HOLD_DAYS } from '../../_free_retention.js';

export async function onRequestGet({ env }) {
  const nowMs = Date.now();
  const rounds = await findExpired(env.DB, nowMs, 50);
  const groups = await findEmptyFreeOrgs(env.DB, nowMs, 50);
  const held = await heldGroups(env.DB, nowMs, 50);
  return json({
    enabled: retentionEnabled(env),
    ttl_hours: FREE_TTL_HOURS,
    rounds: rounds.map(r => ({ round: r.slug, group: r.org_slug, status: r.status, last_activity: r.last_activity, expired_at: r.expired_at, teams: r.teams })),
    empty_groups: groups.map(g => ({ group: g.slug, created_at: g.created_at })),
    hold_days: HOLD_DAYS,
    held: held.map(h => ({ group: h.slug, held_until: h.held_until, rounds: h.rounds })),
  }, 200, { 'Cache-Control': 'no-store' });
}

export async function onRequestPost({ env }) {
  if (!retentionEnabled(env)) return err('The Free round delete is switched off (FREE_RETENTION_ENABLED).', 409);
  const counts = await runSweep(env, { limit: 50 });
  logCounts(counts);
  return json(counts, 200, { 'Cache-Control': 'no-store' });
}
