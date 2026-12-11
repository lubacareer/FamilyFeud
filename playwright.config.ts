import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 1440, height: 900 },
  },
  webServer: {
    command: 'npm start',
    env: { PORT: '4173', HOST: '127.0.0.1' },
    url: 'http://127.0.0.1:4173/health',
    reuseExistingServer: false,
  },
})
