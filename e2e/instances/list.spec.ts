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
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(page.getByRole('row', { name: new RegExp(order.id) })).toBeVisible();
});

test('at 390 px the list and the results of a search do not scroll sideways', async ({ page, order }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(order.list);
  await expect(page.getByRole('button', { name: 'Open' }).first()).toBeVisible();
  const sideways = () => page.locator('.saas-app-content').evaluate((el) => el.scrollWidth - el.clientWidth);
  await expect.poll(sideways).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: 'Advanced search', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Advanced search' });
  await drawer.getByRole('textbox').fill(
    JSON.stringify({ type: 'group', operator: 'AND', conditions: [{ type: 'simple', jsonPath: '$.orderNumber', operatorType: 'EQUALS', value: order.data.orderNumber }] }),
  );
  await drawer.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('status').filter({ hasText: /found$/ })).toHaveText('1 found');
  await expect.poll(sideways).toBeLessThanOrEqual(0);
});
