import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../fixtures/testModel';
import { openEntity, row, search, storeEntity, tree } from './entity';

/**
 * An entity with 10,000 leaves, all open: typing in the search, selecting a
 * row and opening one reach the next painted frame in under 100 ms, the
 * median of 10 (spec section 13).
 */

const ELEMENTS = 1000;
const FIELDS = 10;
const LIMIT = 100;
const TIMES = 10;

function element(i: number): string {
  const fields = Array.from({ length: FIELDS }, (_, f) => (f % 2 === 0 ? `"f${f}":"value ${i}-${f}"` : `"f${f}":${i * FIELDS + f}`));
  return `{${fields.join(',')}}`;
}

/** Notes, for the next event of this type, the time from the event to the frame after it. */
function arm(page: Page, type: 'keydown' | 'click'): Promise<void> {
  return page.evaluate((type) => {
    const w = window as unknown as { frameTimes?: number[] };
    w.frameTimes ??= [];
    const on = (event: Event) => {
      window.removeEventListener(type, on, true);
      const start = event.timeStamp;
      // The frame callback runs once the work of the event is done; the timeout after it, once it is painted.
      requestAnimationFrame(() => setTimeout(() => w.frameTimes!.push(performance.now() - start), 0));
    };
    window.addEventListener(type, on, true);
  }, type);
}

async function measure(page: Page, type: 'keydown' | 'click', act: (i: number) => Promise<void>, before?: (i: number) => Promise<void>): Promise<number[]> {
  await page.evaluate(() => ((window as unknown as { frameTimes: number[] }).frameTimes = []));
  for (let i = 0; i < TIMES; i++) {
    if (before) await before(i);
    await arm(page, type);
    await act(i);
    await expect.poll(() => page.evaluate(() => (window as unknown as { frameTimes: number[] }).frameTimes.length)).toBe(i + 1);
    // Let deferred work settle, as between the steps of a person.
    await page.waitForTimeout(250);
  }
  return page.evaluate(() => (window as unknown as { frameTimes: number[] }).frameTimes);
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

test.use({ viewport: { width: 1440, height: 900 } });

test('with 10,000 leaves open, typing, selecting and opening paint within 100 ms', async ({ page, cyoda, model }) => {
  test.setTimeout(180_000);
  const data = `{"items":[${Array.from({ length: ELEMENTS }, (_, i) => element(i)).join(',')}]}`;
  const id = await storeEntity(cyoda, model, data, [`{"items":[${element(0)}]}`]);
  await openEntity(page, model, id);

  await page.getByRole('button', { name: 'Expand all' }).click();
  await expect(row(page, '$.items[0].f9')).toBeVisible();
  // Every element and its fields are rows: 1 + 1,000 + 10,000.
  await tree(page).focus();
  await page.keyboard.press('End');
  await expect(row(page, `$.items[${ELEMENTS - 1}].f9`)).toHaveAttribute('aria-selected', 'true');
  await expect(row(page, `$.items[${ELEMENTS - 1}].f9`)).toHaveAttribute('aria-posinset', String(FIELDS));
  await page.keyboard.press('Home');
  await expect(row(page, '$.items')).toHaveAttribute('aria-selected', 'true');

  const rows: Locator = tree(page).getByRole('treeitem');
  const selecting = await measure(page, 'click', (i) => rows.nth(i + 2).click());

  const typing = await measure(page, 'keydown', (i) => page.keyboard.press('value12-3'[i] ?? 'x'), async (i) => {
    if (i === 0) await search(page).click();
  });

  const name = row(page, '$.items[0]').getByTestId('name');
  const opening = await measure(
    page,
    'click',
    () => name.click(),
    async () => {
      await name.click();
      await expect(row(page, '$.items[0]')).toHaveAttribute('aria-expanded', 'false');
    },
  );
  await expect(row(page, '$.items[0]')).toHaveAttribute('aria-expanded', 'true');

  const report = { selecting, typing, opening };
  test.info().annotations.push({ type: 'frame times (ms)', description: JSON.stringify(report) });
  console.log('frame times (ms)', JSON.stringify(report));
  expect(median(selecting), 'selecting').toBeLessThan(LIMIT);
  expect(median(typing), 'typing').toBeLessThan(LIMIT);
  expect(median(opening), 'opening').toBeLessThan(LIMIT);
});
