import type { Locator, Page } from '@playwright/test';
import { test, expect, workflow } from '../fixtures/testModel';
import { axeFindings, useTheme } from '../entity/entity';

/** Instances fills the window: the table's body scrolls inside, and the controls around it stay in view. */

const rows = (page: Page): Locator => page.getByRole('row').filter({ has: page.getByRole('link') });
const body = (page: Page): Locator => page.locator('.instances-page .ant-table-body');
/** How far the window scrolls, down and sideways. */
const windowScroll = (page: Page) =>
  page.evaluate(() => ({
    down: document.documentElement.scrollHeight - window.innerHeight,
    sideways: document.documentElement.scrollWidth - window.innerWidth,
  }));
const bodyBox = (page: Page) => body(page).evaluate((el) => ({ client: el.clientHeight, scroll: el.scrollHeight }));

test('at 1440×900 the table fits the window: the pages control is in view, without scrolling; the body scrolls inside', async ({ page, cyoda, model }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await cyoda.importModel(model, '{"code":"c","n":0}');
  await cyoda.importWorkflow(model, workflow('wf', { open: { transitions: [] } }));
  await cyoda.lockModel(model);
  await cyoda.createEntities(model, Array.from({ length: 45 }, (_, n) => `{"code":"c","n":${n}}`));
  await page.goto(`/instances?entityName=${model.entityName}&modelVersion=${model.modelVersion}`);

  // The plain list.
  await expect(rows(page)).toHaveCount(20);
  const next = page.getByRole('button', { name: 'Next', exact: true });
  await expect(next).toBeInViewport({ ratio: 1 });
  expect((await windowScroll(page)).down).toBeLessThanOrEqual(0);
  const plain = await bodyBox(page);
  expect(plain.scroll).toBeGreaterThan(plain.client);
  expect(plain.client).toBeGreaterThanOrEqual(280);
  // The content card has 24 px above and below on a page that fills the window.
  await expect(page.locator('.content-wrapper')).toHaveCSS('padding-top', '24px');
  await expect(page.locator('.content-wrapper')).toHaveCSS('padding-left', '48px');

  // The results of a search: chips, the status line and the pages stay in view too.
  await page.getByRole('button', { name: 'Advanced search', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Advanced search' });
  await drawer.getByRole('textbox').fill('{"type":"simple","jsonPath":"$.code","operatorType":"EQUALS","value":"c"}');
  await drawer.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('status').filter({ hasText: /found$/ })).toHaveText('45 found');
  await expect(rows(page)).toHaveCount(20);
  const pages = page.getByRole('navigation', { name: 'Pages of the result' });
  await expect(pages).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('list', { name: 'Conditions' })).toBeInViewport({ ratio: 1 });
  expect((await windowScroll(page)).down).toBeLessThanOrEqual(0);
  const found = await bodyBox(page);
  expect(found.scroll).toBeGreaterThan(found.client);

  // The last row can be scrolled to inside the table.
  await rows(page).last().scrollIntoViewIfNeeded();
  await expect(rows(page).last()).toBeInViewport();
  expect((await windowScroll(page)).down).toBeLessThanOrEqual(0);

  // A taller window gives the table the room.
  await page.setViewportSize({ width: 1440, height: 1100 });
  await expect.poll(async () => (await bodyBox(page)).client).toBeGreaterThan(found.client + 150);
  await expect(pages).toBeInViewport({ ratio: 1 });
  expect((await windowScroll(page)).down).toBeLessThanOrEqual(0);
});

test('other pages keep their padding', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/workflows');
  await expect(page.locator('.content-wrapper')).toHaveCSS('padding-top', '48px');
});

test('at 390×800 the table keeps room, the page scrolls down to the pages, and nothing sideways', async ({ page, order }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(order.list);
  await expect(rows(page).first()).toBeVisible();
  // The demo has few orders: their rows are short of the room the table has.
  expect(await page.locator('.instances-page__table').evaluate((el) => el.clientHeight)).toBeGreaterThanOrEqual(280);
  const prev = page.getByRole('button', { name: 'Prev', exact: true });
  await prev.scrollIntoViewIfNeeded();
  await expect(prev).toBeInViewport();
  expect((await windowScroll(page)).sideways).toBeLessThanOrEqual(0);
});

for (const mode of ['light', 'dark'] as const) {
  test(`${mode}: the list, its links and its sorted headers pass axe`, async ({ page, order }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(order.list);
    await expect(rows(page).first()).toBeVisible();
    await useTheme(page, mode);
    expect(await axeFindings(page)).toEqual([]);
    const created = page.getByRole('columnheader', { name: 'Created', exact: true });
    await created.click();
    await expect(created).toHaveAttribute('aria-sort', 'ascending');
    await expect(page.getByRole('status').filter({ hasText: /found$/ })).toBeVisible();
    await expect(rows(page).first()).toBeVisible();
    // The link of the first row has the focus, as by Tab.
    await rows(page).first().getByRole('link').focus();
    expect(await axeFindings(page)).toEqual([]);
  });
}
