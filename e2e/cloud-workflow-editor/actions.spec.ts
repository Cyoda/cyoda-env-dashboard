import type { Page } from '@playwright/test';
import { readFixture } from '../dashboard/providers';
import { test, expect, workflow, workflowText, type ModelRef } from '../fixtures/testModel';

const listOf = (model: ModelRef) => `/workflows?entityName=${model.entityName}&modelVersion=${model.modelVersion}`;

/** Chooses a file in the import dialog of the model's list, and gives the dialog. */
async function importFile(page: Page, model: ModelRef, doc: object) {
  await page.goto(listOf(model));
  await page.getByRole('button', { name: 'Import workflow' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import a workflow' });
  await dialog.getByLabel('Workflow file').setInputFiles({
    name: 'workflow.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc)),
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
    await expect(dialog.getByText('Entities would be stuck')).toBeVisible();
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
