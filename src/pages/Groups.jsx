// FL-98: /golf-groups. A game you can look at, the season you'd keep, and the
// four group plans in four lines.
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import SiteFrame from '../components/SiteFrame.jsx';
import PlanLines from '../components/PlanLines.jsx';
import { Pick } from '../components/FormBits.jsx';
import { GROUP_IDS, planList } from '../lib/planList.js';
import { compareColumns, compareRows } from '../lib/groupCompare.js';
import { GAMES, SEASON } from '../lib/samples.js';
import { START_PATH, bookLink } from '../lib/startLinks.js';
import { usePageTitle } from '../lib/usePageTitle.js';
import { FREE_ROUND_GAMES, PAGE_META } from '../../functions/_seo_pages.js';
import { GROUP_PLANS } from '../../functions/_season.js';

const FAQ = [
  ['Can we play net?', 'Yes. Give one player strokes when you start, and the round is scored as net. Strokes go on the hardest holes when the course card has them.'],
  ['How do I get the round on another phone?', 'Use your group code on \u201cMy round\u201d. You get the code when you start.'],
  ['What if we lose signal?', 'Keep scoring. Scores wait on the phone and send when signal comes back.'],
  ['What happens when we upgrade?', 'Your group and its rounds are kept, with a season table and records. I send one invoice for the season.'],
];

export default function Groups() {
  usePageTitle(PAGE_META['/golf-groups'].title);
  const [pick, setPick] = useState('match_play');
  const game = GAMES.find((g) => g.id === pick);
  const free = FREE_ROUND_GAMES.includes(pick);
  const foursome = planList().find((p) => p.id === 'foursome');
  const { trip } = GROUP_PLANS;
  const start = <Link className="s-b" to={START_PATH}>Start a free round</Link>;
  return (
    <SiteFrame bar={start}>
      <section className="s-sec">
        <div className="s-in s-split">
          <div className="s-head"><h1>Know who’s up before 18</h1>
            <p className="s-sub">Match play and skins, live on every phone in the group. Free for up to {GROUP_PLANS.group_free.players === 4 ? 'four' : GROUP_PLANS.group_free.players} players.</p>
            <p className="s-pc">{start}</p></div>
          <div className="s-form">
            <Pick legend="Pick your game" name="game" value={pick} onChange={setPick} options={GAMES.map((g) => [g.id, g.name])} />
            <div className="s-card s-game" aria-live="polite">
              <p className="s-hd"><small>Sample round</small><b>{free ? 'Free' : 'Foursome and up'}</b></p>
              <h2>{game.big}</h2>
              {game.sub.map((x) => <p key={x}>{x}</p>)}
              <p className="s-fine">{game.line}</p>
              {!free && <p className="s-fine">Free rounds have match play, stroke play and skins.</p>}
            </div>
          </div>
        </div>
      </section>

      <section className="s-sec s-greenbg">
        <div className="s-in s-split">
          <div className="s-head"><h2 className="s-h2">Who owns who, all season</h2>
            <p className="s-sub">Every round goes on one table, whatever the game. Head-to-head, best partner, and double points for your majors.</p>
            <p><b>Comes with Foursome, {foursome.price} a season.</b> About ${Math.floor(GROUP_PLANS.foursome.price / GROUP_PLANS.foursome.players)} each.</p>
            <p><Link className="s-b s-light" to={bookLink('foursome')}>Get Foursome</Link></p></div>
          <div className="s-card">
            <p className="s-hd"><b>{SEASON.name}</b><small>Sample</small></p>
            <table className="s-table"><thead><tr><th scope="col">#</th><th scope="col">Player</th><th scope="col">Pts</th><th scope="col">Wins</th></tr></thead>
              <tbody>{SEASON.rows.map(([n, pts, wins], i) => <tr key={n}><td>{i + 1}</td><td>{n}</td><td>{pts}</td><td>{wins}</td></tr>)}</tbody></table>
            <p className="s-fine">{SEASON.rivals}</p>
          </div>
        </div>
      </section>

      <section className="s-sec s-white" id="plans">
        <div className="s-in s-split is-top">
          <div className="s-head"><h2 className="s-h2">How many of you?</h2>
            <p className="s-sub">That picks the plan. A season runs January 1 to December 31. Start in December and the rest of December is free.</p>
            <p className="s-fine">No card on the site. I send one invoice for the season.</p></div>
          <PlanLines ids={GROUP_IDS} />
        </div>
        <div className="s-in s-pc s-compare" role="region" aria-label="Compare golf group plans" tabIndex={0}>
          <table className="s-table">
            <thead><tr><td />{compareColumns().map((c) => <th key={c.id} scope="col">{c.name}</th>)}</tr></thead>
            <tbody>{compareRows().map((r) => <tr key={r.label}><th scope="row">{r.label}</th>{r.cells.map((c, n) => <td key={n}>{c}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </section>

      <section className="s-sec">
        <div className="s-in">
          <Link className="s-door is-white" to="/golf-trips"><strong>Going on a golf trip?</strong><span>One leaderboard for up to {trip.players} players and {trip.trip_days} days. ${trip.price} for the trip.</span><u>See the Trip pass</u></Link>
          <h2 className="s-h2 s-gap">Before your first round</h2>
          <div className="s-qa">{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
        </div>
      </section>
    </SiteFrame>
  );
}
