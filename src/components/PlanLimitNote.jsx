import React from 'react';
import { CONTACT_EMAIL } from '../lib/contact.js';

// FL-56: what an organizer sees when a plan limit stops a new event or going
// live. An Outing links to the booking form with that plan picked; an ended
// Course Season links to an email asking to renew.
export function limitLink(err) {
  if (!err) return null;
  if (err.bookPlan) return { href: `/?plan=${encodeURIComponent(err.bookPlan)}#book`, label: err.groupPlan ? 'Book an Outing' : 'Book another outing' };
  if (err.renew) return { href: `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Renew Course Season')}`, label: 'Renew Course Season' };
  return null;
}

export default function PlanLimitNote({ error, className = 'wiz-issues err', style }) {
  if (!error) return null;
  const link = limitLink(error);
  return (
    <div className={className} style={style} role="alert">
      {error.message}
      {link && <> <a href={link.href}>{link.label}</a></>}
    </div>
  );
}
