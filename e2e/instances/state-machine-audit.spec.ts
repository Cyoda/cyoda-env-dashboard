import { test, expect } from '../fixtures/testModel';
import { openOrder } from './open';

test('the state machine audit of a transaction shows its state machine events and no data change', async ({ page, cyoda, order }) => {
  await openOrder(page, order);
  await page.getByRole('tab', { name: 'Audit' }).click();
  const transactionId = (await page.getByRole('row', { name: /CREATE/ }).getByRole('cell').first().textContent())!;
  await page.getByTitle('State Machine Audit for this transaction').click();
  const audit = page.getByRole('dialog', { name: /State Machine Audit/ });
  // The events cyoda-go records when it creates an entity are INFO events.
  await expect(audit.getByRole('cell', { name: 'STATE_MACHINE_FINISH' })).toBeVisible();

  const recorded = await cyoda.auditEvents(order.id, transactionId);
  const kinds = (kind: string) => recorded.filter((e) => e.auditEventType === kind).length;
  // The transaction made a data change, and the window leaves it out.
  expect(kinds('EntityChange')).toBeGreaterThan(0);
  // The window says how many it holds, whatever page of its table is shown.
  const shown = kinds('StateMachine');
  await expect(audit.getByText(shown === 1 ? '1 event' : `${shown} events`, { exact: true })).toBeVisible();
});
