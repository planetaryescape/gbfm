import { availableParallelism } from 'node:os'

import { defineConfig } from 'vitest/config'

const localWorkers = Math.min(4, Math.max(2, Math.floor(availableParallelism() / 4)))

export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: 15_000,
    maxWorkers: process.env.CI ? 2 : localWorkers,
    maxConcurrency: process.env.CI ? 2 : 4,
    globalSetup: ['./src/test/d1-global-setup.ts'],
    include: ['src/**/*.d1.test.ts'],
  },
  resolve: {
    alias: {
      '@': './src',
    },
  },
})
