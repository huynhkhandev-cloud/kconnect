import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:39448';
const api = 'http://127.0.0.1:39447/api/v1';

export default defineConfig({
  testMatch: 'saas.e2e.mjs',
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL,
    browserName: 'chromium',
    channel: process.env.PW_CHROMIUM_CHANNEL,
    actionTimeout: 15_000,
  },
  webServer: {
    cwd: fileURLToPath(new URL('../../', import.meta.url)),
    command: 'npm run start -w apps/dashboard -- --hostname 127.0.0.1 --port 39448',
    url: baseURL + '/login',
    env: { API_INTERNAL_URL: api, NEXT_PUBLIC_API_URL: api },
    reuseExistingServer: false,
  },
});
