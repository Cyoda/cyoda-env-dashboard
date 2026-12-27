import AxeBuilder from '@axe-core/playwright';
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

/** The address of an id alone, which the page puts under its model. `more` adds query parameters such as `&v=…`. */
export function entityUrl(id: string, more = ''): string {
  const query = more.replace(/^[?&]/, '');
  return `/entities/${id}${query ? `?${query}` : ''}`;
}

/** Opens the entity's page and waits for the tree. */
export async function openEntity(page: Page, id: string, more = ''): Promise<void> {
  await page.goto(entityUrl(id, more));
  await expect(tree(page)).toBeVisible();
}

export const tree = (page: Page): Locator => page.getByRole('tree', { name: 'Fields of the entity' });

/** The row of the field with this path, e.g. `$.customer.name`. */
export const row = (page: Page, id: string): Locator => tree(page).locator(`[role="treeitem"][data-id="${id}"]`);

export const versions = (page: Page): Locator => page.getByRole('listbox', { name: 'Versions' });

export const panel = (page: Page): Locator => page.getByRole('complementary', { name: 'Selected field' });

export const search = (page: Page): Locator => page.getByRole('searchbox', { name: 'Search names, values and paths' });

/** Opens the menu of the person at the right end of the bar. */
export async function personMenu(page: Page): Promise<Locator> {
  await page.locator('.person-menu').click();
  const menu = page.getByRole('menu').filter({ has: page.getByRole('menuitem', { name: 'Log out' }) });
  await expect(menu).toBeVisible();
  return menu;
}

/** Chooses the theme in the person's menu. */
export async function useTheme(page: Page, mode: 'light' | 'dark'): Promise<void> {
  const html = page.locator('html');
  if ((await html.getAttribute('data-theme')) !== mode) {
    const menu = await personMenu(page);
    await menu.getByRole('menuitem', { name: mode === 'light' ? 'Light theme' : 'Dark theme' }).click();
    await expect(menu).toBeHidden();
  }
  await expect(html).toHaveAttribute('data-theme', mode);
}

/** Presses Tab (or Shift+Tab) until the target has the focus. */
export async function tabTo(page: Page, target: Locator, backwards = false): Promise<void> {
  for (let i = 0; i < 80; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press(backwards ? 'Shift+Tab' : 'Tab');
  }
  throw new Error(`Tab never reached ${target}`);
}

/** Waits until what moves or changes colour on the page now has ended; endless ones, such as a spinner, are not waited for. */
export async function settled(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
}

/** What axe finds on the whole page, by rule and element. */
export async function axeFindings(page: Page): Promise<{ rule: string; targets: string[] }[]> {
  // Colours are measured where they end: a dialog fading in, or a button changing colour, is not done yet.
  await settled(page);
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze();
  return result.violations.map((v) => ({ rule: v.id, targets: v.nodes.map((n) => n.target.join(' ')) }));
}
