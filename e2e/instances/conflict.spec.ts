import { test, expect, workflow } from '../fixtures/testModel';
import { openDetails, openOrder } from './open';

test('a save is refused when somebody else saved first', async ({ page, cyoda, order }) => {
  await openOrder(page, order);
  await openDetails(page);
  await expect(page.getByRole('button', { name: 'loopback' })).toBeEnabled();

  // Somebody else saves while the page is open.
  await cyoda.updateEntity(order.id, { ...order.data, quantity: 7 });

  await page.getByRole('button', { name: 'loopback' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Fire' }).click();
  await expect(page.getByText('Somebody else saved this entity')).toBeVisible();

  const stored = JSON.parse(await cyoda.readEntity(order.id));
  expect((stored.data ?? stored).quantity).toBe(7);
});

test('a long number keeps its digits through a loopback', async ({ page, cyoda, model }) => {
  const big = '12345678901234567890';
  await cyoda.importModel(model, `{"quantity":${big}}`);
  await cyoda.importWorkflow(model, workflow('wf', { open: { transitions: [] } }));
  await cyoda.lockModel(model);
  const id = await cyoda.createEntity(model, `{"quantity":${big}}`);

  await page.goto(`/instances?entityName=${model.entityName}&modelVersion=${model.modelVersion}`);
  await page.getByRole('row', { name: new RegExp(id) }).getByRole('button', { name: 'Open' }).click();
  await openDetails(page);
  await page.getByRole('button', { name: 'loopback' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Fire' }).click();
  await expect(page.getByText('Loopback fired')).toBeVisible();

  expect(await cyoda.readEntity(id)).toContain(`"quantity":${big}`);
});
