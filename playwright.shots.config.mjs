// Design branch only: pictures of today's screens (tests/shots).
import base from './playwright.config.mjs';
import { devices } from '@playwright/test';
export default { ...base, testDir: 'tests/shots', workers: 1, reporter: [["list"]], projects: [{ name: 'phone', use: { ...devices['Pixel 7'], deviceScaleFactor: 1.25 } }] };
