import { test, expect, workflow } from '../fixtures/testModel';
import { REFUSES_SCHEMA_1_5 } from './versionCheck';

test.fixme('add an externalized processor to a transition → save', REFUSES_SCHEMA_1_5, async ({ page, cyoda, model }) => {
  const transition = { name: 't', next: 'draft', manual: true };
  await cyoda.importWorkflow(model, workflow('wf', { draft: { transitions: [transition] } }));
  await page.goto(`/workflow/${model.entityName}/${model.modelVersion}/wf`);
  await page.getByRole('button', { name: 'Edit' }).click();
  const drawer = page.getByRole('dialog', { name: 'Edit transition' });
  await drawer.getByRole('button', { name: '+ Add processor' }).click();
  await page.getByRole('button', { name: 'externalized', exact: true }).click();
  // The new processor is shown closed.
  await drawer.getByRole('button', { name: 'externalized: (unnamed)' }).click();
  const processor = drawer.locator('.ant-collapse-content');
  await processor.locator('.ant-form-item').filter({ hasText: 'Name' }).getByRole('textbox').fill('p1');
  await drawer.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Workflow saved')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(drawer.getByText('externalized: p1')).toBeVisible();
});
