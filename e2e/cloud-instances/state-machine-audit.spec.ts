import { test, expect } from '../fixtures/testModel';
import { openOrder } from './open';

test('the state machine audit of a transaction shows its events', async ({ page, order }) => {
  await openOrder(page, order);
  await page.getByRole('tab', { name: 'Audit' }).click();
  await page.getByTitle('State Machine Audit for this transaction').click();
  const audit = page.getByRole('dialog', { name: /State Machine Audit/ });
  // The events cyoda-go records when it creates an entity are INFO events.
  await expect(audit.getByRole('cell', { name: 'STATE_MACHINE_FINISH' })).toBeVisible();
});
