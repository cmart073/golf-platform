// FL-95: a hole to score before reading anything. See src/lib/practice.js.
import React, { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { START_PATH } from '../lib/startLinks.js';
import { carryNames } from '../lib/startDraft.js';
import { PRACTICE_HOLES, PRACTICE_NAMES, freshPractice, matchText, numbers, skinsText, tapScore, thru, toParText } from '../lib/practice.js';

export default function PracticeHole() {
  const [p, setP] = useState(freshPractice);
  const [typed, setTyped] = useState(['', '']);
  const names = typed.map((v, i) => v.trim() || PRACTICE_NAMES[i]);
  const { hole, par } = PRACTICE_HOLES[p.at];
  // Kept as they type, so any "start" button on the page takes the names along.
  const type = (i, v) => { const next = typed.map((x, j) => (j === i ? v : x)); setTyped(next); carryNames(next); };
  // Like the real card: the second tap of a double tap is no score on the next
  // hole, which has just come up in the same place. The keyboard isn't held
  // back, and a mouse only when the browser calls it a double click.
  const turned = useRef(0);
  const again = (e) => !!e.detail && Date.now() - turned.current < 400 && (e.detail > 1 || e.nativeEvent.pointerType !== 'mouse');
  const tap = (e, i, v) => {
    if (again(e)) return;
    const next = tapScore(p, i, v, names);
    if (next.at !== p.at || next.done) turned.current = Date.now();
    setP(next);
  };
  const rows = [0, 1].map((i) => ({ name: names[i], toPar: p.toPar[i] })).sort((a, b) => a.toPar - b.toPar);
  const tied = rows[0].toPar === rows[1].toPar;
  return (
    <section className="s-card s-play" aria-label="Practice hole">
      <div className="s-hd"><h2>{p.done ? 'That\u2019s the whole job' : `Hole ${hole}, par ${par}`}</h2><small>{p.done ? 'Practice round' : 'Practice. Try it.'}</small></div>
      {p.done ? (
        <>
          <p>You kept score, the match and the skins. Your buddies would have seen it on their phones.</p>
          <Link className="s-b" to={START_PATH} onClick={(e) => { if (again(e)) e.preventDefault(); }}>Start our round</Link>
          <button type="button" className="s-t" onClick={(e) => { if (!again(e)) setP(freshPractice()); }}>Play the practice holes again</button>
        </>
      ) : (
        <>
          {[0, 1].map((i) => (
            <div key={i} className="s-pl">
              <input value={typed[i]} onChange={(e) => type(i, e.target.value)} maxLength={14} placeholder={PRACTICE_NAMES[i]} autoComplete="off" aria-label={`${i ? 'Second' : 'First'} player\u2019s name`} />
              {numbers(p).map((v, k) => (
                <button key={k} type="button" aria-label={`${names[i]}, ${v}`} aria-pressed={p.scores[i] === v} onClick={(e) => tap(e, i, v)}>{v}</button>
              ))}
            </div>
          ))}
        </>
      )}
      <p className={p.said ? 's-msg' : 's-fine'} role="status">{p.said || 'Tap a score for each of you. That\u2019s it.'}</p>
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
