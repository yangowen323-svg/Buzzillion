import { defineConfig, devices } from '@playwright/test';

const localOrigin = 'http://127.0.0.1:3139';
const hosted = process.env.BUZZILLION_STATIC_URL;

export default defineConfig({
  testDir: '.',
  testMatch: 'browser.spec.ts',
  timeout: 30_000,
  use: {
    baseURL: hosted || localOrigin + '/standalone/',
    launchOptions: process.env.BUZZILLION_CHROMIUM_PATH ? { executablePath: process.env.BUZZILLION_CHROMIUM_PATH } : {},
  },
  webServer: hosted ? undefined : {
    command: 'python3 -m http.server 3139 --bind 127.0.0.1 --directory dist',
    cwd: '..',
    url: localOrigin + '/standalone/',
  },
  projects: [
    { name: 'desktop', use: devices['Desktop Chrome'] },
    { name: 'mobile', use: devices['Pixel 7'] },
  ],
});
