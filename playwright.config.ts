import { defineConfig } from '@playwright/test';

// Extensions need a persistent context each, so tests run one at a time.
export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  timeout: 60_000,
  reporter: [['list']],
  webServer: {
    command: 'node e2e/serve.mjs',
    url: 'http://localhost:5174',
    reuseExistingServer: true,
  },
});
