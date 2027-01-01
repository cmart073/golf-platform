// THROWAWAY: only one new test, for a quick look.
import full from './playwright.config.mjs';
export default { ...full, projects: full.projects.filter((p) => p.name === 'offline').map((p) => ({ ...p, testMatch: ['partners.spec.mjs', 'door.spec.mjs', 'once.spec.mjs'] })) };
