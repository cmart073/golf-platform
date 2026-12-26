import React, { useEffect, useRef, useState } from 'react';
import { flush, discard } from '../offline/outbox.js';

// Small pill on the scorecards (FL-84), for this card's scores only:
//   • not even stored   → "⚠ 2 not sent. Keep this page open"
//   • waiting, no signal → "📡 No signal · 2 saved on this phone"
//   • waiting            → "↻ Sending 2…"
//   • refused            → "⚠ 2 didn't sync. Tap to retry"
//   • just finished      → "✓ All synced" (4 seconds)
// A tap tries everything again. If the server still says no, it lists what
// is kept and why; only "Remove" there takes a score off the phone.

const WHAT = { bbb: 'Bingo Bango Bongo', wolf: 'Wolf pick', press: 'Press', mulligan: 'Mulligan', 'your-hole': 'Your hole' };

function count(rows) {
  return rows.reduce((n, r) => n + (r.cells ? Object.keys(r.cells).length : 1), 0);
}

export default function SyncStatusPill({ token, rows = [] }) {
  const [online, setOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [done, setDone] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const had = useRef(false);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  // Say so once, when the last waiting score is in.
  useEffect(() => {
    if (rows.length) { had.current = true; setDone(false); return undefined; }
    setOpen(false);
    if (!had.current) return undefined;
    had.current = false;
    setDone(true);
    const t = setTimeout(() => setDone(false), 4000);
    return () => clearTimeout(t);
  }, [rows.length === 0]); // eslint-disable-line

  const failed = rows.filter((r) => r.status === 'failed');
  const waiting = rows.filter((r) => r.status !== 'failed');

  const loose = rows.filter((r) => r.loose);

  let look = null;
  if (loose.length) look = [`⚠ ${count(loose)} not sent. Keep this page open`, '#fee2e2', '#b91c1c'];
  else if (waiting.length && !online) look = [`📡 No signal · ${count(waiting)} saved on this phone`, '#fef3c7', '#92400e'];
  else if (failed.length) look = [busy ? '↻ Trying again…' : `⚠ ${count(failed)} didn't sync. Tap to retry`, '#fee2e2', '#b91c1c'];
  else if (waiting.length) look = [`↻ Sending ${count(waiting)}…`, '#dbeafe', '#1e40af'];
  else if (done) look = ['✓ All synced', '#dcfce7', '#166534'];
  const sheet = open && failed.length > 0;
  if (!look && !sheet) return null;

  const retry = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { left } = await flush(token);
      setOpen(left.some((r) => r.status === 'failed'));
    } finally { setBusy(false); }
  };

  return (
    <>
      {sheet && (
        <div className="sync-sheet" role="dialog" aria-label="Scores that didn't sync">
          <div className="sync-sheet-title">{loose.length ? 'Not sent. Keep this page open' : 'Kept on this phone'}</div>
          {failed.map((r) => (
            <div key={r.id} className="sync-sheet-row">
              <div>
                <strong>{r.hole || r.body?.hole_number ? `Hole ${r.hole || r.body.hole_number}` : 'This card'}{WHAT[r.api] ? `, ${WHAT[r.api]}` : ''}</strong>
                <div className="sync-sheet-why">{r.last_error}</div>
              </div>
              <button type="button" className="btn btn-secondary btn-sm"
                onClick={() => { if (window.confirm('Remove this from the phone? It has not been sent.')) discard(r.id); }}>Remove</button>
            </div>
          ))}
          <div className="sync-sheet-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={retry} disabled={busy}>{busy ? 'Trying…' : 'Try again'}</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(false)}>Close</button>
          </div>
        </div>
      )}
      {!sheet && (
        <button type="button" className="sync-pill" onClick={retry} style={{ background: look[1], color: look[2] }} title="Tap for details">{look[0]}</button>
      )}
    </>
  );
}
