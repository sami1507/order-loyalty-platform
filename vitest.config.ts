import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': resolve(import.meta.dirname, 'src') } },
  test: {
    include: ['tests/**/*.test.ts'],
    // All suites share one test database.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 40_000,
    env: { NODE_ENV: 'test', DEMO_MODE: 'true', APP_ENV: 'live' },
  },
});
