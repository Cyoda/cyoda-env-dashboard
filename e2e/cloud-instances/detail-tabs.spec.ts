import { test, expect } from '../fixtures/testModel';
import { openOrder } from './open';

test('detail page renders all tabs and switches between them', async ({ page, order }) => {
  await openOrder(page, order);
  await expect(page.getByRole('tab')).toHaveText(['Details', 'Workflow', 'Audit', 'Data Lineage']);
  const content = {
    Details: page.getByText('Standard fields'),
    Workflow: page.getByRole('button', { name: 'Reset positions' }),
    Audit: page.getByRole('cell', { name: 'CREATE' }),
    'Data Lineage': page.getByRole('button', { name: 'Compare' }),
  };
  for (const [tab, shown] of Object.entries(content)) {
    await page.getByRole('tab', { name: tab }).click();
    await expect(shown).toBeVisible();
  }
});
