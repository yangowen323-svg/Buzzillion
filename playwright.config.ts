import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://127.0.0.1:3127';
const executablePath = process.env.BUZZILLION_CHROMIUM_PATH;

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  timeout: 45_000,
  fullyParallel: true,
  workers: 3,
  reporter: 'list',
  use: { baseURL, trace: 'retain-on-failure', launchOptions: executablePath ? { executablePath } : undefined },
  webServer: [{ command: 'npm run start -- --hostname 127.0.0.1 --port 3127', url: baseURL, timeout: 25_000, env: { BUZZILLION_APP_ORIGIN: baseURL, SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: '', SUPABASE_SERVICE_ROLE_KEY: '' } },
    { command: 'node --import tsx tests/support/multiplayer-supabase.mts', url: 'http://127.0.0.1:3129/multiplayer', timeout: 35_000, stderr: 'pipe' },
    { command: 'node --import tsx tests/support/multiplayer-supabase.mts', url: 'http://127.0.0.1:3131/matchmaking', timeout: 35_000, stderr: 'pipe',
      env: { BUZZ_FIXTURE_SUPABASE_PORT:'3130', BUZZ_FIXTURE_NEXT_PORT:'3131' } },
  ],
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
});
