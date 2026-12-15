import { test, expect } from '../fixtures/testModel';

test('Advanced Search drawer accepts JSON and replaces table', async ({ page, order }) => {
  await page.goto(order.list);
  const rows = page.getByRole('button', { name: 'Open' });
  // The demo's own order and this test's.
  await expect(rows.nth(1)).toBeVisible();

  await page.getByRole('button', { name: 'Advanced' }).click();
  const drawer = page.getByRole('dialog', { name: 'Advanced Search' });
  await drawer.getByRole('textbox').fill(
    JSON.stringify({
      type: 'group',
      operator: 'AND',
      conditions: [
        { type: 'simple', jsonPath: '$.orderNumber', operation: 'EQUALS', value: order.data.orderNumber },
      ],
    }),
  );
  await drawer.getByRole('button', { name: 'Search' }).click();

  await expect(drawer).toBeHidden();
  await expect(rows).toHaveCount(1);
  await expect(page.getByRole('row', { name: new RegExp(order.id) })).toBeVisible();
});
