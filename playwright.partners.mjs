// THROWAWAY: only the new tests, for a quick look.
import full from './playwright.config.mjs';
export default { ...full, grep: /PM7|PM10|PM11|PM14|H5/, projects: full.projects.filter((p) => p.name === 'offline').map((p) => ({ ...p, testMatch: ['partners.spec.mjs', 'door.spec.mjs'] })) };
