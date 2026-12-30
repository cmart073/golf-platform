// Test Guy's run for FL-91: each area on its own real address, at phone
// size, behind a stand-in for Cloudflare Access. All host names lead to this
// machine; nothing reaches the live site.
import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: 'tests/areas-live', testMatch: '*.spec.mjs', timeout: 120000, workers: 1, retries: 0, reporter: [['list']], outputDir: 'test-results',
  use: {
    ...devices['Pixel 7'], ignoreHTTPSErrors: true, screenshot: 'only-on-failure', acceptDownloads: true,
    launchOptions: { args: ['--host-resolver-rules=MAP * 127.0.0.1:9443', '--ignore-certificate-errors', '--no-proxy-server'] },
  },
  webServer: { command: 'node tests/areas-live/sim.mjs', url: 'http://127.0.0.1:9444/ready', timeout: 240000, stdout: 'pipe', reuseExistingServer: true },
});
