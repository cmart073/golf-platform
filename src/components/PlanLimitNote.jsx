import { publicOrigin } from '../area.js';
import { bookLink } from '../lib/startLinks.js';
import React, { useState } from 'react';
import { CONTACT_EMAIL } from '../lib/contact.js';
import UpgradeRequest from './UpgradeRequest.jsx';

// FL-56: what an organizer sees when a plan limit stops a new event or going
// live. An Outing links to the booking form with that plan picked; an ended
// Course Season links to an email asking to renew.
// FL-58: every gate offers the plan that unlocks it. Group plans get an
// "Ask to move up" button that opens the upgrade request in place (or an
// email when the page has no organization); an Outing at its limit also
// hears that Course Season covers every event at the course.
export function limitLink(err) {
  if (!err) return null;
  if (err.bookPlan) return { href: publicOrigin() + bookLink(encodeURIComponent(err.bookPlan)), label: err.groupPlan ? 'Book an Outing' : 'Book another outing' };
  if (err.renew) return { href: `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Renew Course Season')}`, label: 'Renew Course Season' };
  return null;
}

export const SEASON_LINE = 'Running events all season? Course Season covers every event at your course.';

export function moveUpMailto(planId, orgName = '') {
  const plan = planId ? planId.charAt(0).toUpperCase() + planId.slice(1) : 'a bigger plan';
  const subject = `Move ${orgName || 'our group'} up to ${plan}`;
  return `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}`;
}

export default function PlanLimitNote({ error, className = 'wiz-issues err', style, orgId = null, orgName = '' }) {
  const [asking, setAsking] = useState(false);
  if (!error) return null;
  const link = limitLink(error);
  const up = error.upgradePlan;
  return (
    <>
      <div className={className} style={style} role="alert">
        {error.message}
        {link && <> <a href={link.href}>{link.label}</a></>}
        {up && (orgId
          ? <> <button type="button" className="btn btn-secondary btn-sm plan-up-btn" onClick={() => setAsking(true)}>Ask to move up</button></>
          : <> <a href={moveUpMailto(up, orgName)}>Ask to move up</a></>)}
        {error.seasonLink && <div className="plan-season-line">{SEASON_LINE} <a href={publicOrigin() + bookLink('season')}>See Course Season</a></div>}
      </div>
      {asking && orgId && (
        <UpgradeRequest
          orgId={orgId}
          groupName={orgName || 'your group'}
          currentPlan={error.currentPlan || 'group_free'}
          initialPlan={up}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  );
}
