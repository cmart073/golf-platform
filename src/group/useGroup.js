// The group's page, from the group's main scorecard link (FL-101). With no
// signal the phone's own copy is shown (public/sw.js), and says so.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { savedFreeRound, saveFreeRound, saveGroupScorer, orgSlugFromLinks } from '../lib/freeRound';

export function useGroup(token) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(''); // expired | gone | server | away, or the server's words
  const [old, setOld] = useState(false);
  const load = useCallback(async () => {
    try {
      const r = await api.getGroup(token);
      setData(r.data); setOld(!r.fresh); setError('');
      // This phone holds the key, so the season page may offer the next round.
      if (r.data.plan.id !== 'group_free') saveGroupScorer(r.data.group.slug, r.data.key || `/match/${token}`);
      return r;
    } catch (e) {
      if (e.expired) setError('expired'); else if (e.status) setError(e.status === 403 || e.status === 410 ? e.message : e.status === 404 || e.status === 400 ? 'gone' : 'server'); else { setOld(true); setError('away'); }
      return null;
    }
  }, [token]);
  useEffect(() => {
    setData(null); setError(''); load();
    const again = () => { if (!document.hidden) load(); };
    const t = setInterval(again, 30000);
    window.addEventListener('focus', again); window.addEventListener('online', again);
    return () => { clearInterval(t); window.removeEventListener('focus', again); window.removeEventListener('online', again); };
  }, [load]);
  return { data, error, old, load };
}

// The code this phone knows for this group, if it's the one that has it.
export function knownCode(slug) {
  const s = savedFreeRound();
  return s?.group_code && orgSlugFromLinks(s) === slug ? s.group_code : null;
}

// Keeps this round as "the group's round" on this phone: the one just started,
// or the one picked when two are on. The door's Keep scoring opens it too.
export function keepRound(slug, r, players) {
  saveGroupScorer(slug, r.scorer_url);
  const s = savedFreeRound();
  if (orgSlugFromLinks(s) === slug) saveFreeRound({ scorer_url: r.scorer_url, leaderboard_url: r.leaderboard_url, players });
}

// A round that was taken off isn't this phone's round any more: the door opens
// the one that's on, or the last one played.
export function forgetRound(slug, url, data) {
  const s = savedFreeRound();
  if (s?.scorer_url !== url || orgSlugFromLinks(s) !== slug) return;
  const next = data?.on?.[0];
  if (next) keepRound(slug, next, next.teams.map((t) => t.name));
  else if (data?.key) keepRound(slug, { scorer_url: data.key }, undefined);
}
