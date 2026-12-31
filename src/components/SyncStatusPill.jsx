import React, { useEffect, useState } from 'react';
import { discard } from '../offline/outbox.js';
import { boxInWords, offCard } from '../offline/card.js';

// The signal line at the top right of a scorecard (FL-84, always there since
// FL-93), for this card's scores only:
//   • not even stored    → "2 not sent. Keep this page open"
//   • waiting, no signal → "No signal · 2 on this phone"
//   • refused            → "2 didn't go in"
//   • waiting a while    → "Sending 2…"
//   • no signal          → "No signal"
//   • else               → "Saved"
// A tap tries everything again. If the server still says no, it lists what
// is kept and why; only "Remove" there takes a score off the phone.

const WHAT = { press: 'press', mulligan: 'mulligan' };

function count(rows) {
  return rows.reduce((n, r) => n + (r.cells ? Object.keys(r.cells).length : 1), 0);
}

// What a row holds, a line for each score.
function inWords(ctx, r) {
  if (r.cells) return Object.entries(r.cells).map(([cell, c]) => c.say || boxInWords(ctx, cell, c.v));
  const hole = r.body?.hole_number;
  return [`${hole ? `Hole ${hole}, ` : ''}${r.say || WHAT[r.api] || 'this card'}`];
}

// card: from useCard.
export default function SyncStatusPill({ card }) {
  const { rows, ctx } = card;
  const [online, setOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [slow, setSlow] = useState(false); // a send that takes over a second
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  const sending = rows.some((r) => r.status !== 'failed');
  useEffect(() => {
    if (!sending) { setSlow(false); return undefined; }
    const t = setTimeout(() => setSlow(true), 1000);
    return () => clearTimeout(t);
  }, [sending]);
  useEffect(() => { if (!rows.length) setOpen(false); }, [rows.length === 0]); // eslint-disable-line

  const failed = rows.filter((r) => r.status === 'failed');
  const waiting = rows.filter((r) => r.status !== 'failed');

  const loose = rows.filter((r) => r.loose);

  let look = ['Saved', ''];
  if (loose.length) look = [`${count(loose)} not sent. Keep this page open`, 'bad'];
  else if (waiting.length && !online) look = [`No signal · ${count(waiting)} on this phone`, 'wait'];
  else if (failed.length) look = [busy ? 'Trying again…' : `${count(failed)} didn't go in`, 'bad'];
  else if (waiting.length && slow) look = [`Sending ${count(waiting)}…`, 'wait'];
  else if (!waiting.length && (!online || card.stale)) look = ['No signal', 'wait'];
  const sheet = open && failed.length > 0;

  const retry = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { left } = await card.sendAll();
      setOpen(left.some((r) => r.status === 'failed'));
    } finally { setBusy(false); }
  };

  return (
    <>
      {sheet && (
        <div className="sync-sheet" role="dialog" aria-label="Scores that didn't go in">
          <div className="sync-sheet-title">{loose.length ? 'Not sent. Keep this page open' : 'Kept on this phone'}</div>
          {failed.map((r) => (
            <div key={r.id} className="sync-sheet-row">
              <div>
                {inWords(ctx, r).map((line) => <strong key={line} style={{ display: 'block' }}>{line}</strong>)}
                <div className="sync-sheet-why">{offCard(ctx, r) ? "This player isn't on the card anymore, so it can't count." : r.last_error}</div>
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
      {rows.length ? (
        <button type="button" className={`sync-pill ${look[1]}`} onClick={retry} title="Tap for details">{look[0]}</button>
      ) : <span className={`sync-pill ${look[1]}`}>{look[0]}</span>}
    </>
  );
}
