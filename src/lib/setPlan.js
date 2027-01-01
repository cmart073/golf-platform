// FL-115: saves what an organization paid for. From a paid plan to Free its
// saved rounds are deleted in the end, so the server asks first; this shows the
// owner what goes, and saves only on their yes.
import { api } from '../api';

const some = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
export const longDay = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

export function freeQuestion({ name, rounds, courses, logins, kept_until }) {
  const day = longDay(kept_until);
  const rest = [courses && some(courses, 'course'), logins && some(logins, 'organizer login')].filter(Boolean).join(' and ');
  return [
    `Set ${name} to Free?`,
    rounds
      ? `It has ${some(rounds, 'saved round')}. ${rounds === 1 ? 'It stays' : 'They stay'} until ${day}. Then ${rounds === 1 ? 'it is' : 'they are'} deleted for good, with the scores and season points, and after that the group itself${rest ? ` with its ${rest}` : ''}.`
      : `If it has no round by ${day}, the group is deleted for good${rest ? `, with its ${rest}` : ''}.`,
    'Rounds they play on Free are deleted 72 hours after the last score.',
    `Back on a paid plan before ${day}, nothing is lost.`,
  ].join('\n\n');
}

// True when it was saved, false when the owner said no.
export async function setPlan(orgId, group_plan, more = {}) {
  const save = (yes) => api.patchSeason(orgId, { group_plan, ...more, ...yes });
  try {
    await save();
  } catch (e) {
    if (!e.freeCheck) throw e;
    if (!window.confirm(freeQuestion(e.freeCheck))) return false;
    await save({ confirm_free: true });
  }
  return true;
}
