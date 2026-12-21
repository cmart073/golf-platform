// FL-72: the last-day line on a Free round ("Clears in 5 hours. Keep your
// rounds for $29 a season."). Price from the plan list, never typed.
import { GROUP_PLANS } from '../../functions/_season.js';

// Hours left when a Free round clears within a day, else null.
export function hoursLeft(expiresAt, now = Date.now()) {
  const t = expiresAt ? new Date(expiresAt).getTime() : NaN;
  if (!Number.isFinite(t)) return null;
  const h = Math.ceil((t - now) / 3600000);
  return h > 0 && h <= 24 ? h : null;
}

export function keepLine(hours) {
  return `Clears in ${hours} ${hours === 1 ? 'hour' : 'hours'}. Keep your rounds for $${GROUP_PLANS.foursome.price} a season.`;
}
