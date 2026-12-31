// FL-19: Free rounds are cleared 72 hours after the last score.
import { Link } from 'react-router-dom';
import { hoursLeft, keepLine } from '../lib/freeKeep.js';
import { START_PATH } from '../lib/startLinks.js';

export const FREE_TTL_HOURS = 72;

// "Sat, Dec 19, 7:55 AM" in the viewer's own time zone.
export function formatKeptUntil(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  try {
    return d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
}

// Small line under a Free board: "Free round, kept until Sat, Dec 19, 7:55 AM".
export function FreeKeptLine({ expiresAt, onUpgrade, style }) {
  const when = formatKeptUntil(expiresAt);
  if (!when) return null;
  const soon = hoursLeft(expiresAt);
  if (soon && onUpgrade) {
    return (
      <p className="free-kept free-soon" style={{ fontSize: '0.85rem', margin: '0.5rem 0', textAlign: 'center', ...style }}>
        {keepLine(soon)}{' '}
        <button type="button" className="link-btn" onClick={onUpgrade} style={{ background: 'none', border: 0, padding: 0, color: 'inherit', textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>Keep them</button>
      </p>
    );
  }
  return (
    <p className="free-kept" style={{ fontSize: '0.8rem', opacity: 0.75, margin: '0.5rem 0', textAlign: 'center', ...style }}>
      {onUpgrade
        ? <>This Free round disappears {when}. <button type="button" className="link-btn" onClick={onUpgrade} style={{ background: 'none', border: 0, padding: 0, color: 'inherit', textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>Upgrade to keep it</button></>
        : <>Free round, kept until {when}.</>}
    </p>
  );
}

// FL-36: a Free group with an open upgrade request keeps its rounds while
// Chris sets the plan up (up to 14 days from the first request).
export function FreeHeldLine({ until, style }) {
  const when = formatKeptUntil(until);
  if (!when) return null;
  return (
    <p className="free-kept free-held" style={{ fontSize: '0.8rem', opacity: 0.75, margin: '0.5rem 0', textAlign: 'center', ...style }}>
      Upgrade requested. Your rounds are kept while Chris sets it up (until {when}).
    </p>
  );
}

// FL-70: a paid group playing before its invoice is approved.
export function PlanHoldLine({ hold, style }) {
  if (!hold) return null;
  const when = formatKeptUntil(hold.until);
  return (
    <p className="free-kept plan-hold" style={{ fontSize: '0.85rem', margin: '0.5rem 0', textAlign: 'center', ...style }}>
      {hold.locked
        ? 'This group is locked until Chris approves its invoice. Your rounds and pages are still here.'
        : `Waiting on your invoice. If it isn't approved by ${when}, the group locks (nothing is deleted).`}
    </p>
  );
}

// Full screen for a link whose Free round has been cleared.
export function FreeExpired({ compact = false }) {
  if (compact) {
    return <p className="emb-note">This Free round was cleared 72 hours after the last score.</p>;
  }
  return (
    <div className="page-shell">
      <div className="card">
        <h2 style={{ marginTop: 0 }}>This Free round was cleared</h2>
        <p style={{ margin: 0 }}>Free rounds are kept for 72 hours after the last score, then deleted.</p>
        <p style={{ margin: '0.75rem 0 0' }}><Link to={START_PATH} className="btn btn-primary">Start a new one free</Link></p>
      </div>
    </div>
  );
}
