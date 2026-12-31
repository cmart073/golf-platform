// Crash reports: send up to 3 browser errors per page load to the server,
// which logs them and passes them to the error alert.
export function reportCrashes(url) {
  if (!import.meta.env.PROD) return;
  let sent = 0;
  const report = (message, stack) => {
    if (sent >= 3) return;
    sent += 1;
    const body = JSON.stringify({ page: location.pathname.replace(/\/(score|match|roster)\/[^/]+/, '/$1/…'), message: String(message).slice(0, 500), stack: String(stack || '').slice(0, 1000) });
    try {
      if (!navigator.sendBeacon?.(url, new Blob([body], { type: 'application/json' }))) {
        fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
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
