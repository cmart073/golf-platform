// FL-29: rules for the points tally (settle-up) so Fairways Live stays a
// scoring and points-tracking tool. Fairways Live never holds, collects or
// pays out money, and the tally screen never carries a pay link.
//
// settleAllowed(betConfigJson, groupPlan): the per-event switch, saved as
// bet_config_json.settle_enabled. Missing means the plan default: on for paid
// group plans (Foursome, Crew, League), off for outings (Full access) and Free.
import { planFor } from './_season.js';

export const TALLY_TITLE = 'Points tally';
export const TALLY_DISCLAIMER =
  "These numbers are your group's own record. Fairways Live doesn't hold, collect or pay out money. Follow the law where you play.";

const DEFAULT_ON = new Set(['foursome', 'crew', 'league']);

export function settleDefault(groupPlan) {
  return DEFAULT_ON.has(planFor(groupPlan).id);
}

function parseConfig(betConfig) {
  if (betConfig && typeof betConfig === 'object') return betConfig;
  try {
    const v = JSON.parse(betConfig || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}

export function settleAllowed(betConfig, groupPlan) {
  const cfg = parseConfig(betConfig);
  if (cfg.settle_enabled === true) return true;
  if (cfg.settle_enabled === false) return false;
  return settleDefault(groupPlan);
}

// The unit a group typed for its tally ("$", "pts"). At most 3 characters,
// letters and $ € £ only; anything else (or blank) shows as "points".
export function unitLabel(unit) {
  if (typeof unit !== 'string') return 'points';
  const u = unit.trim();
  if (!u || u.length > 3 || !/^[A-Za-z$€£]+$/.test(u)) return 'points';
  return u;
}
