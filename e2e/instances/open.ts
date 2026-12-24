import { expect, type Page } from '@playwright/test';
import type { Order } from '../fixtures/testModel';

/** Opens the order the way a person does: a click on its row in the list, and waits for its data. */
export async function openOrder(page: Page, order: Order): Promise<void> {
  await page.goto(order.list);
  await page.getByRole('row', { name: new RegExp(order.id) }).getByRole('cell').nth(2).click();
  await expect(page.getByRole('tree', { name: 'Fields of the entity' })).toBeVisible();
}

/** The state of the latest version, in the header of the entity's page. */
export const stateTag = (page: Page) => page.locator('.entity-page__header .ant-tag').first();
