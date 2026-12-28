import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { storeEntity, tabTo } from '../entity/entity';
import { entitiesOf, schemaOf } from '../fixtures/addresses';
import { test, expect } from '../fixtures/testModel';

/** What a model looks like, and the way from a field to the entities that have a value in it. */

const SAMPLE = '{"code":"A1","n":1,"10":1,"9":1,"legs":[{"m":"SEA"}],"x":[1]}';
const heading = (page: Page) => page.getByRole('main').getByRole('heading', { level: 1, name: 'Schema', exact: true });
const view = (page: Page, name: string) => page.getByRole('radiogroup', { name: 'View' }).getByRole('radio', { name });
const code = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const rowOf = (page: Page, path: string) => page.getByRole('row').filter({ has: page.getByText(path, { exact: true }) });

test.use({ viewport: { width: 1440, height: 900 } });

test('shows the fields, and the JSON Schema as cyoda-go sent it', async ({ page, cyoda, model }) => {
  await storeEntity(cyoda, model, SAMPLE);
  await page.goto('/models');
  await page.getByRole('link', { name: `Schema of ${model.entityName} 1` }).click();
  await expect(page).toHaveURL(schemaOf(model));
  await expect(heading(page)).toBeFocused();
  await expect(rowOf(page, '$.legs')).toContainText('ARRAY of OBJECT');
  await expect(rowOf(page, '$.legs[*].m')).toContainText('STRING');
  await expect(page.getByText(/This model is not locked/)).toHaveCount(0);

  await page.getByRole('radiogroup', { name: 'View' }).getByText('JSON Schema').click();
  await expect(page).toHaveURL(`${schemaOf(model)}?view=json`);
  const text = await cyoda.exportModel(model, 'JSON_SCHEMA');
  await expect(code(page, 'JSON Schema')).toBeVisible();
  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download' }).click();
  const file = await saving;
  expect(file.suggestedFilename()).toBe(`${model.entityName}.1.schema.json`);
  const saved = readFileSync(await file.path(), 'utf8');
  // No text of this model has a blank in it.
  expect(saved.replace(/\s/g, '')).toBe(text.replace(/\s/g, ''));
  expect(saved.indexOf('"10"')).toBeGreaterThan(0);
  expect(saved.indexOf('"10"')).toBeLessThan(saved.indexOf('"9"'));

  await page.goBack();
  await expect(rowOf(page, '$.code')).toBeVisible();
});

test('from a field to the entities with a value in it, by keyboard alone', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, SAMPLE);
  for (const [path, value] of [['$.legs[*].m', 'SEA'], ['$.n', '1']]) {
    await page.goto(schemaOf(model));
    await expect(rowOf(page, path)).toBeVisible();
    await tabTo(page, page.getByRole('link', { name: `Search by this: ${path}`, exact: true }));
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(entitiesOf(model));
    const drawer = page.getByRole('dialog', { name: 'Advanced search' });
    await expect(drawer.getByRole('textbox')).toBeFocused();
    await expect(drawer.getByRole('button', { name: 'Search' })).toBeDisabled();
    await page.keyboard.type(value);
    await tabTo(page, drawer.getByRole('button', { name: 'Search' }));
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status').filter({ hasText: /found$/ })).toHaveText('1 found');
    await expect(page.getByRole('link', { name: id })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('link', { name: id })).toBeVisible();
    await expect(drawer).toBeHidden();
  }
});

test('says that a model is not locked', async ({ page, model }) => {
  await page.goto(schemaOf(model));
  await expect(page.getByText('This model is not locked. Its fields may still change.')).toBeVisible();
});

test('a JSON Schema that cannot be loaded leaves the other views working', async ({ page, model }) => {
  let broken = true;
  await page.route('**/api/model/export/JSON_SCHEMA/**', (route) =>
    broken ? route.fulfill({ status: 500, contentType: 'application/problem+json', body: '{"detail":"out of order"}' }) : route.continue(),
  );
  await page.goto(`${schemaOf(model)}?view=json`);
  await expect(page.getByText('The JSON Schema could not be loaded.')).toBeVisible();
  await expect(page.getByText('out of order')).toBeVisible();
  await page.getByRole('radiogroup', { name: 'View' }).getByText('Fields').click();
  await expect(rowOf(page, '$.name')).toBeVisible();
  // Shown again it is read again, and fails again.
  await page.goBack();
  await expect(page.getByText('out of order')).toBeVisible();
  broken = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(code(page, 'JSON Schema')).toBeVisible();
  await expect(view(page, 'JSON Schema')).toBeChecked();
});

test('at 390 px a field deep in the model keeps its name readable and its search in view', async ({ page, cyoda, model }) => {
  let sample: object = { aFieldWithARatherLongName_0123456789: 'x' };
  for (let i = 0; i < 25; i++) sample = { [`level${i}`]: sample };
  await cyoda.importModel(model, sample);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(schemaOf(model));
  const search = page.getByRole('link', { name: /^Search by this: .*aFieldWithARatherLongName/ });
  await search.scrollIntoViewIfNeeded();
  const link = (await search.boundingBox())!;
  expect(link.x + link.width).toBeLessThanOrEqual(390);
  const name = (await page.getByText('aFieldWithARatherLongName_0123456789', { exact: true }).boundingBox())!;
  expect(name.width).toBeGreaterThan(60);
});
