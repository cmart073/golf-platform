import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Writes /version.json with a new id on every build (commit and build time),
// so the outage monitor knows a release happened and tests the site's
// alerts. alerts: 'email' tells it this build sends them by email (FL-90);
// an older build is not tested. Nothing private is in it.
function versionFile() {
  return {
    name: 'fairways-version',
    apply: 'build',
    generateBundle() {
      const sha = String(process.env.CF_PAGES_COMMIT_SHA || 'local').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 7) || 'local';
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: `${sha}-${Date.now().toString(36)}`, alerts: 'email' }) });
    },
  };
}

export default defineConfig({
  plugins: [react(), versionFile()],
  build: {
    outDir: 'dist',
  },
});
