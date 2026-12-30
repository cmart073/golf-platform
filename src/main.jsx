import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

// FL-84: scores saved on this phone go out from any page of the site.
import { startOutbox } from './offline/outbox.js';
startOutbox();

import { reportCrashes } from './crashReports.js';
reportCrashes('/api/public/client-error');

// Service worker: lets a scorecard or leaderboard reopen with no signal.
// Production only, so local development never serves stale files.
// Never on the leaderboard embed (FL-20): it runs inside other websites.
if (import.meta.env.PROD && 'serviceWorker' in navigator && !location.pathname.startsWith('/embed/')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

const root = document.getElementById('root');
ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <App missing={root.hasAttribute('data-missing')} />
  </React.StrictMode>
);
