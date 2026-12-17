// FL-15: "Upgrade the group" from a Free group's season page. The request
// is tied to that group and saved as a lead for Chris; nothing is charged,
// no plan changes here, and no email goes to anyone.

// The paid group plans a Free group can ask for. Labels match the booking
// form's package names so the admin list reads the same.
export const UPGRADE_PLANS = [
  { id: 'foursome', label: 'Group: Foursome' },
  { id: 'crew', label: 'Group: Crew' },
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function text(v, max) {
  if (v == null) return '';
  return String(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
}

// Checks what the panel sent. Returns { error } or { value }.
// Note is capped, not refused, so a long note never loses the request.
export function cleanUpgrade(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Invalid request' };
  if (body.website) return { bot: true };
  const name = text(body.name, 120);
  if (!name) return { error: 'Please add your name' };
  const email = text(body.email, 160);
  if (!EMAIL_RE.test(email)) return { error: 'Please add a valid email' };
  const plan = UPGRADE_PLANS.find(p => p.id === body.plan || p.label === body.plan);
  if (!plan) return { error: 'Please pick Foursome or Crew' };
  const note = text(body.note, 1000);
  const token = typeof body.scorer_token === 'string' && /^[A-Za-z0-9]{16,64}$/.test(body.scorer_token) ? body.scorer_token : null;
  return { value: { name, email, plan, note, token } };
}

// The notes line Chris sees in the admin list. Never holds the token.
export function upgradeNotes({ slug, note, verified }) {
  return [
    `Upgrade request for existing group /o/${slug}/season`,
    verified ? 'Sent from the group\'s own scorecard device' : 'Not sent from a device with this group\'s scorecard',
    note ? `Note: ${note}` : null,
  ].filter(Boolean).join('\n');
}
