import { noteServerTime } from './offline/clock.js';

const BASE = '';

// Cloudflare Access session missing or expired: reload once so Access can
// sign the organizer in, instead of showing a broken admin page.
function reauthAdmin() {
  if (typeof window === 'undefined') return;
  let last = 0;
  try { last = Number(sessionStorage.getItem('fl-admin-reauth') || 0); } catch {}
  if (Date.now() - last > 60_000) {
    try { sessionStorage.setItem('fl-admin-reauth', String(Date.now())); } catch {}
    window.location.reload();
  }
}

// Errors carry the HTTP status so the offline queue can tell a refusal
// (like a locked card, 403) from a network problem worth retrying.
function httpError(message, status, data = null) {
  const e = new Error(message);
  e.status = status;
  // FL-19: a Free round cleared after 72 hours answers 410 { expired: true }.
  e.expired = !!(data && data.expired);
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

async function request(path, { onReply, ...options } = {}) {
  const isAdmin = path.startsWith('/api/admin');
  let res;
  try {
    res = await fetch(BASE + path, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...options.headers },
    });
  } catch (err) {
    // Without an Access session the admin API redirects to the Access sign-in
    // page on another origin, which fetch reports as a network error.
    if (isAdmin) reauthAdmin();
    throw err;
  }
  if (isAdmin && (res.status === 401 || res.redirected)) reauthAdmin();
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

  // Admin - Booking requests
  getLeads: () => request('/api/admin/leads'),

  // Admin - Free rounds past 72 hours (FL-19)
  getFreeRetention: () => request('/api/admin/free-retention'),
  runFreeRetention: () => request('/api/admin/free-retention', { method: 'POST', body: '{}' }),
  getStaleLeads: () => request('/api/admin/leads?stale=1'),
  setLeadStatus: (id, status) => request('/api/admin/leads', { method: 'PATCH', body: JSON.stringify({ id, status }) }),
  setLeadOnboarding: (id, onboarding) => request('/api/admin/leads', { method: 'PATCH', body: JSON.stringify({ id, onboarding }) }),
  // FL-55: approve a paid booking (account + organizer login + welcome email)
  approveLead: (id, body) => request(`/api/admin/leads/${encodeURIComponent(id)}/approve`, { method: 'POST', body: JSON.stringify(body) }),
  resendWelcome: (id) => request(`/api/admin/leads/${encodeURIComponent(id)}/welcome`, { method: 'POST', body: '{}' }),

  // Admin - Orgs
  getOrgs: () => request('/api/admin/orgs'),
  getOrg: (orgId) => request(`/api/admin/orgs/${orgId}`),
  getOrgSummary: (orgId) => request(`/api/admin/orgs/${orgId}/summary`),
  requestAdminUpgrade: (orgId, body) => request(`/api/admin/orgs/${encodeURIComponent(orgId)}/upgrade-request`, { method: 'POST', body: JSON.stringify(body) }),
  createOrg: (body) => request('/api/admin/orgs', { method: 'POST', body: JSON.stringify(body) }),
  patchOrg: (orgId, body) => request(`/api/admin/orgs/${orgId}`, { method: 'PATCH', body: JSON.stringify(body) }),

  // Admin - Season standings
  getSeason: (orgId, season) => request(`/api/admin/orgs/${orgId}/season${season ? `?season=${encodeURIComponent(season)}` : ''}`),
  patchSeason: (orgId, body) => request(`/api/admin/orgs/${orgId}/season`, { method: 'PATCH', body: JSON.stringify(body) }),
  createSeason: (orgId, body) => request(`/api/admin/orgs/${orgId}/season`, { method: 'POST', body: JSON.stringify(body) }),
  patchSeasonById: (orgId, seasonId, body) => request(`/api/admin/orgs/${orgId}/seasons/${seasonId}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteSeason: (orgId, seasonId) => request(`/api/admin/orgs/${orgId}/seasons/${seasonId}`, { method: 'DELETE' }),
  clearGroupCode: (orgId) => request(`/api/admin/orgs/${orgId}/group-code`, { method: 'POST', body: JSON.stringify({ action: 'clear' }) }),
  patchSeasonRound: (orgId, body) => request(`/api/admin/orgs/${orgId}/season-rounds`, { method: 'PATCH', body: JSON.stringify(body) }),
  getPublicSeason: (orgSlug, season) => request(`/api/public/org/${orgSlug}/season${season ? `?season=${encodeURIComponent(season)}` : ''}`),

  // Admin - Courses
  getCourses: (orgId) => request(`/api/admin/orgs/${orgId}/courses`),
  getCourse: (courseId) => request(`/api/admin/courses/${courseId}`),
  patchCourse: (courseId, body) => request(`/api/admin/courses/${courseId}`, { method: 'PATCH', body: JSON.stringify(body) }),
  createCourse: (orgId, body) => request(`/api/admin/orgs/${orgId}/courses`, { method: 'POST', body: JSON.stringify(body) }),
  findScorecard: (want) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(want || {})) if (v != null && v !== '') qs.set(k, v);
    return request(`/api/admin/courses/scorecard?${qs}`);
  },
  searchCatalog: (q, near = {}) => {
    const qs = new URLSearchParams({ q });
    if (near.lat != null) { qs.set('lat', near.lat); qs.set('lng', near.lng); }
    return request(`/api/admin/courses/catalog?${qs}`);
  },
  getMe: () => request('/api/admin/me'),
  getMembers: () => request('/api/admin/members'),
  addMember: (org_id, email) => request('/api/admin/members', { method: 'POST', body: JSON.stringify({ org_id, email }) }),
  removeMember: (id) => request(`/api/admin/members/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getCourseDataSetting: () => request('/api/admin/settings/course-data'),
  setCourseDataKey: (api_key) => request('/api/admin/settings/course-data', { method: 'PUT', body: JSON.stringify({ api_key }) }),
  searchCourses: ({ lat, lng, radiusKm = 40 }) =>
    request(`/api/admin/courses/search?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}&radius_km=${encodeURIComponent(radiusKm)}`),

  // Admin - Events
  getEvents: (orgId) => request(`/api/admin/orgs/${orgId}/events`),
  createEvent: (orgId, body) => request(`/api/admin/orgs/${orgId}/events`, { method: 'POST', body: JSON.stringify(body) }),
  getEvent: (eventId) => request(`/api/admin/events/${eventId}`),
  deleteEvent: (eventId) => request(`/api/admin/events/${eventId}`, { method: 'DELETE' }),
  getGameResults: (eventId) => request(`/api/admin/events/${eventId}/game-results`),
  updateStatus: (eventId, status) => request(`/api/admin/events/${eventId}/status`, { method: 'POST', body: JSON.stringify({ status }) }),
  setLeaderboardVisibility: (eventId, visible) => request(`/api/admin/events/${eventId}/leaderboard-visibility`, { method: 'POST', body: JSON.stringify({ visible }) }),
  setNameDisplay: (eventId, nameDisplay) => request(`/api/admin/events/${eventId}/name-display`, { method: 'PUT', body: JSON.stringify({ name_display: nameDisplay }) }),
  setAnnouncement: (eventId, text) => request(`/api/admin/events/${eventId}/announcement`, { method: 'PUT', body: JSON.stringify({ text: text || '' }) }),
  updateGameSettings: (eventId, body) => request(`/api/admin/events/${eventId}/game-settings`, { method: 'POST', body: JSON.stringify(body) }),
  setGamePoint: (eventId, body) => request(`/api/admin/events/${eventId}/game-points`, { method: 'POST', body: JSON.stringify(body) }),
  cloneEvent: (eventId, body) => request(`/api/admin/events/${eventId}/clone`, { method: 'POST', body: JSON.stringify(body) }),
  getRounds: (eventId) => request(`/api/admin/events/${eventId}/rounds`),
  addRound: (eventId, body = {}) => request(`/api/admin/events/${eventId}/rounds`, { method: 'POST', body: JSON.stringify(body) }),
  patchEvent: (eventId, body) => request(`/api/admin/events/${eventId}`, { method: 'PATCH', body: JSON.stringify(body) }),
  getAuditLog: (eventId, params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '')).toString();
    return request(`/api/admin/events/${eventId}/audit${qs ? '?' + qs : ''}`);
  },
  regenTeamToken: (eventId, teamId, body = {}) => request(`/api/admin/events/${eventId}/teams/${teamId}/regen-token`, { method: 'POST', body: JSON.stringify(body) }),
  makeRosterLink: (eventId, teamId) => request(`/api/admin/events/${eventId}/teams/${teamId}/roster-link`, { method: 'POST', body: JSON.stringify({}) }),
  stopRosterLink: (eventId, teamId) => request(`/api/admin/events/${eventId}/teams/${teamId}/roster-link`, { method: 'DELETE' }),
  makeRosterLinks: (eventId) => request(`/api/admin/events/${eventId}/roster-links`, { method: 'POST', body: JSON.stringify({}) }),
  regenScorerToken: (eventId, body = {}) => request(`/api/admin/events/${eventId}/regen-scorer-token`, { method: 'POST', body: JSON.stringify(body) }),
  // FL-50: playing groups inside one round, each with its own scorer link.
  getPlayGroups: (eventId) => request(`/api/admin/events/${eventId}/play-groups`),
  setPlayGroups: (eventId, body) => request(`/api/admin/events/${eventId}/play-groups`, { method: 'POST', body: JSON.stringify(body) }),
  clearPlayGroups: (eventId) => request(`/api/admin/events/${eventId}/play-groups`, { method: 'DELETE' }),
  regenPlayGroup: (eventId, groupId) => request(`/api/admin/events/${eventId}/play-groups/${groupId}/regen`, { method: 'POST', body: '{}' }),
  getFormats: (selectedGames) => {
    const qs = selectedGames && selectedGames.length > 0
      ? `?games=${encodeURIComponent(selectedGames.join(','))}`
      : '';
    return request(`/api/admin/formats${qs}`);
  },

  // Admin - Teams (God mode)
  addTeam: (eventId, body) => request(`/api/admin/events/${eventId}/teams`, { method: 'POST', body: JSON.stringify(body) }),
  importTeams: (eventId, teams) => request(`/api/admin/events/${eventId}/teams/import`, { method: 'POST', body: JSON.stringify({ teams }) }),
  bulkImport: (eventId, rows) => request(`/api/admin/events/${eventId}/teams/bulk`, { method: 'POST', body: JSON.stringify({ rows }) }),
  overrideScore: (eventId, teamId, body) => request(`/api/admin/events/${eventId}/teams/${teamId}/override`, { method: 'POST', body: JSON.stringify(body) }),
  unlockTeam: (eventId, teamId) => request(`/api/admin/events/${eventId}/teams/${teamId}/unlock`, { method: 'POST', body: JSON.stringify({}) }),
  updateHandicap: (eventId, teamId, handicap_strokes) => request(`/api/admin/events/${eventId}/teams/${teamId}/handicap`, { method: 'POST', body: JSON.stringify({ handicap_strokes }) }),
  updateStartingHole: (eventId, teamId, starting_hole) => request(`/api/admin/events/${eventId}/teams/${teamId}/starting-hole`, { method: 'PATCH', body: JSON.stringify({ starting_hole }) }),
  patchEventHoles: (eventId, holes) => request(`/api/admin/events/${eventId}/holes`, { method: 'PATCH', body: JSON.stringify({ holes }) }),
  updateHoleTee: (eventId, holeNumber, tee) => request(`/api/admin/events/${eventId}/holes/${holeNumber}/tee`, { method: 'PATCH', body: JSON.stringify({ tee }) }),
  deleteTeam: (eventId, teamId) => request(`/api/admin/events/${eventId}/teams/${teamId}`, { method: 'DELETE' }),
  updateTeam: (eventId, teamId, body) => request(`/api/admin/events/${eventId}/teams/${teamId}`, { method: 'PATCH', body: JSON.stringify(body) }),

  // Admin - Sponsors
  getSponsors: (eventId) => request(`/api/admin/events/${eventId}/sponsors`),
  addSponsor: (eventId, body) => request(`/api/admin/events/${eventId}/sponsors`, { method: 'POST', body: JSON.stringify(body) }),
  deleteSponsor: (eventId, sponsorId) => request(`/api/admin/events/${eventId}/sponsors/${sponsorId}`, { method: 'DELETE' }),
  updateSponsor: (eventId, sponsorId, body) => request(`/api/admin/events/${eventId}/sponsors/${sponsorId}`, { method: 'PATCH', body: JSON.stringify(body) }),

  // Public - scorecard links. kind: 'team' (/score) or 'group' (/match).
  // Scores and side-game taps are never sent from a page: they go through
  // src/offline/outbox.js, which keeps them on the phone until they're in.
  loadCard: (kind, token) => scoreRequest(`/api/score/${kind === 'group' ? 'match/' : ''}${token}/context`),
  postScore: (path, body, timeout) => scoreRequest(`/api/score/${path}`, { method: 'POST', body: JSON.stringify(body), timeout }).then((r) => r.data),
  submitFinal: (token) => scoreRequest(`/api/score/${token}/submit`, { method: 'POST', body: JSON.stringify({}) }).then((r) => r.data),

  // Admin - Jeff Martin (god mode)
  getJeffMartin: (eventId) => request(`/api/admin/events/${eventId}/jeff-martin`),
  setAdminYourHole: (eventId, body) => request(`/api/admin/events/${eventId}/jeff-martin/your-hole`, { method: 'POST', body: JSON.stringify(body) }),
  setAdminMulligan: (eventId, body) => request(`/api/admin/events/${eventId}/jeff-martin/mulligan`, { method: 'POST', body: JSON.stringify(body) }),

  // Public - Match Scorer (single scorecard for whole group)
  matchGroupCode: (scorerToken) => request(`/api/score/match/${scorerToken}/group-code`, { method: 'POST', body: '{}' }),
  matchRound: (scorerToken, action, extra = {}) => scoreRequest(`/api/score/match/${scorerToken}/round`, { method: 'POST', body: JSON.stringify({ ...extra, action }) }).then((r) => r.data),
  // FL-21: points tally values (paid groups)
  getMatchStakes: (scorerToken) => request(`/api/score/match/${scorerToken}/stakes`),
  saveMatchStakes: (scorerToken, body) => request(`/api/score/match/${scorerToken}/stakes`, { method: 'PUT', body: JSON.stringify(body) }),

  // Admin - Bets (presses, multipliers, values)
  getBets: (eventId) => request(`/api/admin/events/${eventId}/bets`),
  manageBet: (eventId, body) => request(`/api/admin/events/${eventId}/bets`, { method: 'POST', body: JSON.stringify(body) }),
  setSettleEnabled: (eventId, enabled) => request(`/api/admin/events/${eventId}/bets`, { method: 'POST', body: JSON.stringify({ action: 'set_settle', enabled: !!enabled }) }),

  // Public - Leaderboard
  getLeaderboard: (orgSlug, eventSlug) => request(`/api/public/org/${orgSlug}/event/${eventSlug}/leaderboard`),
  getEventViews: (eventId) => request(`/api/admin/events/${eventId}/views`),
  getPublicSponsors: (orgSlug, eventSlug) => request(`/api/public/org/${orgSlug}/event/${eventSlug}/sponsors`),
};


