import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    globals: true,
    include: ['tests/{unit,integration,component}/**/*.test.{ts,tsx}'],
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/background/**', 'src/shared/**', 'src/popup/**', 'src/ui/**'],
      reporter: ['text', 'html'],
      // Spec target: 90% lines on background/ and shared/; UI is measured, not gated.
      thresholds: {
        'src/background/**': { lines: 90 },
        'src/shared/**': { lines: 90 },
      },
    },
  },
});
