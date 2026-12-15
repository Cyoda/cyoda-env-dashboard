import { test, expect } from '../fixtures/testModel';
import { openOrder } from './open';

test('list → row Open → detail URL', async ({ page, order }) => {
  await openOrder(page, order);
  await expect(page).toHaveURL(`/instances/${order.id}?entityName=DemoOrder&modelVersion=1`);
  await expect(page.getByText(`ID: ${order.id}`)).toBeVisible();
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
