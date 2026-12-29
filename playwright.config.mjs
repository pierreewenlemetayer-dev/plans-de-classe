import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/ui',
  fullyParallel: false,
  workers: 1,
  timeout: 45000,
  use: {
    baseURL: 'http://127.0.0.1:1420',
    viewport: {width: 1000,height: 800},
    launchOptions: process.env.PDC_BROWSER_PATH ? {executablePath:process.env.PDC_BROWSER_PATH,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']} : {},
  },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1',
    url: 'http://127.0.0.1:1420',
    reuseExistingServer: false,
    timeout: 30000,
  },
});
