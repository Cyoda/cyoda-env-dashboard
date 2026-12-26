import type { Page } from '@playwright/test';
import { test, expect, workflow, type Cyoda, type ModelRef } from '../fixtures/testModel';

const flow = workflow('flow', {
  open: {
    transitions: [
      { name: 'settle', next: 'paid', manual: false, criterion: { type: 'simple', jsonPath: '$.name', operatorType: 'EQUALS', value: 'paid' } },
      { name: 'cancel', next: 'cancelled', manual: true },
    ],
  },
  paid: { transitions: [{ name: 'refund', next: 'cancelled', manual: true }] },
  cancelled: {},
});

/** Three entities in open, two in paid, none in cancelled. */
async function fill(cyoda: Cyoda, model: ModelRef): Promise<string[]> {
  await cyoda.importWorkflow(model, flow);
  await cyoda.lockModel(model);
  const names = ['a', 'b', 'c', 'paid', 'paid'];
  const ids = [];
  for (const [id, name] of names.entries()) ids.push(await cyoda.createEntity(model, { id, name }));
  expect(await cyoda.countByState(model)).toEqual({ open: 3, paid: 2 });
  return ids;
}

const node = (page: Page, state: string) => page.getByTestId(`rf-state-${state}`);

test('the diagram counts the entities in each state and leads to those of a chosen one, by mouse and by keyboard', async ({ page, cyoda, model }) => {
  const ids = await fill(cyoda, model);
  const address = `/workflow/${model.entityName}/${model.modelVersion}/flow`;
  await page.goto(address);
  await expect(node(page, 'open')).toHaveAccessibleName(/3 entities/);
  await expect(node(page, 'paid')).toHaveAccessibleName(/2 entities/);
  await expect(node(page, 'cancelled')).toHaveAccessibleName(/0 entities/);

  await node(page, 'paid').click();
  const line = page.getByRole('main').getByRole('status').first();
  await expect(line).toContainText('2 entities');
  await line.getByRole('link', { name: 'Show the entities in paid' }).click();
  await expect(page).toHaveURL(`/instances?entityName=${model.entityName}&modelVersion=${model.modelVersion}`);
  await expect(page.getByText('state = paid')).toBeVisible();
  for (const id of ids.slice(3)) await expect(page.getByRole('row', { name: new RegExp(id) })).toBeVisible();
  await expect(page.getByRole('row', { name: new RegExp(ids[0]) })).toHaveCount(0);

  await page.goto(address);
  await page.locator('.react-flow__node', { has: node(page, 'open') }).focus();
  await page.keyboard.press('Enter');
  await expect(line.getByRole('link', { name: 'Show the entities in open' })).toBeVisible();
});

test('the diagram of an entity marks its state, and offers nothing to edit', async ({ page, cyoda, model }) => {
  const ids = await fill(cyoda, model);
  await page.goto(`/instances/${ids[3]}/workflow`);
  await expect(node(page, 'paid')).toHaveAccessibleName(/The entity is in this state now/);
  await expect(node(page, 'open')).not.toHaveAccessibleName(/The entity is in this state now/);
  const diagram = page.getByTestId('workflow-diagram');
  await node(page, 'paid').click();
  // The details open, with the state's name in a field that cannot be typed in.
  await expect(diagram.getByRole('textbox').first()).toHaveValue('paid');
  await expect(diagram.locator('input:enabled, textarea:enabled, select:enabled')).toHaveCount(0);
  // Whole words, as the names of states and transitions are button names too.
  const change = /\b(add|save|undo|redo|delete|remove|move|edit)\b/i;
  await expect(diagram.getByRole('button', { name: change })).toHaveCount(0);
  await page.keyboard.press('Delete');
  await expect(node(page, 'paid')).toBeVisible();
  // A transition has more to edit than a state.
  await diagram.getByRole('button', { name: /^Transition settle/ }).focus();
  await page.keyboard.press('Enter');
  await expect(diagram.getByRole('textbox').first()).toHaveValue('settle');
  await expect(diagram.locator('input:enabled, textarea:enabled, select:enabled')).toHaveCount(0);
  await expect(diagram.getByRole('button', { name: change })).toHaveCount(0);
  await diagram.getByRole('button', { name: /help|guide/i }).first().click();
  await expect(page.getByRole('dialog')).toContainText('Auto-arrange layout');
  await expect(page.getByRole('dialog')).not.toContainText(/add a new state|undo|redo|save|delete/i);
});

test('a moved state stays where it was put', async ({ page, cyoda, model }) => {
  await cyoda.importWorkflow(model, flow);
  await page.goto(`/workflow/${model.entityName}/${model.modelVersion}/flow`);
  const place = () => page.locator('.react-flow__node', { has: node(page, 'paid') }).evaluate((el) => (el as HTMLElement).style.transform);
  await expect(node(page, 'paid')).toBeVisible();
  const before = await place();
  const box = (await node(page, 'paid').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2 + 40, { steps: 8 });
  await page.mouse.up();
  await expect.poll(place).not.toBe(before);
  const moved = await place();
  await page.reload();
  await expect(node(page, 'paid')).toBeVisible();
  await expect.poll(place).toBe(moved);
});

test('the diagram, its details and its help follow the theme, and keep the chosen state when it changes', async ({ page, cyoda, model }) => {
  await cyoda.importWorkflow(model, flow);
  await page.goto(`/workflow/${model.entityName}/${model.modelVersion}/flow`);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const diagram = page.getByTestId('workflow-diagram');
  const name = diagram.getByRole('textbox').first();
  await node(page, 'open').click();
  // Light on dark, and below dark on light. The editor mutes the text of a locked field, so the exact shade is its own.
  await expect(name).toHaveCSS('color', /^rgb\((1[5-9]\d|2\d\d), (1[5-9]\d|2\d\d), (1[5-9]\d|2\d\d)\)$/);
  await expect(name).toHaveCSS('background-color', 'rgb(30, 42, 58)');
  await diagram.getByRole('button', { name: /help|guide/i }).first().click();
  const help = page.getByRole('dialog');
  // Opaque and dark: App.scss makes some inline backgrounds transparent.
  await expect(help).toHaveCSS('background-color', /^rgb\((\d\d?), (\d\d?), (\d\d?)\)$/);
  await expect(help.getByRole('heading').first()).toHaveCSS('color', 'rgb(249, 250, 251)');
  await page.keyboard.press('Escape');
  await expect(help).toHaveCount(0);

  await page.getByRole('switch').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(name).toHaveValue('open');
  await expect(name).toHaveCSS('color', /^rgb\((\d\d?|1[0-3]\d), (\d\d?|1[0-3]\d), (\d\d?|1[0-3]\d)\)$/);
  await expect(name).toHaveCSS('background-color', 'rgb(248, 250, 252)');
});
