import { test, expect, workflow } from '../fixtures/testModel';

test('Advanced Search drawer accepts JSON and replaces table', async ({ page, order }) => {
  await page.goto(order.list);
  const rows = page.getByRole('button', { name: 'Open' });
  // The demo's own order and this test's.
  await expect(rows.nth(1)).toBeVisible();

  await page.getByRole('button', { name: 'Advanced' }).click();
  const drawer = page.getByRole('dialog', { name: 'Advanced Search' });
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
  await expect(rows).toHaveCount(1);
  await expect(page.getByRole('row', { name: new RegExp(order.id) })).toBeVisible();
});

test('an advanced search with 1,100 matches comes page by page, to the last', async ({ page, cyoda, model }) => {
  test.setTimeout(180_000);
  const MATCHES = 1100;
  const PAGES = MATCHES / 20;
  await cyoda.importModel(model, '{"batch":"b","n":0}');
  await cyoda.importWorkflow(model, workflow('wf', { open: { transitions: [] } }));
  await cyoda.lockModel(model);
  const entities = Array.from({ length: MATCHES }, (_, n) => `{"batch":"b","n":${n}}`);
  await cyoda.createEntities(model, [...entities, '{"batch":"c","n":-1}']);

  await page.goto(`/instances?entityName=${model.entityName}&modelVersion=${model.modelVersion}`);
  await page.getByRole('button', { name: 'Advanced' }).click();
  const drawer = page.getByRole('dialog', { name: 'Advanced Search' });
  await drawer.getByRole('textbox').fill(
    JSON.stringify({ type: 'group', operator: 'AND', conditions: [{ type: 'simple', jsonPath: '$.batch', operatorType: 'EQUALS', value: 'b' }] }),
  );
  await drawer.getByRole('button', { name: 'Search' }).click();

  // A direct search refuses more than 1,000 matches; this one runs in the background.
  const status = page.getByRole('status').filter({ hasText: /found$|Search/ });
  await expect(status).toHaveText('1,100 found', { timeout: 30_000 });
  const rows = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Open' }) });
  await expect(rows).toHaveCount(20);
  await expect(page.getByText(`Page 1 of ${PAGES}`)).toBeVisible();

  const next = page.getByRole('button', { name: 'Next' });
  for (let at = 2; at <= PAGES; at++) {
    await next.click();
    await expect(page.getByText(`Page ${at} of ${PAGES}`)).toBeVisible();
  }
  await expect(next).toBeDisabled();
  await expect(rows).toHaveCount(20);
  await expect(rows.first()).toContainText(model.entityName);

  // Reload keeps the page: it is in the history entry, with the search.
  await page.reload();
  await expect(page.getByText(`Page ${PAGES} of ${PAGES}`)).toBeVisible();
  await expect(rows).toHaveCount(20);
});
