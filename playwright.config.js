// End-to-end tests: security, design/accessibility, language (Arabic/English) and floor-map flows.
// Run with `npm run test:e2e` (builds the frontend first).
const { defineConfig, devices } = require('@playwright/test');

const PORT = Number(process.env.E2E_PORT || 4100);

module.exports = defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1, // one shared database: keep tests in a predictable order
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    acceptDownloads: true,
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /design\.spec\.js/ },
  ],
  webServer: {
    command: 'node e2e/server.js',
    url: `http://localhost:${PORT}/api/me`,
    reuseExistingServer: false, // always a fresh database
    timeout: 60_000,
  },
});
