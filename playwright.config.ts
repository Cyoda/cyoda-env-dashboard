import { defineConfig, devices } from '@playwright/test';

/**
 * Browser tests of the dashboard as it is shipped, with a real sign-in provider
 * and a real cyoda-go. They need the demo:
 *
 *   DASHBOARD_ACCESS_RECHECK=5s scripts/dashboard.sh up demo [--provider zitadel|keycloak]
 */
export default defineConfig({
  forbidOnly: !!process.env.CI,
  // One at a time: a test takes away the role that the others sign in with.
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:5180',
    actionTimeout: 10_000,
    // A trace would hold the passwords and the session cookies.
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'dashboard', testDir: './e2e/dashboard' },
    { name: 'cloud-instances', testDir: './e2e/cloud-instances' },
    { name: 'cloud-workflow-editor', testDir: './e2e/cloud-workflow-editor' },
  ],
});
