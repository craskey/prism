import { defineConfig } from 'vitest/config';

// Unit tests for pure logic; browser behaviour is covered by the Playwright suite in e2e/.
export default defineConfig({
  test: { include: ['src/**/*.test.ts'] },
});
