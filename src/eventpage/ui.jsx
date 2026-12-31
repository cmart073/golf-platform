// FL-100: the pieces the four tabs are made of.
import React, { useCallback, useRef, useState } from 'react';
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
export function useAsk() {
  const [q, setQ] = useState(null);
  const done = useRef(null);
  const ask = useCallback((question) => new Promise((ok) => { done.current?.(false); done.current = ok; setQ(question); }), []);
  const answer = (v) => { const ok = done.current; done.current = null; setQ(null); ok?.(v); };
  const asking = q && (
    <Sheet label={q.title} onClose={() => answer(false)}>
      <div className="sc-sheet-title">{q.title}</div>
      {q.body}
      <div className="sc-sheet-actions">
        <button type="button" className={`sc-btn${q.danger ? ' ev-danger' : ''}`} onClick={() => answer(true)}>{q.yes}</button>
        <button type="button" className="sc-btn out" onClick={() => answer(false)}>{q.no || 'Not now'}</button>
      </div>
    </Sheet>
  );
  return { ask, asking };
}
