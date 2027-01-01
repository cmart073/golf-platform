// THROWAWAY: only one new test, for a quick look.
import full from './playwright.config.mjs';
export default { ...full, grep: /PM|H5/, projects: full.projects.filter((p) => p.name === 'offline').map((p) => ({ ...p, testMatch: ['partners.spec.mjs', 'door.spec.mjs'] })) };
