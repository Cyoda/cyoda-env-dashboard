import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { readFixture } from '../dashboard/providers';
import { test, expect, workflow, type ChangeLevel, type Cyoda, type ModelRef } from '../fixtures/testModel';
import { openEntity, panel, row, storeEntity, tree, useTheme, versions } from './entity';

/**
 * Editing, the review, saving and transitions, against a real cyoda-go. Each
 * test checks in cyoda-go what was stored. Every test has a model of its own.
 */

const BIG = '12345678901234567890';
const DATA = `{"amount":${BIG},"customer":{"city":"Leeds","name":"Ada"},"note":"via JFK"}`;

test.use({ viewport: { width: 1440, height: 900 } });

/** The data of the entity as cyoda-go has it now. */
async function stored(cyoda: Cyoda, id: string): Promise<Record<string, unknown>> {
  return JSON.parse(await cyoda.readEntity(id)).data;
}

const box = (page: Page, id: string) => page.getByRole('textbox', { name: `Value of ${id}` });
const editButton = (page: Page) => page.getByRole('button', { name: 'Edit', exact: true });
const saved = (page: Page, text: string | RegExp) => page.getByRole('status').filter({ hasText: text });

async function startEditing(page: Page): Promise<void> {
  await expect(editButton(page)).not.toHaveAttribute('aria-disabled');
  await editButton(page).click();
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
}

/** Opens the review and waits until it knows whether the data fits. */
async function review(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Review changes' }).click();
  const dialog = page.getByRole('dialog', { name: /to save$/ });
  await expect(dialog).toBeVisible();
  // The words are also in a live region that only a screen reader sees: the visible ones are the last.
  await expect(dialog.getByText(/^(The data fits the model\.|This data does not fit the model of .*)$/).last()).toBeVisible();
  return dialog;
}

/** Replaces the whole JSON in the JSON view, as a paste would. */
async function writeJson(page: Page, text: string): Promise<void> {
  await page.locator('label').filter({ has: page.getByRole('radio', { name: 'JSON' }) }).click();
  const editor = page.getByRole('textbox', { name: 'JSON of the entity' });
  await editor.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText(text);
}

/** Presses Tab (or Shift+Tab) until the target has the focus. */
async function tabTo(page: Page, target: Locator, backwards = false): Promise<void> {
  for (let i = 0; i < 80; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press(backwards ? 'Shift+Tab' : 'Tab');
  }
  throw new Error(`Tab never reached ${target}`);
}

test('counts the changes on the second line while editing, and steps to them', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, DATA);
  await openEntity(page, id);
  await startEditing(page);
  const line = page.getByRole('group', { name: 'Your changes' });
  await expect(line).toContainText('No changes yet');
  await box(page, '$.note').fill('one');
  await expect(line).toContainText('1 change');
  await line.getByRole('button', { name: 'Next change' }).click();
  await expect(line).toContainText('1 of 1 change');
  await expect(page).toHaveURL(/field=%24\.note/);
});

test('edits, reviews and saves; the new version is shown compared with the one before', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, DATA);
  await openEntity(page, id);

  await startEditing(page);
  // By mouse: the row's actions shown on hover leave the input free to click.
  await row(page, '$.note').hover();
  await box(page, '$.note').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText('by the browser');
  const dialog = await review(page);
  await expect(dialog).toHaveAccessibleName('1 change to save');
  // Nothing behind the review can be used or read: the page, the menu and the header.
  const behind = page.locator('body > *').filter({ has: page.locator('.entity-page') });
  await expect(behind).toHaveAttribute('inert', '');
  await expect(behind.locator('.saas-left-side-menu')).toBeAttached();
  await expect(behind.locator('.saas-app-header')).toBeAttached();
  await expect(dialog.getByRole('list', { name: 'Changes' })).toContainText('"via JFK" → now "by the browser"');
  await expect(dialog.getByText('The data fits the model.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save' }).click();

  await expect(dialog).toBeHidden();
  await expect(behind).not.toHaveAttribute('inert');
  await expect(saved(page, 'Saved as version 2.')).toBeVisible();
  await expect(editButton(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Compare' })).toHaveAttribute('aria-pressed', 'true');
  await expect(row(page, '$.note')).toContainText('"by the browser"version 1: "via JFK"');
  expect((await stored(cyoda, id)).note).toBe('by the browser');
});

test('keeps every digit of a long number in a field nobody touched', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, DATA);
  await openEntity(page, id);

  await startEditing(page);
  await page.getByRole('button', { name: 'Expand all' }).click();
  await box(page, '$.customer.name').fill('Grace');
  const dialog = await review(page);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(saved(page, 'Saved as version 2.')).toBeVisible();

  const text = await cyoda.readEntity(id);
  expect(text).toContain(`"amount":${BIG}`);
  expect(text).toContain('"name":"Grace"');
});

test('a save after somebody else saved is refused, overwrites nothing, and goes through once reviewed against the new version', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, DATA);
  await openEntity(page, id);
  await startEditing(page);
  await box(page, '$.note').fill('mine');

  // Somebody else saves while the edit is open.
  await cyoda.updateEntity(id, DATA.replace('"Leeds"', '"York"'));

  const dialog = await review(page);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText(/saved version 2 at .*, after you opened this one\. Your changes are kept\./)).toBeVisible();
  const theirs = await stored(cyoda, id);
  expect(theirs.note).toBe('via JFK');
  expect(theirs.customer).toEqual({ city: 'York', name: 'Ada' });

  await dialog.getByRole('button', { name: 'Review against version 2' }).click();
  await expect(dialog.getByText('Your changes are on version 2 now. Check them before you save.')).toBeVisible();
  await expect(dialog.getByText('The data fits the model.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(saved(page, 'Saved as version 3.')).toBeVisible();
  const both = await stored(cyoda, id);
  expect(both.note).toBe('mine');
  expect(both.customer).toEqual({ city: 'York', name: 'Ada' });
  expect(await cyoda.readEntity(id)).toContain(`"amount":${BIG}`);
});

/*
 * Data that does not fit the model, at each changeLevel, as cyoda-go 0.9.1
 * does it: a text in an INTEGER field is a TYPE change, a new field a
 * STRUCTURAL one. Below its level the save is refused and the model stays;
 * from it on the save goes through and widens the model.
 */
const LEVELS: (ChangeLevel | undefined)[] = [undefined, 'ARRAY_LENGTH', 'ARRAY_ELEMENTS', 'TYPE', 'STRUCTURAL'];
const SAMPLE = '{"count":1,"name":"a"}';
const MISFITS = [
  { what: 'a text in an INTEGER field', data: '{"count":"many","name":"a"}', from: 'TYPE' as const, field: '$.count' },
  { what: 'a new field', data: '{"count":1,"extra":"x","name":"a"}', from: 'STRUCTURAL' as const, field: '$.extra' },
];

for (const misfit of MISFITS) {
  for (const level of LEVELS) {
    const widens = level !== undefined && LEVELS.indexOf(level) >= LEVELS.indexOf(misfit.from);
    test(`${misfit.what} at changeLevel ${level ?? 'none'} ${widens ? 'is saved and widens the model' : 'is refused, and the model stays'}`, async ({ page, cyoda, model }) => {
      await cyoda.importModel(model, SAMPLE);
      if (level !== undefined) await cyoda.setChangeLevel(model, level);
      await cyoda.importWorkflow(model, workflow('wf', { open: { transitions: [] } }));
      await cyoda.lockModel(model);
      const id = await cyoda.createEntity(model, SAMPLE);
      const modelBefore = await cyoda.exportModel(model);
      await openEntity(page, id);

      await startEditing(page);
      await writeJson(page, misfit.data);
      const dialog = await review(page);
      await expect(dialog.getByRole('status').filter({ hasText: `This data does not fit the model of ${model.entityName}.${model.modelVersion}.` })).toBeAttached();
      const save = dialog.getByRole('button', { name: 'Save' });
      await expect(save).toHaveAttribute('aria-disabled', 'true');
      await dialog.getByRole('checkbox', { name: 'Save anyway, and let it change the model' }).check();
      await save.click();

      if (widens) {
        await expect(dialog).toBeHidden();
        await expect(saved(page, 'Saved as version 2.')).toContainText(`The model changed: ${misfit.field}`);
        expect(await stored(cyoda, id)).toEqual(JSON.parse(misfit.data));
        expect(await cyoda.exportModel(model)).not.toBe(modelBefore);
      } else {
        await expect(dialog.getByText('The model is unchanged.')).toBeVisible();
        // cyoda-go's reason, at the change or below the review.
        await expect(dialog.getByRole('alert').first()).not.toBeEmpty();
        expect(await stored(cyoda, id)).toEqual(JSON.parse(SAMPLE));
        expect(await cyoda.exportModel(model)).toBe(modelBefore);
      }
    });
  }
}

/** A model whose second workflow holds its entities; the first, which the old page took, shares a transition name with it. */
async function twoWorkflows(cyoda: Cyoda, model: ModelRef): Promise<string> {
  await cyoda.importModel(model, '{"code":"A1","count":3,"kind":"a","note":"via JFK"}');
  const leaf = { transitions: [] };
  await cyoda.importWorkflow(model, {
    ...workflow('for-b', {
      open: {
        transitions: [
          { name: 'close', next: 'archived', manual: true },
          { name: 'drop', next: 'dropped', manual: true },
        ],
      },
      archived: leaf,
      dropped: leaf,
    }),
    criterion: { type: 'simple', jsonPath: '$.kind', operatorType: 'EQUALS', value: 'b' },
  });
  await cyoda.importWorkflow(
    model,
    workflow('for-a', {
      open: {
        transitions: [
          { name: 'close', next: 'closed', manual: true },
          { name: 'hold', next: 'held', manual: true },
        ],
      },
      closed: leaf,
      held: leaf,
    }),
  );
  await cyoda.lockModel(model);
  return cyoda.createEntity(model, '{"code":"A1","count":3,"kind":"a","note":"via JFK"}');
}

test('with two workflows that share a transition name, offers those of the workflow the entity is in', async ({ page, cyoda, model }) => {
  const id = await twoWorkflows(cyoda, model);
  await openEntity(page, id);

  await page.getByRole('button', { name: 'Transitions' }).click();
  // `close` leads to closed in one workflow and to archived in the other: no target is named. `drop` is not offered.
  const menu = page.getByRole('menu').filter({ has: page.getByRole('menuitem', { name: 'close' }) });
  await expect(menu.getByRole('menuitem')).toHaveText(['close', 'hold to held']);
  await page.getByRole('menuitem', { name: 'close' }).click();
  const close = page.getByRole('dialog', { name: 'Fire close?' });
  await expect(close).toContainText('The workflow decides the next state.');
  await close.getByRole('button', { name: 'Keep as open' }).click();
  await expect(close).toBeHidden();

  await page.getByRole('button', { name: 'Transitions' }).click();
  await page.getByRole('menuitem', { name: 'hold to held' }).click();
  const hold = page.getByRole('dialog', { name: 'Fire hold?' });
  await expect(hold).toContainText('The state goes from open to held.');
  await hold.getByRole('button', { name: 'Fire hold' }).click();
  await expect(hold).toBeHidden();
  await expect(page.locator('.entity-page__header')).toContainText('held');
  expect(JSON.parse(await cyoda.readEntity(id)).meta.state).toBe('held');
});

test('edits and saves by keyboard alone', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, '{"code":"A1","note":"via JFK"}');
  await openEntity(page, id);

  await tabTo(page, editButton(page));
  await expect(editButton(page)).not.toHaveAttribute('aria-disabled');
  await page.keyboard.press('Enter');
  // The focus is in the first input; Tab goes to the next.
  await expect(box(page, '$.code')).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.type('2');
  await page.keyboard.press('Tab');
  await expect(box(page, '$.note')).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.type(' and back');

  await tabTo(page, page.getByRole('button', { name: 'Review changes' }), true);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: '2 changes to save' });
  await expect(dialog.getByText('The data fits the model.')).toBeVisible();
  const save = dialog.getByRole('button', { name: 'Save' });
  await tabTo(page, save);
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(saved(page, 'Saved as version 2.')).toBeVisible();
  expect(await stored(cyoda, id)).toEqual({ code: 'A12', note: 'via JFK and back' });
});

/** Waits until what moves or changes colour on the page now has ended; endless ones, such as a spinner, are not waited for. */
async function settled(page: Page): Promise<void> {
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
async function axeFindings(page: Page): Promise<{ rule: string; targets: string[] }[]> {
  // Colours are measured where they end: a dialog fading in, or a button changing colour, is not done yet.
  await settled(page);
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze();
  return result.violations.map((v) => ({ rule: v.id, targets: v.nodes.map((n) => n.target.join(' ')) }));
}

for (const mode of ['light', 'dark'] as const) {
  test(`axe finds nothing in the ${mode} theme: editing, a wrong value, the logout question, the review and the dialogs`, async ({ page, cyoda, model }) => {
    const id = await twoWorkflows(cyoda, model);
    await openEntity(page, id);
    await useTheme(page, mode);
    // The app's colours change over 300 ms after the switch: axe must see where they end.
    await settled(page);

    await startEditing(page);
    await box(page, '$.count').fill('many');
    await expect(box(page, '$.count')).toHaveAttribute('aria-invalid', 'true');
    expect(await axeFindings(page), 'a wrong value').toEqual([]);

    // The logout question names what would be lost.
    await page.getByRole('menuitem', { name: 'Logout' }).click();
    const logout = page.getByRole('dialog').filter({ hasText: /Logging out discards (it|them)\./ });
    await expect(logout).toBeVisible();
    expect(await axeFindings(page), 'the logout question').toEqual([]);
    await logout.getByRole('button', { name: 'Close' }).click();
    await expect(logout).toBeHidden();

    await box(page, '$.count').fill('4');
    await box(page, '$.note').fill('changed');
    const dialog = await review(page);
    expect(await axeFindings(page), 'the review').toEqual([]);

    await dialog.getByRole('button', { name: 'Back to editing' }).click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    const discard = page.getByRole('dialog').filter({ hasText: 'Discard 2 changes?' });
    await expect(discard).toBeVisible();
    expect(await axeFindings(page), 'discard').toEqual([]);
    await discard.getByRole('button', { name: 'Discard' }).click();

    await page.getByRole('button', { name: 'Transitions' }).click();
    await page.getByRole('menuitem', { name: 'hold to held' }).click();
    await expect(page.getByRole('dialog', { name: 'Fire hold?' })).toBeVisible();
    expect(await axeFindings(page), 'the transition').toEqual([]);
  });
}

test('at 1100 px with the list and the side panel open, the editing tree keeps 480 px and its types', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, DATA);
  await cyoda.updateEntity(id, DATA.replace('"via JFK"', '"second"'));
  await page.setViewportSize({ width: 1100, height: 800 });
  await openEntity(page, id, `field=${encodeURIComponent('$.note')}`);
  await page.locator('label').filter({ has: page.getByRole('radio', { name: 'List' }) }).click();
  await expect(versions(page)).toHaveAttribute('aria-orientation', 'vertical');

  await startEditing(page);
  await expect(panel(page).getByRole('heading', { name: 'Field', exact: true })).toBeVisible();
  await expect(box(page, '$.note')).toBeVisible();
  expect((await page.locator('.entity-page__data').boundingBox())!.width).toBeGreaterThanOrEqual(480);
  await expect(row(page, '$.note').getByTestId('types')).toHaveText('STRING');
  await expect(page.locator('.entity-tree__head > :nth-child(3)')).toBeVisible();
  for (const box of ['.saas-app-content', '.entity-page']) {
    const sideways = () => page.locator(box).evaluate((el) => el.scrollWidth - el.clientWidth);
    await expect.poll(sideways, box).toBeLessThanOrEqual(0);
  }
});

test('the address names the entity alone, and an old address with another model shows the entity\'s own', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, '{"code":"A1","note":"via JFK"}');
  const own = `/instances?entityName=${model.entityName}&modelVersion=${model.modelVersion}`;

  await page.goto(own);
  await page.getByRole('row', { name: new RegExp(id) }).getByRole('button', { name: 'Open' }).click();
  await expect(page).toHaveURL(`/instances/${id}`);
  await expect(tree(page)).toBeVisible();

  // A bookmark from before: the model it names is the demo's, which has no field `code`.
  const other = readFixture().model;
  await page.goto(`/instances/${id}?entityName=${other.name}&modelVersion=${other.version}&workflowName=demo-order`);
  await expect(row(page, '$.code').getByTestId('types')).toHaveText('STRING');
  await expect(page.getByRole('heading', { name: `${model.entityName}.${model.modelVersion}` })).toBeVisible();
  await page.getByRole('link', { name: 'Back to Instances' }).click();
  await expect(page).toHaveURL(own);
});
