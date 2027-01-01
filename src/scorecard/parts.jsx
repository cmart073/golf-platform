// FL-93: the pieces both scorecard pages are made of.
import React from 'react';

// Hole and par with an arrow on each side.
export function HoleBar({ hole, par, more, onStep, children }) {
  return (
    <div className="sc-hole" data-hole={hole}>
      <button type="button" onClick={() => onStep(-1)} aria-label="Hole before">‹</button>
      <div>
        <h2 className="sc-hole-name">Hole {hole}</h2>
        <span className="sc-soft">Par {par}{more ? ` · ${more}` : ''}</span>
        {children}
      </div>
      <button type="button" onClick={() => onStep(1)} aria-label="Next hole">›</button>
    </div>
  );
}

// The paper card, nine holes at a time. rows: [{ name, scores: {hole: n},
// waiting: {hole: true}, strokes: {hole: n}, total }]. extra: [{ name, cells: {hole: node}, total }].
export function CardTable({ holes, rows, extra = [], hole, onPick }) {
  const nines = [holes.slice(0, 9), holes.slice(9)].filter((x) => x.length);
  const sum = (list, f) => list.reduce((n, h) => n + (f(h) || 0), 0);
  return nines.map((nine, i) => (
    <table className="sc-card" key={nine[0].hole_number}>
      <thead>
        <tr>
          <th scope="col">Hole</th>
          {nine.map(({ hole_number: h }) => (
            <th key={h} scope="col" className={h === hole ? 'now' : undefined} data-hole={h}>
              {onPick ? <button type="button" onClick={() => onPick(h)} aria-label={`Hole ${h}`}>{h}</button> : h}
            </th>
          ))}
          <th scope="col">{nines.length > 1 ? (i ? 'In' : 'Out') : 'Tot'}</th>
        </tr>
        <tr className="par"><th scope="row">Par</th>{nine.map((h) => <td key={h.hole_number}>{h.par}</td>)}<td>{sum(nine, (h) => h.par)}</td></tr>
      </thead>
      <tbody>
        {rows.map((r, n) => (
          <tr key={r.id ?? n} data-row={n}>
            <th scope="row"><span>{r.name}</span></th>
            {nine.map(({ hole_number: h, par }) => {
              const s = r.scores[h];
              const d = s == null ? 0 : s - par;
              const cls = `${d < 0 ? 'under' : d > 0 ? 'over' : ''}${r.waiting?.[h] ? ' score-waiting' : ''}`.trim();
              return (
                <td key={h} data-hole={h} className={`${h === hole ? 'now' : ''}${r.strokes?.[h] ? ` sc-dot${r.strokes[h] > 1 ? ' two' : r.strokes[h] < 0 ? ' back' : ''}` : ''}`.trim() || undefined} title={r.strokes?.[h] ? (r.strokes[h] > 0 ? `${r.strokes[h]} stroke${r.strokes[h] > 1 ? 's' : ''} here` : 'Gives a stroke back here') : undefined} onClick={onPick ? () => onPick(h) : undefined}>
                  {s == null ? '' : <span className={cls || undefined}>{s}</span>}
                </td>
              );
            })}
            <td><b>{sum(nine, (h) => r.scores[h.hole_number]) || ''}</b></td>
          </tr>
        ))}
        {extra.map((r) => (
          <tr key={r.name} className="sc-extra">
            <th scope="row"><span>{r.name}</span></th>
            {nine.map(({ hole_number: h }) => <td key={h}>{r.cells[h] ?? ''}</td>)}
            <td><b>{sum(nine, (h) => r.values[h.hole_number])}</b></td>
          </tr>
        ))}
      </tbody>
    </table>
  ));
}

// The bar under the thumb: page messages, the last tap with Undo, and the
// one or two things to do next.
export function Dock({ toast, card, who, onUndo, children }) {
  return (
    <div className="sc-dock">
      {toast && <div className="toast" role="status">{toast}</div>}
      <LastTap card={card} who={who} onUndo={onUndo} />
      {children && <div className="sc-dock-btns">{children}</div>}
    </div>
  );
}

// who(tap): "Tom" or nothing for a team's one score.
function LastTap({ card, who, onUndo }) {
  const l = card.last;
  if (!l) return null;
  const name = who?.(l);
  const what = l.undone ? `${name ? `${name}, h` : 'H'}ole ${l.hole}: ${l.was == null ? 'taken back' : `back to ${l.was}`}`
    : `${name ? `${name}, h` : 'H'}ole ${l.hole}: ${l.v ?? 'cleared'}`;
  const kept = card.rows.some((r) => r.hole === l.hole && r.cells?.[l.cell]);
  const state = l.state === 'refused' && kept ? `. Not accepted: ${String(l.answer.refused).replace(/\.$/, '')}. It's kept on this phone.`
    : l.state === 'loose' && kept ? '. Not sent yet, and this phone has no room to save it. Keep this page open.'
      : l.state === 'waiting' && kept ? ', saved on this phone'
        : l.state === 'going' ? '' : ', saved';
  return (
    <div className="sc-note" role="status" data-state={kept ? l.state : l.state === 'going' ? 'going' : 'saved'}>
      <span>{what}{state}</span>
      {card.canUndo && onUndo && <button type="button" onClick={onUndo}>Undo</button>}
    </div>
  );
}
