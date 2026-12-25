import { defineConfig, devices } from '@playwright/test';

const port = 4310;
const simulatorPort = 4311;
const safari = process.env['SAFARI'] === 'true';
const originOf = (port: number) => `${safari ? 'https' : 'http'}://localhost:${port}`;
export const SIMULATOR_ORIGIN = originOf(simulatorPort);
const server = {
  command: 'tsx e2e/server.ts',
  reuseExistingServer: !process.env['CI'],
  ignoreHTTPSErrors: safari,
};

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? [['list'], ['github']] : 'list',
  use: {
    baseURL: originOf(port),
    ignoreHTTPSErrors: safari,
    locale: 'es-ES',
    timezoneId: 'Europe/Madrid',
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  // The virtual passkeys are only in Chromium, and WebKit drops secure cookies without HTTPS.
  projects: safari
    ? [{ name: 'safari', use: devices['iPhone 14'], testIgnore: 'passkeys.spec.ts' }]
    : [
        { name: 'mobile', use: { ...devices['iPhone 14'], browserName: 'chromium' } },
        { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
      ],
  webServer: [
    { ...server, url: `${originOf(port)}/health`, env: { ORIGIN: originOf(port) } },
    {
      ...server,
      url: `${SIMULATOR_ORIGIN}/health`,
      env: { ORIGIN: SIMULATOR_ORIGIN, PROVIDERS: 'simulator' },
    },
  ],
});
