// FL-96: a picture of the clubhouse TV with the visitor's own event on it.
// The name is drawn as plain text, whatever they type.
import React from 'react';

export const TV_COLORS = [['Gold', '#d4b683'], ['Sky', '#9cc7e8'], ['Coral', '#f2a48f'], ['Mint', '#9fd8b4']];
export const SAMPLE_EVENT = 'Riverbend Charity Scramble';
const TEAMS = [['1', 'Team Magnolia', '\u22129', 12], ['2', 'Team Cypress', '\u22127', 12], ['T3', 'Team Redbud', '\u22125', 11], ['T3', 'Team Dogwood', '\u22125', 13], ['5', 'Team Hickory', '\u22122', 12]];

export default function TvBoard({ name, color }) {
  return (
    <figure className="s-tvbox">
      <div className="s-tv">
        <div className="s-hd"><span className="s-tvname" style={{ color: TV_COLORS.find(([n]) => n === color)?.[1] || TV_COLORS[0][1] }}>{name.trim() || SAMPLE_EVENT}</span><strong className="s-live">Live</strong></div>
        <ol className="s-lb">
          {TEAMS.map(([pos, team, score, thru]) => <li key={team}><span className="s-num">{pos}</span><b>{team}</b><small>thru {thru}</small><span className="s-num s-topar">{score}</span></li>)}
        </ol>
        <p>Your sponsors’ logos take turns here</p>
      </div>
      <figcaption>Sample board. The teams are made up.</figcaption>
    </figure>
  );
}
