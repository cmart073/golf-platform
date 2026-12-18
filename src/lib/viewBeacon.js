// Page-open counts for the sponsor exposure report (FL-32).
// Sends at most one count per page per event per hour from this device.
// The once-an-hour check lives here on the phone (localStorage), so the
// server never needs to know anything about the device. Never throws.

const sentThisLoad = new Set();

export function hourBucket(ms = Date.now()) {
  return Math.floor(ms / 3600000);
}

export function viewKey(org, event, page) {
  return `fl-view:${org}/${event}:${page}`;
}

// True when this device should send now; records the hour when it says so.
// storage: a localStorage-like object, or null when storage is blocked.
export function shouldSend(storage, key, ms = Date.now()) {
  const hour = String(hourBucket(ms));
  if (storage) {
    try {
      if (storage.getItem(key) === hour) return false;
      storage.setItem(key, hour);
      return true;
    } catch { /* private mode: fall through to once per page load */ }
  }
  if (sentThisLoad.has(key)) return false;
  sentThisLoad.add(key);
  return true;
}

function localStore() {
  try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
}

export function sendView(org, event, page) {
  try {
    if (!org || !event || !page || typeof window === 'undefined') return false;
    if (!shouldSend(localStore(), viewKey(org, event, page))) return false;
    const body = JSON.stringify({ org, event, page });
    const blob = typeof Blob !== 'undefined' ? new Blob([body], { type: 'application/json' }) : null;
    if (blob && navigator.sendBeacon && navigator.sendBeacon('/api/public/view', blob)) return true;
    fetch('/api/public/view', {
      method: 'POST', keepalive: true, credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body,
    }).catch(() => {});
    return true;
  } catch {
    return false;
  }
}
