import { test, expect } from '../fixtures/testModel';
import { openOrder, stateTag } from './open';

test('fires a manual transition after a question that names both states', async ({ page, cyoda, order }) => {
  await openOrder(page, order);
  await expect(stateTag(page)).toHaveText('Open');

  await page.getByRole('button', { name: 'Transitions' }).click();
  await page.getByRole('menuitem', { name: 'Ship', exact: true }).click();
  const ask = page.getByRole('dialog', { name: 'Fire Ship?' });
  await expect(ask).toContainText('The state goes from Open to Shipped.');
  await ask.getByRole('button', { name: 'Fire Ship' }).click();
  await expect(ask).toBeHidden();

  await expect(stateTag(page)).toHaveText('Shipped');
  expect(JSON.parse(await cyoda.readEntity(order.id)).meta.state).toBe('Shipped');
  await page.getByRole('button', { name: 'Transitions' }).click();
  await expect(page.getByRole('menuitem', { name: 'No manual transition leads out of Shipped.' })).toBeVisible();
});
