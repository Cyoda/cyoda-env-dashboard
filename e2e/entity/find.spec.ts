import type { Locator, Page } from '@playwright/test';
import { entitiesOf, entityOf } from '../fixtures/addresses';
import { test, expect } from '../fixtures/testModel';
import { axeFindings, openEntity, panel, row, storeEntity, tabTo, tree, useTheme, versions } from './entity';

/**
 * Finding entities with the same values (section 7 of the design): tick values in the viewer, read the
 * number in the tray, and see them in the list of entities, page by page. Every test has a model of its own.
 */

const AIM = '{"code":"A1","legs":[{"from":"LHR","to":"JFK"},{"from":"JFK","to":"SFO"}],"note":"aim"}';
/** Meets both conditions, JFK in another element. */
const ALSO = '{"code":"A1","legs":[{"from":"JFK","to":"LHR"}],"note":"also"}';
/** Another code. */
const OTHER_CODE = '{"code":"B2","legs":[{"from":"JFK","to":"SFO"}],"note":"other code"}';
/** No leg from JFK. */
const NO_JFK = '{"code":"A1","legs":[{"from":"LHR","to":"CDG"}],"note":"no JFK"}';

test.use({ viewport: { width: 1440, height: 900 } });

const tray = (page: Page): Locator => page.getByRole('region', { name: 'Find entities' });
const count = (page: Page): Locator => tray(page).getByRole('status');
const chips = (page: Page): Locator => page.getByRole('list', { name: 'Conditions' });
/** The line of the list that says how far the search has come. */
const found = (page: Page): Locator => page.locator('main').getByRole('status').filter({ hasText: /found$|Search/ });

/** Ticks a row with the mouse, by its box. */
const tick = (page: Page, id: string) => row(page, id).locator('.entity-tree__pick').click();

/** The model and its four entities; answers the ids by note. */
async function fourEntities(cyoda: Parameters<typeof storeEntity>[0], model: Parameters<typeof storeEntity>[1]) {
  const aim = await storeEntity(cyoda, model, AIM);
  const [also, otherCode, noJfk] = await cyoda.createEntities(model, [ALSO, OTHER_CODE, NO_JFK]);
  return { aim, also, otherCode, noJfk };
}

test('ticks a value and a field in a list, counts, shows them in the list and opens one', async ({ page, cyoda, model }) => {
  const ids = await fourEntities(cyoda, model);
  await openEntity(page, ids.aim);
  await page.getByRole('button', { name: 'Expand all' }).click();

  await tick(page, '$.code');
  await expect(row(page, '$.code')).toHaveAttribute('aria-checked', 'true');
  await expect(chips(page).getByRole('listitem')).toHaveText(['$.code = "A1"']);
  await expect(count(page)).toHaveText('3 entities match');

  // In any element of the list, by default.
  await tick(page, '$.legs[1].from');
  await expect(chips(page).getByRole('listitem').nth(1)).toContainText('$.legs[*].from = "JFK"');
  await expect(count(page)).toHaveText('2 entities match');

  // At this position only: the other entity has JFK in its first element.
  // The box of antd's select takes the click, for its input.
  const where = tray(page).locator('.ant-select').filter({ has: page.getByRole('combobox', { name: 'Where in the list' }) });
  await where.click();
  await page.getByRole('option', { name: 'at this position' }).click();
  await expect(chips(page).getByRole('listitem').nth(1)).toContainText('$.legs[1].from = "JFK"');
  await expect(count(page)).toHaveText('1 entity matches');
  await where.click();
  await page.getByRole('option', { name: 'in any element' }).click();
  await expect(count(page)).toHaveText('2 entities match');

  await tray(page).getByRole('button', { name: 'Show them' }).click();
  await expect(page).toHaveURL(entitiesOf(model));
  // No value in the address.
  expect(page.url()).not.toContain('A1');
  await expect(chips(page).getByRole('listitem')).toHaveText(['$.code = "A1"', '$.legs[*].from = "JFK"']);
  await expect(found(page)).toHaveText('2 found');
  const results = page.getByRole('row').filter({ has: page.getByRole('link') });
  await expect(results).toHaveCount(2);
  // The searched fields are columns, as cyoda-go stored them.
  await expect(page.getByRole('columnheader', { name: 'code' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'legs[*].from' })).toBeVisible();
  const also = page.getByRole('row', { name: new RegExp(ids.also) });
  await expect(also).toContainText('"JFK"');
  await expect(page.getByRole('row', { name: new RegExp(ids.aim) })).toContainText('"LHR", "JFK"');

  // A click on the row opens the entity.
  await also.getByRole('cell').nth(2).click();
  await expect(page).toHaveURL(entityOf(model, ids.also));
  await expect(row(page, '$.note').getByTestId('value')).toHaveText('"also"');

  // The page's own way back comes to the same result, chips and all.
  await page.getByRole('link', { name: 'Back to entities' }).click();
  await expect(page).toHaveURL(entitiesOf(model));
  await expect(chips(page).getByRole('listitem')).toHaveText(['$.code = "A1"', '$.legs[*].from = "JFK"']);
  await expect(found(page)).toHaveText('2 found');
  await expect(results).toHaveCount(2);

  // So does the browser's Back.
  await page.getByRole('row', { name: new RegExp(ids.also) }).getByRole('link', { name: ids.also }).click();
  await expect(row(page, '$.note').getByTestId('value')).toHaveText('"also"');
  await page.goBack();
  await expect(found(page)).toHaveText('2 found');
  await expect(results).toHaveCount(2);

  // Advanced search starts with these conditions, and what it says takes their place.
  await page.getByRole('button', { name: 'Advanced search' }).click();
  const drawer = page.getByRole('dialog', { name: 'Advanced search' });
  const typed = drawer.getByRole('textbox', { name: 'Search criterion' });
  const criterion = JSON.parse(await typed.inputValue());
  expect(criterion.conditions.map((c: { jsonPath: string; value: string }) => [c.jsonPath, c.value])).toEqual([
    ['$.code', 'A1'],
    ['$.legs[*].from', 'JFK'],
  ]);
  criterion.conditions[0].value = 'B2';
  await typed.fill(JSON.stringify(criterion));
  await drawer.getByRole('button', { name: 'Search' }).click();
  await expect(chips(page).getByRole('listitem')).toHaveText(['$.legs[*].from = "JFK"', /^Advanced search/]);
  await expect(found(page)).toHaveText('1 found');
  await expect(page.getByRole('row', { name: new RegExp(ids.otherCode) })).toBeVisible();
});

test('12345678901234567890 finds only its own entity, not one a rounded number would', async ({ page, cyoda, model }) => {
  const own = await storeEntity(cyoda, model, '{"amount":12345678901234567890,"code":"own"}');
  // All are 12345678901234567000 as a JavaScript number: a rounded count would say 3 or 2, not 1.
  await cyoda.createEntities(model, [
    '{"amount":12345678901234567891,"code":"near"}',
    '{"amount":12345678901234567000,"code":"rounded"}',
    '{"amount":12345678901234567000,"code":"rounded too"}',
  ]);
  await openEntity(page, own);

  await tick(page, '$.amount');
  await expect(chips(page).getByRole('listitem')).toHaveText(['$.amount = 12345678901234567890']);
  await expect(count(page)).toHaveText('1 entity matches');

  await tray(page).getByRole('button', { name: 'Show them' }).click();
  await expect(found(page)).toHaveText('1 found');
  const results = page.getByRole('row').filter({ has: page.getByRole('link') });
  await expect(results).toHaveCount(1);
  await expect(results).toContainText(own);
  await expect(results).toContainText('12345678901234567890');

  // Back to the entity: the tray is as it was, every digit, also after a reload.
  await page.goBack();
  await expect(chips(page).getByRole('listitem')).toHaveText(['$.amount = 12345678901234567890']);
  await expect(count(page)).toHaveText('1 entity matches');
  await expect(row(page, '$.amount')).toHaveAttribute('aria-checked', 'true');
  await page.reload();
  await expect(chips(page).getByRole('listitem')).toHaveText(['$.amount = 12345678901234567890']);
  await expect(count(page)).toHaveText('1 entity matches');
});

test('the tray works by keyboard alone, and the focus never gets lost', async ({ page, cyoda, model }) => {
  const ids = await fourEntities(cyoda, model);
  await openEntity(page, ids.aim);

  // In the tree, Space ticks the selected row.
  await tabTo(page, tree(page));
  await page.keyboard.press('Home');
  await expect(row(page, '$.code')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Space');
  await expect(row(page, '$.code')).toHaveAttribute('aria-checked', 'true');
  await expect(count(page)).toHaveText('3 entities match');
  // $.legs, opened, its first element, opened, its first field.
  for (const key of ['ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight']) await page.keyboard.press(key);
  await expect(row(page, '$.legs[0].from')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Space');
  await expect(chips(page).getByRole('listitem')).toHaveCount(2);
  await expect(tree(page)).toBeFocused();
  await expect(count(page)).toHaveText('2 entities match');

  // The state is a condition on request.
  const state = tray(page).getByRole('button', { name: 'and state = open' });
  await tabTo(page, state);
  await page.keyboard.press('Enter');
  await expect(chips(page).getByRole('listitem')).toHaveCount(3);
  await expect(chips(page).getByRole('listitem').nth(2)).toHaveText('state = open');
  // The button that added it goes: the focus goes to the condition.
  await expect(tray(page).getByRole('button', { name: 'Remove state = open' })).toBeFocused();

  // A removed condition hands the focus to the one in its place.
  const removeCode = tray(page).getByRole('button', { name: 'Remove $.code = "A1"' });
  await tabTo(page, removeCode, true);
  await page.keyboard.press('Enter');
  await expect(chips(page).getByRole('listitem')).toHaveCount(2);
  await expect(tray(page).getByRole('button', { name: 'Remove $.legs[*].from = "LHR"' })).toBeFocused();
  await expect(count(page)).toHaveText('2 entities match');

  await tabTo(page, tray(page).getByRole('button', { name: 'Show them' }));
  await page.keyboard.press('Enter');
  await expect(found(page)).toHaveText('2 found');

  // In the list too: the focus goes to the chip in place of a removed one, after the last to the id search.
  await tabTo(page, page.getByRole('button', { name: 'Remove $.legs[*].from = "LHR"' }));
  await page.keyboard.press('Enter');
  const removeState = page.getByRole('button', { name: 'Remove state = open' });
  await expect(removeState).toBeFocused();
  await expect(found(page)).toHaveText('4 found');

  const open = page.getByRole('row', { name: new RegExp(ids.noJfk) }).getByRole('link', { name: ids.noJfk });
  await tabTo(page, open);
  await page.keyboard.press('Enter');
  await expect(row(page, '$.note').getByTestId('value')).toHaveText('"no JFK"');
});

for (const mode of ['light', 'dark'] as const) {
  test(`axe finds nothing in the ${mode} theme: the tray and the results`, async ({ page, cyoda, model }) => {
    const ids = await fourEntities(cyoda, model);
    await cyoda.updateEntity(ids.aim, AIM.replace('"aim"', '"aim again"'));
    await openEntity(page, ids.aim);
    await useTheme(page, mode);
    await page.getByRole('button', { name: 'Expand all' }).click();

    // Two conditions in one list, one of them from another version: every part of the tray shows.
    await tick(page, '$.legs[0].from');
    await versions(page).getByRole('option', { name: /^Version 1,/ }).click();
    await expect(row(page, '$.note').getByTestId('value')).toHaveText('"aim"');
    await tick(page, '$.legs[1].from');
    await expect(tray(page)).toContainText('These may be met by different elements of legs.');
    await expect(tray(page)).toContainText('from version 2');
    await expect(count(page)).toHaveText('1 entity matches');
    expect(await axeFindings(page), 'tray').toEqual([]);

    await tray(page).getByRole('button', { name: 'Show them' }).click();
    await expect(found(page)).toHaveText('1 found');
    expect(await axeFindings(page), 'results').toEqual([]);
  });
}

/** An entity with more fields than the window has room for: the tree scrolls inside its box. */
const MANY = JSON.stringify({
  code: 'A1',
  ...Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`f${String(i).padStart(2, '0')}`, `v${i}`])),
});

/** The bottom of the bar, which stays at the top. */
async function headerBottom(page: Page): Promise<number> {
  const box = (await page.locator('.app-bar').boundingBox())!;
  return box.y + box.height;
}

test('at 1440 x 900 the page fits the window: with a field added from the side panel, Show them is in view without scrolling', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, MANY);
  await openEntity(page, id);
  await row(page, '$.code').click();
  await panel(page).getByRole('button', { name: 'Find matches', pressed: false }).click();
  const find = panel(page).getByRole('button', { name: 'Find matches', pressed: true });
  await expect(find).toBeFocused();
  // It looks pressed: in the colour of the selected row.
  await expect(find).toHaveCSS('background-color', await row(page, '$.code').evaluate((el) => getComputedStyle(el).backgroundColor));
  await expect(count(page)).toHaveText('1 entity matches');

  // The window does not scroll: the tree and the side panel scroll inside, and the tray is in view.
  expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(0);
  await expect(tray(page).getByRole('button', { name: 'Show them' })).toBeInViewport({ ratio: 1 });
  const scroller = tree(page);
  expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  expect((await page.locator('.entity-page__data').boundingBox())!.height).toBeGreaterThanOrEqual(280);
  // Below the data and the side panel, not over them.
  const trayTop = (await tray(page).boundingBox())!.y;
  for (const box of [page.locator('.entity-page__data'), panel(page)]) {
    const b = (await box.boundingBox())!;
    expect(b.y + b.height).toBeLessThanOrEqual(trayTop);
  }

  // Taking it back from the side panel closes the tray.
  await panel(page).getByRole('button', { name: 'Find matches', pressed: true }).click();
  await expect(tray(page)).toHaveCount(0);
  await expect(row(page, '$.code')).toHaveAttribute('aria-checked', 'false');
});

test('in a low window the page scrolls, the tray stays at the bottom of the window, and the data keeps 280 px', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, MANY);
  await page.setViewportSize({ width: 1440, height: 600 });
  await openEntity(page, id);
  await tick(page, '$.code');
  await expect(count(page)).toHaveText('1 entity matches');
  expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeGreaterThan(0);
  await expect(tray(page).getByRole('button', { name: 'Show them' })).toBeInViewport({ ratio: 1 });
  expect((await page.locator('.entity-page__data').boundingBox())!.height).toBeGreaterThanOrEqual(280);
  // At the end of the page the tray is below the data.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const data = (await page.locator('.entity-page__data').boundingBox())!;
  expect(data.y + data.height).toBeLessThanOrEqual((await tray(page).boundingBox())!.y);
});

test('at 390 px the tray stays at the bottom of the window and leaves room for the last rows', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, MANY);
  await page.setViewportSize({ width: 390, height: 800 });
  await openEntity(page, id);
  await tick(page, '$.code');
  await expect(count(page)).toHaveText('1 entity matches');
  // At the top of the page the tray is at the bottom of the window.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(tray(page).getByRole('button', { name: 'Show them' })).toBeInViewport({ ratio: 1 });
  const atTop = (await tray(page).boundingBox())!;
  expect(atTop.y + atTop.height).toBeCloseTo(800, 0);

  // The data fits between the header and the tray: scrolled to its top, nothing of it is under the tray.
  const top = await headerBottom(page);
  const data = page.locator('.entity-page__data');
  await page.evaluate(([y]) => window.scrollBy(0, y), [(await data.boundingBox())!.y - top]);
  const box = (await data.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(top - 1);
  expect(box.y + box.height).toBeLessThanOrEqual((await tray(page).boundingBox())!.y + 1);

  // The last row, scrolled to, is above the tray.
  await tree(page).focus();
  await page.keyboard.press('End');
  const last = row(page, '$.f59');
  await expect(last).toHaveAttribute('aria-selected', 'true');
  await last.evaluate((el) => el.scrollIntoView({ block: 'nearest' }));
  const lastBox = (await last.boundingBox())!;
  expect(lastBox.y + lastBox.height).toBeLessThanOrEqual((await tray(page).boundingBox())!.y + 1);
  expect(lastBox.y).toBeGreaterThanOrEqual(top - 1);
});

test('at 1100 px with the tray open, the tree keeps its types beside the list and the side panel', async ({ page, cyoda, model }) => {
  const ids = await fourEntities(cyoda, model);
  await cyoda.updateEntity(ids.aim, AIM.replace('"aim"', '"aim again"'));
  await page.setViewportSize({ width: 1100, height: 800 });
  await openEntity(page, ids.aim, `&field=${encodeURIComponent('$.code')}`);
  await page.locator('label').filter({ has: page.getByRole('radio', { name: 'List' }) }).click();
  await expect(versions(page)).toHaveAttribute('aria-orientation', 'vertical');

  await tick(page, '$.code');
  await tick(page, '$.note');
  await expect(count(page)).toHaveText('1 entity matches');
  await expect(page.getByRole('complementary', { name: 'Selected field' })).toBeVisible();
  await expect(row(page, '$.code').getByTestId('types')).toBeVisible();
  await expect(row(page, '$.code').getByTestId('types')).toHaveText('STRING');
  await expect(page.locator('.entity-tree__head > :nth-child(3)')).toBeVisible();
  // Neither the page nor the tray scrolls sideways.
  for (const box of ['.saas-app-content', '.entity-page', '.entity-tray']) {
    await expect.poll(() => page.locator(box).evaluate((el) => el.scrollWidth - el.clientWidth), box).toBeLessThanOrEqual(0);
  }
});

test('at 390 px the tray and the results stay in the page, and a long value is cut short and shown whole', async ({ page, cyoda, model }) => {
  // A value without spaces, longer than the screen is wide.
  const LONG = `https://example.org/${'a1b2c3d4'.repeat(40)}`;
  const data = (note: string) => JSON.stringify({ code: 'A1', legs: [{ from: 'LHR' }, { from: 'JFK' }], note, ref: LONG });
  const id = await storeEntity(cyoda, model, data('first'));
  await cyoda.updateEntity(id, data('second'));
  await page.setViewportSize({ width: 390, height: 800 });
  await openEntity(page, id);
  await page.getByRole('button', { name: 'Expand all' }).click();
  const sideways = async () => {
    for (const box of ['.saas-app-content', '.entity-page', '.entity-tray']) {
      await expect.poll(() => page.locator(box).evaluate((el) => el.scrollWidth - el.clientWidth), box).toBeLessThanOrEqual(0);
    }
  };

  // Every part of the tray: the long value, two conditions in one list, one from another version, the state.
  await tick(page, '$.ref');
  await tick(page, '$.legs[0].from');
  await versions(page).getByRole('option', { name: /^Version 1,/ }).click();
  await expect(row(page, '$.note').getByTestId('value')).toHaveText('"first"');
  await tick(page, '$.legs[1].from');
  await expect(tray(page)).toContainText('These may be met by different elements of legs.');
  await expect(tray(page)).toContainText('from version 2');
  await tray(page).getByRole('button', { name: /^and state = / }).click();
  await expect(chips(page).getByRole('listitem')).toHaveCount(4);
  await expect(count(page)).toHaveText('1 entity matches');
  await sideways();

  // Usable: the list choice opens and takes a choice.
  const where = tray(page).locator('.ant-select').filter({ has: page.getByRole('combobox', { name: 'Where in the list' }) }).first();
  await where.click();
  await page.getByRole('option', { name: 'at this position' }).click();
  await expect(count(page)).toHaveText('1 entity matches');
  await sideways();

  await tray(page).getByRole('button', { name: 'Show them' }).click();
  await expect(found(page)).toHaveText('1 found');
  const sidewaysInList = () => page.locator('.saas-app-content').evaluate((el) => el.scrollWidth - el.clientWidth);
  await expect.poll(sidewaysInList).toBeLessThanOrEqual(0);
  // The long chip is cut short; its button shows it whole, by keyboard.
  const text = `$.ref = "${LONG}"`;
  const longChip = chips(page).getByRole('listitem').filter({ hasText: LONG });
  await expect.poll(() => longChip.locator('code').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await tabTo(page, page.getByRole('button', { name: `Remove ${text}` }));
  await expect(page.getByRole('tooltip')).toHaveText(text);
  await expect.poll(sidewaysInList).toBeLessThanOrEqual(0);
});
