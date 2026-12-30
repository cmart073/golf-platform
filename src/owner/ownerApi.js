// Calls only the owner makes (FL-91). Imported by the owner's screens alone,
// so none of this is in the files a customer gets.
import { request } from '../api.js';
import { AREA } from '../area.js';

const API = `${AREA}/api`;

export const ownerApi = {
  getLeads: () => request(`${API}/leads`),
  getFreeRetention: () => request(`${API}/free-retention`),
  runFreeRetention: () => request(`${API}/free-retention`, { method: 'POST', body: '{}' }),
  getStaleLeads: () => request(`${API}/leads?stale=1`),
  setLeadStatus: (id, status) => request(`${API}/leads`, { method: 'PATCH', body: JSON.stringify({ id, status }) }),
  setLeadOnboarding: (id, onboarding) => request(`${API}/leads`, { method: 'PATCH', body: JSON.stringify({ id, onboarding }) }),
  approveLead: (id, body) => request(`${API}/leads/${encodeURIComponent(id)}/approve`, { method: 'POST', body: JSON.stringify(body) }),
  resendWelcome: (id) => request(`${API}/leads/${encodeURIComponent(id)}/welcome`, { method: 'POST', body: '{}' }),
  createOrg: (body) => request(`${API}/orgs`, { method: 'POST', body: JSON.stringify(body) }),
  getMembers: () => request(`${API}/members`),
  addMember: (org_id, email) => request(`${API}/members`, { method: 'POST', body: JSON.stringify({ org_id, email }) }),
  removeMember: (id) => request(`${API}/members/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getCourseDataSetting: () => request(`${API}/settings/course-data`),
  setCourseDataKey: (api_key) => request(`${API}/settings/course-data`, { method: 'PUT', body: JSON.stringify({ api_key }) }),
};
