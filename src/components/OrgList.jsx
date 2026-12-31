// The list of organizations on a signed-in area's home page: the ones a
// customer organizes, or every one for the owner.
import React from 'react';
import { Link } from 'react-router-dom';
import { AREA } from '../area.js';
import { planInfo } from '../../functions/_plan_limits.js';
import { seasonState, shortDate } from '../../functions/_pricing.js';

// FL-56: where a Course Season stands, for the org row. Nothing for other plans.
function seasonLine(org) {
  if (org.group_plan !== 'course_season' || !org.plan_ends_on) return null;
  const state = seasonState(org.plan_ends_on);
  if (state === 'ending') return `Season ends ${shortDate(org.plan_ends_on)}`;
  if (state === 'ended') return `Season ended ${shortDate(org.plan_ends_on)}: results stay viewable; renew to add events`;
  return null;
}

export default function OrgList({ orgs }) {
  return (
      <div style={{ display: 'grid', gap: '1rem' }}>
        {orgs.map((org) => (
          <Link key={org.id} to={`${AREA}/org/${org.id}`} style={{ textDecoration: 'none' }}>
            <div className="card" style={{ cursor: 'pointer', transition: 'box-shadow 0.15s' }}>
              <h2 style={{ fontSize: '1.25rem', color: 'var(--green-800)', margin: 0 }}>{org.name}</h2>
              <div style={{ fontSize: '0.85rem', color: 'var(--slate-500)', marginTop: '0.35rem', display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap' }}>
                <span className="plan-chip">{planInfo(org.group_plan).name}</span>
                <span>/{org.slug}</span>
                {seasonLine(org) && <span>{seasonLine(org)}</span>}
              </div>
            </div>
          </Link>
        ))}
      </div>
  );
}
