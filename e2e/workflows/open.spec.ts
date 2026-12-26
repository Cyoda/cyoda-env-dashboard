import { readFile } from 'node:fs/promises';
import { test, expect, workflow, workflowText } from '../fixtures/testModel';
import { ordersText } from './orders';

/** The JSON shown or exported, without the line breaks and indents it is laid out with. */
const compact = (text: string) => text.replace(/\n */g, '').replace(/": /g, '":');

/**
 * The export of orders as the dashboard shows and exports it: with the
 * attachEntity false of its processor written out, which cyoda-go 0.9.1
 * leaves out of an export, while an import without it stores true.
 */
function asShown(exported: string): string {
  const shown = exported.replace('"config":{"calculationNodesTags":"mail"', '"config":{"attachEntity":false,"calculationNodesTags":"mail"');
  expect(shown).not.toBe(exported);
  return shown;
}

test('open a workflow from the list: its graph, and its JSON as cyoda-go exported it, attachEntity false written out, with nothing to edit', async ({ page, cyoda, model }) => {
  await cyoda.importWorkflow(model, ordersText);
  const stored = workflowText(await cyoda.exportWorkflows(model), 'orders');
  expect(stored).toContain('"limit":1.0');

  await page.goto(`/workflows?entityName=${model.entityName}&modelVersion=${model.modelVersion}`);
  await page.getByRole('row', { name: /^orders / }).getByRole('button', { name: 'Open' }).click();
  await expect(page).toHaveURL(`/workflow/${model.entityName}/${model.modelVersion}/orders`);
  await expect(page.getByRole('heading', { name: 'orders' })).toBeVisible();
  await expect(page.getByTestId('rf-state-open')).toBeVisible();
  await expect(page.getByTestId('rf-state-done')).toBeVisible();

  await page.getByText('JSON', { exact: true }).click();
  expect(compact((await page.getByTestId('workflow-json').textContent())!)).toBe(asShown(stored));
  const workflowPage = page.getByRole('main');
  await expect(workflowPage.getByRole('textbox')).toHaveCount(0);
  await expect(workflowPage.getByRole('switch')).toHaveCount(0);
  await expect(workflowPage.getByRole('combobox')).toHaveCount(0);
  await expect(workflowPage.getByRole('button', { name: 'Save' })).toHaveCount(0);
});

test('export saves the JSON of the workflow as shown', async ({ page, cyoda, model }) => {
  await cyoda.importWorkflow(model, ordersText);
  const stored = workflowText(await cyoda.exportWorkflows(model), 'orders');

  await page.goto(`/workflow/${model.entityName}/${model.modelVersion}/orders`);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Export/ }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('orders.json');
  expect(compact(await readFile(await download.path(), 'utf8'))).toBe(asShown(stored));
});

test('the address of the old new-workflow page leads to the list of the model', async ({ page, cyoda, model }) => {
  await cyoda.importWorkflow(model, workflow('wf', { draft: { transitions: [] } }));
  await page.goto(`/workflow/${model.entityName}/${model.modelVersion}/new`);
  await expect(page).toHaveURL(`/workflows?entityName=${model.entityName}&modelVersion=${model.modelVersion}`);
  await expect(page.getByRole('row', { name: /^wf / })).toBeVisible();
  await expect(page.getByRole('button', { name: /create new workflow/i })).toHaveCount(0);
});
