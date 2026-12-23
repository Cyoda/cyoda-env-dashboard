import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { BrowserWatch } from './browserWatch';
import { readFixture, testProvider } from './providers';

const DASHBOARD = 'http://localhost:5180';
const SESSION_COOKIE = 'dashboard_session';
const RECHECK_SECONDS = 5;

const fixture = readFixture();
const provider = testProvider(fixture);
const { ada, bob } = fixture.users;
const order = `${fixture.model.name}.${fixture.model.version}`;

async function signIn(page: Page, user: 'ada' | 'bob'): Promise<void> {
  await page.getByRole('button', { name: /^Login with / }).click();
  await provider.signIn(page, user, fixture.users[user].password);
}

async function session(page: Page): Promise<{ environmentName: string; person?: { id: string } }> {
  return (await page.request.get('/auth/session')).json();
}

const sessionCookie = async (context: BrowserContext) =>
  (await context.cookies(DASHBOARD)).find((cookie) => cookie.name === SESSION_COOKIE);

/** The template prints nothing but "yes": the rest of a container's settings is nobody's business here. */
function requireShortRecheck(): void {
  const wanted = `DASHBOARD_ACCESS_RECHECK=${RECHECK_SECONDS}s`;
  const answer = execFileSync(
    'docker',
    [
      'inspect',
      '--format',
      `{{range .Config.Env}}{{if eq . "${wanted}"}}yes{{end}}{{end}}`,
      'dashboard-demo-cyoda-env-dashboard-1',
    ],
    { encoding: 'utf8' },
  );
  if (answer.trim() !== 'yes') {
    throw new Error(
      `This test needs a dashboard that asks for the role every ${RECHECK_SECONDS} seconds. Start it like this:\n` +
        `  ${wanted} scripts/dashboard.sh up demo --provider ${fixture.provider}`,
    );
  }
}

/** The dashboard asks the provider again on the first request after the interval, so this makes none. */
async function waitUntilRecheckIsDue(page: Page): Promise<void> {
  await page.waitForTimeout(RECHECK_SECONDS * 1000 + 500);
}

// The second test looks at what the browser saw during the first.
test.describe.serial('a person with the role', () => {
  let watch: BrowserWatch | undefined;

  // Also after a failure, or nobody could use the demo any more.
  test.afterEach(() => provider.setRole(ada.id, true));

  test('a person with the role works with entities until the role is taken away', async ({ page, context }) => {
    requireShortRecheck();
    test.setTimeout(60_000); // it waits for two rechecks
    watch = await BrowserWatch.start(page, DASHBOARD, fixture.providerUrl);
    const list = `/instances?entityName=${fixture.model.name}&modelVersion=${fixture.model.version}`;

    await test.step('signing in leads back to the address that was opened', async () => {
      await page.goto(list);
      await expect(page).toHaveURL(`/login?returnTo=${encodeURIComponent(list)}`);
      await signIn(page, 'ada');
      await expect(page).toHaveURL(list);
      expect((await session(page)).person?.id).toBe(ada.id);
      await expect(page.getByRole('banner')).toContainText('demo');
    });

    await test.step('the Workflows screen lists the workflow of the model', async () => {
      await page.getByRole('menuitem', { name: 'Workflow' }).click();
      await expect(page.getByRole('heading', { name: 'Workflows' })).toBeVisible();
      await page.getByRole('combobox').fill(fixture.model.name);
      await page.getByTitle(order, { exact: true }).click();
      await expect(page.getByRole('row', { name: /demo-order/ })).toContainText('Active');
    });

    const quantity = page.locator('.monaco-editor .view-line').filter({ hasText: '"quantity"' });
    // The entity screen opens on the Data tab; the editor and loopback are on Details.
    const openDetails = () => page.getByRole('tab', { name: 'Details' }).click();
    const save = async () => {
      await page.getByRole('button', { name: 'loopback' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Fire' }).click();
    };
    const change = async (): Promise<string> => {
      const before = /\d+/.exec(await quantity.innerText())![0];
      const after = String(Number(before) + 1);
      await quantity.getByText(before, { exact: true }).dblclick();
      await page.keyboard.type(after);
      await expect(quantity).toContainText(after);
      return after;
    };

    const saveAndSucceed = async (): Promise<string> => {
      const answer = page.waitForResponse((r) => r.request().method() === 'PUT');
      await save();
      const response = await answer;
      expect(response.status()).toBe(200);
      await expect(page.getByText('Loopback fired')).toBeVisible();
      return (await response.json()).transactionId;
    };

    let transaction = '';
    await test.step('a changed field is there after a reload', async () => {
      await page.goto(list);
      await expect(page.getByRole('heading', { name: 'Instances' })).toBeVisible();
      await page.getByRole('row', { name: new RegExp(fixture.entityId) }).getByRole('button', { name: 'Open' }).click();
      await openDetails();
      const changed = await change();
      transaction = await saveAndSucceed();
      await page.reload();
      await openDetails();
      await expect(quantity).toContainText(changed);
    });

    await test.step("the history names ada's id for the change", async () => {
      await page.getByRole('tab', { name: 'Audit' }).click();
      const row = page.getByRole('row').filter({ hasText: transaction });
      await expect(row.getByRole('cell', { name: ada.id, exact: true })).toBeVisible();
      await expect(row).toContainText('UPDATE');
    });
    await watch.storage(page);

    await test.step('with the role, work goes on after a recheck', async () => {
      await openDetails();
      await waitUntilRecheckIsDue(page);
      const changed = await change();
      await saveAndSucceed();
      await page.reload();
      await openDetails();
      await expect(quantity).toContainText(changed);
    });

    await test.step('without the role, the next action ends the session', async () => {
      await provider.setRole(ada.id, false);
      await waitUntilRecheckIsDue(page);
      await change();
      await save();
      await expect(page).toHaveURL(/\/login\?/, { timeout: 15_000 });
      await expect(page.getByText('Your session has ended')).toBeVisible();
      expect((await session(page)).person).toBeUndefined();
      expect(await sessionCookie(context)).toBeUndefined();
    });
    await watch.storage(page);

    await watch.settled();
    expect(watch.faults).toEqual([]);
  });

  test('the browser never holds a token and loads nothing from outside', () => {
    if (!watch) throw new Error('This test looks at what the first test of this file saw. Run both.');
    expect([...watch.tokens]).toEqual([]);
    expect([...watch.outside]).toEqual([]);
    // Nothing found means something only if everything was looked at.
    expect(watch.unread).toEqual([]);
    expect([...watch.read]).toEqual(
      expect.arrayContaining(['/auth/session', '/api/model/', `/api/entity/${fixture.entityId}`]),
    );
  });
});

test('a person without the role is refused', async ({ page, context }) => {
  await page.goto('/');
  await signIn(page, 'bob');
  await expect(page).toHaveURL('/login?reason=not-authorized');
  await expect(page.getByText("you don't have access to this dashboard")).toBeVisible();
  expect(await sessionCookie(context)).toBeUndefined();
  expect((await session(page)).person).toBeUndefined();
  expect((await page.request.get('/api/model/')).status()).toBe(401);
});

test('after a refusal somebody else can sign in', async ({ page }) => {
  await page.goto('/');
  await signIn(page, 'bob');
  await page.getByRole('button', { name: 'Sign in as someone else' }).click();
  await provider.signIn(page, 'ada', ada.password);
  await expect(page.getByRole('heading', { name: 'Workflows' })).toBeVisible();
  expect((await session(page)).person?.id).toBe(ada.id);
});

test('logging out ends the session', async ({ page, context, playwright }) => {
  await page.goto('/');
  await signIn(page, 'ada');
  await expect(page.getByRole('heading', { name: 'Workflows' })).toBeVisible();

  const cookie = await sessionCookie(context);
  expect(cookie?.httpOnly).toBe(true);
  const copy = await playwright.request.newContext({
    baseURL: DASHBOARD,
    extraHTTPHeaders: { Cookie: `${SESSION_COOKIE}=${cookie?.value}` },
  });
  expect((await copy.get('/api/model/')).status()).toBe(200);

  // The address that ends the provider's session has this parameter in OpenID Connect.
  const endSession = page.waitForRequest(
    (r) => r.url().startsWith(fixture.providerUrl) && new URL(r.url()).searchParams.has('post_logout_redirect_uri'),
  );
  await page.getByRole('menuitem', { name: 'Logout' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Logout', exact: true }).click();
  await endSession;
  await expect(page).toHaveURL('/login');
  await expect(page.getByRole('button', { name: /^Login with / })).toBeVisible();

  expect((await copy.get('/api/model/')).status()).toBe(401);
  expect(await sessionCookie(context)).toBeUndefined();
  await copy.dispose();

  // Still signed in at the provider, the person would come back without being asked for the password.
  await signIn(page, 'ada');
  await expect(page.getByRole('heading', { name: 'Workflows' })).toBeVisible();
});
