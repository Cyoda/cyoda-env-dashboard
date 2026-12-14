import { test, expect, workflow } from '../fixtures/testModel';
import { REFUSES_SCHEMA_1_5 } from './versionCheck';

test.fixme('edit transition name → save → reload → persisted', REFUSES_SCHEMA_1_5, async ({ page, cyoda, model }) => {
  // Seed a workflow via the import API so we don't depend on the create spec passing.
  const transition = { name: 'oldName', next: 'draft', manual: true };
  await cyoda.importWorkflow(model, workflow('wf1', { draft: { transitions: [transition] } }));
  await page.goto(`/workflow/${model.entityName}/${model.modelVersion}/wf1`);
  await page.getByRole('button', { name: 'Edit' }).click();
  const drawer = page.getByRole('dialog', { name: 'Edit transition' });
  await drawer.locator('.ant-form-item').filter({ hasText: 'Name' }).getByRole('textbox').fill('newName');
  await drawer.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Workflow saved')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('cell', { name: 'newName' })).toBeVisible();
});
