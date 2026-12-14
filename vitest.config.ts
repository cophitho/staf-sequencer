import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'scripts/**/*.test.ts'],
    environment: 'node',
    passWithNoTests: true,
    globalSetup: ['scripts/vitest-global-setup.mjs'],
  },
});
