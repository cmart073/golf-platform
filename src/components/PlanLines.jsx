// FL-98: plans as lines. Tap one for what's in it and its button.
import React from 'react';
import { Link } from 'react-router-dom';
import { planList } from '../lib/planList.js';

export default function PlanLines({ ids }) {
  const all = planList();
  return (
    <div className="s-lines">
      {ids.map((id) => all.find((p) => p.id === id)).map((p) => (
        <details key={p.id} name="plans">
          <summary><b>{p.name}</b><em>{p.price}{p.per && <small> {p.per}</small>}</em><span>{p.who} {p.plus}{' '}</span></summary>
          <div>
            <ul className="s-tick">{p.items.map((i) => <li key={i}>{i}</li>)}</ul>
            {p.nonprofit && <small>Nonprofits and park districts: {p.nonprofit}.</small>}
            <Link className="s-b s-sm" to={p.href}>{p.go}</Link>
          </div>
        </details>
      ))}
    </div>
  );
}
