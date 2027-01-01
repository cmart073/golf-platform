import { noteServerTime } from './offline/clock.js';
import { AREA } from './area.js';

const BASE = '';

// The signed-in area's API (FL-91): the customers' or the owner's.
const AREA_API = `${AREA}/api`;

// Cloudflare Access session missing or expired: reload once so Access can
// sign the person in, instead of showing a broken page.
function reauthArea() {
  if (typeof window === 'undefined') return;
  let last = 0;
  try { last = Number(sessionStorage.getItem('fl-area-reauth') || 0); } catch {}
  if (Date.now() - last > 60_000) {
    try { sessionStorage.setItem('fl-area-reauth', String(Date.now())); } catch {}
    window.location.reload();
  }
}

// A failed call looks the same whether the session ran out (the sign-in page is
// on another address, which a page may not read) or there is no signal. Asking
// once without following a redirect tells them apart. With no signal the page
// must stay: a reload would leave the organizer with a blank screen.
async function reauthIfSignedOut() {
  try {
    const res = await fetch(`${AREA_API}/me`, { redirect: 'manual', cache: 'no-store' });
    if (res.type === 'opaqueredirect' || res.status === 401) reauthArea();
  } catch { /* no signal */ }
}

// Errors carry the HTTP status so the offline queue can tell a refusal
// (like a locked card, 403) from a network problem worth retrying.
function httpError(message, status, data = null) {
  const e = new Error(message);
  e.status = status;
  // FL-19: a Free round cleared after 72 hours answers 410 { expired: true }.
  e.expired = !!(data && data.expired);
  if (data && data.free_check) e.freeCheck = data.free_check; // FL-115: what goes when a group moves to Free
  // FL-56: a plan limit says which plan to book, or that a season can renew.
  if (data && data.plan_limit) {
    e.planLimit = true;
    if (typeof data.book_plan === 'string') e.bookPlan = data.book_plan;
    if (data.renew) e.renew = true;
    if (data.group_plan) e.groupPlan = true; // FL-57: a group plan asked for an outing format
    // FL-58: the next group plan up, and the Course Season line for an Outing.
    if (typeof data.upgrade === 'string') e.upgradePlan = data.upgrade;
    if (typeof data.current_plan === 'string') e.currentPlan = data.current_plan;
    if (data.season_link) e.seasonLink = true;
  }
  return e;
}

export async function request(path, { onReply, ...options } = {}) {
  const signedIn = path.startsWith(AREA_API);
  let res;
  try {
    res = await fetch(BASE + path, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...options.headers },
    });
  } catch (err) {
    // Without an Access session the area's API redirects to the Access sign-in
    // page on another origin, which fetch reports as a network error.
    if (signedIn) reauthIfSignedOut();
    throw err;
  }
  if (signedIn && (res.status === 401 || res.redirected)) reauthArea();
  if (onReply) onReply(res);
  const contentType = res.headers.get('content-type') || '';
  let data = null;

  if (contentType.includes('application/json')) {
    data = await res.json();
  } else {
    const text = await res.text();
    if (!res.ok) {
      throw httpError(`Request failed: ${res.status} ${res.statusText}. Expected JSON but received ${contentType || 'unknown content type'}.`, res.status);
    }
    throw httpError(`Unexpected non-JSON response from ${path}: ${text.slice(0, 120)}`, res.status);
  }

  if (!res.ok) {
    const e = httpError(data.error || `Request failed: ${res.status}`, res.status, data);
    // FL-84: our own server said this, not a wifi sign-in page or a proxy.
    e.fromServer = true;
    e.retryAfter = Number(res.headers.get('Retry-After')) || 0;
    throw e;
  }
  return data;
}

// FL-84: requests on a scorecard link. They give up after a while, so one
// stuck in bad signal can't hold anything up, and each answer tells the
// phone what time the server has. "fresh" is false when the answer is a copy
// the phone kept from an earlier visit (public/sw.js), not the server's.
async function scoreRequest(path, { timeout = 20000, ...options } = {}) {
  const stop = new AbortController();
  const t = setTimeout(() => stop.abort(), timeout);
  const sentAt = Date.now();
  let fresh = true;
  try {
    const data = await request(path, {
      ...options,
      signal: stop.signal,
      headers: { 'X-Phone-Time': String(sentAt) },
      onReply(res) {
        const echo = res.headers.get('X-Phone-Time');
        if (res.headers.get('X-FL-Saved') || (echo && echo !== String(sentAt))) fresh = false;
        else if (echo) noteServerTime(sentAt, Date.now(), res.headers.get('X-Server-Time'));
      },
    });
    return { data, fresh };
  } finally { clearTimeout(t); }
}

export const api = {
  // Public - booking requests
  submitLead: (body) => request('/api/public/lead', { method: 'POST', body: JSON.stringify(body) }),
  // Public - a Free group starts its own round
  startFreeRound: (body) => request('/api/public/start-round', { method: 'POST', body: JSON.stringify(body) }),
  // FL-72: saved courses a Free start can pick (our own list only).
  // (its own name: a second searchCourses further down used to win, so the
  // start form never found a course)
  findSavedCourses: (q) => request(`/api/public/courses?q=${encodeURIComponent(q)}`),
  // Public - a Free group asks to upgrade from its season page (FL-15)
  requestUpgrade: (orgSlug, body) => request(`/api/public/org/${encodeURIComponent(orgSlug)}/upgrade-request`, { method: 'POST', body: JSON.stringify(body) }),
  // Public - a Free group gets back to its round with its group code (FL-14)
  // Public - a team captain fills in player names from a roster link (FL-6)
  getRoster: (token) => request(`/api/public/roster/${encodeURIComponent(token)}`),
  saveRoster: (token, names) => request(`/api/public/roster/${encodeURIComponent(token)}`, { method: 'PUT', body: JSON.stringify({ names }) }),
  groupLogin: (code) => request('/api/public/group-login', { method: 'POST', body: JSON.stringify({ code }) }),


  // Signed in - Orgs
  getOrgs: () => request(`${AREA_API}/orgs`),
  getOrg: (orgId) => request(`${AREA_API}/orgs/${orgId}`),
  getOrgSummary: (orgId) => request(`${AREA_API}/orgs/${orgId}/summary`),
  requestAdminUpgrade: (orgId, body) => request(`${AREA_API}/orgs/${encodeURIComponent(orgId)}/upgrade-request`, { method: 'POST', body: JSON.stringify(body) }),
  patchOrg: (orgId, body) => request(`${AREA_API}/orgs/${orgId}`, { method: 'PATCH', body: JSON.stringify(body) }),

  // Signed in - Season standings
  getSeason: (orgId, season) => request(`${AREA_API}/orgs/${orgId}/season${season ? `?season=${encodeURIComponent(season)}` : ''}`),
  patchSeason: (orgId, body) => request(`${AREA_API}/orgs/${orgId}/season`, { method: 'PATCH', body: JSON.stringify(body) }),
  createSeason: (orgId, body) => request(`${AREA_API}/orgs/${orgId}/season`, { method: 'POST', body: JSON.stringify(body) }),
  patchSeasonById: (orgId, seasonId, body) => request(`${AREA_API}/orgs/${orgId}/seasons/${seasonId}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteSeason: (orgId, seasonId) => request(`${AREA_API}/orgs/${orgId}/seasons/${seasonId}`, { method: 'DELETE' }),
  clearGroupCode: (orgId) => request(`${AREA_API}/orgs/${orgId}/group-code`, { method: 'POST', body: JSON.stringify({ action: 'clear' }) }),
  patchSeasonRound: (orgId, body) => request(`${AREA_API}/orgs/${orgId}/season-rounds`, { method: 'PATCH', body: JSON.stringify(body) }),
  getPublicSeason: (orgSlug, season) => request(`/api/public/org/${orgSlug}/season${season ? `?season=${encodeURIComponent(season)}` : ''}`),

  // Signed in - Courses
  getCourses: (orgId) => request(`${AREA_API}/orgs/${orgId}/courses`),
  getCourse: (courseId) => request(`${AREA_API}/courses/${courseId}`),
  patchCourse: (courseId, body) => request(`${AREA_API}/courses/${courseId}`, { method: 'PATCH', body: JSON.stringify(body) }),
  createCourse: (orgId, body) => request(`${AREA_API}/orgs/${orgId}/courses`, { method: 'POST', body: JSON.stringify(body) }),
  findScorecard: (want) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(want || {})) if (v != null && v !== '') qs.set(k, v);
    return request(`${AREA_API}/courses/scorecard?${qs}`);
  },
  searchCatalog: (q, near = {}) => {
    const qs = new URLSearchParams({ q });
    if (near.lat != null) { qs.set('lat', near.lat); qs.set('lng', near.lng); }
    return request(`${AREA_API}/courses/catalog?${qs}`);
  },
  getMe: () => request(`${AREA_API}/me`),
  searchCourses: ({ lat, lng, radiusKm = 40 }) =>
    request(`${AREA_API}/courses/search?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}&radius_km=${encodeURIComponent(radiusKm)}`),

  // Signed in - Events
  getEvents: (orgId) => request(`${AREA_API}/orgs/${orgId}/events`),
  createEvent: (orgId, body) => request(`${AREA_API}/orgs/${orgId}/events`, { method: 'POST', body: JSON.stringify(body) }),
  getEvent: (eventId) => request(`${AREA_API}/events/${eventId}`),
  deleteEvent: (eventId) => request(`${AREA_API}/events/${eventId}`, { method: 'DELETE' }),
  getGameResults: (eventId) => request(`${AREA_API}/events/${eventId}/game-results`),
  updateStatus: (eventId, status) => request(`${AREA_API}/events/${eventId}/status`, { method: 'POST', body: JSON.stringify({ status }) }),
  setLeaderboardVisibility: (eventId, visible) => request(`${AREA_API}/events/${eventId}/leaderboard-visibility`, { method: 'POST', body: JSON.stringify({ visible }) }),
  setUseHandicaps: (eventId, on) => request(`${AREA_API}/events/${eventId}/use-handicaps`, { method: 'PUT', body: JSON.stringify({ use_handicaps: on }) }),
  setNameDisplay: (eventId, nameDisplay) => request(`${AREA_API}/events/${eventId}/name-display`, { method: 'PUT', body: JSON.stringify({ name_display: nameDisplay }) }),
  setAnnouncement: (eventId, text) => request(`${AREA_API}/events/${eventId}/announcement`, { method: 'PUT', body: JSON.stringify({ text: text || '' }) }),
  updateGameSettings: (eventId, body) => request(`${AREA_API}/events/${eventId}/game-settings`, { method: 'POST', body: JSON.stringify(body) }),
  setGamePoint: (eventId, body) => request(`${AREA_API}/events/${eventId}/game-points`, { method: 'POST', body: JSON.stringify(body) }),
  cloneEvent: (eventId, body) => request(`${AREA_API}/events/${eventId}/clone`, { method: 'POST', body: JSON.stringify(body) }),
  getRounds: (eventId) => request(`${AREA_API}/events/${eventId}/rounds`),
  addRound: (eventId, body = {}) => request(`${AREA_API}/events/${eventId}/rounds`, { method: 'POST', body: JSON.stringify(body) }),
  patchEvent: (eventId, body) => request(`${AREA_API}/events/${eventId}`, { method: 'PATCH', body: JSON.stringify(body) }),
  getAuditLog: (eventId, params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '')).toString();
    return request(`${AREA_API}/events/${eventId}/audit${qs ? '?' + qs : ''}`);
  },
  regenTeamToken: (eventId, teamId, body = {}) => request(`${AREA_API}/events/${eventId}/teams/${teamId}/regen-token`, { method: 'POST', body: JSON.stringify(body) }),
  makeRosterLink: (eventId, teamId) => request(`${AREA_API}/events/${eventId}/teams/${teamId}/roster-link`, { method: 'POST', body: JSON.stringify({}) }),
  stopRosterLink: (eventId, teamId) => request(`${AREA_API}/events/${eventId}/teams/${teamId}/roster-link`, { method: 'DELETE' }),
  makeRosterLinks: (eventId) => request(`${AREA_API}/events/${eventId}/roster-links`, { method: 'POST', body: JSON.stringify({}) }),
  regenScorerToken: (eventId, body = {}) => request(`${AREA_API}/events/${eventId}/regen-scorer-token`, { method: 'POST', body: JSON.stringify(body) }),
  // FL-50: playing groups inside one round, each with its own scorer link.
  getPlayGroups: (eventId) => request(`${AREA_API}/events/${eventId}/play-groups`),
  setPlayGroups: (eventId, body) => request(`${AREA_API}/events/${eventId}/play-groups`, { method: 'POST', body: JSON.stringify(body) }),
  clearPlayGroups: (eventId) => request(`${AREA_API}/events/${eventId}/play-groups`, { method: 'DELETE' }),
  regenPlayGroup: (eventId, groupId) => request(`${AREA_API}/events/${eventId}/play-groups/${groupId}/regen`, { method: 'POST', body: '{}' }),
  getFormats: (selectedGames) => {
    const qs = selectedGames && selectedGames.length > 0
      ? `?games=${encodeURIComponent(selectedGames.join(','))}`
      : '';
    return request(`${AREA_API}/formats${qs}`);
  },

  // Signed in - Teams (God mode)
  addTeam: (eventId, body) => request(`${AREA_API}/events/${eventId}/teams`, { method: 'POST', body: JSON.stringify(body) }),
  importTeams: (eventId, teams) => request(`${AREA_API}/events/${eventId}/teams/import`, { method: 'POST', body: JSON.stringify({ teams }) }),
  bulkImport: (eventId, rows) => request(`${AREA_API}/events/${eventId}/teams/bulk`, { method: 'POST', body: JSON.stringify({ rows }) }),
  overrideScore: (eventId, teamId, body) => request(`${AREA_API}/events/${eventId}/teams/${teamId}/override`, { method: 'POST', body: JSON.stringify(body) }),
  unlockTeam: (eventId, teamId) => request(`${AREA_API}/events/${eventId}/teams/${teamId}/unlock`, { method: 'POST', body: JSON.stringify({}) }),
  updateHandicap: (eventId, teamId, handicap_strokes) => request(`${AREA_API}/events/${eventId}/teams/${teamId}/handicap`, { method: 'POST', body: JSON.stringify({ handicap_strokes }) }),
  updateStartingHole: (eventId, teamId, starting_hole) => request(`${AREA_API}/events/${eventId}/teams/${teamId}/starting-hole`, { method: 'PATCH', body: JSON.stringify({ starting_hole }) }),
  patchEventHoles: (eventId, holes) => request(`${AREA_API}/events/${eventId}/holes`, { method: 'PATCH', body: JSON.stringify({ holes }) }),
  updateHoleTee: (eventId, holeNumber, tee) => request(`${AREA_API}/events/${eventId}/holes/${holeNumber}/tee`, { method: 'PATCH', body: JSON.stringify({ tee }) }),
  deleteTeam: (eventId, teamId) => request(`${AREA_API}/events/${eventId}/teams/${teamId}/delete`, { method: 'DELETE' }),
  updateTeam: (eventId, teamId, body) => request(`${AREA_API}/events/${eventId}/teams/${teamId}`, { method: 'PATCH', body: JSON.stringify(body) }),

  // Signed in - Sponsors
  getSponsors: (eventId) => request(`${AREA_API}/events/${eventId}/sponsors`),
  addSponsor: (eventId, body) => request(`${AREA_API}/events/${eventId}/sponsors`, { method: 'POST', body: JSON.stringify(body) }),
  deleteSponsor: (eventId, sponsorId) => request(`${AREA_API}/events/${eventId}/sponsors/${sponsorId}`, { method: 'DELETE' }),
  updateSponsor: (eventId, sponsorId, body) => request(`${AREA_API}/events/${eventId}/sponsors/${sponsorId}`, { method: 'PATCH', body: JSON.stringify(body) }),

  // Public - scorecard links. kind: 'team' (/score) or 'group' (/match).
  // Scores and side-game taps are never sent from a page: they go through
  // src/offline/outbox.js, which keeps them on the phone until they're in.
  loadCard: (kind, token) => scoreRequest(`/api/score/${kind === 'group' ? 'match/' : ''}${token}/context`),
  postScore: (path, body, timeout) => scoreRequest(`/api/score/${path}`, { method: 'POST', body: JSON.stringify(body), timeout }).then((r) => r.data),
  submitFinal: (token) => scoreRequest(`/api/score/${token}/submit`, { method: 'POST', body: JSON.stringify({}) }).then((r) => r.data),

  // Signed in - Jeff Martin (god mode)
  getJeffMartin: (eventId) => request(`${AREA_API}/events/${eventId}/jeff-martin`),
  setAdminYourHole: (eventId, body) => request(`${AREA_API}/events/${eventId}/jeff-martin/your-hole`, { method: 'POST', body: JSON.stringify(body) }),
  setAdminMulligan: (eventId, body) => request(`${AREA_API}/events/${eventId}/jeff-martin/mulligan`, { method: 'POST', body: JSON.stringify(body) }),

  // Public - Match Scorer (single scorecard for whole group)
  // FL-101: the group's own page, and its next round.
  getGroup: (scorerToken) => scoreRequest(`/api/score/match/${scorerToken}/group`),
  startGroupRound: (scorerToken, body) => request(`/api/score/match/${scorerToken}/group`, { method: 'POST', body: JSON.stringify(body) }),
  startFirstRound: (body) => request('/api/public/group-start', { method: 'POST', body: JSON.stringify(body) }),
  matchGroupCode: (scorerToken) => request(`/api/score/match/${scorerToken}/group-code`, { method: 'POST', body: '{}' }),
  matchRound: (scorerToken, action, extra = {}) => scoreRequest(`/api/score/match/${scorerToken}/round`, { method: 'POST', body: JSON.stringify({ ...extra, action }) }).then((r) => r.data),
  // FL-21: points tally values (paid groups)
  saveMatchSides: (scorerToken, sides, switching = false) => request(`/api/score/match/${scorerToken}/partners`, { method: 'PUT', body: JSON.stringify({ sides, switching }) }),
  setEventSides: (eventId, sides, switching = false) => request(`${AREA_API}/events/${eventId}/partners`, { method: 'PUT', body: JSON.stringify({ sides, switching }) }),
  saveStrokeOrder: (scorerToken, body) => request(`/api/score/match/${scorerToken}/stroke-order`, { method: 'PUT', body: JSON.stringify(body) }),
  getMatchStakes: (scorerToken) => request(`/api/score/match/${scorerToken}/stakes`),
  saveMatchStakes: (scorerToken, body) => request(`/api/score/match/${scorerToken}/stakes`, { method: 'PUT', body: JSON.stringify(body) }),

  // Signed in - Bets (presses, multipliers, values)
  getBets: (eventId) => request(`${AREA_API}/events/${eventId}/bets`),
  manageBet: (eventId, body) => request(`${AREA_API}/events/${eventId}/bets`, { method: 'POST', body: JSON.stringify(body) }),
  setSettleEnabled: (eventId, enabled) => request(`${AREA_API}/events/${eventId}/bets`, { method: 'POST', body: JSON.stringify({ action: 'set_settle', enabled: !!enabled }) }),

  // Public - Leaderboard
  getLeaderboard: (orgSlug, eventSlug) => request(`/api/public/org/${orgSlug}/event/${eventSlug}/leaderboard`),
  getEventViews: (eventId) => request(`${AREA_API}/events/${eventId}/views`),
  getPublicSponsors: (orgSlug, eventSlug) => request(`/api/public/org/${orgSlug}/event/${eventSlug}/sponsors`),
};


