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
import { listen, rowsFor, isFor, save, takeBack, newId, add, adopt, drain, flush } from './outbox.js';
import { withWaiting, withAnswer, overruled, isOver, offCard, boxInWords, getCell } from './card.js';

const SAVED_AFTER_MS = 1500; // slow signal: show the phone's copy meanwhile
const RETRY_MS = 5000;
const REOPENED_MS = 15_000;
const CATCH_UP_MS = 120_000; // see what other phones entered
export const NEWS_MS = 6000; // how long news from other phones stays on screen
const UNDO_MS = 60_000; // Undo is for a slip, not for a hole played long ago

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
  const reread = useRef(async () => {});
  // FL-93: the card right now, also between two draws, so a quick second tap
  // sees the first. quick: taps on their way to the phone's storage.
  const now = useRef({ base: null, rows: null });
  const quick = useRef([]);
  const [, redraw] = useState(0);
  const [last, setLastDrawn] = useState(null); // the tap Undo takes back
  const lastNow = useRef(null);
  const setLast = (l) => { lastNow.current = l; setLastDrawn(l); };

  useEffect(() => {
    let alive = true;
    let have = null; // the card as last known, without waiting taps
    const put = (ctx) => { now.current = { ...now.current, base: ctx }; setBase(ctx); };
    let asked = 0; // requests started
    let shown = 0; // newest request whose answer is on screen
    const answers = []; // sends answered lately, with how many requests had started
    const group = kind === 'group';

    const show = (ctx, isStale) => {
      // The organizer opened the round again: what it refused can go in now.
      if (have && isOver(have) && !isOver(ctx)) drain({ refused: true });
      have = ctx;
      readRows(); // now it's known which other links lead to this card
      put(ctx); setOf(token); setState('ready'); setError(null); setStale(isStale);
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
          put(null); setError(e); setState('gone');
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
    const readRows = async () => { const r = await rowsFor(me()); if (alive) { now.current = { ...now.current, rows: r }; setRows(r); } };
    reread.current = readRows;
    // Everything on this phone for this card goes in before a round is
    // locked. holds: what should stop that. A score for a player who was
    // taken off the card can never count, so it doesn't.
    send.current = async () => {
      await Promise.all(quick.current.map((q) => q.stored)); // tapped a moment ago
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
        if (have) { have = withAnswer(have, m); put(have); putCard(token, have).catch(() => {}); }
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

    now.current = { base: null, rows: null }; quick.current = []; setLast(null);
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
  const view = useCallback(() => {
    const c = withWaiting(now.current.base, now.current.rows);
    return quick.current.length ? withWaiting(c, quick.current.map((q) => q.row)) : c;
  }, []);
  const ctx = useMemo(() => view(), [base, rows, quick.current]); // eslint-disable-line

  const card = base && {
    token, group: kind === 'group', event_id: base.event.id, team_id: base.team?.id || null,
  };
  // boxes: { [cell]: value }.
  const saveBoxes = (route, hole, boxes, size) => save({
    card, api: route, hole, size,
    cells: Object.fromEntries(Object.entries(boxes).map(([cell, v]) => [cell, { v, seen: base.typed?.[cell], say: boxInWords(base, cell, v) }])),
  });

  // Show a tap at once, and let go of it when the phone has it.
  const showNow = (route, hole, cell, v) => {
    let done;
    const q = {
      stored: new Promise((ok) => { done = ok; }),
      row: { api: route, hole, updated_at: Date.now(), cells: { [cell]: { v, t: Date.now() + 1e11 } } }, // over anything typed before
    };
    quick.current = [...quick.current, q];
    redraw((n) => n + 1);
    q.done = async () => {
      await reread.current().catch(() => {});
      quick.current = quick.current.filter((x) => x !== q);
      redraw((n) => n + 1);
      done();
    };
    return q;
  };

  // FL-93: one score, saved on the tap. Answers like saveBoxes.
  const tap = (route, hole, cell, v, size) => {
    const id = newId();
    // The same number twice (a double tap) is one score, so one Undo.
    const l0 = lastNow.current;
    const again = l0 && !l0.undone && l0.cell === cell && l0.v === v && getCell(view(), cell) === v ? l0 : null;
    const was = again ? again.was : getCell(view(), cell);
    const q = showNow(route, hole, cell, v);
    const l = { ids: [...(again?.ids || []), id], id, route, hole, cell, v, was, size, at: Date.now(), state: 'going', stored: q.stored };
    setLast(l);
    const seen = now.current.base?.typed?.[cell];
    const answer = save({
      card, api: route, hole, size, cells: { [cell]: { v, seen, id, again: again?.ids, say: boxInWords(now.current.base, cell, v) } },
      onStored: q.done,
    }).catch((e) => { q.done(); throw e; });
    answer.then((a) => { if (lastNow.current?.id === id) setLast({ ...lastNow.current, state: stateOf(a), answer: a }); });
    return answer;
  };
  const canUndo = !!last && !last.undone && Date.now() - last.at < UNDO_MS && getCell(ctx, last.cell) === last.v && last.was !== last.v;
  useEffect(() => {
    if (!last) return undefined;
    const t = setTimeout(() => { if (lastNow.current?.id === last.id) setLast(null); }, Math.max(0, UNDO_MS - (Date.now() - last.at)));
    return () => clearTimeout(t);
  }, [last?.id]); // eslint-disable-line
  // Take the last tap back. Answers the tap, or null if there is none.
  const undo = () => {
    const l = lastNow.current;
    if (!l || l.undone || getCell(view(), l.cell) !== l.v) return null;
    const q = showNow(l.route, l.hole, l.cell, l.was);
    const mark = { ...l, id: newId(), undone: true, at: Date.now(), state: 'going' };
    setLast(mark);
    // Not before the tap itself is on the phone.
    const go = l.stored.then(() => takeBack({
      card, api: l.route, hole: l.hole, cell: l.cell, ids: l.ids, was: l.was, size: l.size,
      say: boxInWords(now.current.base, l.cell, l.was), onStored: q.done,
    })).catch((e) => { q.done(); throw e; });
    go.then((a) => { if (lastNow.current?.id === mark.id) setLast({ ...lastNow.current, state: stateOf(a), answer: a }); });
    return l;
  };
  const addOne = (route, body, lane, say) => add({ card, api: route, body, lane, say });
  const sendAll = useCallback(() => send.current(), []);

  return { ctx, of, rows: rows || [], state: state === 'ready' && rows === null ? 'loading' : state, error, stale, refresh, patch, saveBoxes, addOne, sendAll, view, tap, undo, last, canUndo };
}

const stateOf = (a) => (a.loose ? 'loose' : a.refused ? 'refused' : a.sent ? 'saved' : 'waiting');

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
    if (b.undo) return `Hole ${b.hole}: ${who ? `${who} is at` : 'the score is'} ${b.now}, entered on another phone.`;
    return `Hole ${b.hole}: ${who ? `${who} stays at` : 'stays at'} ${b.now}. Someone entered that after you.`;
  }
  return `Hole ${b.hole}: someone changed this after you, so theirs stays.`;
}
