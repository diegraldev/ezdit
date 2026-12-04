import { defineConfig, devices } from '@playwright/test';

const previewCommand = 'pnpm preview --port 4173 --strictPort';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], launchOptions: { args: ['--enable-unsafe-webgpu'] } },
    },
  ],
  webServer: {
    // CI builds in an earlier job and sets E2E_SKIP_BUILD=1; locally we build first so
    // the PWA service worker and preview headers are exercised, not the dev server.
    command: process.env.E2E_SKIP_BUILD ? previewCommand : `pnpm build && ${previewCommand}`,
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
