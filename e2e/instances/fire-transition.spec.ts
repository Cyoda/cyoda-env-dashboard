import { test, expect } from '../fixtures/testModel';
import { openDetails, openOrder } from './open';

test('fire a manual transition', async ({ page, order }) => {
  await openOrder(page, order);
  await openDetails(page);
  const state = page.locator('.instance-meta-row').filter({ hasText: 'State' });
  await expect(state).toContainText('Open');
  await page.getByRole('button', { name: 'Ship' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Fire' }).click();
  await expect(page.getByText('Transition "Ship" fired')).toBeVisible();
  await expect(state).toContainText('Shipped');
  await expect(page.getByText('No manual transitions from this state')).toBeVisible();
});
