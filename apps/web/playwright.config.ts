import { defineConfig } from '@playwright/test';

const python = process.env.DISPATCH_PYTHON || 'python';
const database = process.env.E2E_DATABASE_URL || `sqlite:///e2e-${Date.now()}.db`;
const apiUrl = 'http://127.0.0.1:8011';
const webUrl = 'http://127.0.0.1:5179';

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  use: {
    baseURL: webUrl,
    trace: 'retain-on-failure',
    launchOptions: { args: ['--enable-unsafe-swiftshader'] },
  },
  webServer: [
    {
      command: `${python} -m alembic upgrade head && ${python} -m uvicorn dispatch.main:app --port 8011 --no-access-log`,
      cwd: '../api',
      url: apiUrl + '/health',
      env: { DISPATCH_DEMO: '1', DATABASE_URL: database, WEB_ORIGINS: webUrl },
      timeout: 30000,
    },
    {
      command: 'npm exec -- vite build --outDir dist-e2e && npm exec -- vite preview --outDir dist-e2e --host 127.0.0.1 --port 5179 --strictPort',
      url: webUrl,
      env: { VITE_DEMO: '1', VITE_API_URL: apiUrl },
      timeout: 30000,
    },
  ],
});
