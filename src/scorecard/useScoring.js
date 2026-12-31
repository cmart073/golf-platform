// FL-93: the hole on screen, what a tap does to it, and Undo. Both scorecard
// pages use it, so they behave the same.
import { useCallback, useEffect, useRef, useState } from 'react';
import { nextOpenHole, openingHole } from './holes.js';
import { guardDoubleTaps } from './doubleTap.js';

const TURN_MS = 650; // the last tap stays in view before the next hole comes up
// Right after the page turned by itself, a tap was meant for the hole before.
const QUIET_MS = 400;

// card: from useCard. rules(ctx) → { order, isFull(h), hasAny(h), turns(h) }.
// turns: may the page go on by itself from a full hole?
export function useScoring({ card, token, rules }) {
  const [hole, setHoleNow] = useState(null);
  const at = useRef(null);
  const setHole = (h) => { at.current = h; setHoleNow(h); };
  const ruleOf = useRef(rules);
  ruleOf.current = rules;
  const timer = useRef(null);
  const [turning, setTurning] = useState(false); // about to go on by itself
  const quiet = useRef(0);
  const touched = useRef(false); // the scorer chose or scored a hole
  const view = card.view;

  const stay = useCallback(() => { clearTimeout(timer.current); timer.current = null; setTurning(false); }, []);

  useEffect(() => guardDoubleTaps(), []);

  // Open on the next hole to play. A phone's own copy can be behind, so look
  // once more when the server's card is in, unless the scorer has begun.
  const ready = card.state === 'ready' && card.of === token && !!card.ctx;
  const fromServer = ready && !card.stale;
  // Another card (the next day of a trip): nothing of the last one counts.
  useEffect(() => { touched.current = false; quiet.current = 0; stay(); setHole(null); return stay; }, [token, stay]);
  useEffect(() => {
    if (!ready || touched.current) return;
    const r = ruleOf.current(view());
    const h = openingHole(r.order, r.isFull, r.hasAny);
    if (at.current != null && at.current !== h) quiet.current = Date.now() + QUIET_MS;
    setHole(h);
  }, [ready, fromServer, token, view]);

  const goTo = useCallback((h) => {
    stay();
    touched.current = true;
    quiet.current = 0;
    setHole(h);
    window.scrollTo({ top: 0 });
  }, [stay]);

  // One tap: a value for one box on this hole. Answers null if it was ignored.
  const tap = (route, cell, v, size) => {
    const h = at.current;
    if (h == null || Date.now() < quiet.current) return null;
    touched.current = true;
    const full = () => ruleOf.current(view()).isFull(h);
    const wasTurning = timer.current != null;
    const was = full();
    stay();
    const answer = card.tap(route, h, cell, v, size);
    const r = ruleOf.current(view());
    // A fix on a hole that was full already stays there. A second thought
    // while the page is about to turn doesn't stop it from turning.
    if (full() && (!was || wasTurning) && r.turns(h)) {
      setTurning(true);
      timer.current = setTimeout(() => {
        stay();
        const now = ruleOf.current(view());
        const next = now.isFull(h) ? nextOpenHole(now.order, h, now.isFull) : null;
        if (next == null || at.current !== h) return;
        quiet.current = Date.now() + QUIET_MS;
        setHole(next);
        window.scrollTo({ top: 0 });
      }, TURN_MS);
    }
    return answer;
  };

  const undo = () => {
    const l = card.undo();
    if (l) goTo(l.hole);
    return l;
  };

  const step = (by) => {
    const { order } = ruleOf.current(view());
    goTo(order[(order.indexOf(at.current) + by + order.length) % order.length]);
  };

  // Where to go from a full hole that doesn't turn by itself (a fix, or a game
  // that still wants a pick). null: nothing left, or this hole isn't done.
  let next = null;
  if (hole != null && ready && !turning) {
    const r = rules(card.ctx);
    if (r.isFull(hole)) next = nextOpenHole(r.order, hole, r.isFull);
  }

  return { hole, goTo, tap, undo, step, next };
}
