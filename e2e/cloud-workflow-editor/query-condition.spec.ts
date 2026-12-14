import { test, expect, workflow } from '../fixtures/testModel';
import { REFUSES_SCHEMA_1_5 } from './versionCheck';

test.fixme('add group condition with two simple children → save → reload preserves structure', REFUSES_SCHEMA_1_5, async ({ page, cyoda, model }) => {
  const transition = { name: 't', next: 'draft', manual: true };
  await cyoda.importWorkflow(model, workflow('wf', { draft: { transitions: [transition] } }));
  await page.goto(`/workflow/${model.entityName}/${model.modelVersion}/wf`);
  await page.getByRole('button', { name: 'Edit' }).click();
  const drawer = page.getByRole('dialog', { name: 'Edit transition' });
  await drawer.getByRole('button', { name: '+ Add criterion' }).click();
  // Switch type from simple → group (no destructive content yet).
  await drawer.locator('.ant-select').filter({ hasText: 'simple' }).click();
  await page.getByTitle('group', { exact: true }).click();
  const paths = drawer.getByPlaceholder('JSONPath e.g. $.field');
  for (const [i, path] of ['$.id', '$.name'].entries()) {
    await drawer.getByRole('button', { name: 'Add condition' }).click();
    await paths.nth(i).fill(path);
    await drawer.getByPlaceholder('Value').nth(i).fill('1');
  }
  await drawer.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Workflow saved')).toBeVisible();
  await page.reload();
  // Re-open to assert structure persisted
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(paths).toHaveCount(2);
  await expect(paths.nth(0)).toHaveValue('$.id');
  await expect(paths.nth(1)).toHaveValue('$.name');
});
