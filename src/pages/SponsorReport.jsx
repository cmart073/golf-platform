import { AREA } from '../area.js';
import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api } from '../api';
import { usePageTitle } from '../lib/usePageTitle.js';

// Printable sponsor exposure report (FL-32) /event/:eventId/sponsor-report in a signed-in area.
// One page per sponsor. The organizer prints it or saves it as a PDF and
// hands it over; nothing is sent from here.
export default function SponsorReport() {
  const { eventId } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  usePageTitle(data?.event?.name ? `${data.event.name} · print` : 'Sponsor report');

  useEffect(() => {
    api.getEventViews(eventId).then(setData).catch((e) => setError(e.message || 'Could not load the report.'));
  }, [eventId]);

  if (error) return <div className="page-shell"><div className="card" style={{ color: 'var(--red-500)' }}>{error}</div></div>;
  if (!data) return <div className="page-shell"><div className="loading">Loading…</div></div>;

  const sponsors = data.perSponsor || [];
  return (
    <div className="sponsor-report">
      <div className="print-actions no-print">
        <button className="btn btn-primary" onClick={() => window.print()}>🖨 Print / Save as PDF</button>
        <Link className="btn btn-secondary" to={`${AREA}/event/${eventId}`}>Back to the event</Link>
      </div>
      {sponsors.length === 0 && <div className="card">This event has no sponsors yet.</div>}
      {sponsors.map((sp) => (
        <section key={sp.id} className="sponsor-report-page">
          <header>
            {data.org.logo_url && <img className="sr-org-logo" src={data.org.logo_url} alt="" referrerPolicy="no-referrer" />}
            <div>
              <div className="sr-org">{data.org.name}</div>
              <h1>{data.event.name}</h1>
              {data.event.date && <div className="sr-date">{data.event.date}</div>}
            </div>
          </header>
          <div className="sr-sponsor">
            {sp.logo_url && <img src={sp.logo_url} alt="" referrerPolicy="no-referrer" />}
            <div>
              <h2>{sp.name || 'Our sponsor'}</h2>
              <div>{sp.hole_number ? `Hole ${sp.hole_number} sponsor` : 'Event sponsor'}</div>
            </div>
          </div>
          <h3>Where your logo appeared</h3>
          <table className="sr-table">
            <thead><tr><th>Screen</th><th>Page opens</th></tr></thead>
            <tbody>
              {sp.shown.map((s) => (
                <tr key={s.page}>
                  <td>{s.label}{s.note ? <div className="sr-note">{s.note}</div> : null}</td>
                  <td>{s.opens}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><th>Total</th><th>{sp.opens}</th></tr></tfoot>
          </table>
          <p className="sr-small">
            Counts are page opens, once per phone or screen per hour, while the event was live or finished. They are not a count of people.
            Live scoring by Fairways Live.
          </p>
        </section>
      ))}
    </div>
  );
}
