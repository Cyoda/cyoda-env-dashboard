import { test, expect } from '../fixtures/testModel';
import { openOrder } from './open';

test('a click on a row shows the entity at its own address', async ({ page, order }) => {
  await openOrder(page, order);
  await expect(page).toHaveURL(`${order.list}/${order.id}`);
  await expect(page.locator('.entity-page__header')).toContainText(order.id);
});

test('the entity id is a link: Tab and Enter open it, and a click with the modifier opens a new tab only', async ({ page, context, order }) => {
  await page.goto(order.list);
  const link = page.getByRole('row', { name: new RegExp(order.id) }).getByRole('link', { name: order.id });
  await expect(link).toHaveAttribute('href', `${order.list}/${order.id}`);
  await expect(page.getByRole('columnheader', { name: 'Action' })).toHaveCount(0);

  const tab = context.waitForEvent('page');
  await link.click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] });
  const opened = await tab;
  await expect(opened).toHaveURL(new RegExp(`${order.list}/${order.id}$`));
  await opened.close();
  // The row did not open the entity here as well.
  await expect(page).toHaveURL(order.list);

  await link.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${order.list}/${order.id}`);
});

test('Search by id leaves only that row', async ({ page, order }) => {
  await page.goto(order.list);
  const rows = page.getByRole('row').filter({ has: page.getByRole('link') });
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
  await expect(page.getByRole('row').filter({ has: page.getByRole('link') }).first()).toBeVisible();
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
