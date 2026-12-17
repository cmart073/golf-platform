// Organizer announcement banner (FL-7). Plain text only: React escapes it,
// and nothing is turned into a link, so a note can't carry a phishing link.
import React, { useEffect, useState } from 'react';

const KEY = 'fl-announcement-dismissed';

function dismissedAt() {
  try { return sessionStorage.getItem(KEY); } catch { return null; }
}

function timeLabel(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export default function AnnouncementBanner({ announcement, variant = 'phone' }) {
  const text = announcement && typeof announcement.text === 'string' ? announcement.text : '';
  const stamp = announcement?.updated_at || text;
  const [hidden, setHidden] = useState(() => variant === 'phone' && dismissedAt() === stamp);

  // A new or changed note shows again even after the last one was hidden.
  useEffect(() => {
    setHidden(variant === 'phone' && dismissedAt() === stamp);
  }, [stamp, variant]);

  if (!text || hidden) return null;
  const at = timeLabel(announcement.updated_at);

  const hide = () => {
    try { sessionStorage.setItem(KEY, stamp); } catch { /* private mode */ }
    setHidden(true);
  };

  return (
    <div className={`announcement-banner announcement-${variant}`} role="status" aria-live="polite">
      <span className="announcement-icon" aria-hidden="true">📣</span>
      <div className="announcement-body">
        <div className="announcement-text">{text}</div>
        {at && <div className="announcement-time">Posted {at}</div>}
      </div>
      {variant === 'phone' && (
        <button type="button" className="announcement-close" onClick={hide} aria-label="Hide this note">×</button>
      )}
    </div>
  );
}
