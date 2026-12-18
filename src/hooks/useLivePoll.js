import { useEffect, useRef, useState, useCallback } from 'react';

// useLivePoll(fetchFn, options)
//
// Drop-in replacement for the V1 setInterval(fetchData, 10000) pattern.
// Adds:
//   - Visibility pause: stops polling when the tab is hidden, polls
//     once immediately on tab return.
//   - Online pause: stops polling while navigator.onLine === false.
//   - Exponential backoff on consecutive failures (configurable).
//   - Last-success / last-error / staleness state for the UI.
//
// fetchFn must return a Promise. It's called with no arguments. On
// success the resolved value is stored as `data`. On error the error
// is stored and the next attempt is delayed.
//
// Returns: {
//   data, error, loading,
//   lastSuccessAt: Date|null,
//   isStale: boolean,    // older than staleThresholdMs
//   isOffline: boolean,
//   refresh: () => void, // force a fetch now
// }

// intervalMs may be a number or a function of the last data, so a page
// can poll fast while an event is live and slowly once it is over.
const DEFAULTS = {
  intervalMs: 5000,
  staleThresholdMs: 30000,
  maxBackoffMs: 30000,
};

export function useLivePoll(fetchFn, options = {}) {
  const opts = { ...DEFAULTS, ...options };
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const lastDataRef = useRef(null);
  const curIntervalRef = useRef(5000);
  const intervalFor = (d) => {
    const iv = optsRef.current.intervalMs;
    const ms = typeof iv === 'function' ? iv(d) : iv;
    curIntervalRef.current = Number(ms) > 0 ? Number(ms) : DEFAULTS.intervalMs;
    return curIntervalRef.current;
  };
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [lastSuccessAt, setLastSuccessAt] = useState(null);
  const [isStale, setIsStale] = useState(false);
  const [isOffline, setIsOffline] = useState(typeof navigator !== 'undefined' ? !navigator.onLine : false);

  const failuresRef = useRef(0);
  const timerRef = useRef(null);
  const inFlightRef = useRef(false);
  const fnRef = useRef(fetchFn);
  fnRef.current = fetchFn;

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const schedule = useCallback((delayMs) => {
    clearTimer();
    timerRef.current = setTimeout(tick, delayMs);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // tick is recreated each call but always reads from fnRef so callers can
  // change fetchFn without us tearing down the polling loop.
  function tick() {
    if (typeof document !== 'undefined' && document.hidden) {
      // Reschedule a check shortly; visibilitychange handler will fire when tab returns.
      schedule(intervalFor(lastDataRef.current));
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      schedule(intervalFor(lastDataRef.current));
      return;
    }
    if (inFlightRef.current) {
      schedule(intervalFor(lastDataRef.current));
      return;
    }
    inFlightRef.current = true;
    Promise.resolve().then(() => fnRef.current()).then(
      (result) => {
        lastDataRef.current = result;
        setData(result);
        setError(null);
        setLastSuccessAt(new Date());
        failuresRef.current = 0;
        setLoading(false);
        schedule(intervalFor(result));
      },
      (err) => {
        setError(err);
        setLoading(false);
        // FL-19: a cleared Free round never comes back; drop what we showed
        // and stop asking.
        if (err && err.expired) {
          lastDataRef.current = null;
          setData(null);
          clearTimer();
          return;
        }
        failuresRef.current += 1;
        const base = intervalFor(lastDataRef.current);
        const backoff = Math.min(base * Math.pow(2, failuresRef.current - 1), Math.max(optsRef.current.maxBackoffMs, base));
        schedule(backoff);
      },
    ).finally(() => { inFlightRef.current = false; });
  }

  const refresh = useCallback(() => {
    clearTimer();
    failuresRef.current = 0;
    tick();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    tick();
    return clearTimer;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Visibility + online listeners
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVis = () => { if (!document.hidden) refresh(); };
    const onOnline = () => { setIsOffline(false); refresh(); };
    const onOffline = () => { setIsOffline(true); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [refresh]);

  // Staleness ticker — re-evaluate every second so the "X seconds ago"
  // label and the stale warning update without needing a fetch to land.
  useEffect(() => {
    const id = setInterval(() => {
      if (!lastSuccessAt) { setIsStale(false); return; }
      const ageMs = Date.now() - lastSuccessAt.getTime();
      // A slow poll (event over) is not stale until a few polls are missed.
      setIsStale(ageMs > Math.max(opts.staleThresholdMs, curIntervalRef.current * 2.5));
    }, 1000);
    return () => clearInterval(id);
  }, [lastSuccessAt, opts.staleThresholdMs]);

  return { data, error, loading, lastSuccessAt, isStale, isOffline, refresh };
}

// How often a public leaderboard polls: every 5 seconds while the event
// is live, every 30 seconds before it starts, every 5 minutes once it is
// over. A board left open on a finished event then costs ~300 requests a
// day instead of ~17,000.
export function eventPollMs(status) {
  if (status === 'completed') return 300000;
  if (status === 'draft') return 30000;
  return 5000;
}

// formatRelativeAgo(date) — "just now", "12s ago", "3m ago".
export function formatRelativeAgo(date) {
  if (!date) return '—';
  const sec = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
  if (sec < 5) return 'just now';
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  return `${hr}h ago`;
}
