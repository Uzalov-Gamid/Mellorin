import { defineConfig } from '@playwright/test'
const url = 'http://127.0.0.1:1433'
const browser = process.env.MELLORIN_BROWSER ?? (process.env.CI ? 'chromium' : 'chrome')
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  timeout: 20000,
  expect: { timeout: 4000 },
  use: {
    baseURL: url,
    browserName: browser === 'webkit' ? 'webkit' : 'chromium',
    channel: browser === 'chrome' ? 'chrome' : undefined,
    locale: 'en-GB',
    timezoneId: 'Europe/Moscow',
    viewport: { width: 1380, height: 860 },
    trace: 'retain-on-failure',
  },
  webServer: { command: 'npm run dev', url, reuseExistingServer: !process.env.CI, timeout: 60000 },
})
