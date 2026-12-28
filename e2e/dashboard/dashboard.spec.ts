import type { BrowserContext, Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { personMenu } from '../entity/entity';
import { test, expect } from '../fixtures/csp';
import { BrowserWatch } from './browserWatch';
import { readFixture, testProvider } from './providers';

const DASHBOARD = 'http://localhost:5180';
const SESSION_COOKIE = 'dashboard_session';
const RECHECK_SECONDS = 5;

const fixture = readFixture();
const provider = testProvider(fixture);
const { ada, bob } = fixture.users;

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
    const list = `/models/${fixture.model.name}/${fixture.model.version}/entities`;

    await test.step('signing in leads back to the address that was opened', async () => {
      await page.goto(list);
      await expect(page).toHaveURL(`/login?returnTo=${encodeURIComponent(list)}`);
      await signIn(page, 'ada');
      await expect(page).toHaveURL(list);
      expect((await session(page)).person?.id).toBe(ada.id);
      await expect(page.getByRole('banner')).toContainText('demo');
    });

    await test.step('the Workflows screen lists the workflow of the model', async () => {
      await page.getByRole('link', { name: 'Workflows' }).click();
      await expect(page.getByRole('heading', { name: 'Workflows' })).toBeVisible();
      await expect(page.getByRole('row', { name: /demo-order/ })).toContainText('Active');
    });

    // The entity's page: Edit, then Review changes and Save.
    const fields = page.getByRole('tree', { name: 'Fields of the entity' });
    const value = fields.locator('[role="treeitem"][data-id="$.quantity"]').getByTestId('value');
    const edit = page.getByRole('button', { name: 'Edit', exact: true });
    const change = async (): Promise<string> => {
      const before = /\d+/.exec(await value.innerText())![0];
      const after = String(Number(before) + 1);
      await expect(edit).not.toHaveAttribute('aria-disabled');
      await edit.click();
      await page.getByRole('textbox', { name: 'Value of $.quantity' }).fill(after);
      return after;
    };
    const reviewChanges = () => page.getByRole('button', { name: 'Review changes' }).click();
    const saveAndSucceed = async (): Promise<void> => {
      await reviewChanges();
      const dialog = page.getByRole('dialog', { name: '1 change to save' });
      await expect(dialog.getByText('The data fits the model.')).toBeVisible();
      const answer = page.waitForResponse((r) => r.request().method() === 'PUT');
      await dialog.getByRole('button', { name: 'Save' }).click();
      expect((await answer).status()).toBe(200);
      await expect(page.getByRole('status').filter({ hasText: /Saved as version \d+\./ })).toBeVisible();
    };

    await test.step('a changed field is there after a reload', async () => {
      await page.goto(list);
      await expect(page.getByRole('heading', { name: 'Entities' })).toBeVisible();
      await page.getByRole('row', { name: new RegExp(fixture.entityId) }).getByRole('cell').nth(2).click();
      const changed = await change();
      await saveAndSucceed();
      await page.reload();
      await expect(value).toHaveText(changed);
    });

    await test.step("the history names ada's id for the change", async () => {
      // The version shown is the latest, the one just saved.
      const shown = page.getByRole('listbox', { name: 'Versions' }).getByRole('option', { selected: true });
      // After the person, the mark of the selected field may follow.
      await expect(shown).toHaveAccessibleName(new RegExp(`^Version \\d+, .*, ${ada.id}(, .*)?$`));
    });
    await watch.storage(page);

    await test.step('with the role, work goes on after a recheck', async () => {
      await waitUntilRecheckIsDue(page);
      const changed = await change();
      await saveAndSucceed();
      await page.reload();
      await expect(value).toHaveText(changed);
    });

    await test.step('without the role, the next action ends the session', async () => {
      await provider.setRole(ada.id, false);
      await waitUntilRecheckIsDue(page);
      await change();
      await reviewChanges();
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

test('a script injected into a page cannot run, nor send anything elsewhere', async ({ page, cspViolations }) => {
  await page.goto('/login');
  await expect(page.getByRole('button', { name: /^Login with / })).toBeVisible();
  const ran = await page.evaluate(async () => {
    const inline = document.createElement('script');
    inline.textContent = 'window.injected = true';
    document.head.append(inline);
    const image = new Image();
    image.src = 'https://elsewhere.invalid/image';
    const sent = await fetch('https://elsewhere.invalid/data', { mode: 'no-cors' }).then(() => true, () => false);
    return { inline: 'injected' in window, sent };
  });
  expect(ran).toEqual({ inline: false, sent: false });
  // The address does not exist, so only the policy's own reports show that it was the policy.
  await expect.poll(() => [...cspViolations].sort()).toEqual([
    'connect-src blocked https://elsewhere.invalid/data on /login',
    'img-src blocked https://elsewhere.invalid/image on /login',
    'script-src-elem blocked inline on /login',
  ]);
  cspViolations.length = 0;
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
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible();
  expect((await session(page)).person?.id).toBe(ada.id);
});

test('logging out ends the session', async ({ page, context, playwright }) => {
  await page.goto('/');
  await signIn(page, 'ada');
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible();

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
  await (await personMenu(page)).getByRole('menuitem', { name: 'Log out' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Log out', exact: true }).click();
  await endSession;
  await expect(page).toHaveURL('/login');
  await expect(page.getByRole('button', { name: /^Login with / })).toBeVisible();

  expect((await copy.get('/api/model/')).status()).toBe(401);
  expect(await sessionCookie(context)).toBeUndefined();
  await copy.dispose();

  // Still signed in at the provider, the person would come back without being asked for the password.
  await signIn(page, 'ada');
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible();
});
