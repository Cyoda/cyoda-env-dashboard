import { test, expect } from '../fixtures/testModel';
import { axeFindings } from '../entity/entity';
import { openOrder } from './open';

test('the workflow events of a version show its state machine events and no data change', async ({ page, cyoda, order }) => {
  await openOrder(page, order);
  const transactionId = JSON.parse(await cyoda.readEntity(order.id)).meta.transactionId;
  await page.getByRole('button', { name: 'Workflow events' }).click();
  const audit = page.getByRole('dialog', { name: /Workflow events/ });
  // The events cyoda-go records when it creates an entity are INFO events.
  await expect(audit.getByRole('cell', { name: 'STATE_MACHINE_FINISH' })).toBeVisible();

  const recorded = await cyoda.auditEvents(order.id, transactionId);
  const kinds = (kind: string) => recorded.filter((e) => e.auditEventType === kind).length;
  // The transaction made a data change, and the window leaves it out.
  expect(kinds('EntityChange')).toBeGreaterThan(0);
  // The window says how many it holds, whatever page of its table is shown.
  const shown = kinds('StateMachine');
  await expect(audit.getByText(shown === 1 ? '1 event' : `${shown} events`, { exact: true })).toBeVisible();
  await expect(audit.getByRole('combobox', { name: 'Severity' })).toBeVisible();
  expect(await axeFindings(page)).toEqual([]);
});

test('Workflow leads to the graph of the entity\'s workflow, and back', async ({ page, order }) => {
  await openOrder(page, order);
  await page.getByRole('link', { name: 'Workflow', exact: true }).click();
  await expect(page).toHaveURL(`/instances/${order.id}/workflow`);
  await expect(page.getByRole('heading', { name: 'Workflow demo-order' })).toBeVisible();
  await expect(page.locator('[data-testid^="rf-state-"][aria-label*="The entity is in this state now"]')).toHaveCount(1);
  await page.getByRole('link', { name: 'Back to the entity' }).click();
  await expect(page).toHaveURL(`/instances/${order.id}`);
});
