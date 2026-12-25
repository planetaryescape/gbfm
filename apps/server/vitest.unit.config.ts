/// <reference types="vitest" />
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    maxWorkers: process.env.CI ? 4 : 6,
    globalSetup: ['./src/test/d1-global-setup.ts'],
    include: ['src/**/*.test.ts'],
    exclude: ['src/**/*.d1.test.ts', 'src/**/*.integration.test.ts'],
  },
  resolve: {
    alias: {
      '@': './src',
    },
  },
})
