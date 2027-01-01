// FAIR-79: each for themselves, or two sides. The same question on the group's
// page, a new event, the event page and the scorecard.
import React from 'react';
import { ALONE_LINE, sideChoices, SKINS_LINE } from '../lib/sides.js';
import { samePairing } from '../../functions/_partners.js';

const Choice = ({ label, options, on, onPick }) => (
  <div className="sc-pick" role="group" aria-label={label}>
    {options.map(([v, words]) => <button key={v} type="button" className={on === v ? 'on' : ''} aria-pressed={on === v} onClick={() => onPick(v)}>{words}{on === v ? ' ✓' : ''}</button>)}
  </div>
);

// golfers: [{ id, name }], three or four. sides: two lists of ids, null for each
// for themselves, or [] when they want sides and haven't picked. Nothing is
// picked for them: a group could start with the wrong partners and not see it.
export default function SidesPick({ golfers, sides, onPick, games = [] }) {
  const nameOf = (id) => golfers.find((g) => g.id === id)?.name || '';
  const choices = sideChoices(golfers.map((g) => g.id), nameOf);
  const three = golfers.length === 3;
  const now = sides && choices.find((c) => samePairing(c.sides, sides));
  return (
    <div data-testid="sides-pick">
      <div className="gh-label">Who plays whom?</div>
      <Choice label="Who plays whom" on={sides ? 'sides' : 'each'} onPick={(v) => onPick(v === 'each' ? null : now?.sides || [])}
        options={[['each', 'Everyone for themselves'], ['sides', three ? '1 v 2' : '2 v 2']]} />
      {sides && (
        <>
          <div className="gh-label">{three ? 'Who plays alone?' : 'Who plays together?'}</div>
          <Choice label={three ? 'Who plays alone' : 'Who plays together'} on={now?.key} onPick={(k) => onPick(choices.find((c) => c.key === k).sides)} options={choices.map((c) => [c.key, c.label])} />
          <p className="ev-soft">{three ? `${ALONE_LINE} ` : 'Everyone plays their own ball. The better score of each side counts. '}{games.some((g) => /skins$/.test(g)) ? SKINS_LINE : ''}</p>
        </>
      )}
    </div>
  );
}
