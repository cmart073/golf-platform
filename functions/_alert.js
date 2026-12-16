// Error alerts. Every failure is logged (Cloudflare dashboard → Workers &
// Pages → golf-platform → Logs). When ALERT_WEBHOOK_URL is set (Slack,
// Discord or ntfy-style), it is also posted there so you hear about it
// before the clubhouse does. Repeats of the same error within 10 minutes
// are sent once per Worker instance.
const recent = new Map();
const QUIET_MS = 10 * 60 * 1000;

export function reportError(context, where, error) {
  const detail = String(error?.stack || error?.message || error).slice(0, 1500);
  console.error(`[fairways-live] ${where}: ${detail}`);
  const url = context?.env?.ALERT_WEBHOOK_URL;
  if (!url) return;
  const key = `${where}|${String(error?.message || error).slice(0, 200)}`;
  const last = recent.get(key) || 0;
  if (Date.now() - last < QUIET_MS) return;
  recent.set(key, Date.now());
  if (recent.size > 200) recent.clear();
  const text = `Fairways Live error at ${where}: ${detail.slice(0, 600)}`;
  const send = fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, content: text }),
  }).catch(() => {});
  if (context?.waitUntil) context.waitUntil(send);
}
