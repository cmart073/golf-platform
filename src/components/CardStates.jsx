import React from 'react';

// FL-84: a scorecard that can't be reached right now is not a bad link.
export function NoSignal({ onRetry, waiting = 0 }) {
  return (
    <div className="score-page">
      <div className="card" style={{ textAlign: 'center', padding: '3rem 1.5rem' }}>
        <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>📡</div>
        <h2 style={{ marginBottom: '0.5rem' }}>No signal yet</h2>
        <p style={{ color: 'var(--slate-500)' }}>
          We couldn't load your scorecard. It opens by itself as soon as there is signal.
        </p>
        {waiting > 0 && <p style={{ color: 'var(--slate-500)' }}>{keptLine(waiting)} and will send then.</p>}
        <button type="button" className="btn btn-primary" onClick={onRetry}>Try now</button>
      </div>
    </div>
  );
}

const keptLine = (n) => (n === 1 ? 'One hole you saved is still on this phone' : `${n} holes you saved are still on this phone`);

// On a link the server no longer accepts, while this phone still holds scores.
export function KeptOnPhone({ waiting = 0 }) {
  if (!waiting) return null;
  return (
    <p className="kept-note">
      {keptLine(waiting)}. If your organizer sent a new link, open it on this phone and {waiting === 1 ? 'it goes' : 'they go'} with it.
    </p>
  );
}

export function StaleNote({ show }) {
  return show ? <div className="stale-note" role="status">No signal right now. This is the copy on your phone, and you can keep scoring.</div> : null;
}

export function WaitingLegend({ show, loose = false }) {
  if (show && loose) {
    return <p className="waiting-legend"><span className="score-waiting">Dotted scores</span> still have to send, and this phone has no room to save them. If you close this page first, they're gone.</p>;
  }
  return show ? <p className="waiting-legend"><span className="score-waiting">Dotted scores</span> are saved on this phone and still have to send. Keep this page open until they do.</p> : null;
}
