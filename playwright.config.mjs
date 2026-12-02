import { defineConfig, devices } from '@playwright/test';

const port = process.env.TILE_TEST_PORT ?? '4173';
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './test',
  testMatch: '**/*.test.mjs',
  // Linux boot moves ~19 MB and compiles a 12.7 MB kernel; keep the proven
  // generous budget so slow delivery never masks a real failure.
  timeout: 240_000,
  expect: { timeout: 120_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    serviceWorkers: 'block',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node scripts/serve-tile.mjs',
    url: baseURL,
    reuseExistingServer: false,
    timeout: 30_000,
    env: { PORT: port },
  },
});
