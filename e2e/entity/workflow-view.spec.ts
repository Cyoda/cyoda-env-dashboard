import type { Page } from '@playwright/test';
import { entityOf } from '../fixtures/addresses';
import { test, expect, workflow, type Cyoda, type ModelRef } from '../fixtures/testModel';
import { axeFindings, entityUrl, openEntity, tabTo, tree, useTheme, versions } from './entity';

/** The Workflow view of an entity: its state machine audit next to the diagram, against a real cyoda-go. */

const never = { type: 'simple', jsonPath: '$.name', operatorType: 'EQUALS', value: 'nobody has this name' };
const run = workflow('run', {
  NEW: { transitions: [{ name: 'validate', next: 'VALIDATED', manual: false }] },
  VALIDATED: {
    transitions: [
      { name: 'auto_approve', next: 'APPROVED', manual: false, criterion: never },
      { name: 'approve', next: 'APPROVED', manual: true },
    ],
  },
  APPROVED: { transitions: [{ name: 'ship', next: 'SHIPPED', manual: true }] },
  SHIPPED: { transitions: [{ name: 'notify', next: 'IN_TRANSIT', manual: false }] },
  IN_TRANSIT: { transitions: [{ name: 'later', next: 'LOST', manual: false, schedule: { delayMs: 1500 }, criterion: never }] },
  LOST: {},
});
const DATA = { id: 1, name: 'a' };

test.use({ viewport: { width: 1440, height: 900 } });

/** An entity in VALIDATED, with one version. */
async function validated(cyoda: Cyoda, model: ModelRef): Promise<string> {
  await cyoda.importWorkflow(model, run);
  await cyoda.lockModel(model);
  return cyoda.createEntity(model, DATA);
}

/** The same in IN_TRANSIT, with three versions. */
async function shipped(cyoda: Cyoda, model: ModelRef): Promise<string> {
  const id = await validated(cyoda, model);
  await cyoda.fireTransition(id, 'approve', DATA);
  await cyoda.fireTransition(id, 'ship', DATA);
  return id;
}

const audit = (page: Page) => page.getByRole('region', { name: 'State machine audit' });
const step = (page: Page, name: string | RegExp) => audit(page).getByRole('button', { name });
const node = (page: Page, state: string) => page.getByTestId(`rf-state-${state}`);
/** The switch hides its radios: a person clicks the label. */
const choose = (page: Page, name: string) => page.locator('label').filter({ has: page.getByRole('radio', { name, exact: true }) }).click();

/** Opens the view, and waits for the steps and the diagram. */
async function openWorkflow(page: Page, id: string, more = ''): Promise<void> {
  await page.goto(entityUrl(id, `show=workflow${more}`));
  await expect(audit(page).getByRole('listitem').first()).toBeVisible();
  await expect(node(page, 'NEW')).toBeVisible();
}

test('shows the path of a version, and what did not run', async ({ page, cyoda, model }) => {
  const id = await validated(cyoda, model);
  await openEntity(page, id);
  await choose(page, 'Workflow');
  await expect(page).toHaveURL(`${entityOf(model, id)}?show=workflow`);
  await expect(audit(page).getByRole('heading', { name: 'Version 1' })).toBeVisible();
  await expect(step(page, /^validate: NEW → VALIDATED/)).toBeVisible();
  await expect(step(page, /^auto_approve did not run/)).toBeVisible();
  await expect(node(page, 'NEW')).toContainText('start');
  await expect(node(page, 'VALIDATED')).toHaveAccessibleName(/Where this version left the entity/);
});

test('numbers the states of a run, and marks the state at a chosen step', async ({ page, cyoda, model }) => {
  const id = await shipped(cyoda, model);
  await openWorkflow(page, id);
  await expect(step(page, /^ship: APPROVED → SHIPPED/)).toBeVisible();
  await expect(step(page, /^notify: SHIPPED → IN_TRANSIT/)).toBeVisible();
  await expect(node(page, 'APPROVED')).toContainText('start');
  await expect(node(page, 'SHIPPED')).toContainText('1');
  await expect(node(page, 'IN_TRANSIT')).toContainText('2');
  await expect(node(page, 'IN_TRANSIT')).toHaveAccessibleName(/Where this version left the entity/);

  await step(page, /^ship: APPROVED → SHIPPED/).click();
  await expect(node(page, 'SHIPPED')).toHaveAccessibleName(/The state at the chosen step/);
  await expect(node(page, 'IN_TRANSIT')).not.toHaveAccessibleName(/Where this version left the entity/);
  await expect(audit(page).getByText('"newState": "SHIPPED"')).toBeVisible();
});

test('leads to the events that made no new version', async ({ page, cyoda, model }) => {
  const id = await shipped(cyoda, model);
  // The scheduled transition is tried, and its criterion refuses it.
  await expect
    .poll(async () => new Set((await cyoda.auditEvents(id)).map((e) => e.transactionId)).size, { timeout: 20_000 })
    .toBeGreaterThan(3);
  await openWorkflow(page, id);
  await audit(page).getByRole('button', { name: /later events? without a new version$/ }).click();
  const heading = audit(page).getByRole('heading', { name: 'No new version' });
  await expect(heading).toBeInViewport();
  await expect(heading).toBeFocused();
});

test('the old address of the workflow leads here; the diagram marks the state and offers nothing to edit', async ({ page, cyoda, model }) => {
  const id = await shipped(cyoda, model);
  await page.goto(`/instances/${id}/workflow`);
  await expect(page).toHaveURL(`${entityOf(model, id)}?show=workflow`);
  await expect(node(page, 'IN_TRANSIT')).toHaveAccessibleName(/Where this version left the entity/);
  await expect(node(page, 'NEW')).not.toHaveAccessibleName(/Where this version left the entity/);
  const diagram = page.getByTestId('workflow-diagram');
  await node(page, 'IN_TRANSIT').click();
  // The details open, with the state's name in a field that cannot be typed in.
  await expect(diagram.getByRole('textbox').first()).toHaveValue('IN_TRANSIT');
  await expect(diagram.locator('input:enabled, textarea:enabled, select:enabled')).toHaveCount(0);
  // Whole words, as the names of states and transitions are button names too.
  const change = /\b(add|save|undo|redo|delete|remove|move|edit)\b/i;
  await expect(diagram.getByRole('button', { name: change })).toHaveCount(0);
  await page.keyboard.press('Delete');
  await expect(node(page, 'IN_TRANSIT')).toBeVisible();
  // A transition has more to edit than a state.
  await diagram.getByRole('button', { name: /^Transition ship/ }).focus();
  await page.keyboard.press('Enter');
  await expect(diagram.getByRole('textbox').first()).toHaveValue('ship');
  await expect(diagram.locator('input:enabled, textarea:enabled, select:enabled')).toHaveCount(0);
  await expect(diagram.getByRole('button', { name: change })).toHaveCount(0);
  await diagram.getByRole('button', { name: /help|guide/i }).first().click();
  await expect(page.getByRole('dialog')).toContainText('Auto-arrange layout');
  await expect(page.getByRole('dialog')).not.toContainText(/add a new state|undo|redo|save|delete/i);
});

test('works by keyboard alone', async ({ page, cyoda, model }) => {
  const id = await shipped(cyoda, model);
  await openEntity(page, id);
  await tabTo(page, page.getByRole('radio', { name: 'Data', exact: true }));
  await page.keyboard.press('ArrowRight');
  await expect(tree(page)).toBeHidden();

  await expect(step(page, /^ship: APPROVED → SHIPPED/)).toBeVisible();
  await tabTo(page, step(page, /^ship: APPROVED → SHIPPED/));
  await page.keyboard.press('Enter');
  await expect(step(page, /^ship: APPROVED → SHIPPED/)).toHaveAttribute('aria-expanded', 'true');

  await tabTo(page, page.getByRole('radio', { name: 'This version', exact: true }), true);
  await page.keyboard.press('ArrowRight');
  await tabTo(page, step(page, 'Version 2'));
  await page.keyboard.press('Enter');
  await expect(versions(page).getByRole('option', { selected: true })).toHaveAccessibleName(/^(Version )?2\b/);
  await expect(node(page, 'APPROVED')).toHaveAccessibleName(/Where this version left the entity/);
});

for (const mode of ['light', 'dark'] as const) {
  test(`has nothing for axe to find in the ${mode} theme`, async ({ page, cyoda, model }) => {
    const id = await shipped(cyoda, model);
    await openWorkflow(page, id);
    await useTheme(page, mode);
    await step(page, /^ship: APPROVED → SHIPPED/).click();
    expect(await axeFindings(page)).toEqual([]);
    await choose(page, 'All versions');
    await expect(step(page, 'Version 2')).toBeVisible();
    expect(await axeFindings(page)).toEqual([]);
  });
}

test('fits the window, and a narrow one has no sideways scroll', async ({ page, cyoda, model }) => {
  const id = await shipped(cyoda, model);
  await openWorkflow(page, id);
  await choose(page, 'All versions');
  await expect(step(page, 'Version 2')).toBeVisible();
  await expect(audit(page)).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('workflow-diagram')).toBeInViewport({ ratio: 1 });
  // The page may scroll in the window or in an element of the app's frame.
  const scrolls = () =>
    audit(page).evaluate((el) => {
      const found: string[] = [];
      for (let up = el.parentElement; up; up = up.parentElement) {
        const overflow = getComputedStyle(up).overflowY;
        const root = up === document.documentElement;
        if ((root || overflow === 'auto' || overflow === 'scroll') && up.scrollHeight > up.clientHeight) found.push(up.className || up.tagName);
      }
      return found;
    });
  expect(await scrolls()).toEqual([]);

  // Without the audit the diagram has the whole width, and no less height; the workflow is in view.
  const diagram = page.getByTestId('workflow-diagram');
  const before = (await diagram.boundingBox())!;
  await page.getByRole('button', { name: 'Hide audit' }).click();
  await expect(audit(page)).toHaveCount(0);
  const after = (await diagram.boundingBox())!;
  expect(after.width).toBeGreaterThanOrEqual(before.width + 400);
  expect(after.height).toBeGreaterThanOrEqual(before.height);
  // The workflow is fitted into the new room: as far from the left as from the right.
  const offCentre = async () => {
    const [room, first, last] = await Promise.all([diagram, node(page, 'NEW'), node(page, 'LOST')].map(async (el) => (await el.boundingBox())!));
    return Math.abs(first.x - room.x - (room.x + room.width - last.x - last.width));
  };
  await expect.poll(offCentre).toBeLessThan(40);
  expect(await axeFindings(page)).toEqual([]);
  await page.getByRole('button', { name: 'Show audit' }).click();
  await expect(step(page, 'Version 2')).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(audit(page)).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
