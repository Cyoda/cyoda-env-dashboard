import { test, expect } from '../fixtures/testModel';
import { openDetails, openOrder } from './open';

test('detail page renders all tabs and switches between them', async ({ page, order }) => {
  await openOrder(page, order);
  await expect(page.getByRole('tab')).toHaveText(['Data', 'Details', 'Workflow', 'Audit', 'Data Lineage']);
  await expect(page.getByRole('tab', { name: 'Data', exact: true })).toHaveAttribute('aria-selected', 'true');
  const content = {
    Data: page.getByRole('tree', { name: 'Fields of the entity' }),
    Details: page.getByText('Standard fields'),
    Workflow: page.getByRole('button', { name: 'Reset positions' }),
    Audit: page.getByRole('cell', { name: 'CREATE' }),
    'Data Lineage': page.getByRole('button', { name: 'Compare' }),
  };
  for (const [tab, shown] of Object.entries(content)) {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    await expect(shown).toBeVisible();
  }
});

test('the JSON editor marks what is not JSON and clears the mark when it is JSON again', async ({ page, order }) => {
  await openOrder(page, order);
  await openDetails(page);
  const editor = page.locator('.monaco-editor').first();
  const line = editor.locator('.view-line').filter({ hasText: '"quantity"' });
  const errors = editor.locator('.squiggly-error');
  await expect(line).toContainText('"quantity": 1');
  await expect(errors).toHaveCount(0);

  // A comment is an error only under JsonEditor's settings (allowComments: false); monaco's default allows it.
  const comment = ' // note';
  await line.click();
  await page.keyboard.press('End');
  await page.keyboard.type(comment);
  await expect(errors.first()).toBeVisible();
  await expect(page.getByText('Invalid JSON — fix to enable transitions')).toBeVisible();

  for (let i = 0; i < comment.length; i++) await page.keyboard.press('Backspace');
  await expect(errors).toHaveCount(0);
  await expect(page.getByText('Invalid JSON — fix to enable transitions')).toHaveCount(0);
});
