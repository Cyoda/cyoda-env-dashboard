import { expect, type Locator, type Page } from '@playwright/test';
import { workflow, type Cyoda, type ModelRef } from '../fixtures/testModel';

/**
 * Makes the model from the samples (each one adds what it has), with a workflow
 * of one state, locks it and stores the entity. Texts keep every digit.
 */
export async function storeEntity(cyoda: Cyoda, model: ModelRef, data: string, samples: string[] = [data]): Promise<string> {
  for (const sample of samples) await cyoda.importModel(model, sample);
  await cyoda.importWorkflow(model, workflow('wf', { open: { transitions: [] } }));
  await cyoda.lockModel(model);
  return cyoda.createEntity(model, data);
}

/** The address of the entity's page; `more` adds query parameters such as `&v=…`. */
export function entityUrl(model: ModelRef, id: string, more = ''): string {
  return `/instances/${id}?entityName=${model.entityName}&modelVersion=${model.modelVersion}${more}`;
}

/** Opens the entity on its Data tab and waits for the tree. */
export async function openEntity(page: Page, model: ModelRef, id: string, more = ''): Promise<void> {
  await page.goto(entityUrl(model, id, more));
  await expect(tree(page)).toBeVisible();
}

export const tree = (page: Page): Locator => page.getByRole('tree', { name: 'Fields of the entity' });

/** The row of the field with this path, e.g. `$.customer.name`. */
export const row = (page: Page, id: string): Locator => tree(page).locator(`[role="treeitem"][data-id="${id}"]`);

export const versions = (page: Page): Locator => page.getByRole('listbox', { name: 'Versions' });

export const panel = (page: Page): Locator => page.getByRole('complementary', { name: 'Selected field' });

export const search = (page: Page): Locator => page.getByRole('searchbox', { name: 'Search names, values and paths' });

/** The app's own theme switch, in the menu on the left. */
export async function useTheme(page: Page, mode: 'light' | 'dark'): Promise<void> {
  const toggle = page.getByRole('switch');
  if ((await toggle.getAttribute('aria-checked')) !== String(mode === 'light')) await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', String(mode === 'light'));
}
