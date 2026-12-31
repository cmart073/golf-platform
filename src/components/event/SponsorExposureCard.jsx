import { AREA, OWNER_AREA } from '../../area.js';
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';

/* ── Sponsor exposure (FL-32) ──
   Page opens of the leaderboard, TV mode and team scoring screens, counted
   once per device per page per hour. Counts only, no personal data. */
export default function SponsorExposureCard({ eventId, sponsorCount = 0, plan }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const hasSponsorPlan = OWNER_AREA || plan?.features?.sponsors;

  useEffect(() => {
    if (!sponsorCount || !hasSponsorPlan) return;
    let alive = true;
    api.getEventViews(eventId)
      .then((d) => { if (alive) setData(d); })
      .catch((e) => { if (alive) setError(e.message || 'Could not load the counts.'); });
    return () => { alive = false; };
  }, [eventId, sponsorCount, hasSponsorPlan]);

  if (!sponsorCount || !hasSponsorPlan) return null;

  const t = data?.totals || { scoring: 0, leaderboard: 0, tv: 0, all: 0 };
  return (
    <div className="card god-card" style={{ marginBottom: '1.5rem' }}>
      <h2>📈 Sponsor exposure</h2>
      {error && <p style={{ color: 'var(--red-500)', margin: 0 }}>{error}</p>}
      {!error && !data && <p style={{ margin: 0 }}>Loading…</p>}
      {data && !data.switched_on && (
        <p style={{ margin: 0 }}>Page counts are not switched on yet. Please check back later.</p>
      )}
      {data && data.switched_on && !data.counted && (
        <p style={{ margin: 0 }}>Page counts are kept for events on the Full access plan.</p>
      )}
      {data && data.switched_on && data.counted && (
        <>
          <div className="exposure-totals">
            <div><strong>{t.leaderboard}</strong><span>Leaderboard</span></div>
            <div><strong>{t.tv}</strong><span>TV mode</span></div>
            <div><strong>{t.scoring}</strong><span>Team scoring</span></div>
          </div>
          {data.byDay.length > 1 && (
            <ul className="exposure-days">
              {data.byDay.map((d) => (
                <li key={d.day}>{d.day}: leaderboard {d.leaderboard}, TV {d.tv}, team scoring {d.scoring}</li>
              ))}
            </ul>
          )}
          <p className="exposure-note">
            Counts are page opens, once per phone or screen per hour, while the event is live or finished. They are not a count of people.
          </p>
          <Link className="btn btn-secondary" to={`${AREA}/event/${eventId}/sponsor-report`}>🖨 Sponsor report</Link>
        </>
      )}
    </div>
  );
}
