import { test, expect } from '../fixtures/testModel';

test('create new workflow → save → redirected to canonical URL', async ({ page, model }) => {
  await page.goto(`/workflow/${model.entityName}/${model.modelVersion}/new`);
  const name = page.getByRole('textbox', { name: 'Name', exact: true });
  await name.fill('e2e-created');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(`/workflow/${model.entityName}/${model.modelVersion}/e2e-created`);
  // Sanity: refresh re-loads the saved workflow.
  await page.reload();
  await expect(name).toHaveValue('e2e-created');
});
