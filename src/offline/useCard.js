// FL-84: one scorecard on one phone. Both scorecard pages use this, so they
// behave the same with no signal.
//
//   ctx     the card to draw: the server's, plus what waits on this phone
//   of      the link ctx belongs to: for one render after the page moves to
//           another card, ctx is still the last one's
//   state   'loading' | 'ready' | 'nosignal' (never opened here, can't reach
//           the server) | 'gone' (the server says this link is no good)
//   stale   true while the card on screen is the phone's own copy
//   rows    what still waits on this phone for this card
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { getCard, putCard, dropCard } from './store.js';
import { listen, rowsFor, isFor, save, add, adopt, drain, flush } from './outbox.js';
import { withWaiting, withAnswer, overruled, isOver, offCard, boxInWords } from './card.js';

const SAVED_AFTER_MS = 1500; // slow signal: show the phone's copy meanwhile
const RETRY_MS = 5000;
const REOPENED_MS = 15_000;
const CATCH_UP_MS = 120_000; // see what other phones entered
export const NEWS_MS = 6000; // how long news from other phones stays on screen

export function useCard({ kind, token, onNews }) {
  const [base, setBase] = useState(null);
  const [of, setOf] = useState(null);
  const [rows, setRows] = useState(null);
  const [state, setState] = useState('loading');
  const [error, setError] = useState(null);
  const [stale, setStale] = useState(false);
  const news = useRef(onNews);
  news.current = onNews;
  const go = useRef(null); // refresh() for the link on screen
  const change = useRef(null);
  const send = useRef(null);

  useEffect(() => {
    let alive = true;
    let have = null; // the card as last known, without waiting taps
    let asked = 0; // requests started
    let shown = 0; // newest request whose answer is on screen
    const answers = []; // sends answered lately, with how many requests had started
    const group = kind === 'group';

    const show = (ctx, isStale) => {
      // The organizer opened the round again: what it refused can go in now.
      if (have && isOver(have) && !isOver(ctx)) drain({ refused: true });
      have = ctx;
      readRows(); // now it's known which other links lead to this card
      setBase(ctx); setOf(token); setState('ready'); setError(null); setStale(isStale);
      if (!isStale) putCard(token, ctx).catch(() => {});
    };
    const showSaved = async (other) => {
      const saved = have || (await getCard(token).catch(() => null)) || other;
      if (!alive || (shown && have)) { if (alive) setStale(true); return; }
      if (saved) show(saved, true);
      else setState((s) => (s === 'gone' ? s : 'nosignal'));
    };

    // Answers with the card as last known.
    const refresh = async () => { await ask(); return have; };
    const ask = async () => {
      const n = ++asked;
      let got;
      try {
        got = await api.loadCard(kind, token);
      } catch (e) {
        if (!alive || n < shown) return;
        if (e.fromServer && e.status >= 400 && e.status < 500 && ![408, 425, 429].includes(e.status)) {
          shown = n; have = null;
          dropCard(token).catch(() => {});
          setBase(null); setError(e); setState('gone');
        } else await showSaved(null);
        return;
      }
      if (!alive || n < shown) return;
      if (!got.fresh) { await showSaved(got.data); return; }
      shown = n;
      // A score that got in while this answer was on its way isn't in it.
      const late = answers.filter((a) => a.asked >= n);
      show(late.reduce(withAnswer, got.data), false);
      adopt(got.data, { token, group }).catch((e) => console.error(e));
    };
    go.current = refresh;
    change.current = (f) => { if (have) show(f(have), false); };

    let soon = null;
    const refreshSoon = () => { clearTimeout(soon); soon = setTimeout(refresh, 300); };
    const me = () => ({ token, group, ctx: have });
    const readRows = async () => { const r = await rowsFor(me()); if (alive) setRows(r); };
    // Everything on this phone for this card goes in before a round is
    // locked. holds: what should stop that. A score for a player who was
    // taken off the card can never count, so it doesn't.
    send.current = async () => {
      const { left } = await flush(me());
      const now = left.some((r) => r.status === 'failed') ? await refresh() : have;
      const off = left.filter((r) => offCard(now, r));
      return { left, off, holds: left.filter((r) => !off.includes(r)) };
    };
    let lately = []; // boxes where someone else's change stayed: one note for all

    const stop = listen((m) => {
      if (m.type === 'change') { readRows(); return; }
      if (!m.row || !isFor(m.row, me())) return;
      if (m.type === 'sent') {
        answers.push({ asked, row: m.row, cells: m.cells, res: m.res });
        if (answers.length > 60) answers.shift();
        if (have) { have = withAnswer(have, m); setBase(have); putCard(token, have).catch(() => {}); }
        const lost = overruled(m);
        if (lost.length) {
          const at = Date.now();
          const key = (b) => JSON.stringify({ ...b, now: 0, at: 0 });
          const fresh = lost.map((b) => ({ ...b, at }));
          lately = [...lately.filter((b) => at - b.at < NEWS_MS && !fresh.some((f) => key(f) === key(b))), ...fresh];
          news.current?.({ type: 'overruled', boxes: lately });
        }
        // Standings, points and the other players come with a full refresh.
        if (group || lost.length) refreshSoon();
      } else if (m.type === 'failed') {
        refreshSoon(); // the round may be closed, or the link replaced
      } else if (m.type === 'dropped') {
        news.current?.({ type: 'dropped', message: m.message });
        refreshSoon();
      }
      readRows();
    });

    setBase(null); setRows(null); setState('loading'); setError(null); setStale(false);
    readRows();
    refresh();
    const slow = setTimeout(() => { if (alive && !have) getCard(token).then((c) => { if (alive && !have && c && !shown) show(c, true); }).catch(() => {}); }, SAVED_AFTER_MS);
    const wake = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', wake);
    const every = setInterval(wake, CATCH_UP_MS);
    return () => {
      alive = false;
      stop();
      clearTimeout(slow); clearTimeout(soon); clearInterval(every);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [kind, token]);

  // Can't reach the server: keep trying while the page is open. It refused a
  // score because the round is closed: see now and then if it's open again.
  const again = state === 'nosignal' || stale ? RETRY_MS
    : state === 'ready' && rows?.some((r) => r.status === 'failed') ? REOPENED_MS : 0;
  useEffect(() => {
    if (!again) return undefined;
    const t = setInterval(() => go.current?.(), again);
    return () => clearInterval(t);
  }, [again, token]);

  const refresh = useCallback(() => go.current?.(), []);
  const patch = useCallback((f) => change.current?.(f), []); // something the server just told the page
  const ctx = useMemo(() => withWaiting(base, rows), [base, rows]);

  const card = base && {
    token, group: kind === 'group', event_id: base.event.id, team_id: base.team?.id || null,
  };
  // boxes: { [cell]: value }.
  const saveBoxes = (route, hole, boxes, size) => save({
    card, api: route, hole, size,
    cells: Object.fromEntries(Object.entries(boxes).map(([cell, v]) => [cell, { v, seen: base.typed?.[cell], say: boxInWords(base, cell, v) }])),
  });
  const addOne = (route, body, lane, say) => add({ card, api: route, body, lane, say });
  const sendAll = useCallback(() => send.current(), []);

  return { ctx, of, rows: rows || [], state: state === 'ready' && rows === null ? 'loading' : state, error, stale, refresh, patch, saveBoxes, addOne, sendAll };
}

// What a Save tells the scorer.
export function savedNote(answer, done) {
  if (answer.sent && overruled(answer).length) return ''; // onNews says what stayed instead
  if (answer.refused) return `Not accepted: ${String(answer.refused).replace(/\.$/, '')}. ${answer.loose ? 'Keep this page open.' : 'Kept on this phone.'}`;
  if (answer.waiting) {
    if (answer.loose) return "Not sent yet, and this phone has no room to save it. Keep this page open.";
    return typeof navigator !== 'undefined' && navigator.onLine === false
      ? 'No signal. Saved on this phone and will send by itself.'
      : 'Saved on this phone. Still sending.';
  }
  return done;
}

// Why a round isn't ended yet. word: 'finished' or 'submitted'.
export function holdsNote(rows, word) {
  const no = rows.find((r) => r.status === 'failed');
  if (no) return `Not ${word} yet: a score is still on this phone, and it wasn't accepted: ${String(no.last_error).replace(/\.$/, '')}. Tap the red bar to see it.`;
  return `Not ${word} yet: a score is still on this phone. ${typeof navigator !== 'undefined' && navigator.onLine === false
    ? 'Try again with signal.' : 'It keeps trying to send. Try again in a moment.'}`;
}

// What to say when someone else's later change stayed.
export function overruledNote(boxes, nameOf) {
  const b = boxes[0];
  if (boxes.length > 1) {
    const h = [...new Set(boxes.map((x) => x.hole))].sort((x, y) => x - y);
    return `Hole${h.length > 1 ? 's' : ''} ${h.length > 1 ? `${h.slice(0, -1).join(', ')} and ${h.at(-1)}` : h[0]}: someone changed scores after you, so theirs stay.`;
  }
  if ((b.kind === 'hole' || b.kind === 'player') && b.now != null) {
    const who = nameOf?.(b);
    return `Hole ${b.hole}: ${who ? `${who} stays at` : 'stays at'} ${b.now}. Someone entered that after you.`;
  }
  return `Hole ${b.hole}: someone changed this after you, so theirs stays.`;
}

// For a score box. React says nothing when the same number is typed over
// itself, but that is a choice too (onInput does say so).
export const onTyped = (f) => { const h = (e) => f(e.target.value); return { onChange: h, onInput: h }; };

// Text typed in a box but not saved yet, kept per hole, so an answer from
// the server or a look at another hole never wipes it.
export function useDrafts(resetKey) {
  const [drafts, setDrafts] = useState({});
  const now = useRef(drafts); // always the newest, also before the next draw
  const change = useCallback((f) => { now.current = f(now.current); setDrafts(now.current); }, []);
  useEffect(() => { change(() => ({})); }, [resetKey, change]);
  return {
    get: (hole, box) => drafts[hole]?.[box],
    // The newest, also from inside a handler that started before a keypress.
    latest: (hole) => now.current[hole] || {},
    holes: () => Object.entries(now.current).filter(([, d]) => Object.values(d).some((v) => v !== '')).map(([h]) => Number(h)),
    set: (hole, box, text) => change((d) => ({ ...d, [hole]: { ...(d[hole] || {}), [box]: text } })),
    // A box emptied but not saved goes back to its score once the hole is left.
    dropBlanks: (stay) => change((d) => Object.fromEntries(Object.entries(d)
      .map(([h, b]) => [h, Number(h) === stay ? b : Object.fromEntries(Object.entries(b).filter(([, v]) => v !== ''))])
      .filter(([, b]) => Object.keys(b).length))),
    // The box was saved with this text. If it was changed again since, keep it.
    saved: (hole, texts) => change((d) => {
      const left = Object.fromEntries(Object.entries(d[hole] || {}).filter(([box, text]) => !(box in texts) || texts[box] !== text));
      const next = { ...d };
      if (Object.keys(left).length) next[hole] = left; else delete next[hole];
      return next;
    }),
  };
}

// Which hole's Save is waiting for an answer. If the scorer changes the box
// meanwhile, the button comes back so the new number can be saved too.
export function useSaving(drafts) {
  const [busy, setBusy] = useState({});
  const text = (hole) => JSON.stringify(drafts.latest(hole));
  return {
    on: (hole) => busy[hole] !== undefined && busy[hole] === text(hole),
    run: async (hole, work) => {
      const mine = text(hole);
      setBusy((b) => ({ ...b, [hole]: mine }));
      try { return await work(); } finally {
        setBusy((b) => { if (b[hole] !== mine) return b; const n = { ...b }; delete n[hole]; return n; });
      }
    },
  };
}
