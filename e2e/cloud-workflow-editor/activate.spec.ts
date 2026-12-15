import { test, expect, workflow, workflowText } from '../fixtures/testModel';
import { ordersText } from './orders';

test('deactivate and activate again, each checked first: only active changes, and then the export is as before', async ({ page, cyoda, model }) => {
  // "orders" first: behind "other", which takes every entity, it could not be activated again.
  await cyoda.importWorkflow(model, ordersText);
  await cyoda.importWorkflow(model, workflow('other', { draft: { transitions: [] } }));
  const before = await cyoda.exportWorkflows(model);
  const orders = workflowText(before, 'orders');

  await page.goto(`/workflows?entityName=${model.entityName}&modelVersion=${model.modelVersion}`);
  const row = page.getByRole('row', { name: /^orders / });
  await row.getByRole('button', { name: 'Deactivate' }).click();
  const deactivate = page.getByRole('dialog', { name: 'Deactivate workflow "orders"' });
  await expect(deactivate.getByText(/^Checked:/)).toBeVisible();
  await deactivate.getByRole('button', { name: 'Deactivate "orders"' }).click();
  await expect(page.getByText('Deactivated "orders"', { exact: true })).toBeVisible();
  expect(await cyoda.exportWorkflows(model)).toBe(before.replace(orders, orders.replace('"active":true', '"active":false')));

  await row.getByRole('button', { name: 'Activate' }).click();
  const activate = page.getByRole('dialog', { name: 'Activate workflow "orders"' });
  await expect(activate.getByText(/^Checked:/)).toBeVisible();
  await activate.getByRole('button', { name: 'Activate "orders"' }).click();
  await expect(page.getByText('Activated "orders"', { exact: true })).toBeVisible();
  // Numbers as they were written, and the processor's attachEntity still false.
  expect(await cyoda.exportWorkflows(model)).toBe(before);
});
