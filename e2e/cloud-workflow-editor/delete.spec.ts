import { test, expect, workflow } from '../fixtures/testModel';

test('delete a workflow → it leaves the table without a reload', async ({ page, cyoda, model }) => {
  await cyoda.importWorkflow(model, workflow('kept', { draft: { transitions: [] } }));
  await cyoda.importWorkflow(model, workflow('removed', { draft: { transitions: [] } }));
  await page.goto(`/workflows?entityName=${model.entityName}&modelVersion=${model.modelVersion}`);
  const removed = page.getByRole('row', { name: /removed/ });
  await removed.getByRole('button', { name: 'Delete' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete workflow' });
  await dialog.getByRole('textbox', { name: 'confirm name' }).fill('removed');
  await dialog.getByRole('button', { name: 'Delete removed' }).click();
  await expect(removed).toBeHidden();
  await expect(page.getByRole('row', { name: /kept/ })).toBeVisible();
});
