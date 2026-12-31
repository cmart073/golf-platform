// FL-96: a picture of the clubhouse TV with the visitor's own event on it.
// The name is drawn as plain text, whatever they type.
import React from 'react';
import { toParText } from '../lib/practice.js';
import { OUTING, outingAfter } from '../lib/samples.js';

export const TV_COLORS = [['Gold', '#d4b683'], ['Sky', '#9cc7e8'], ['Coral', '#f2a48f'], ['Mint', '#9fd8b4']];
export const SAMPLE_EVENT = OUTING.name;

// who: the team that just posted.
export function BoardRows({ rows, who }) {
  return (
    <ol className="s-lb">
      {rows.map((r) => <li key={r.name} className={r.name === who ? 'is-hit' : undefined}><span className="s-num">{r.pos}</span><b>{r.name}</b><small>thru {r.thru}</small><span className={`s-num s-topar${r.toPar > 0 ? ' is-over' : ''}`}>{toParText(r.toPar)}</span></li>)}
    </ol>
  );
}

export default function TvBoard({ name, color, board = outingAfter(0) }) {
  return (
    <figure className="s-tvbox">
      <div className="s-tv">
        <div className="s-hd"><span className="s-tvname" style={{ color: TV_COLORS.find(([n]) => n === color)?.[1] || TV_COLORS[0][1] }}>{name.trim() || SAMPLE_EVENT}</span><strong className="s-live">Live</strong></div>
        <BoardRows {...board} />
        <p>Your sponsors’ logos take turns here</p>
      </div>
      <figcaption>Sample board. The teams are made up.</figcaption>
    </figure>
  );
}
