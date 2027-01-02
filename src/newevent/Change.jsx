// FL-103: "Change any of it": what the kind of day set, a question each.
import React from 'react';
import { canUseDistributed } from '../../functions/_format_registry.js';
import { guideKeysForEvent, GAME_GUIDE } from '../../functions/_game_guide.js';
import { teamCapFor } from '../../functions/_plan_limits.js';
import { GuideToggle } from '../components/GameGuide.jsx';
import { GAMES, MAINS, sideNote, toggleGame } from '../group/helpers.js';
import { Pick } from './Pick.jsx';

export default function Change({ data, set, plan }) {
  const size = Number(data.team_size); const solo = size === 1;
  const cap = teamCapFor(plan, { format_preset: data.preset, games: data.enabled_games });
  const outingOnly = !!plan.group && !plan.trip; // the Trip pass has shotgun starts and teams of 4
  const own = canUseDistributed(data.enabled_games);
  // A game that needs one scorer for the group sets that too.
  const tap = (id) => { const next = toggleGame(data.enabled_games, id); const games = next.length ? next : ['stroke_play']; set({ enabled_games: games, ...(canUseDistributed(games) ? {} : { scoring_mode: 'single' }) }); };
  const sides = GAMES.filter(([id]) => !MAINS.includes(id));
  const main = data.enabled_games.find((g) => MAINS.includes(g));
  const some = data.enabled_games.some((g) => !MAINS.includes(g)); // then a main game isn't needed: the side game decides the round
  return (
    <div className="ne-change">
      <div className="gh-label">Players on a team</div>
      <Pick label="Players on a team" value={size} onPick={(v) => set({ team_size: v })} options={[1, 2, 3, 4].map((n) => [n, n === 1 ? 'Just one' : `${n}`, cap != null && n > cap && n !== size])} />
      {data.balls_counted && !solo && <><div className="gh-label">Scores that count on each hole</div>
        <Pick label="Scores that count on each hole" value={Number(data.balls_counted)} onPick={(v) => set({ balls_counted: v })} options={[1, 2, 3].filter((n) => n < Math.max(2, size)).map((n) => [n, n === 1 ? 'The best one' : `The best ${n}`])} /></>}
      <div className="gh-label">How it starts</div>
      <Pick label="How it starts" value={data.start_type} onPick={(v) => set({ start_type: v })} options={[['shotgun', 'Shotgun', outingOnly && data.start_type !== 'shotgun'], ['tee_times', 'Tee times'], ['standard', 'Everyone off hole 1']]} />
      {outingOnly && <p className="ev-soft">Shotgun starts and bigger teams come with the Outing plan.</p>}
      <div className="gh-label">Main game</div>
      <Pick label="Main game" value={main || 'none'} onPick={(v) => { if (v === 'none') { if (main) tap(main); } else if (v !== main) tap(v); }} options={[...GAMES.filter(([id]) => MAINS.includes(id)), ...(some ? [['none', 'Only side games']] : [])]} />
      <div className="gh-label">Side games</div>
      <div className="sc-pick" role="group" aria-label="Side games">
        {sides.map(([id, words]) => { const on = data.enabled_games.includes(id); return <button key={id} type="button" className={on ? 'on' : ''} aria-pressed={on} onClick={() => tap(id)}>{words}{on ? ' ✓' : ''}</button>; })}
      </div>
      {sideNote(data.enabled_games) && <p className="ev-soft">{sideNote(data.enabled_games)}</p>}
      {['skins', 'net_skins'].some((g) => data.enabled_games.includes(g)) && <><div className="gh-label">Tied skins</div>
        <Pick label="Tied skins" value={data.skins_carryover !== false} onPick={(v) => set({ skins_carryover: v })} options={[[true, 'Carry over'], [false, 'Nobody wins it']]} /></>}
      <div className="gh-label">Who keeps score</div>
      <Pick label="Who keeps score" value={data.scoring_mode} onPick={(v) => set({ scoring_mode: v })} options={[['distributed', solo ? 'Each player' : 'Each team', !own], ['single', 'One phone for all']]} />
      {!own && <p className="ev-soft">These games compare everyone hole by hole, so one phone keeps score.</p>}
      <div className="gh-label">Handicaps</div>
      <Pick label="Handicaps" value={!!data.use_handicaps} onPick={(v) => set({ use_handicaps: v })} options={[[false, 'No'], [true, 'Yes']]} />
      <div className="ne-rules">{guideKeysForEvent(data.enabled_games, data.preset).map((k) => <GuideToggle key={k} guideKey={k} label={`How ${GAME_GUIDE[k].title} is played`} skinsCarryover={data.skins_carryover !== false} />)}</div>
    </div>
  );
}
