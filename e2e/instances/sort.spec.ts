import type { Locator, Page } from '@playwright/test';
import { entitiesOf, entityOf } from '../fixtures/addresses';
import { test, expect } from '../fixtures/testModel';
import { axeFindings, openEntity, row, storeEntity } from '../entity/entity';

/** Sorting the list and the results of a search: cyoda-go sorts, page by page. Every test has a model of its own. */

test.use({ viewport: { width: 1440, height: 900 } });

const COUNT = 23;
const data = (n: number) => `{"code":"c","n":${n},"legs":[{"mode":"SEA"}]}`;

/** One entity after the other, so that each has a later creation time. Answers their ids, oldest first. */
async function entities(cyoda: Parameters<typeof storeEntity>[0], model: Parameters<typeof storeEntity>[1]): Promise<string[]> {
  const ids = [await storeEntity(cyoda, model, data(0))];
  for (let n = 1; n < COUNT; n++) ids.push(await cyoda.createEntity(model, data(n)));
  return ids;
}

const rows = (page: Page): Locator => page.getByRole('row').filter({ has: page.getByRole('link') });
/** The entity ids of the rows shown, in their order. */
const shownIds = (page: Page) => rows(page).evaluateAll((all) => all.map((r) => r.querySelector('a')?.textContent ?? ''));
const found = (page: Page): Locator => page.getByRole('status').filter({ hasText: /found$|Search/ });
const pages = (page: Page): Locator => page.getByRole('navigation', { name: 'Pages of the result' });
const header = (page: Page, name: string): Locator => page.getByRole('columnheader', { name, exact: true });

test('sorted by Created, descending, the newest come first across the pages; a third click is the plain list again', async ({ page, cyoda, model }) => {
  test.setTimeout(120_000);
  const ids = await entities(cyoda, model);
  const newest = [...ids].reverse();
  await page.goto(entitiesOf(model));
  await expect(rows(page)).toHaveCount(20);
  await expect(header(page, 'Entity')).not.toHaveAttribute('tabindex');

  const submitted = page.waitForRequest((r) => r.method() === 'POST' && r.url().includes('/search/async/'));
  await header(page, 'Created').click();
  // The plain list, sorted, is a search of every entity: cyoda-go sorts only a search.
  const first = await submitted;
  expect(new URL(first.url()).searchParams.getAll('sort')).toEqual(['@creationDate:asc']);
  expect(first.postData()).toBe('{"type":"group","operator":"AND","conditions":[]}');
  await expect(found(page)).toHaveText(`${COUNT} found`);
  await expect(page.getByRole('list', { name: 'Conditions' })).toHaveCount(0);
  await expect.poll(() => shownIds(page)).toEqual(ids.slice(0, 20));

  // By keyboard: Enter on the header sorts it the other way.
  await header(page, 'Created').focus();
  await page.keyboard.press('Enter');
  await expect(header(page, 'Created')).toHaveAttribute('aria-sort', 'descending');
  await expect(header(page, 'Created')).toBeFocused();
  await expect(found(page)).toHaveText(`${COUNT} found`);
  await expect.poll(() => shownIds(page)).toEqual(newest.slice(0, 20));
  await pages(page).getByRole('button', { name: 'Next', exact: true }).click();
  await expect(pages(page)).toContainText('Page 2 of 2');
  await expect.poll(() => shownIds(page)).toEqual(newest.slice(20));
  expect(await axeFindings(page)).toEqual([]);

  // Reload and Back from an entity keep the sort and the page.
  await page.reload();
  await expect(header(page, 'Created')).toHaveAttribute('aria-sort', 'descending');
  await expect(pages(page)).toContainText('Page 2 of 2');
  await expect.poll(() => shownIds(page)).toEqual(newest.slice(20));
  await rows(page).first().getByRole('cell').nth(2).click();
  await expect(page).toHaveURL(entityOf(model, newest[20]));
  await page.getByRole('link', { name: 'Back to entities' }).first().click();
  await expect(header(page, 'Created')).toHaveAttribute('aria-sort', 'descending');
  await expect(pages(page)).toContainText('Page 2 of 2');
  await expect.poll(() => shownIds(page)).toEqual(newest.slice(20));

  await header(page, 'Created').click();
  await expect(header(page, 'Created')).not.toHaveAttribute('aria-sort');
  await expect(found(page)).toHaveCount(0);
  await expect(page.getByText('Page 1', { exact: true })).toBeVisible();
  await expect(rows(page)).toHaveCount(20);
});

test('a searched field is sorted by its path; a field in a list is not offered', async ({ page, cyoda, model }) => {
  test.setTimeout(120_000);
  const ids = await entities(cyoda, model);
  await openEntity(page, ids[0]);
  await page.getByRole('button', { name: 'Expand all' }).click();
  for (const field of ['$.n', '$.code', '$.legs[0].mode']) await row(page, field).locator('.entity-tree__pick').click();
  await page.getByRole('region', { name: 'Find entities' }).getByRole('button', { name: 'Show them' }).click();
  await expect(found(page)).toHaveText('1 found');
  // Without the condition on n, its column stays.
  await page.getByRole('button', { name: 'Remove $.n = 0' }).click();
  await expect(found(page)).toHaveText(`${COUNT} found`);

  await expect(header(page, 'legs[*].mode')).not.toHaveAttribute('tabindex');
  await expect(header(page, 'legs[*].mode')).not.toHaveClass(/ant-table-column-has-sorters/);
  await header(page, 'legs[*].mode').click();
  await expect(found(page)).toHaveText(`${COUNT} found`);

  const submitted = page.waitForRequest((r) => r.method() === 'POST' && r.url().includes('/search/async/'));
  await header(page, 'n').click();
  await header(page, 'n').click();
  await expect(header(page, 'n')).toHaveAttribute('aria-sort', 'descending');
  expect(new URL((await submitted).url()).searchParams.getAll('sort')).toEqual(['$.n:asc']);
  await expect(found(page)).toHaveText(`${COUNT} found`);
  const ns = () => rows(page).evaluateAll((all) => all.map((r) => r.querySelector('td code')?.textContent ?? ''));
  await expect.poll(ns).toEqual(Array.from({ length: 20 }, (_, i) => String(COUNT - 1 - i)));
  // The conditions stay as they were.
  await expect(page.getByRole('list', { name: 'Conditions' }).getByRole('listitem')).toHaveText(['$.code = "c"', '$.legs[*].mode = "SEA"']);
});
