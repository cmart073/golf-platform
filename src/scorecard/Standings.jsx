// Where the round stands, on the group's scorecard: every game it plays, each
// Nassau match and each press. The numbers come from the same place as the
// leaderboard's (src/lib/cardRound.js), the parts from src/lib/gameView.js.
import React from 'react';
import { gameSections } from '../lib/gameView.js';
import { matchPlayTitle } from '../../functions/_game_guide.js';
import { noPlaceNote } from '../lib/recap.js';
import { fmtToPar } from '../lib/format';

const ICONS = { stroke_play: '⛳', match_play: '🥊', skins: '🏆', net_skins: '🏆', stableford: '⭐', nassau: '💰', wolf: '🐺', nine_points: '🎯', bingo_bango_bongo: '🎲' };

function value(game, r) {
  if (game === 'stroke_play') return r.score == null ? '—' : `${fmtToPar(r.score)}${r.missing ? `, ${r.holes_scored} of ${r.holes_scored + r.missing.length} holes` : ''}`;
  if (game === 'skins' || game === 'net_skins') return `${r.skins_won} 🏆`;
  return r.text;
}
const tone = (game, r) => (game !== 'stroke_play' || !r.score ? 'even' : r.score < 0 ? 'under' : 'over');

// inGroup: one group's own link in a bigger round. Its skins are only between
// these players; the leaderboard has the whole field's.
export default function Standings({ results, inGroup = false }) {
  const list = gameSections(results).filter((s) => ICONS[s.game]);
  return (
    <div className="ms-standings">
      {list.map(({ game, name, parts }) => (
        <div key={game} className="ms-standing-block">
          <div className="ms-standing-title">{ICONS[game]} {game === 'match_play' ? matchPlayTitle(parts[0].rows.length) : name}</div>
          {inGroup && /skins$/.test(game) && <p className="sc-soft">Only between the players in this group.</p>}
          {parts.map((p) => (
            <div key={p.key}>
              {p.label && <div className="sc-part">{p.label}</div>}
              {p.rows.map((r) => (
                <div key={r.team_id} className="ms-standing-row">
                  <span className="ms-standing-pos">{r.place}</span>
                  <span className="ms-standing-name">{r.team_name}</span>
                  <span className={`ms-standing-val ${tone(game, r)}`}>{value(game, r)}</span>
                </div>
              ))}
            </div>
          ))}
          {game === 'stroke_play' && parts[0].rows.some((r) => r.stopped) && <p className="sc-soft">{noPlaceNote(parts[0].rows.map((r) => ({ ...r, holes_completed: r.holes_scored })))}</p>}
        </div>
      ))}
    </div>
  );
}
