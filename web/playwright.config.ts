import { defineConfig, devices } from '@playwright/test';

const port = 4310;
export const SIMULATOR_PORT = 4311;
const server = {
  command: 'tsx e2e/server.ts',
  reuseExistingServer: !process.env['CI'],
};

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? [['list'], ['github']] : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    locale: 'es-ES',
    timezoneId: 'Europe/Madrid',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'mobile', use: { ...devices['iPhone 14'], browserName: 'chromium' } },
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
  ],
  webServer: [
    { ...server, port, env: { PORT: String(port) } },
    {
      ...server,
      port: SIMULATOR_PORT,
      env: { PORT: String(SIMULATOR_PORT), PROVIDERS: 'simulator' },
    },
  ],
});
