import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { readFixture } from '../dashboard/providers';
import { test, expect, workflow, workflowText, type ModelRef } from '../fixtures/testModel';
import { ordersText } from './orders';

const listOf = (model: ModelRef) => `/workflows?entityName=${model.entityName}&modelVersion=${model.modelVersion}`;

/** Chooses a file in the import dialog of the model's list, and gives the dialog. */
async function importFile(page: Page, model: ModelRef, doc: object | string | Buffer) {
  await page.goto(listOf(model));
  await page.getByRole('button', { name: 'Import workflow' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import a workflow' });
  await dialog.getByLabel('Workflow file').setInputFiles({
    name: 'workflow.json',
    mimeType: 'application/json',
    buffer: Buffer.isBuffer(doc) ? doc : Buffer.from(typeof doc === 'string' ? doc : JSON.stringify(doc)),
  });
  return dialog;
}

/** Selects on the sample's field, so that a workflow after it is chosen too. */
const named = { type: 'simple', jsonPath: '$.name', operatorType: 'EQUALS', value: 'special' };

test('import a new workflow: it is checked, imported and in the list', async ({ page, cyoda, model }) => {
  await cyoda.importWorkflow(model, { ...workflow('existing', { draft: {} }), criterion: named });
  const dialog = await importFile(page, model, workflow('fresh', { open: { transitions: [] } }));

  await expect(dialog.getByText(`"fresh" is new in ${model.entityName}.1. It is added after the model's other workflows.`)).toBeVisible();
  await expect(dialog.getByText('Checked: no entity would be left in a state its workflow does not declare.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Import "fresh"' }).click();

  await expect(page.getByText(`Imported "fresh" into ${model.entityName}.1`)).toBeVisible();
  await expect(page.getByRole('row', { name: /^fresh / })).toBeVisible();
  const exported = await cyoda.exportWorkflows(model);
  expect(exported.indexOf('"name":"existing"')).toBeLessThan(exported.indexOf('"name":"fresh"'));
});

test('deactivating the only active workflow is refused, with the reason', async ({ page, cyoda, model }) => {
  await cyoda.importWorkflow(model, workflow('only', { draft: {} }));
  await cyoda.importWorkflow(model, { ...workflow('spare', { draft: {} }), active: false });
  const before = await cyoda.exportWorkflows(model);

  await page.goto(listOf(model));
  await page.getByRole('row', { name: /^only / }).getByRole('button', { name: 'Deactivate' }).click();
  const dialog = page.getByRole('dialog', { name: 'Deactivate workflow "only"' });
  await expect(dialog.getByText('This cannot be done')).toBeVisible();
  await expect(dialog.getByText(/No active workflow would be left in this model/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Deactivate "only"' })).toHaveCount(0);
  // The button with the word, not the dialog's own close icon.
  await dialog.locator('button', { hasText: 'Close' }).click();
  await expect(dialog).toBeHidden();
  expect(await cyoda.exportWorkflows(model)).toBe(before);
});

test('in a model whose only workflow is inactive, copying it is allowed: the default workflow stays in charge', async ({ page, cyoda, model }) => {
  const off = { ...workflow('off', { draft: {} }), active: false };
  await cyoda.importWorkflow(model, off);
  const before = await cyoda.exportWorkflows(model);

  await page.goto(listOf(model));
  await page.getByRole('row', { name: /^off / }).getByRole('button', { name: 'Duplicate' }).click();
  await page.getByLabel('new name').fill('off again');
  await page.getByRole('button', { name: 'OK' }).click();
  const dialog = page.getByRole('dialog', { name: 'Copy workflow "off"' });
  await expect(dialog.getByText('Checked: no entity would be left in a state its workflow does not declare.')).toBeVisible();
  await expect(dialog.getByText('This cannot be done')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Copy to "off again"' }).click();
  await expect(page.getByText('Copied "off" to "off again"')).toBeVisible();

  const copy = workflowText(before, 'off').replace('"name":"off"', '"name":"off again"');
  expect(await cyoda.exportWorkflows(model)).toBe(before.replace(/\]\}(\s*)$/, `,${copy}]}$1`));
});

// `order` puts an entity of this test in the state Open.
test('an import that drops the state of the demo\'s entities warns with their number, and goes ahead on the typed name', async ({ page, cyoda, order: _order }) => {
  const { name, version } = readFixture().model;
  const demo = { entityName: name, modelVersion: version };
  const original = await cyoda.exportWorkflows(demo);
  const open = (await cyoda.countByState(demo)).Open;
  expect(open).toBeGreaterThan(0);
  try {
    // demo-order without its state Open, its fields in the order cyoda-go exports them.
    const withoutOpen = {
      version: '1.5', name: 'demo-order', desc: 'Open dropped by a browser test', initialState: 'Shipped', active: true, states: { Shipped: {} },
    };
    const dialog = await importFile(page, demo, withoutOpen);

    await expect(dialog.getByText('States removed: "Open"')).toBeVisible();
    await expect(dialog.getByText('Entities would be stuck; some of them may be stuck already')).toBeVisible();
    const entities = open === 1 ? '1 entity' : `${open} entities`;
    await expect(dialog.getByText(`${entities} of workflow "demo-order" in state "Open"`)).toBeVisible();
    await expect(dialog.getByText(/keep the old states in the workflow and move the entities out of them first/)).toBeVisible();

    const go = dialog.getByRole('button', { name: 'Import "demo-order"' });
    await expect(go).toBeDisabled();
    await dialog.getByRole('textbox', { name: 'workflow name' }).fill('demo-orde');
    await expect(go).toBeDisabled();
    await dialog.getByRole('textbox', { name: 'workflow name' }).fill('demo-order');
    await go.click();

    await expect(page.getByText(`Imported "demo-order" into ${name}.${version}`)).toBeVisible();
    expect(workflowText(await cyoda.exportWorkflows(demo), 'demo-order')).toBe(JSON.stringify(withoutOpen));
    expect((await cyoda.countByState(demo)).Open).toBe(open);
  } finally {
    await cyoda.replaceWorkflows(demo, original);
  }
});

/** Two states that hand an entity to each other on a timer: a cycle cyoda-go lets in when asked. */
const poll = {
  version: '1.5',
  name: 'poll',
  initialState: 'waiting',
  active: false,
  states: {
    waiting: { transitions: [{ name: 'check', next: 'checking', manual: false, schedule: { delayMs: 3600000 } }] },
    checking: { transitions: [{ name: 'wait', next: 'waiting', manual: false, schedule: { delayMs: 3600000 } }] },
  },
};

test('copy and rename keep the order of the workflows, next to a polling one', async ({ page, cyoda, model }) => {
  await cyoda.importWorkflow(model, { ...workflow('first', { draft: {} }), criterion: named });
  await cyoda.importWorkflow(model, poll, { allowCycles: true });
  await cyoda.importWorkflow(model, workflow('last', { draft: {} }), { allowCycles: true });
  const before = await cyoda.exportWorkflows(model);
  const first = workflowText(before, 'first');
  await page.goto(listOf(model));

  await page.getByRole('row', { name: /^first / }).getByRole('button', { name: 'Duplicate' }).click();
  await page.getByLabel('new name').fill('copy of first');
  await page.getByRole('button', { name: 'OK' }).click();
  const copy = page.getByRole('dialog', { name: 'Copy workflow "first"' });
  await expect(copy.getByText(/^Checked:/)).toBeVisible();
  await copy.getByRole('button', { name: 'Copy to "copy of first"' }).click();
  await expect(page.getByText('Copied "first" to "copy of first"')).toBeVisible();
  // The copy comes last and inactive; the others stay as they were.
  const copied = first.replace('"name":"first"', '"name":"copy of first"').replace('"active":true', '"active":false');
  const afterCopy = await cyoda.exportWorkflows(model);
  expect(afterCopy).toBe(before.replace(/\]\}(\s*)$/, `,${copied}]}$1`));

  await page.getByRole('row', { name: /^first / }).getByRole('button', { name: 'Rename' }).click();
  await page.getByLabel('new name').fill('primary');
  await page.getByRole('button', { name: 'OK' }).click();
  const rename = page.getByRole('dialog', { name: 'Rename workflow "first"' });
  await expect(rename.getByText(/^Checked:/)).toBeVisible();
  await rename.getByRole('button', { name: 'Rename to "primary"' }).click();
  await expect(page.getByText('Renamed "first" to "primary"')).toBeVisible();
  expect(await cyoda.exportWorkflows(model)).toBe(afterCopy.replace(first, first.replace('"name":"first"', '"name":"primary"')));
});

test('a workflow exported from the dashboard imports back unchanged, its processor\'s attachEntity false included', async ({ page, cyoda, model }) => {
  await cyoda.importWorkflow(model, ordersText);
  const before = await cyoda.exportWorkflows(model);
  // cyoda-go 0.9.1 leaves the false out; an import without it would store true.
  expect(ordersText).toContain('"attachEntity":false');
  expect(workflowText(before, 'orders')).not.toContain('attachEntity');

  await page.goto(`/workflow/${model.entityName}/${model.modelVersion}/orders`);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Export/ }).click()]);
  const dialog = await importFile(page, model, await readFile(await download.path()));

  await expect(dialog.getByText(`It replaces the stored workflow "orders" of ${model.entityName}.1, in its place.`)).toBeVisible();
  await expect(dialog.getByText('States, transitions, criterion and active stay as they are.')).toBeVisible();
  await expect(dialog.getByText(/^Checked:/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Import "orders"' }).click();
  await expect(page.getByText(`Imported "orders" into ${model.entityName}.1`)).toBeVisible();
  expect(await cyoda.exportWorkflows(model)).toBe(before);
});

test('an import names a processor whose attachEntity a file without it turns from false to true', async ({ page, cyoda, model }) => {
  await cyoda.importWorkflow(model, ordersText);
  const withoutAttachEntity = ordersText.replace('"attachEntity":false,', '');
  expect(withoutAttachEntity).not.toBe(ordersText);
  const dialog = await importFile(page, model, withoutAttachEntity);

  await expect(dialog.getByText('Transitions changed: "open: approve"')).toBeVisible();
  await expect(dialog.getByText('Processor "notify" on "open: approve": attachEntity from false to true')).toBeVisible();
  await expect(dialog.getByText('A processor without attachEntity in the file gets attachEntity true.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Import "orders"' }).click();
  await expect(page.getByText(`Imported "orders" into ${model.entityName}.1`)).toBeVisible();
  expect(workflowText(await cyoda.exportWorkflows(model), 'orders')).toContain('"attachEntity":true');
});

test('next to a stored polling workflow, a file without a cycle is imported, and one with a cycle once the person confirms it', async ({ page, cyoda, model }) => {
  await cyoda.importWorkflow(model, { ...workflow('main', { draft: {} }), criterion: named });
  await cyoda.importWorkflow(model, poll, { allowCycles: true });

  const plain = workflow('plain', { draft: {} });
  let dialog = await importFile(page, model, plain);
  await expect(dialog.getByText(/^Checked:/)).toBeVisible();
  await expect(dialog.getByText('Cycles of automatic transitions')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Import "plain"' }).click();
  await expect(page.getByText(`Imported "plain" into ${model.entityName}.1`)).toBeVisible();
  expect(workflowText(await cyoda.exportWorkflows(model), 'plain')).toBe(JSON.stringify(plain));

  const loop = { ...poll, name: 'loop' };
  dialog = await importFile(page, model, loop);
  await expect(dialog.getByText('Cycles of automatic transitions')).toBeVisible();
  await expect(dialog.getByText('waiting → checking → waiting', { exact: true })).toBeVisible();
  await expect(dialog.getByText(/^Checked:/)).toBeVisible();
  const go = dialog.getByRole('button', { name: 'Import "loop"' });
  await expect(go).toBeDisabled();
  await dialog.getByRole('checkbox', { name: 'Import "loop" with the cycle waiting → checking → waiting' }).check();
  await go.click();
  await expect(page.getByText(`Imported "loop" into ${model.entityName}.1`)).toBeVisible();
  // As cyoda-go keeps poll, in its order of states.
  const exported = await cyoda.exportWorkflows(model);
  expect(workflowText(exported, 'loop')).toBe(workflowText(exported, 'poll').replace('"name":"poll"', '"name":"loop"'));
});
