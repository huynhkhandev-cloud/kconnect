/**
 * KConnect Cross-Browser & Visual Regression Playwright Matrix (S5.6 / T5.6.2)
 * Covers Chromium, Firefox, WebKit, Mobile Chrome, and Mobile Safari across
 * 320 / 768 / 1024 / 1440px viewports in Light & Dark themes.
 *
 * Usage:
 *   DASHBOARD_URL=http://127.0.0.1:3000 npx @playwright/test test -c ops/e2e/playwright.config.mjs
 */
import { defineConfig, devices } from '@playwright/test';

const BASE_URL = process.env.DASHBOARD_URL || 'http://127.0.0.1:3000';

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.mjs$/,
  timeout: 30_000,
  expect: {
    timeout: 10_000,
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.02,
      animations: 'disabled',
    },
  },
  retries: process.env.CI ? 2 : 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] },
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
    },
    {
      name: 'mobile-chrome',
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'mobile-safari',
      use: { ...devices['iPhone 14'] },
    },
  ],
});
