import type { Page } from '@playwright/test';
import type { Order } from '../fixtures/testModel';

/** Opens the order the way a person does: from the list. */
export async function openOrder(page: Page, order: Order): Promise<void> {
  await page.goto(order.list);
  await page.getByRole('row', { name: new RegExp(order.id) }).getByRole('button', { name: 'Open' }).click();
}
