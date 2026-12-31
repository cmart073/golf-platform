// FL-100: the pieces the four tabs are made of.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Sheet } from '../scorecard/ScorePad.jsx';

export { Sheet };
export const List = ({ children }) => <div className="ev-list">{children}</div>;

// One line of a list. to: another page or tab. href: opens beside this page.
// onClick: does something here. open: this line's panel is showing.
export function Row({ title, note, end, mark, to, href, onClick, open, children, ...more }) {
  const inside = (
    <>
      {mark !== undefined && <span className={`ev-mark ${mark}`} aria-hidden="true">{mark === 'y' ? '✓' : mark === 'w' ? '!' : ''}</span>}
      <span className="ev-row-t"><b>{title}</b>{note && <small>{note}</small>}</span>
      {end && <span className="ev-row-e">{end}</span>}
      {(to || href || onClick) && !end && <span className="ev-go" aria-hidden="true">{open === undefined ? '›' : open ? '–' : '+'}</span>}
    </>
  );
  const line = to ? <Link className="ev-row" to={to} {...more}>{inside}</Link>
    : href ? <a className="ev-row" href={href} {...more}>{inside}</a>
      : onClick ? <button type="button" className="ev-row" onClick={onClick} aria-expanded={open} {...more}>{inside}</button>
        : <div className="ev-row" {...more}>{inside}</div>;
  return children && open ? <>{line}<div className="ev-open">{children}</div></> : line;
}

export async function copy(text, showToast, said = 'Copied') {
  try { await navigator.clipboard.writeText(text); showToast(said); } catch { window.prompt('Copy this', text); }
}

// Asks in a panel, not a browser box. ask({ title, body, yes, no, danger })
// answers true or false. Put `asking` somewhere on the page.
//
// ask(question, look): the page has to look something up first. The panel is
// there at once and says so; look answers what the question still lacks, or
// null when there's nothing left to ask.
// doing: what the yes button says while the change is made. The panel then
// stays, so nobody taps what's under it, until ask(null) takes it away.
//
// A yes only counts once the question has stood still for a moment and no tap
// came in meanwhile: on slow signal people tap again because nothing seems to
// happen, and that tap must not be the answer (FL-100).
const CALM_MS = 700;
export const CALM_LONG_MS = 1000; // it can't be undone, or it took a while to come up

// [calm, settle]: settle(ms) starts the wait again, calm says it's over.
export function useCalm() {
  const [calm, setCalm] = useState(false);
  const timer = useRef(null);
  const settle = useCallback((ms = CALM_MS) => { setCalm(false); clearTimeout(timer.current); timer.current = setTimeout(() => setCalm(true), ms); }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [calm, settle];
}

export function useAsk() {
  const [q, setQ] = useState(null); // step: 'look', 'ask' or 'do'
  const [calm, settle] = useCalm();
  const wait = (long) => settle(long ? CALM_LONG_MS : CALM_MS);
  const done = useRef(null);
  const ask = useCallback((question, look) => {
    done.current?.(false); done.current = null;
    if (!question) { setQ(null); return Promise.resolve(false); }
    return new Promise((ok) => {
      done.current = ok;
      const show = (more) => { const next = { ...question, ...more, step: 'ask', long: !!(question.danger || look) }; setQ(next); wait(next.long); };
      if (!look) { show(); return; }
      setQ({ ...question, step: 'look' });
      look.then((more) => { if (done.current !== ok) return; if (more) show(more); else { done.current = null; setQ(null); ok(false); } });
    });
  }, []);
  const answer = (v) => {
    if (q.step === 'do') return;
    const ok = done.current; done.current = null;
    setQ(v && q.doing ? { ...q, step: 'do' } : null); ok?.(v);
  };
  const asking = q && (
    <Sheet label={q.title} onClose={() => answer(false)}>
      <div className="sc-sheet-title">{q.title}</div>
      {q.body}
      <div className="sc-sheet-actions" onPointerDown={() => { if (q.step === 'ask' && !calm) wait(q.long); }}>
        <button type="button" className={`sc-btn ev-yes${q.danger ? ' ev-danger' : ''}`} disabled={q.step !== 'ask' || !calm} onClick={() => answer(true)}>{q.step === 'look' ? 'Looking...' : q.step === 'do' ? q.doing : q.yes}</button>
        <button type="button" className="sc-btn out" disabled={q.step === 'do'} onClick={() => answer(false)}>{q.no || 'Not now'}</button>
      </div>
    </Sheet>
  );
  return { ask, asking };
}
