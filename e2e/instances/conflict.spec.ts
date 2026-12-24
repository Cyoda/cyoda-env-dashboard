import { test, expect, workflow } from '../fixtures/testModel';
import { openOrder, stateTag } from './open';

test('a transition is refused when somebody else saved first, and overwrites nothing', async ({ page, cyoda, order }) => {
  await openOrder(page, order);
  await page.getByRole('button', { name: 'Transitions' }).click();
  await page.getByRole('menuitem', { name: 'Ship', exact: true }).click();
  const ask = page.getByRole('dialog', { name: 'Fire Ship?' });

  // Somebody else saves while the question is open.
  await cyoda.updateEntity(order.id, { ...order.data, quantity: 7 });

  await ask.getByRole('button', { name: 'Fire Ship' }).click();
  await expect(ask.getByText(/saved version 2 at .*, after you opened this one\./)).toBeVisible();
  const stored = JSON.parse(await cyoda.readEntity(order.id));
  expect(stored.data.quantity).toBe(7);
  expect(stored.meta.state).toBe('Open');
  await expect(stateTag(page)).toHaveText('Open');
});

test('a long number keeps its digits through a transition', async ({ page, cyoda, model }) => {
  const big = '12345678901234567890';
  await cyoda.importModel(model, `{"quantity":${big}}`);
  await cyoda.importWorkflow(model, workflow('wf', { open: { transitions: [{ name: 'close', next: 'closed', manual: true }] }, closed: { transitions: [] } }));
  await cyoda.lockModel(model);
  const id = await cyoda.createEntity(model, `{"quantity":${big}}`);

  await page.goto(`/instances/${id}`);
  await page.getByRole('button', { name: 'Transitions' }).click();
  await page.getByRole('menuitem', { name: 'close', exact: true }).click();
  await page.getByRole('dialog', { name: 'Fire close?' }).getByRole('button', { name: 'Fire close' }).click();
  await expect(stateTag(page)).toHaveText('closed');

  const stored = await cyoda.readEntity(id);
  expect(stored).toContain(`"quantity":${big}`);
  expect(JSON.parse(stored).meta.state).toBe('closed');
});
