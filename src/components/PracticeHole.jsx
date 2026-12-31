// FL-95: a hole to score before reading anything. See src/lib/practice.js.
import React, { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { START_PATH } from '../lib/startLinks.js';
import { carryNames } from '../lib/startDraft.js';
import { PRACTICE_HOLES, PRACTICE_NAMES, freshPractice, matchText, saveHole, skinsText, step, thru, toParText } from '../lib/practice.js';

export default function PracticeHole() {
  const [p, setP] = useState(freshPractice);
  const [typed, setTyped] = useState(['', '']);
  const names = typed.map((v, i) => v.trim() || PRACTICE_NAMES[i]);
  const { hole, par } = PRACTICE_HOLES[p.at];
  // Kept as they type, so any "start" button on the page takes the names along.
  const type = (i, v) => { const next = typed.map((x, j) => (j === i ? v : x)); setTyped(next); carryNames(next); };
  // A double tap saves one hole. The browser counts taps itself (detail); a
  // phone that doesn't is timed. A mouse or the keyboard is never held back.
  const tapped = useRef(0);
  const save = (e) => {
    const soon = Date.now() - tapped.current < 400;
    tapped.current = Date.now();
    if (e.detail > 1 || (soon && e.detail && e.nativeEvent.pointerType !== 'mouse')) return;
    setP(saveHole(p, names));
  };
  const rows = [0, 1].map((i) => ({ name: names[i], toPar: p.toPar[i] })).sort((a, b) => a.toPar - b.toPar);
  const tied = rows[0].toPar === rows[1].toPar;
  return (
    <section className="s-card s-play" aria-label="Practice hole">
      <div className="s-hd"><h2>{p.done ? 'That\u2019s the whole job' : `Hole ${hole}, par ${par}`}</h2><small>{p.done ? 'Practice round' : 'Practice. Try it.'}</small></div>
      {p.done ? (
        <>
          <p>You kept score, the match and the skins. Your buddies would have seen it on their phones.</p>
          <Link className="s-b" to={START_PATH}>Start our round</Link>
          <button type="button" className="s-t" onClick={() => setP(freshPractice())}>Play the practice holes again</button>
        </>
      ) : (
        <>
          {[0, 1].map((i) => (
            <div key={i} className="s-pl">
              <input value={typed[i]} onChange={(e) => type(i, e.target.value)} maxLength={14} placeholder={PRACTICE_NAMES[i]} autoComplete="off" aria-label={`${i ? 'Second' : 'First'} player\u2019s name`} />
              <button type="button" aria-label={`One less for ${names[i]}`} onClick={() => setP(step(p, i, -1))}>{'\u2212'}</button>
              <output>{p.scores[i]}</output>
              <button type="button" aria-label={`One more for ${names[i]}`} onClick={() => setP(step(p, i, 1))}>+</button>
            </div>
          ))}
          <button type="button" className="s-b" onClick={save}>Save hole {hole}</button>
        </>
      )}
      <p className={p.said ? 's-msg' : 's-quiet'} role="status">{p.said}</p>
      <div>
        <strong className="s-live">Live leaderboard</strong>
        <ol className="s-lb">
          {rows.map((r, i) => (
            <li key={i}><span className="s-num">{tied ? 'T1' : i + 1}</span><b>{r.name}</b><small>thru {thru(p)}</small>
              <span className={`s-num s-topar${r.toPar < 0 ? ' is-under' : r.toPar > 0 ? ' is-over' : ''}`}>{toParText(r.toPar)}</span></li>
          ))}
        </ol>
        <dl className="s-facts">
          <div><dt>Match</dt><dd>{matchText(p, names)}</dd></div>
          <div><dt>Skins</dt><dd>{skinsText(p, names)}</dd></div>
        </dl>
      </div>
    </section>
  );
}
