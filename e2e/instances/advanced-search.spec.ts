import { entitiesOf } from '../fixtures/addresses';
import { test, expect, workflow } from '../fixtures/testModel';
import { axeFindings, useTheme } from '../entity/entity';

test('Advanced search drawer accepts JSON and replaces table', async ({ page, order }) => {
  await page.goto(order.list);
  const rows = page.getByRole('row').filter({ has: page.getByRole('link') });
  // The demo's own order and this test's.
  await expect(rows.nth(1)).toBeVisible();

  await page.getByRole('button', { name: 'Advanced search', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Advanced search' });
  await drawer.getByRole('textbox').fill(
    JSON.stringify({
      type: 'group',
      operator: 'AND',
      conditions: [
        { type: 'simple', jsonPath: '$.orderNumber', operation: 'EQUALS', value: order.data.orderNumber },
      ],
    }),
  );
  await drawer.getByRole('button', { name: 'Search' }).click();

  await expect(drawer).toBeHidden();
  // The drawer gives the focus back to the button that opened it.
  await expect(page.getByRole('button', { name: 'Advanced search', exact: true })).toBeFocused();
  await expect(rows).toHaveCount(1);
  await expect(page.getByRole('row', { name: new RegExp(order.id) })).toBeVisible();
});

for (const mode of ['light', 'dark'] as const) {
  test(`axe finds nothing in the open drawer in the ${mode} theme`, async ({ page, order }) => {
    await page.goto(order.list);
    await useTheme(page, mode);
    // The colours change over 300 ms after the switch.
    await page.reload();
    await page.getByRole('button', { name: 'Advanced search', exact: true }).click();
    const link = page.getByRole('dialog', { name: 'Advanced search' }).getByRole('link', { name: 'Documentation' });
    await expect(link).toBeVisible();
    // axe sees the colours where they end once the drawer has come in.
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
    expect(await axeFindings(page)).toEqual([]);
    await link.hover();
    if (mode === 'light') await expect(link).toHaveCSS('text-decoration-line', 'underline');
  });
}

test('an advanced search with 1,090 matches comes page by page, to the last', async ({ page, cyoda, model }) => {
  test.setTimeout(180_000);
  // Not a multiple of 20: the last page has 10 rows, so it cannot pass for another page.
  const MATCHES = 1090;
  const PAGES = Math.ceil(MATCHES / 20);
  const LAST_ROWS = MATCHES - (PAGES - 1) * 20;
  await cyoda.importModel(model, '{"batch":"b","n":0}');
  await cyoda.importWorkflow(model, workflow('wf', { open: { transitions: [] } }));
  await cyoda.lockModel(model);
  const entities = Array.from({ length: MATCHES }, (_, n) => `{"batch":"b","n":${n}}`);
  await cyoda.createEntities(model, [...entities, '{"batch":"c","n":-1}']);

  await page.goto(entitiesOf(model));
  await page.getByRole('button', { name: 'Advanced search', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Advanced search' });
  await drawer.getByRole('textbox').fill(
    JSON.stringify({ type: 'group', operator: 'AND', conditions: [{ type: 'simple', jsonPath: '$.batch', operatorType: 'EQUALS', value: 'b' }] }),
  );
  await drawer.getByRole('button', { name: 'Search' }).click();

  // A direct search refuses more than 1,000 matches; this one runs in the background.
  const status = page.getByRole('status').filter({ hasText: /found$|Search/ });
  await expect(status).toHaveText('1,090 found', { timeout: 30_000 });
  const rows = page.getByRole('row').filter({ has: page.getByRole('link') });
  await expect(rows).toHaveCount(20);
  /** The entity ids of the rows shown, from the first cell. */
  const ids = () => rows.evaluateAll((all) => all.map((row) => row.querySelector('td')?.textContent ?? ''));
  const firstPage = await ids();
  expect(new Set(firstPage).size).toBe(20);
  /** The rows shown once they are another page's: none of the first page's ids. */
  const otherPage = async (count: number) => {
    await expect.poll(async () => (await ids()).filter((id) => !firstPage.includes(id)).length).toBe(count);
    await expect(rows).toHaveCount(count);
  };
  const pages = page.getByRole('navigation', { name: 'Pages of the result' });
  await expect(pages).toContainText(`Page 1 of ${PAGES}`);
  const button = (name: string) => pages.getByRole('button', { name, exact: true });
  await button('Next').click();
  await expect(pages).toContainText(`Page 2 of ${PAGES}`);
  await otherPage(20);

  // Last: the last page, and the button keeps the focus, now off.
  await button('Last').click();
  await expect(pages).toContainText(`Page ${PAGES} of ${PAGES}`);
  await otherPage(LAST_ROWS);
  await expect(rows.first()).toContainText(model.entityName);
  await expect(button('Last')).toHaveAttribute('aria-disabled', 'true');
  await expect(button('Next')).toHaveAttribute('aria-disabled', 'true');
  await expect(button('Last')).toBeFocused();

  // First, then the last page by its number, by keyboard.
  await button('First').press('Enter');
  await expect(pages).toContainText(`Page 1 of ${PAGES}`);
  await expect.poll(ids).toEqual(firstPage);
  await expect(button('First')).toBeFocused();
  const number = pages.getByRole('textbox', { name: 'Go to page' });
  await number.fill(String(PAGES));
  await number.press('Enter');
  await expect(pages).toContainText(`Page ${PAGES} of ${PAGES}`);
  await expect(number).toBeFocused();
  await otherPage(LAST_ROWS);

  // A page that is not there says so and goes nowhere.
  await number.fill(String(PAGES + 1));
  await number.press('Enter');
  await expect(pages.getByRole('alert')).toHaveText(`Enter a page from 1 to ${PAGES}.`);
  await expect(pages).toContainText(`Page ${PAGES} of ${PAGES}`);
  expect(await axeFindings(page)).toEqual([]);

  // Reload keeps the page: it is in the history entry, with the search.
  await page.reload();
  await expect(pages).toContainText(`Page ${PAGES} of ${PAGES}`);
  await otherPage(LAST_ROWS);
});

test('Advanced search opens again with the search in force, every digit', async ({ page, cyoda, model }) => {
  await cyoda.importModel(model, '{"amount":12345678901234567890,"code":"x"}');
  await cyoda.importWorkflow(model, workflow('wf', { open: { transitions: [] } }));
  await cyoda.lockModel(model);
  await cyoda.createEntities(model, ['{"amount":12345678901234567890,"code":"own"}', '{"amount":12345678901234567000,"code":"rounded"}']);
  await page.goto(entitiesOf(model));

  const open = page.getByRole('button', { name: 'Advanced search', exact: true });
  await open.click();
  const drawer = page.getByRole('dialog', { name: 'Advanced search' });
  // With no search yet, the example.
  await expect(drawer.getByRole('textbox')).toHaveValue(/"\$\.field"/);
  const typed = '{"type":"simple","jsonPath":"$.amount","operatorType":"EQUALS","value":12345678901234567890}';
  await drawer.getByRole('textbox').fill(typed);
  await drawer.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('status').filter({ hasText: /found$/ })).toHaveText('1 found');

  await open.click();
  const shown = '{\n  "type": "simple",\n  "jsonPath": "$.amount",\n  "operatorType": "EQUALS",\n  "value": 12345678901234567890\n}';
  await expect(drawer.getByRole('textbox')).toHaveValue(shown);
  await drawer.getByRole('button', { name: 'Cancel' }).click();
  // After a reload too: the search is kept in the tab.
  await page.reload();
  await expect(page.getByRole('status').filter({ hasText: /found$/ })).toHaveText('1 found');
  await open.click();
  await expect(drawer.getByRole('textbox')).toHaveValue(shown);
});
