import { test, expect, workflow, workflowText } from '../fixtures/testModel';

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

/** Two states that hand an entity to each other on a timer: a cycle cyoda-go lets in when asked. */
const poll = {
  version: '1.5',
  name: 'poll',
  initialState: 'waiting',
  active: true,
  states: {
    waiting: { transitions: [{ name: 'check', next: 'checking', manual: false, schedule: { delayMs: 3600000 } }] },
    checking: { transitions: [{ name: 'wait', next: 'waiting', manual: false, schedule: { delayMs: 3600000 } }] },
  },
};

test('delete next to a polling workflow: no question, and the polling workflow stays as it was', async ({ page, cyoda, model }) => {
  await cyoda.importWorkflow(model, poll, { allowCycles: true });
  // cyoda-go checks the cycles of all the model's workflows at every import.
  await cyoda.importWorkflow(model, workflow('wf', { draft: { transitions: [] } }), { allowCycles: true });
  const polling = workflowText(await cyoda.exportWorkflows(model), 'poll');

  await page.goto(`/workflows?entityName=${model.entityName}&modelVersion=${model.modelVersion}`);
  const row = page.getByRole('row', { name: /^wf / });
  await row.getByRole('button', { name: 'Delete' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete workflow' });
  await dialog.getByRole('textbox', { name: 'confirm name' }).fill('wf');
  await dialog.getByRole('button', { name: 'Delete wf' }).click();
  await expect(row).toBeHidden();
  expect((await cyoda.exportWorkflows(model)).trim()).toBe(
    `{"entityName":"${model.entityName}","modelVersion":${model.modelVersion},"workflows":[${polling}]}`,
  );
});
