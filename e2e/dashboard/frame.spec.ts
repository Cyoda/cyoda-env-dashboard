import type { Page } from '@playwright/test';
import { axeFindings, personMenu, row, storeEntity, tabTo, tree, useTheme } from '../entity/entity';
import { entitiesOf, entityOf, schemaOf, workflowOf, workflowsOf } from '../fixtures/addresses';
import { test, expect, workflow, type Cyoda, type ModelRef } from '../fixtures/testModel';
import { readFixture } from './providers';

/** The frame around the pages: the bar, the start page, the addresses, and what they do with the focus and with unsaved changes. */

const demo: ModelRef = { entityName: readFixture().model.name, modelVersion: readFixture().model.version };
const nameOf = (model: ModelRef) => `${model.entityName} ${model.modelVersion}`;
const bar = (page: Page) => page.getByRole('banner').first();
const heading = (page: Page, name: string) => page.getByRole('main').getByRole('heading', { level: 1, name, exact: true });
const picker = (page: Page) => page.locator('.model-menu__button');
const idBox = (page: Page) => page.getByRole('textbox', { name: 'Paste an entity ID' });

test.use({ viewport: { width: 1440, height: 900 } });

/** Another model, for the time of the callback. */
async function withModel(cyoda: Cyoda, model: ModelRef, run: () => Promise<void>): Promise<void> {
  await cyoda.importModel(model);
  try {
    await run();
  } finally {
    await cyoda.deleteModel(model);
  }
}

test('from the start page to an entity by keyboard alone; each page puts the focus on its heading', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, '{"code":"A1"}');
  await page.goto('/');
  await expect(page).toHaveURL('/models');
  const orders = Object.values(await cyoda.countByState(demo)).reduce((a, b) => a + b, 0);
  await expect(page.getByRole('row', { name: new RegExp(`^${demo.entityName} `) })).toContainText(String(orders));

  await tabTo(page, picker(page));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('combobox', { name: 'Filter models' })).toBeFocused();
  await page.keyboard.type(model.entityName.toLowerCase());
  await expect(page.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(entitiesOf(model));
  await expect(heading(page, 'Entities')).toBeFocused();
  await expect(page).toHaveTitle(`${nameOf(model)} · Entities`);

  const tab = (name: string) => bar(page).getByRole('link', { name, exact: true });
  await tabTo(page, tab('Workflows'), true);
  await page.keyboard.press('Enter');
  await expect(heading(page, 'Workflows')).toBeFocused();
  await tabTo(page, page.getByRole('row', { name: /^wf / }).getByRole('button', { name: 'Open' }));
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(workflowOf(model, 'wf'));
  await expect(heading(page, 'wf')).toBeFocused();

  await tabTo(page, tab('Entities'), true);
  await page.keyboard.press('Enter');
  await expect(heading(page, 'Entities')).toBeFocused();
  await tabTo(page, page.getByRole('link', { name: id }));
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(entityOf(model, id));
  await expect(heading(page, id)).toBeFocused();
  await expect(page).toHaveTitle(`${nameOf(model)} · ${id.slice(0, 8)}`);
});

test('another model keeps the view, and Back leads to the first', async ({ page, cyoda, model }) => {
  await cyoda.importWorkflow(model, workflow('mine', { open: {} }));
  await page.goto(workflowOf(model, 'mine'));
  await expect(heading(page, 'mine')).toBeVisible();
  await picker(page).click();
  await page.getByRole('option', { name: `${demo.entityName} version ${demo.modelVersion}` }).click();
  await expect(page).toHaveURL(workflowsOf(demo));
  await expect(page.getByRole('row', { name: /^demo-order / })).toBeVisible();
  await expect(picker(page)).toHaveText(nameOf(demo));
  await page.goBack();
  await expect(page).toHaveURL(workflowOf(model, 'mine'));
  await expect(heading(page, 'mine')).toBeVisible();
});

test('an id opens its entity under its model; anything else goes nowhere', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, '{"code":"A1"}');
  await page.goto('/models');
  await idBox(page).fill('abc');
  await idBox(page).press('Enter');
  await expect(bar(page).getByRole('alert')).toHaveText('That is not an entity ID');
  await expect(page).toHaveURL('/models');
  await idBox(page).fill(`  ${id.toUpperCase()} `);
  await idBox(page).press('Enter');
  await expect(tree(page)).toBeVisible();
  await expect(page).toHaveURL(entityOf(model, id));
  await expect(idBox(page)).toHaveValue('');
  await expect(heading(page, id)).toBeFocused();
  // The corrected address took the place of the first one.
  await page.goBack();
  await expect(page).toHaveURL('/models');
});

test('the addresses from before lead to their pages, and Back does not come to them', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, '{"code":"A1"}');
  const query = `entityName=${model.entityName}&modelVersion=1`;
  const old: [string, string][] = [
    [`/workflows?${query}`, workflowsOf(model)],
    ['/workflows', '/models'],
    [`/workflow/${model.entityName}/1/wf`, workflowOf(model, 'wf')],
    [`/workflow/${model.entityName}/1/new`, workflowsOf(model)],
    [`/instances?${query}`, entitiesOf(model)],
    ['/instances', '/models'],
    [`/instances/${id}`, entityOf(model, id)],
    [`/instances/${id}/workflow`, `${entityOf(model, id)}?show=workflow`],
    [`/models/${model.entityName}/1`, entitiesOf(model)],
    ['/nowhere', '/models'],
  ];
  for (const [from, to] of old) {
    await page.goto(workflowOf(demo, 'demo-order'));
    await expect(heading(page, 'demo-order')).toBeVisible();
    await page.goto(from);
    await expect(page, from).toHaveURL(to);
    await expect(page.getByRole('main').getByRole('heading', { level: 1 }), from).toBeVisible();
    await page.goBack();
    await expect(page, `Back from ${from}`).toHaveURL(workflowOf(demo, 'demo-order'));
  }
});

test('says when there is no such model, and leads on', async ({ page }) => {
  await page.goto('/models/NoSuchModel/1/entities');
  await expect(page.getByText('This environment has no model NoSuchModel 1.')).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'All models' }).click();
  await expect(heading(page, 'Models')).toBeFocused();
});

test('opens a model made after the start page was', async ({ page, cyoda }) => {
  await page.goto('/models');
  await expect(page.getByRole('row', { name: new RegExp(`^${demo.entityName} `) })).toBeVisible();
  const late: ModelRef = { entityName: `E2E_late_${Date.now()}`, modelVersion: 1 };
  await withModel(cyoda, late, async () => {
    // As a link would, so that the page is not loaded anew and knows only the list from before.
    await page.evaluate((to) => {
      history.pushState(null, '', to);
      dispatchEvent(new PopStateEvent('popstate'));
    }, entitiesOf(late));
    await expect(heading(page, 'Entities')).toBeVisible();
    await expect(picker(page)).toHaveText(nameOf(late));
  });
  // The picker reads the list each time it opens.
  const later: ModelRef = { entityName: `E2E_later_${Date.now()}`, modelVersion: 1 };
  await withModel(cyoda, later, async () => {
    await picker(page).click();
    await expect(page.getByRole('option', { name: `${later.entityName} version 1` })).toBeVisible();
  });
});

test('a model with a space in its name opens in all its pages', async ({ page, cyoda }) => {
  const model: ModelRef = { entityName: `E2E space ${Date.now()}`, modelVersion: 1 };
  await withModel(cyoda, model, async () => {
    const id = await storeEntity(cyoda, model, '{"code":"A1"}');
    await page.goto('/models');
    await page.getByRole('link', { name: `Workflows of ${nameOf(model)}` }).click();
    await page.getByRole('row', { name: /^wf / }).getByRole('button', { name: 'Open' }).click();
    await expect(heading(page, 'wf')).toBeVisible();
    await expect(page.locator('[data-testid^="rf-state-"]').first()).toBeVisible();
    await bar(page).getByRole('link', { name: 'Entities' }).click();
    await page.getByRole('link', { name: id }).click();
    await expect(tree(page)).toBeVisible();
    await page.reload();
    await expect(tree(page)).toBeVisible();
    await expect(picker(page)).toHaveText(nameOf(model));
    expect(new URL(page.url()).pathname).toBe(`/models/${encodeURIComponent(model.entityName)}/1/entities/${id}`);
  });
});

test('with an unsaved edit the picker, a view, the id box and the logo each ask; staying keeps the edit', async ({ page, cyoda, model }) => {
  const id = await storeEntity(cyoda, model, '{"code":"A1"}');
  await page.goto(entityOf(model, id));
  await expect(tree(page)).toBeVisible();
  const edit = page.getByRole('button', { name: 'Edit', exact: true });
  await expect(edit).not.toHaveAttribute('aria-disabled');
  await edit.click();
  const code = page.getByRole('textbox', { name: 'Value of $.code' });
  await code.fill('A2');
  const other = '00000000-0000-1000-8000-000000000001';
  const ways: [string, () => Promise<void>][] = [
    ['picker', async () => {
      await picker(page).click();
      await page.getByRole('option', { name: `${demo.entityName} version ${demo.modelVersion}` }).click();
    }],
    ['view', () => bar(page).getByRole('link', { name: 'Workflows' }).click()],
    ['id', async () => {
      await idBox(page).fill(other);
      await idBox(page).press('Enter');
    }],
    ['logo', () => bar(page).getByRole('link', { name: 'Cyoda, all models' }).click()],
  ];
  for (const [name, leave] of ways) {
    await leave();
    const ask = page.getByRole('dialog').filter({ hasText: 'Discard 1 change?' });
    await expect(ask, name).toBeVisible();
    await ask.getByRole('button', { name: 'Keep editing' }).click();
    await expect(ask).toBeHidden();
    // The field being edited is in the query.
    await expect(page).toHaveURL((url) => url.pathname === entityOf(model, id));
    await expect(code).toHaveValue('A2');
    // The keyboard goes on from the bar.
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('.app-bar')), name).toBe(true);
  }
  // The page was not left: the id is still there to be used.
  await expect(idBox(page)).toHaveValue(other);
});

test('pages that fill the window fit it, and with a long name nothing scrolls sideways at 390 px', async ({ page, cyoda }) => {
  const model: ModelRef = { entityName: `E2E_${Date.now()}_`.padEnd(80, 'LongName'), modelVersion: 1 };
  await withModel(cyoda, model, async () => {
    const id = await storeEntity(cyoda, model, '{"code":"A1"}');
    const long = 'LongWorkflow'.repeat(7);
    await cyoda.importWorkflow(model, workflow(long, { open: {} }));
    const down = () => page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    for (const address of [`${schemaOf(model)}?view=json`, entitiesOf(model), entityOf(model, id), workflowOf(model, 'wf')]) {
      await page.goto(address);
      await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.locator('.ant-spin-spinning')).toHaveCount(0);
      await expect.poll(down, address).toBeLessThanOrEqual(0);
      // The views are next to the model, however long its name is.
      const button = (await picker(page).boundingBox())!;
      const views = (await page.getByRole('navigation', { name: 'Views of the model' }).boundingBox())!;
      expect(views.x - button.x - button.width, address).toBeLessThanOrEqual(24);
    }
    // The id is a heading, not a piece of code in a box.
    await page.goto(entityOf(model, id));
    await expect(heading(page, id).locator('code')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

    // Between a phone and a desktop the box for an id stays usable: its hint can be read.
    await page.setViewportSize({ width: 800, height: 800 });
    expect((await idBox(page).boundingBox())!.width).toBeGreaterThanOrEqual(110);
    expect(await page.evaluate(() => document.querySelector('.app-bar')!.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

    await page.setViewportSize({ width: 390, height: 800 });
    for (const address of ['/models', schemaOf(model), `${schemaOf(model)}?view=json`, workflowsOf(model), workflowOf(model, 'wf'), workflowOf(model, long), entitiesOf(model), entityOf(model, id)]) {
      await page.goto(address);
      await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
      const sideways = () =>
        page.evaluate(() => [document.documentElement, document.querySelector('.saas-app-content')!].map((el) => el.scrollWidth - el.clientWidth));
      await expect.poll(sideways, address).toEqual([0, 0]);
      // Two rows, with every part in the window and none over another.
      const parts = await page.locator('.app-bar > :not(.app-bar__views):visible, .app-bar__views > *:visible').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
      expect(new Set(parts.map((p) => (p.top + p.bottom) / 2 > 52)), address).toEqual(new Set([true, false]));
      for (const [i, a] of parts.entries()) {
        expect(a.left).toBeGreaterThanOrEqual(0);
        expect(a.right).toBeLessThanOrEqual(390);
        for (const b of parts.slice(i + 1)) {
          expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, `${address}: ${JSON.stringify([a, b])}`).toBe(true);
        }
      }
    }
    // On the start page the ways into the model are in view beside the long name.
    await page.goto('/models');
    for (const view of ['Schema', 'Workflows', 'Entities']) {
      await expect(page.getByRole('link', { name: `${view} of ${nameOf(model)}` })).toBeInViewport({ ratio: 1 });
    }
    await page.goto(entitiesOf(model));
    await picker(page).click();
    await expect(page.getByRole('listbox', { name: 'Models' })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await personMenu(page);
    await expect(page.getByRole('menuitem', { name: 'Log out' })).toBeInViewport({ ratio: 1 });
  });
});

for (const mode of ['light', 'dark'] as const) {
  test(`axe finds nothing in the ${mode} theme on the pages, with the picker and the person's menu open`, async ({ page, cyoda, model }) => {
    const id = await storeEntity(cyoda, model, '{"code":"A1"}');
    await cyoda.importWorkflow(model, { ...workflow('spare', { open: {} }), active: false });
    await page.goto('/models');
    await useTheme(page, mode);
    for (const address of ['/models', schemaOf(model), `${schemaOf(model)}?view=json`, workflowsOf(model), workflowOf(model, 'wf'), entitiesOf(model), entityOf(model, id)]) {
      await page.goto(address);
      await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.locator('.ant-spin-spinning')).toHaveCount(0);
      expect(await axeFindings(page), address).toEqual([]);
    }
    await expect(row(page, '$.code')).toBeVisible();
    await picker(page).click();
    await expect(page.getByRole('option').first()).toBeVisible();
    expect(await axeFindings(page), 'the picker').toEqual([]);
    await page.keyboard.press('Escape');
    await personMenu(page);
    expect(await axeFindings(page), "the person's menu").toEqual([]);
    await page.keyboard.press('Escape');
    await idBox(page).fill('abc');
    await idBox(page).press('Enter');
    expect(await axeFindings(page), 'a wrong id').toEqual([]);
  });
}
