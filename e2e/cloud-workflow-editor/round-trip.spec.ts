import { test, expect, workflow } from '../fixtures/testModel';

/**
 * A workflow as people keep them on a running cyoda-go: numbers that a
 * JavaScript number would change, every kind of criterion, a processor with
 * all its settings, schedules and annotations.
 */
const orders = {
  version: '1.5',
  name: 'orders',
  desc: 'Orders of a running system',
  initialState: 'open',
  active: true,
  annotations: { limit: 'LIMIT_ONE', big: 'BIG' },
  states: {
    open: {
      annotations: { ui: { x: 10 } },
      transitions: [
        {
          name: 'approve',
          next: 'done',
          manual: true,
          criterion: {
            type: 'group',
            operator: 'AND',
            conditions: [
              { type: 'simple', jsonPath: '$.amount', operatorType: 'GREATER_THAN', value: 'AMOUNT' },
              { type: 'simple', jsonPath: '$.id', operator: 'BETWEEN', value: ['BIG', 'BIG'] },
              { type: 'array', jsonPath: '$.tags[*]', operation: 'EQUALS', values: ['a', null] },
              { type: 'lifecycle', field: 'state', operatorType: 'EQUALS', value: 'open' },
              {
                type: 'group',
                operator: 'NOT',
                conditions: [{
                  type: 'function',
                  function: {
                    name: 'blocked',
                    config: { calculationNodesTags: 'checks', retryPolicy: 'NONE' },
                    criterion: { type: 'simple', jsonPath: '$.vip', operatorType: 'EQUALS', value: true },
                  },
                }],
              },
            ],
          },
          criterionAnnotations: { displayName: 'Big enough' },
          processors: [{
            type: 'externalized',
            name: 'notify',
            executionMode: 'COMMIT_BEFORE_DISPATCH',
            startNewTxOnDispatch: true,
            annotations: { displayName: 'Notify' },
            config: { attachEntity: false, calculationNodesTags: 'mail', responseTimeoutMs: 30000, retryPolicy: 'FIXED', context: 'ctx' },
          }],
        },
        { name: 'expire', next: 'done', manual: false, schedule: { delayMs: 86400000, timeoutMs: 600000 } },
      ],
    },
    done: {},
  },
};
// JSON.stringify cannot write 1.0, 10.50 or a number beyond 2^53, so they go in as text.
const ordersText = JSON.stringify(orders)
  .replace('"LIMIT_ONE"', '1.0')
  .replaceAll('"BIG"', '12345678901234567890')
  .replace('"AMOUNT"', '10.50');

test('set idempotent in the form → save → reload → set, and nothing else in the export changed', async ({ page, cyoda, model }) => {
  await cyoda.importWorkflow(model, workflow('other', { draft: { transitions: [] } }));
  await cyoda.importWorkflow(model, ordersText);
  const before = await cyoda.exportWorkflows(model);
  expect(before).toContain('"limit":1.0');
  expect(before).toContain('12345678901234567890');

  await page.goto(`/workflow/${model.entityName}/${model.modelVersion}/orders`);
  await page.getByRole('row', { name: /approve/ }).getByRole('button', { name: 'Edit' }).click();
  const drawer = page.getByRole('dialog', { name: 'Edit transition' });
  const idempotent = drawer.getByRole('switch', { name: 'Idempotent' });
  await expect(idempotent).not.toBeChecked();
  await idempotent.click();
  await drawer.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Workflow saved')).toBeVisible();

  await page.reload();
  await page.getByRole('row', { name: /approve/ }).getByRole('button', { name: 'Edit' }).click();
  await expect(drawer.getByRole('switch', { name: 'Idempotent' })).toBeChecked();

  const after = await cyoda.exportWorkflows(model);
  expect(after.match(/"idempotent":true/g)).toHaveLength(1);
  expect(after.replace('"idempotent":true,', '').replace(',"idempotent":true', '')).toBe(before);
});

/** The text of one workflow in an export, as cyoda-go wrote it. */
function workflowText(exported: string, name: string): string {
  const start = exported.indexOf(`{"version":"1.5","name":${JSON.stringify(name)}`);
  if (start < 0) throw new Error(`no workflow ${name} in ${exported}`);
  let depth = 0;
  let inString = false;
  for (let i = start; i < exported.length; i++) {
    const c = exported[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return exported.slice(start, i + 1);
  }
  throw new Error(`unfinished workflow ${name}`);
}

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

test('next to a polling workflow: save after a question, delete without one, and the polling workflow stays', async ({ page, cyoda, model }) => {
  await cyoda.importWorkflow(model, poll, { allowCycles: true });
  // cyoda-go checks the cycles of all the model's workflows at every import.
  await cyoda.importWorkflow(model, workflow('wf', { draft: { transitions: [] } }), { allowCycles: true });
  const polling = workflowText(await cyoda.exportWorkflows(model), 'poll');

  await page.goto(`/workflow/${model.entityName}/${model.modelVersion}/wf`);
  await page.getByRole('textbox', { name: 'Description' }).fill('Saved next to a cycle');
  await page.getByRole('button', { name: 'Save' }).click();
  const question = page.getByRole('dialog').filter({ hasText: 'Save with a cycle of automatic transitions?' });
  await expect(question).toContainText('workflow "poll"');
  await question.getByRole('button', { name: 'Save with the cycle' }).click();
  await expect(page.getByText('Workflow saved')).toBeVisible();
  const saved = await cyoda.exportWorkflows(model);
  expect(saved).toContain('"desc":"Saved next to a cycle"');
  expect(saved).toContain(polling);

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
