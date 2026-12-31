import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { OWNER_PATH } from './functions/_areas.js';

// The owner area (FL-91): the same screens as the customer area plus the
// owner's own, built as a separate app into dist/owner. `npm run build` runs
// this after the public site. functions/owner serves it, to the owner only.

// A live release without the owner's own Access tag would lock the owner
// out, so it doesn't build: Cloudflare then keeps the version before it.
function needOwnerTag() {
  return {
    name: 'fairways-owner-tag',
    apply: 'build',
    buildStart() {
      if (process.env.CF_PAGES_BRANCH !== 'main') return;
      const tag = /^ACCESS_AUD_OWNER\s*=\s*"([^"]*)"/m.exec(readFileSync(new URL('./wrangler.toml', import.meta.url), 'utf8'))?.[1];
      if (!/^[0-9a-f]{64}$/.test(tag || '')) this.error('ACCESS_AUD_OWNER in wrangler.toml is not an Access audience tag: the owner could not sign in. See docs/operations.md, "Release and undo of FL-91".');
    },
  };
}

export default defineConfig({
  root: 'src/owner',
  base: `${OWNER_PATH}/`,
  publicDir: false,
  define: { __OWNER_AREA__: 'true' },
  plugins: [react(), needOwnerTag()],
  build: { outDir: `../../dist${OWNER_PATH}`, emptyOutDir: true },
});
