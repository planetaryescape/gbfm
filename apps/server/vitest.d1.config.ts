import { availableParallelism } from 'node:os'

import { defineConfig } from 'vitest/config'

const localWorkers = Math.min(8, Math.max(2, Math.floor(availableParallelism() / 2)))

export default defineConfig({
  test: {
    environment: 'node',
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
