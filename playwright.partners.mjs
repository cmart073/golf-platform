// THROWAWAY: only the new tests, for a quick look.
import full from './playwright.config.mjs';
export default { ...full, projects: full.projects.filter((p) => p.name === 'offline').map((p) => ({ ...p, testMatch: ['partners.spec.mjs', 'shots.spec.mjs'] })) };
