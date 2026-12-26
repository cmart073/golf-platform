// High-level helpers used by ScoreEntry.jsx and MatchScorer.jsx.
//
// submitTeamHole({ accessToken, hole_number, strokes }) and
// submitMatchHole({ scorerToken, hole_number, scores }) try the live
// endpoint first. On network failure (or when navigator.onLine is false)
// they enqueue the request for background sync and resolve with
// { queued: true } so the UI can render an optimistic "saved" state.
//
// Successful live writes also kick the sync worker once so any prior
// queued entries get a chance to drain on the same network blip.

import { api } from '../api';
import { enqueue, notify, findPending, findById } from './queue.js';
import { mergeMatchPayload } from './merge.js';
import { registerSyncHandler, syncOnce } from './sync.js';

registerSyncHandler('team_hole', async (payload) => {
  const { accessToken, hole_number, strokes } = payload;
  await api.submitScore(accessToken, { hole_number, strokes });
});

// FL-50: best-ball player scores, queued with no signal so they aren't
// lost; the server works out the team score from them when they sync.
registerSyncHandler('players_hole', async (payload) => {
  const { accessToken, hole_number, strokes } = payload;
  await api.submitPlayersHole(accessToken, { hole_number, strokes });
});

registerSyncHandler('match_hole', async (payload) => {
  const { scorerToken, hole_number, scores } = payload;
  await api.submitMatchHole(scorerToken, { hole_number, scores });
});

function isNetworkError(err) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  // fetch() throws TypeError on transport failure (DNS, no connection, CORS pre-flight).
  if (err?.name === 'TypeError') return true;
  // HTTP errors from api.js carry their status: 5xx and timeouts are worth
  // retrying, a 4xx (locked card, event not live) is a real answer.
  if (typeof err?.status === 'number') {
    return err.status >= 500 || [408, 425, 429].includes(err.status);
  }
  // Our request() helper wraps these into Error('Request failed: 500 …') for HTTP errors;
  // anything without a status-prefixed message we treat as a network blip too.
  const m = /^Request failed: (\d+)/.exec(err?.message || '');
  if (!m) return true;
  const code = Number(m[1]);
  // 5xx and gateway-timeout-like → retryable; 4xx (other than 408/425/429) → caller error.
  return code >= 500 || [408, 425, 429].includes(code);
}

export async function submitTeamHole({ accessToken, hole_number, strokes }) {
  try {
    const res = await api.submitScore(accessToken, { hole_number, strokes });
    syncOnce();
    return { synced: true, response: res };
  } catch (err) {
    if (!isNetworkError(err)) throw err;
    await enqueue({
      type: 'team_hole',
      dedup_key: `team_hole:${accessToken}:${hole_number}`,
      payload: { accessToken, hole_number, strokes },
    });
    notify();
    return { queued: true, error: err };
  }
}

export async function submitMatchHole({ scorerToken, hole_number, scores }) {
  const key = `match_hole:${scorerToken}:${hole_number}`;
  const payload = { scorerToken, hole_number, scores };
  // FL-83: a save of this hole is still queued from a moment with no signal.
  // Join this save into it and send them as one request, so the queued
  // boxes aren't lost and the old entry can't replay over this newer save.
  const pending = await findPending(key).catch(() => null);
  if (pending) {
    const row = await enqueue({ type: 'match_hole', dedup_key: key, payload, merge: mergeMatchPayload });
    notify();
    await syncOnce();
    const left = await findById(row?.id).catch(() => null);
    if (!left) return { synced: true, response: null };
    if (left.status === 'failed') {
      throw new Error(left.last_error || 'Save failed');
    }
    return { queued: true };
  }
  try {
    const res = await api.submitMatchHole(scorerToken, { hole_number, scores });
    syncOnce();
    return { synced: true, response: res };
  } catch (err) {
    if (!isNetworkError(err)) throw err;
    await enqueue({
      type: 'match_hole',
      dedup_key: key,
      payload,
      merge: mergeMatchPayload,
    });
    notify();
    return { queued: true, error: err };
  }
}

export async function submitPlayersHole({ accessToken, hole_number, strokes }) {
  try {
    const res = await api.submitPlayersHole(accessToken, { hole_number, strokes });
    syncOnce();
    return { synced: true, response: res };
  } catch (err) {
    if (!isNetworkError(err)) throw err;
    await enqueue({
      type: 'players_hole',
      dedup_key: `players_hole:${accessToken}:${hole_number}`,
      payload: { accessToken, hole_number, strokes },
    });
    notify();
    return { queued: true, error: err };
  }
}
