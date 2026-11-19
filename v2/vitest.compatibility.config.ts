import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

// Separate from the normal suite: opting in without a node is an error, never a skipped pass.
export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    globals: true,
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    include: ['tests/compatibility/**/*.test.ts'],
    testTimeout: 240_000,
    hookTimeout: 30_000,
  },
});
