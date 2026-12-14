import { test, expect, workflow } from '../fixtures/testModel';

test('dirty guard fires on browser back button', async ({ page, cyoda, model }) => {
  await cyoda.importWorkflow(model, workflow('wf', { draft: { transitions: [] } }));
  const editor = `/workflow/${model.entityName}/${model.modelVersion}/wf`;
  // Visit a different page first so we have something to go back to.
  await page.goto('/workflows');
  await page.goto(editor);

  // Make dirty.
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('wf-edited');

  // Browser back path.
  const question = page.getByRole('dialog').filter({ hasText: 'Discard unsaved changes?' });
  await page.goBack();
  await question.getByRole('button', { name: 'Stay' }).click();
  await expect(question).toBeHidden();
  await expect(page).toHaveURL(editor);
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('wf-edited');

  // Try again, this time discard.
  await page.goBack();
  await question.getByRole('button', { name: 'Discard' }).click();
  await expect(page).toHaveURL('/workflows');
});
