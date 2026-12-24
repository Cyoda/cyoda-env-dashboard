import { test, expect } from '../fixtures/testModel';
import { openOrder } from './open';

test('Open in the list shows the entity at its own address', async ({ page, order }) => {
  await openOrder(page, order);
  await expect(page).toHaveURL(`/instances/${order.id}`);
  await expect(page.locator('.entity-page__header')).toContainText(order.id);
});

test('Search by id leaves only that row', async ({ page, order }) => {
  await page.goto(order.list);
  const rows = page.getByRole('button', { name: 'Open' });
  // The demo's own order and this test's.
  await expect(rows.nth(1)).toBeVisible();
  await page.getByPlaceholder('Search by id').fill(order.id);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(rows).toHaveCount(1);
  await expect(page.getByRole('row', { name: new RegExp(order.id) })).toBeVisible();
});
