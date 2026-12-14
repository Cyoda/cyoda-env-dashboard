import { test, expect } from '../fixtures/testModel';

test('no name → save attempt → error, and nothing is saved', async ({ page, model }) => {
  const editor = `/workflow/${model.entityName}/${model.modelVersion}/new`;
  await page.goto(editor);
  await page.getByRole('textbox', { name: 'Description' }).fill('A workflow without a name');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Validation failed at /name: Name is required.')).toBeVisible();
  await expect(page).toHaveURL(editor);
});
