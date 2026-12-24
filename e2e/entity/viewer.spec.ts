import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/testModel';
import { axeFindings, entityUrl, openEntity, panel, row, search, storeEntity, tabTo, tree, useTheme, versions } from './entity';

/**
 * The viewer for reading, against a real cyoda-go: each point of section 2
 * of the design, the whole of it by keyboard alone, and a deleted entity.
 * Every test has a model of its own.
 */

const BIG = '12345678901234567890';
const DATA = `{"amount":${BIG},"code":"A1","customer":{"address":{"city":"Leeds","lines":["1 Main St","Flat 2"]},"name":"Ada"},"legs":[{"from":"LHR","to":"JFK"},{"from":"JFK","to":"SFO"}],"note":"via JFK"}`;
/** The model has seen `code` as a number too, and a field the entity does not have. */
const OTHER_SAMPLE = '{"code":7,"extra":{"flag":true}}';
const withNote = (note: string) => DATA.replace('"via JFK"', JSON.stringify(note));

test.use({ viewport: { width: 1440, height: 900 } });

const value = (page: Page, id: string) => row(page, id).getByTestId('value');

test('shows the data, its structure and every digit, also deep down', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, DATA);
  await openEntity(page, id);

  await expect(value(page, '$.amount')).toHaveText(BIG);
  await expect(value(page, '$.customer')).toHaveText('{ address: {…}, name: "Ada" }');
  await expect(row(page, '$.customer')).toHaveAttribute('aria-expanded', 'false');

  await page.getByRole('button', { name: 'Expand all' }).click();
  const line = row(page, '$.customer.address.lines[1]');
  await expect(line).toHaveAttribute('aria-level', '4');
  await expect(line.getByTestId('value')).toHaveText('"Flat 2"');
  await expect(row(page, '$.customer.address.city').getByTestId('types')).toHaveText('STRING');

  await page.getByRole('button', { name: 'Collapse all' }).click();
  await expect(row(page, '$.customer.address.lines[1]')).toHaveCount(0);
});

test('finds fields and values, steps through them, and opens one part alone', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, DATA);
  await openEntity(page, id);
  const results = page.getByRole('group', { name: 'Search results' });

  await search(page).fill('JFK');
  await expect(results).toContainText('3 matches');
  await search(page).press('Enter');
  await expect(results).toContainText('1 of 3');
  await expect(row(page, '$.legs[0].to')).toHaveAttribute('aria-selected', 'true');
  await search(page).press('Enter');
  await expect(row(page, '$.legs[1].from')).toHaveAttribute('aria-selected', 'true');

  // A copied path finds its field.
  await search(page).fill('$.customer.address.city');
  await search(page).press('Enter');
  await expect(row(page, '$.customer.address.city')).toHaveAttribute('aria-selected', 'true');
  await search(page).press('Escape');
  await expect(search(page)).toHaveValue('');

  await row(page, '$.customer').hover();
  await row(page, '$.customer').getByRole('button', { name: 'Open alone' }).click();
  const shown = page.getByRole('navigation', { name: 'Part shown' });
  await expect(shown).toContainText('customer');
  await expect(row(page, '$.legs')).toHaveCount(0);
  await expect(row(page, '$.customer.name')).toBeVisible();
  await shown.getByRole('button', { name: '$' }).click();
  await expect(row(page, '$.legs')).toBeVisible();
});

test('copies the JSON and any part of it, every digit kept', async ({ page, cyoda, model }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const id = await storeEntity(cyoda, model, DATA);
  await openEntity(page, id);
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());

  await page.getByRole('button', { name: 'Copy JSON' }).click();
  await expect.poll(clipboard).toContain(`"amount": ${BIG}`);

  await row(page, '$.customer').hover();
  await row(page, '$.customer').getByRole('button', { name: 'Copy', exact: true }).click();
  await expect.poll(async () => JSON.parse(await clipboard())).toEqual({
    address: { city: 'Leeds', lines: ['1 Main St', 'Flat 2'] },
    name: 'Ada',
  });
  await row(page, '$.customer').getByRole('button', { name: 'Path' }).click();
  await expect.poll(clipboard).toBe('$.customer');
});

test('shows the whole model on request, with the unset fields as unset', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, DATA, [DATA, OTHER_SAMPLE]);
  await openEntity(page, id);
  await expect(row(page, '$.extra')).toHaveCount(0);

  const toggle = page.getByRole('button', { name: 'Show unset fields' });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(value(page, '$.extra')).toHaveText('not set');
  await toggle.click();
  await expect(row(page, '$.extra')).toHaveCount(0);
});

test('shows every type a field may have', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, DATA, [DATA, OTHER_SAMPLE]);
  await openEntity(page, id);

  const types = row(page, '$.code').getByTestId('types');
  await expect(types).toHaveText(/ \| /);
  await expect(types).toContainText('STRING');
  await row(page, '$.code').click();
  const side = panel(page);
  await expect(side.getByRole('heading', { name: 'Type of this field' })).toBeVisible();
  await expect(side).toContainText('STRING');
  // The number the model has seen too, whatever cyoda-go calls it.
  await expect(side).toContainText(/INTEGER|BYTE|SHORT|LONG/);
});

test('shows the past values of a selected field, and marks the versions that changed it', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, DATA);
  await cyoda.updateEntity(id, withNote('second'));
  await cyoda.updateEntity(id, DATA.replace('"Leeds"', '"York"').replace('"via JFK"', '"second"'));
  await cyoda.updateEntity(id, DATA.replace('"Leeds"', '"York"').replace('"via JFK"', '"third"'));
  await openEntity(page, id);

  await row(page, '$.note').click();
  const history = panel(page).getByRole('list', { name: 'Versions that changed the field' });
  await expect(history.getByRole('listitem')).toHaveCount(3);
  await expect(history.getByRole('listitem')).toContainText(['"third"', '"second"', '"via JFK"']);

  await expect(page.getByRole('list', { name: 'What the marks say' })).toBeVisible();
  const option = (n: number) => versions(page).getByRole('option', { name: new RegExp(`^Version ${n},`) });
  await expect(option(4)).toHaveAccessibleName(/, changed this field$/);
  await expect(option(3)).toHaveAccessibleName(/, did not change it$/);
  await expect(option(2)).toHaveAccessibleName(/, changed this field$/);

  // A click in the history opens that version.
  await history.getByRole('listitem').nth(1).getByRole('button').click();
  await expect(value(page, '$.note')).toHaveText('"second"');
});

test('opens any earlier version and goes back to the latest', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, DATA);
  await cyoda.updateEntity(id, withNote('second'));
  await openEntity(page, id);
  await expect(value(page, '$.note')).toHaveText('"second"');

  await versions(page).getByRole('option', { name: /^Version 1,/ }).click();
  await expect(page).toHaveURL(/[?&]v=/);
  await expect(value(page, '$.note')).toHaveText('"via JFK"');
  await expect(page.getByRole('status')).toContainText('This is version 1 of 2, from ');

  await page.getByRole('button', { name: 'Back to the latest' }).click();
  await expect(value(page, '$.note')).toHaveText('"second"');
  await expect(page).not.toHaveURL(/[?&]v=/);

  // Back in the browser returns to the earlier version.
  await page.goBack();
  await expect(value(page, '$.note')).toHaveText('"via JFK"');
});

test('shows the timeline as a line while the versions fit, as a list by day when there are many', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, DATA);
  await cyoda.updateEntity(id, withNote('second'));
  await openEntity(page, id);
  await expect(versions(page)).toHaveAttribute('aria-orientation', 'horizontal');
  await expect(versions(page).getByRole('option')).toHaveCount(2);

  for (let i = 3; i <= 16; i++) await cyoda.updateEntity(id, withNote(`note ${i}`));
  await page.reload();
  await expect(versions(page)).toHaveAttribute('aria-orientation', 'vertical');
  const filter = page.getByRole('searchbox', { name: 'Filter by person, transition, state or date' });
  await filter.fill('Created');
  await expect(versions(page).getByRole('option')).toHaveCount(1);
  await filter.fill('');

  await page.locator('label').filter({ has: page.getByRole('radio', { name: 'Line' }) }).click();
  await expect(versions(page)).toHaveAttribute('aria-orientation', 'horizontal');
});

test('each version shows its transaction, and copies it by keyboard without opening the version', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, DATA);
  await cyoda.updateEntity(id, withNote('second'));
  await openEntity(page, id);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  // A plain save is cyoda-go's loopback.
  await expect(versions(page).getByRole('option', { name: /^Version 2,/ })).toHaveAccessibleName(/^Version 2, loopback, /);

  // The arrows choose the version; Tab goes on to its transaction, which shows the whole id.
  await versions(page).focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Tab');
  const copy = page.getByRole('button', { name: /^Copy transaction id / }).first();
  await expect(copy).toBeFocused();
  const tx = (await copy.getAttribute('aria-label'))!.replace('Copy transaction id ', '');
  expect(tx).toMatch(/^[0-9a-f-]{36}$/);
  await expect(copy).toHaveText(tx.slice(0, 8));
  await expect(page.getByRole('tooltip')).toHaveText(tx);

  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(tx);
  // Said politely: the toast is in no live region.
  await expect(page.getByRole('status')).toContainText('Copied');
  await expect(copy).toBeFocused();
  await expect(page).not.toHaveURL(/[?&]v=/);
});

test('compares two versions and names the other one, never "was"', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, DATA);
  await cyoda.updateEntity(id, DATA.replace('"via JFK"', '"second"').replace('{"from":"JFK","to":"SFO"}', '{"from":"JFK","to":"SFO"},{"from":"SFO","to":"HNL"}'));
  await openEntity(page, id);

  await page.getByRole('button', { name: 'Compare' }).click();
  const comparison = page.getByRole('group', { name: 'Comparison' });
  await expect(comparison).toContainText('2 changes');
  await expect(row(page, '$.note')).toContainText('"second"version 1: "via JFK"');
  await expect(page.getByText(/\bwas\b/)).toHaveCount(0);

  await comparison.getByRole('button', { name: 'Next change' }).click();
  await expect(comparison).toContainText('1 of 2');
  await comparison.getByRole('button', { name: 'Only changes' }).click();
  await expect(row(page, '$.amount')).toHaveCount(0);
});

test('a deleted entity opens at its last version', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, DATA);
  await cyoda.updateEntity(id, withNote('last words'));
  await cyoda.deleteEntity(id);
  await openEntity(page, id);

  await expect(page.getByRole('status')).toContainText(
    /This entity was deleted on \d{1,2} [A-Z][a-z]{2}( \d{4})? \d\d:\d\d by demo-seed\. You see its last version\./,
  );
  await expect(value(page, '$.note')).toHaveText('"last words"');
  const entries = versions(page).getByRole('option');
  await expect(entries).toHaveCount(3);
  await expect(entries.last()).toHaveAccessibleName(/^Deleted, /);
  await expect(entries.last()).toHaveAttribute('aria-disabled', 'true');
  await expect(entries.nth(1)).toHaveAttribute('aria-selected', 'true');
});

test('an unknown entity says so plainly and leads back to Instances', async ({ page, model }) => {
  // A model in the address is not the entity's: without the entity, no model is known.
  await page.goto(`${entityUrl(randomUUID())}?entityName=${model.entityName}&modelVersion=${model.modelVersion}`);
  await expect(page.getByText('There is no entity with this id, or you may not see it.')).toBeVisible();
  await page.getByRole('link', { name: 'Back to Instances' }).click();
  await expect(page).toHaveURL('/instances');
});

test('a link in the light theme is underlined while hovered or focused, in its readable teal', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, DATA);
  await openEntity(page, id);
  await useTheme(page, 'light');
  const back = page.getByRole('link', { name: 'Back to Instances' });
  const look = () => back.evaluate((el) => ({ color: getComputedStyle(el).color, line: getComputedStyle(el).textDecorationLine }));
  await page.mouse.move(0, 0);
  // #007A66, 5:1 on white.
  await expect.poll(look).toEqual({ color: 'rgb(0, 122, 102)', line: 'none' });
  await back.hover();
  await expect.poll(look).toEqual({ color: 'rgb(0, 122, 102)', line: 'underline' });
  await page.mouse.move(0, 0);
  await back.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect.poll(look).toEqual({ color: 'rgb(0, 122, 102)', line: 'underline' });
});

test('works by keyboard alone', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, DATA);
  await cyoda.updateEntity(id, withNote('second'));
  await openEntity(page, id);
  const fields = tree(page);

  // `/` searches; Enter goes to the match; Escape clears the search.
  await page.keyboard.press('/');
  await expect(search(page)).toBeFocused();
  await page.keyboard.type('Leeds');
  await page.keyboard.press('Enter');
  await expect(row(page, '$.customer.address.city')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await expect(search(page)).toHaveValue('');

  // The tree is one Tab stop; the arrows move, open and close.
  await tabTo(page, fields);
  await page.keyboard.press('Home');
  await expect(row(page, '$.amount')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(row(page, '$.customer')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(row(page, '$.customer')).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('ArrowRight');
  await expect(row(page, '$.customer')).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(row(page, '$.customer.address')).toHaveAttribute('aria-selected', 'true');
  // Exactly: `$.customer.address.city`, selected before, contains it.
  await expect(panel(page).locator('.entity-side__path')).toHaveText('$.customer.address');

  // The side panel copies; the focus stays where it was.
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const copyPath = panel(page).getByRole('button', { name: 'Copy path' });
  await tabTo(page, copyPath);
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('$.customer.address');
  await expect(copyPath).toBeFocused();

  // Open alone is in the side panel too; the path leads back.
  await tabTo(page, panel(page).getByRole('button', { name: 'Open alone' }));
  await page.keyboard.press('Enter');
  const shown = page.getByRole('navigation', { name: 'Part shown' });
  await expect(shown).toContainText('address');
  await expect(row(page, '$.customer.name')).toHaveCount(0);
  await tabTo(page, shown.getByRole('button', { name: '$' }), true);
  await page.keyboard.press('Enter');
  await expect(shown).toHaveCount(0);
  await expect(fields).toBeFocused();

  // Escape lets go of the field.
  await page.keyboard.press('Escape');
  await expect(panel(page).getByRole('heading', { name: 'Whole entity' })).toBeVisible();

  // The timeline is one Tab stop too: the arrows move, Enter opens.
  await tabTo(page, versions(page), true);
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(value(page, '$.note')).toHaveText('"via JFK"');
  await expect(versions(page)).toBeFocused();
  // `]` opens the next version.
  await page.keyboard.press(']');
  await expect(value(page, '$.note')).toHaveText('"second"');

  // Compare, and step through the changes.
  const compare = page.getByRole('button', { name: 'Compare' });
  await tabTo(page, compare);
  await page.keyboard.press('Enter');
  await expect(compare).toHaveAttribute('aria-pressed', 'true');
  await expect(compare).toBeFocused();
  const next = page.getByRole('group', { name: 'Comparison' }).getByRole('button', { name: 'Next change' });
  await tabTo(page, next);
  await page.keyboard.press('Enter');
  await expect(row(page, '$.note')).toHaveAttribute('aria-selected', 'true');
  await tabTo(page, compare, true);
  await page.keyboard.press('Space');
  await expect(compare).toHaveAttribute('aria-pressed', 'false');

  // Tree | JSON is a radio group: the arrows choose.
  const asTree = page.getByRole('radio', { name: 'Tree' });
  await tabTo(page, asTree);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('textbox', { name: 'JSON of the entity' })).toBeVisible();
});

for (const mode of ['light', 'dark'] as const) {
  test(`axe finds nothing in the ${mode} theme: tree, compare, list and JSON`, async ({ page, cyoda, model }) => {
    const id = await storeEntity(cyoda, model, DATA, [DATA, OTHER_SAMPLE]);
    await cyoda.updateEntity(id, withNote('second'));
    await openEntity(page, id);
    await useTheme(page, mode);

    // The tree with unset fields, a search and a selected field: its marks on the timeline.
    await page.getByRole('button', { name: 'Show unset fields' }).click();
    await row(page, '$.note').click();
    await expect(versions(page).getByRole('option', { name: /^Version 1,/ })).toHaveAccessibleName(/, changed this field$/);
    await search(page).fill('JFK');
    await expect(page.getByRole('group', { name: 'Search results' })).toContainText('matches');
    expect(await axeFindings(page), 'tree').toEqual([]);

    await search(page).fill('');
    await page.getByRole('button', { name: 'Compare' }).click();
    await expect(page.getByRole('group', { name: 'Comparison' })).toContainText('1 change');
    expect(await axeFindings(page), 'compare').toEqual([]);

    await page.locator('label').filter({ has: page.getByRole('radio', { name: 'List' }) }).click();
    await expect(versions(page)).toHaveAttribute('aria-orientation', 'vertical');
    expect(await axeFindings(page), 'list').toEqual([]);

    await page.locator('label').filter({ has: page.getByRole('radio', { name: 'JSON' }) }).click();
    await expect(page.getByRole('textbox', { name: 'JSON of the entity' })).toBeVisible();
    expect(await axeFindings(page), 'JSON').toEqual([]);
  });
}

test('a second click on the selected row deselects it, and so does Deselect (Esc)', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, DATA);
  await openEntity(page, id);
  await value(page, '$.note').click();
  await expect(row(page, '$.note')).toHaveAttribute('aria-selected', 'true');
  await expect(panel(page).getByRole('heading', { name: 'Field', exact: true })).toBeVisible();
  await row(page, '$.note').getByTestId('name').click();
  await expect(row(page, '$.note')).toHaveAttribute('aria-selected', 'false');
  await expect(panel(page).getByRole('heading', { name: 'Whole entity' })).toBeVisible();
  await expect(panel(page)).toContainText('deselect the field');
  expect(new URL(page.url()).searchParams.get('field')).toBeNull();

  await value(page, '$.code').click();
  await expect(panel(page).getByRole('heading', { name: 'Field', exact: true })).toBeVisible();
  await panel(page).getByRole('button', { name: 'Deselect (Esc)' }).click();
  await expect(panel(page).getByRole('heading', { name: 'Whole entity' })).toBeVisible();
  await expect(row(page, '$.code')).toHaveAttribute('aria-selected', 'false');
  await expect(tree(page)).toBeFocused();

  // Opening and closing a selected object keeps it selected, and so does a double-click.
  // Its types, not its value: the row's actions cover the middle of the value on hover.
  await row(page, '$.customer').getByTestId('types').click();
  await expect(row(page, '$.customer')).toHaveAttribute('aria-selected', 'true');
  await row(page, '$.customer').getByTestId('name').click();
  await expect(row(page, '$.customer')).toHaveAttribute('aria-expanded', 'true');
  await expect(row(page, '$.customer')).toHaveAttribute('aria-selected', 'true');
  await row(page, '$.customer').getByTestId('name').click();
  await expect(row(page, '$.customer')).toHaveAttribute('aria-expanded', 'false');
  await expect(row(page, '$.customer')).toHaveAttribute('aria-selected', 'true');
  await row(page, '$.note').getByTestId('types').dblclick();
  await expect(row(page, '$.note')).toHaveAttribute('aria-selected', 'true');
});

/** Nothing scrolls sideways: neither the app's content area, which scrolls, nor the viewer itself. */
async function expectNoSideways(page: Page): Promise<void> {
  for (const box of ['.saas-app-content', '.entity-page']) {
    const sideways = () => page.locator(box).evaluate((el) => el.scrollWidth - el.clientWidth);
    await expect.poll(sideways, box).toBeLessThanOrEqual(0);
  }
}

test('at 1100 px the data keeps 480 px and its types beside the list and the side panel, and nothing scrolls sideways', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, DATA);
  await cyoda.updateEntity(id, withNote('second'));
  await page.setViewportSize({ width: 1100, height: 800 });
  await openEntity(page, id, `&field=${encodeURIComponent('$.note')}`);
  await page.locator('label').filter({ has: page.getByRole('radio', { name: 'List' }) }).click();
  await expect(versions(page)).toHaveAttribute('aria-orientation', 'vertical');
  await expect(panel(page).getByRole('heading', { name: 'Field', exact: true })).toBeVisible();
  // The menu stays beside the page.
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toHaveCount(0);
  await expect(page.locator('.saas-left-side-menu')).toBeVisible();
  expect((await page.locator('.entity-page__data').boundingBox())!.width).toBeGreaterThanOrEqual(480);
  await expect(row(page, '$.note').getByTestId('types')).toBeVisible();
  await expect(row(page, '$.note').getByTestId('types')).toHaveText('STRING');
  await expectNoSideways(page);
});

test('at 390 px nothing scrolls sideways, the types are in the side panel, and the menu opens by keyboard', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, DATA);
  await cyoda.updateEntity(id, withNote('second'));
  await page.setViewportSize({ width: 390, height: 800 });
  await openEntity(page, id, `&field=${encodeURIComponent('$.note')}`);
  await expectNoSideways(page);
  await expect(row(page, '$.note').getByTestId('types')).toBeHidden();
  await expect(page.locator('.entity-tree__head > :nth-child(3)')).toBeHidden();
  await expect(panel(page)).toContainText('STRING');

  // The menu is out of the way until its button opens it.
  const menuButton = page.getByRole('button', { name: 'Menu', exact: true });
  const menu = page.locator('#app-menu');
  await expect(menu).toBeHidden();
  await tabTo(page, menuButton);
  await page.keyboard.press('Enter');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
  await expect(menu.getByRole('menuitem', { name: /Instances/ })).toBeVisible();
  await expect.poll(() => menu.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  // A modal: the page under it is out of reach, and Tab stays with the menu and its button.
  await expect(page.getByRole('dialog', { name: 'Menu' })).toHaveAttribute('aria-modal', 'true');
  await expect(page.locator('.saas-app-content').locator('..')).toHaveAttribute('inert', '');
  const inMenu = () =>
    page.evaluate(() => {
      const at = document.activeElement;
      return at?.id === 'app-menu-button' || !!document.getElementById('app-menu')?.contains(at);
    });
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    expect(await inMenu(), `after Tab ${i + 1}`).toBe(true);
  }
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Shift+Tab');
    expect(await inMenu(), `after Shift+Tab ${i + 1}`).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(menuButton).toBeFocused();
  await expect(page.locator('.saas-app-content').locator('..')).not.toHaveAttribute('inert');
  // The Escape that closed the menu did not also let go of the selected field.
  await expect(row(page, '$.note')).toHaveAttribute('aria-selected', 'true');
});

for (const mode of ['light', 'dark'] as const) {
  test(`axe finds nothing at 390 px in the ${mode} theme, with the menu shut and open`, async ({ page, cyoda, model }) => {
    const id = await storeEntity(cyoda, model, DATA, [DATA, OTHER_SAMPLE]);
    await cyoda.updateEntity(id, withNote('second'));
    await openEntity(page, id, `&field=${encodeURIComponent('$.note')}`);
    // The theme switch is in the menu, which is beside the page at this width.
    await useTheme(page, mode);
    await page.setViewportSize({ width: 390, height: 800 });
    // The app's colours change over 300 ms after the switch: axe must see where they end.
    await page.waitForTimeout(600);
    await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
    await expect(versions(page).getByRole('option', { name: /^Version 1,/ })).toHaveAccessibleName(/, changed this field$/);
    expect(await axeFindings(page), 'menu shut').toEqual([]);

    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await expect(page.locator('#app-menu').getByRole('menuitem', { name: /Instances/ })).toBeVisible();
    expect(await axeFindings(page), 'menu open').toEqual([]);
  });
}
