import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
// Boot the offline sync worker. Importing scorer.js registers its
// per-type handlers as a side effect; startSyncWorker installs the
// online/offline listeners and the periodic drain timer.
import './offline/scorer';
import { startSyncWorker } from './offline/sync';
startSyncWorker();

// Crash reports: send up to 3 browser errors per page load to the server,
// which logs them and passes them to the error alert.
if (import.meta.env.PROD) {
  let sent = 0;
  const report = (message, stack) => {
    if (sent >= 3) return;
    sent += 1;
    const body = JSON.stringify({ page: location.pathname.replace(/\/(score|match)\/[^/]+/, '/$1/…'), message: String(message).slice(0, 500), stack: String(stack || '').slice(0, 1000) });
    try {
      if (!navigator.sendBeacon?.('/api/public/client-error', new Blob([body], { type: 'application/json' }))) {
        fetch('/api/public/client-error', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
      }
    } catch {}
  };
  window.addEventListener('error', (e) => {
    // Only our own code, not browser extensions.
    if (e.filename && !e.filename.startsWith(location.origin)) return;
    report(e.message, e.error?.stack);
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    if (r?.name === 'TypeError' && /fetch|network|load failed/i.test(r.message || '')) return; // no signal, not a bug
    report(r?.message || r, r?.stack);
  });
}

// Service worker: lets a scorecard or leaderboard reopen with no signal.
// Production only, so local development never serves stale files.
// Never on the leaderboard embed (FL-20): it runs inside other websites.
if (import.meta.env.PROD && 'serviceWorker' in navigator && !location.pathname.startsWith('/embed/')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
