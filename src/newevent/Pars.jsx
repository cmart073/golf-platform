// FL-103: the pars to check against the paper card, a box a hole.
import React, { useState } from 'react';
import { ScorecardSource } from '../pages/wizard/SetupStep.jsx';
import { allParsDefault, strokeIndexProblems } from '../../functions/_setup_checks.js';

export default function Pars({ data, setData, course }) {
  const holes = Array.from({ length: data.holes }, (_, i) => i + 1);
  const [hcp, setHcp] = useState(!!data.use_handicaps);
  const par = (h, v) => setData((d) => ({ ...d, coursePars: { ...d.coursePars, [h]: v }, parsDirty: true, parsConfirmed: true }));
  const index = (h, v) => setData((d) => ({ ...d, courseHcp: { ...d.courseHcp, [h]: v === '' ? '' : Number(v) }, parsDirty: true }));
  return (
    <>
      <ScorecardSource data={data} lookup={course.lookup} applyTee={course.applyTee} runLookup={course.runLookup} />
      <div className="gh-pars ne-pars">
        {holes.map((h) => (
          <div key={h}>
            <label>{h}<select aria-label={`Hole ${h} par`} value={data.coursePars[h] ?? 4} onChange={(e) => par(h, Number(e.target.value))}>{[3, 4, 5, 6].map((v) => <option key={v}>{v}</option>)}</select></label>
            {hcp && <input aria-label={`Hole ${h} handicap`} inputMode="numeric" maxLength={2} placeholder="hcp" value={data.courseHcp?.[h] ?? ''} onChange={(e) => index(h, e.target.value.replace(/\D/g, ''))} />}
          </div>
        ))}
      </div>
      {!hcp ? <button type="button" className="gh-text" onClick={() => setHcp(true)}>Add the hole handicaps</button> : <p className="ev-soft">The small boxes are the hole handicaps from the card, 1 for the hardest. They decide where strokes fall.</p>}
      {strokeIndexProblems(data.courseHcp, data.holes).map((p) => <p key={p} className="ev-err">{p}</p>)}
      {allParsDefault(data.coursePars, data.holes) && !data.parsConfirmed && <button type="button" className="sc-btn out ev-small" onClick={() => setData((d) => ({ ...d, parsConfirmed: true }))}>It really is all par 4s</button>}
    </>
  );
}
