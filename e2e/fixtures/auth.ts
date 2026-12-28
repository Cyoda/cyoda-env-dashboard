import type { BrowserContextOptions } from '@playwright/test';
import { readFixture, testProvider } from '../dashboard/providers';
import { test as base } from './csp';

type StorageState = Exclude<BrowserContextOptions['storageState'], string | undefined>;

/** Every test starts signed in as ada, who signs in once for all of them. */
export const test = base.extend<object, { signedIn: StorageState }>({
  signedIn: [
    async ({ browser }, use) => {
      const fixture = readFixture();
      const context = await browser.newContext({ baseURL: 'http://localhost:5180' });
      const page = await context.newPage();
      await page.goto('/');
      await page.getByRole('button', { name: /^Login with / }).click();
      await testProvider(fixture).signIn(page, 'ada', fixture.users.ada.password);
      await page.getByRole('heading', { name: 'Models' }).waitFor();
      // Kept in memory: it holds a session.
      const state = await context.storageState();
      await context.close();
      await use(state);
    },
    { scope: 'worker' },
  ],
  storageState: ({ signedIn }, use) => use(signedIn),
});

export { expect } from '@playwright/test';
