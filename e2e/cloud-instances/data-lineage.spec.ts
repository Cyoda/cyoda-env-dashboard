import { test, expect } from '../fixtures/testModel';
import { openOrder } from './open';

test('data lineage timeline + Compare flow', async ({ page, cyoda, order }) => {
  await cyoda.updateEntity(order.id, { ...order.data, quantity: 2 });
  await openOrder(page, order);
  await page.getByRole('tab', { name: 'Data Lineage' }).click();
  const changes = page.getByRole('tabpanel', { name: 'Data Lineage' }).getByRole('checkbox');
  await expect(changes).toHaveCount(2);
  await changes.nth(0).check();
  await changes.nth(1).check();
  await page.getByRole('button', { name: 'Compare' }).click();

  const diff = page.locator('.monaco-diff-editor');
  await expect(diff.locator('.editor.original')).toContainText('"quantity": 1');
  await expect(diff.locator('.editor.modified')).toContainText('"quantity": 2');
});
