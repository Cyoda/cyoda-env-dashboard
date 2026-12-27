# Model First Frame Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One chooses a model once, in a bar at the top or on a start page, and moves between its workflows and entities at addresses that name the model. Every old address still leads to its page.

**Architecture:** One plain module, `src/addresses.ts`, writes and reads every address; pages get their model from the route as a prop. The routes are flat under `AppLayout`, so that an entity's address can be corrected without mounting its page again. The bar replaces the left menu and is built from small parts: picker, tabs, id box, person's menu.

**Tech Stack:** React 18, antd 5, React Query 5, react-router 7, Go (allow-list), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-26-model-first-design.md`, sections 5, 6, 8, 9, 10, 14 and 15, and from section 13 `GET /entity/stats`. This is pull request 2 of 3. Schema (section 7, its tab, its links and `JSON_SCHEMA`) is pull request 3. Pictures: `workflow.png` and `entity-data.png` in `docs/superpowers/specs/2026-12-26-model-first/`; ignore their Schema tab.

**Branch:** `feat/model-first-frame`, from `main` at `6d8188db` or later.

## Global Constraints

- cyoda-go 0.9.0 and later. One new backend call, `GET /entity/stats`, reading only.
- The entity page keeps every function it has. Its present tests go on passing, apart from addresses, "Back to Instances" and the heading.
- Every old address keeps working, replaced and not added in the history, with all other query parameters and the history state.
- Values of entities never go into an address.
- Exact copy: "Paste an entity ID", "That is not an entity ID", "All models", "Back to entities", "Log out". The dashboard says "entity" and "entities"; "instance" goes from its texts.
- Names are encoded in addresses. A model or workflow may be called `__proto__`, `a b`, `50%`, `a%2Fb` or `new`: use `Map`, or objects without a prototype.
- No new visual style: antd, the theme, the `--refine-*` variables. WCAG 2.1 AA in both themes, everything by keyboard with a visible focus.
- At 1440×900 the pages that fill the window do not scroll it. At 390 px nothing scrolls sideways. Below 768 px the bar has two rows.
- `components/` never imports from `features/`. The screens stay in the chunk loaded after the login page, the diagram in its own.
- The repository is public: no private project, network or person in a file, commit or pull request.
- **Tests: run what the change can break, no more.** While working, only the test files named in the step, or one case with `-t`. After a fix, only what failed. Never `pnpm test:run`: CI runs all unit and browser tests on the pull request.
- `S/features/entity` takes a minute and a half (measured 2026-12-26; every other folder 1 to 10 seconds). It runs as a whole once, at the end of Task 4. A step that only changes text, styles or documents runs no unit tests. The reviewer at the end reads the results and does not run them again without a reason.
- Screenshots go to `.playwright-mcp/` only. Port 5173 belongs to another project.
- Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- `S` stands for `apps/saas-app/src`. Commands run from the repository root.

## Review Focus

1. **The entity's address is corrected while the person already acts** (a version, a field, Workflow): the change is not lost and the old address does not come back. (Task 4)
2. **A model made after the list was loaded**: a link to it opens; "no such model" is said only after the list was read again. (Task 3)
3. **An id pasted during an unsaved edit**: another entity asks first, and on "stay" the text is still in the box; the id of the entity being edited keeps the edit. (Tasks 4 and 5)
4. **Names that look like encoding or like a route** (`a%2Fb`, a workflow called `new`): they open themselves, not something else. react-router's own `useParams` turns `a%252Fb` into `a/b`, so it is not used for names. (Task 1)
5. **Hundreds of models, and very long names**: the picker stays quick and says that there are more, and the bar does not push the page sideways at 390 px. (Tasks 5 and 7)

## Files

```
apps/backend/internal/cyoda/routes.go      GET /entity/stats (2)
S/addresses.ts                  new: writes and reads addresses (1)
S/routes/oldAddresses.ts        new: old address to new one (1)
S/routes/index.tsx              the new routes (2, 3)
S/routes/ModelScreen.tsx        new: the model of the address, or that it is not there (3)
S/api/entityStats.ts queries.ts loadEntityCounts, useEntityCounts (2), useModelKnown (3)
S/components/
  PageHeading.tsx               new: heading, focus, browser tab's title (2)
  modelGroups.ts                new: models by name, filtered (2)
  AppBar.tsx AppBar.scss        new: the bar (5), replaces AppHeader.*
  ModelMenu.tsx ModelTabs.tsx EntityIdBox.tsx PersonMenu.tsx LogoutDialog.tsx   new (5)
  AppLayout.tsx AppLayout.scss  without menu (5)
  ModelPicker.tsx               stays, for the import dialog only
S/features/
  models/Models.tsx             new: the start page (2)
  entities/                     renamed from instances/, Instances.* to Entities.* (3)
  workflows/Workflows.tsx WorkflowReadOnly.tsx StateCount.tsx   (3, 6)
  entity/EntityPage.tsx Header.tsx useViewState.ts run/RunDiagram.tsx   (3, 4)
Deleted in 5: AppHeader.*, LeftSideMenu.*, stores/appStore.ts and their tests
```

`api/instances/` keeps its name: it is no text of the dashboard, and half of the features import from it.

---

### Task 1: Addresses

**Files:** Create `S/addresses.ts`, `S/addresses.test.ts`, `S/routes/oldAddresses.ts`, `S/routes/oldAddresses.test.ts`

**Interfaces:**
- Consumes: `ModelRef` from `api/workflows/workflowDocTypes`.
- Produces, in `addresses.ts`:

```ts
export const MODELS = '/models';
export type Tab = 'workflows' | 'entities';
export function tabAddress(ref: ModelRef, tab: Tab): string;
export function workflowAddress(ref: ModelRef, workflow: string): string;
/** Under its model, or `/entities/:id` while the model is not known. */
export function entityAddress(id: string, ref?: ModelRef): string;
/** What an address names. A part that cannot be read is missing. */
export interface Place { model?: ModelRef; tab?: Tab; workflow?: string; entityId?: string }
export function placeOf(pathname: string): Place;
export function sameModel(a: ModelRef, b: ModelRef): boolean;
/** "Order 1", as the bar and the browser tab write it. */
export function modelName(ref: ModelRef): string;
```

- Produces, in `oldAddresses.ts`: `newAddress(pathname: string, search: string): string | undefined`, path and query; undefined for what is not an old address, and for `/workflow/:name/:version/new`, which Task 3 decides.

- [ ] **Step 1: Write the failing tests.**
  - `it.each` over the names `Order`, `a b`, `50%`, `a%2Fb`, `x#y?z`, `Größe`, `__proto__`, `new`: `placeOf(tabAddress(ref, 'entities'))` equals `{ model: ref, tab: 'entities' }`; the same round trip for `workflowAddress`, with the name as workflow (also `a/b`), and for `entityAddress`.
  - `placeOf`: `/entities/e1` gives `{ tab: 'entities', entityId: 'e1' }`; `/models/Order/1` gives the model alone; `/models` and `/login` give `{}`; a trailing `/` changes nothing.
  - `placeOf('/models/Order/' + v + '/entities').model` is undefined for `0`, `01`, `1x`, `-1`, `12345678901` (the backend's rule, `^[1-9][0-9]{0,9}$`), and for the name `%zz`. It never throws.
  - `newAddress`, one row each:

| Old | New |
| --- | --- |
| `/workflows?entityName=a%20b&modelVersion=2&x=1` | `/models/a%20b/2/workflows?x=1` |
| `/workflows`, `/workflows?entityName=Order`, `…&modelVersion=1x` | `/models` (other parameters kept) |
| `/workflow/Order/1/flow?x=1` | `/models/Order/1/workflows/flow?x=1` |
| `/workflow/a%2520b/1/c%2Fd` | `/models/a%2520b/1/workflows/c%2Fd` |
| `/workflow/Order/x/flow` | `/models` |
| `/workflow/Order/1/new` | undefined |
| `/instances?entityName=Order&modelVersion=1&page=3` | `/models/Order/1/entities?page=3` |
| `/instances` | `/models` |
| `/instances/e1?v=t1&entityName=Order` | `/entities/e1?v=t1&entityName=Order` |
| `/instances/e1/workflow?v=t1&show=x` | `/entities/e1?v=t1&show=workflow` |
| `/models`, `/tasks` | undefined |

- [ ] **Step 2:** Run `npx vitest run apps/saas-app/src/addresses.test.ts apps/saas-app/src/routes/oldAddresses.test.ts`. Expected: FAIL, no such modules.
- [ ] **Step 3:** Implement. `placeOf` splits the pathname at `/` and decodes each part itself, for the reason in Review Focus 4.
- [ ] **Step 4:** Run again. Expected: PASS.
- [ ] **Step 5:** Commit `feat(web): addresses that name the model`.

### Task 2: The start page

**Files:**
- Modify: `apps/backend/internal/cyoda/routes.go`, `apps/backend/internal/cyoda/routes_test.go:28,54`, `S/api/entityStats.ts`, `S/api/queries.ts`, `S/features/index.ts`, `S/routes/index.tsx`
- Create: `S/components/PageHeading.tsx`, `S/components/modelGroups.ts`, `S/features/models/Models.tsx`, a test for each

**Interfaces:**
- Consumes: Task 1.
- Produces:

```ts
// api/entityStats.ts: GET /entity/stats, quietly; keyed by countKey
export function countKey(ref: ModelRef): string;                 // JSON.stringify([name, version])
export async function loadEntityCounts(): Promise<ReadonlyMap<string, number>>;
// api/queries.ts, staleTime 0
export function useEntityCounts(): UseQueryResult<ReadonlyMap<string, number>>;
// components/modelGroups.ts: by name, versions newest first; filter: a part of the name, any case, blanks around it ignored
export interface ModelGroup { name: string; versions: number[] }
export function modelGroups(items: EntityModelListItem[], filter: string): ModelGroup[];
// components/PageHeading.tsx: an <h1>; `title` is the title of the browser tab
export function PageHeading(props: { title: string; children: ReactNode; className?: string }): JSX.Element;
```

- [ ] **Step 1: Backend, test first.** In `routes_test.go` move `GET /entity/stats` from the refused to the allowed calls: `{"GET", "/entity/stats", "/entity/stats", params{}, false}`. Add to the refused: `GET /entity/stats/`, `GET /entity/stats/states`, `GET /entity/Stats`, `DELETE /entity/stats`. Run `cd apps/backend && go test ./internal/cyoda/`: FAIL. Add `{http.MethodGet, "/entity/stats", false}` to `routes`. Run again: PASS. `GET /model/export/JSON_SCHEMA/...` stays refused.
- [ ] **Step 2: Write the failing web tests.**
  - `loadEntityCounts` reads `[{ "modelName": "Order", "modelVersion": 1, "count": 42 }]`, and rejects an answer that is no list of these, as `countByState` does.
  - `modelGroups`: names sorted with `localeCompare`; versions `10, 9, 1`, not by text; `' ORD '` finds `Order` and `PreOrder`; a filter with regular-expression characters is plain text.
  - `PageHeading`, in a memory data router (`allowRouterRequests`): it sets `document.title` and puts the earlier title back when it goes. After a PUSH to another pathname the heading has the focus, also when it first shows later, after a load. It does not take the focus on the first page, after Back, after a replace, when only the query changes, or while a text field or a dialog has it.
  - `Models`, one table row per version, the name only in the first row of its group: `Order | 2 | 1,204 | Workflows Entities`, with links to `/models/Order/2/workflows` and `/models/Order/2/entities`. A link's accessible name says the model: "Workflows of Order 2". A model without a count shows 0.
  - The counts fail: the column Entities is not there, the page says "The number of entities could not be loaded." with Try again, and the links work. While they load, the cells are empty, not 0.
  - The models fail: "The models could not be loaded." with Try again. None: "This environment has no models." A filter without a match: "No model has that name."
- [ ] **Step 3:** Run `npx vitest run` with the test files of step 2. Expected: the new tests FAIL.
- [ ] **Step 4:** Implement. `PageHeading` has `tabIndex={-1}` and uses `useNavigationType` and the pathname; `scroll-margin-top` keeps it clear of the fixed bar. `Models` has the heading "Models", the title "Models", and a filter box named "Filter models". Add the route `models`; `/` and unknown addresses still lead to `/workflows` until Task 3.
- [ ] **Step 5:** Run again. Expected: PASS. Commit `feat(web): a start page with the models and their entities`.

### Task 3: Workflows and entities under their model

**Files:**
- Rename: `S/features/instances/` to `S/features/entities/`; `Instances.tsx`, `Instances.css`, `Instances*.test.tsx` to `Entities…`; the class `instances-page` to `entities-page`
- Create: `S/routes/ModelScreen.tsx`, `S/routes/ModelScreen.test.tsx`
- Modify: `S/routes/index.tsx`, `S/api/queries.ts`, `S/features/workflows/{Workflows,WorkflowReadOnly,StateCount}.tsx`, `S/features/entity/EntityPage.tsx:88-92,1345`, `S/features/entity/run/RunDiagram.tsx:60-68`, `S/components/LeftSideMenu.tsx`, `S/pages/Login.tsx:32`, and the tests of all of these

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: `Workflows({ modelRef })`, `WorkflowReadOnly({ modelRef, name })`, `Entities({ modelRef })`, all with `modelRef: ModelRef`; and

```ts
// api/queries.ts. unknown: the list could not be loaded
export function useModelKnown(ref: ModelRef): 'loading' | 'known' | 'missing' | 'unknown';
// routes/ModelScreen.tsx: calls children with the model of the address, or says that it is not there
export function ModelScreen(props: { children: (modelRef: ModelRef) => ReactNode }): JSX.Element;
```

The routes, all direct children of `AppLayout`'s route. **Do not nest them** under `models/:name/:version`: tried on 2026-12-26, a nested entity route mounts the page again when the address changes from `/entities/:id`, a flat one does not.

| Route | Element |
| --- | --- |
| index, `*` | `newAddress(…)` if there is one, else `/models`; replace |
| `models` | `Models` |
| `models/:name/:version` | replace with its Entities, query and state kept |
| `models/:name/:version/workflows` | `Workflows`, `key` = the model |
| `models/:name/:version/workflows/:workflow` | `WorkflowReadOnly`, `key` = the model |
| `models/:name/:version/entities` | `Entities`, `key` = the model |
| `models/:name/:version/entities/:id` and `entities/:id` | one and the same `Entity` element, `EntityPage` with `key` = the id |
| `workflow/:name/:version/new` | `OldNewWorkflow`, see step 1 |

- [ ] **Step 1: Write the failing tests.** In `routes.test.tsx`, with the screens mocked to print their props:
  - Every new address shows its screen with its model, workflow or id, taken from `placeOf`; `/models/a%252Fb/1/entities` gives the name `a%2Fb`.
  - Every row of section 6's table of old addresses ends at its new one, with `x=1` and the history state `{ from: { find: '{}' }, picks: '{}' }` kept. Back then leads to the page before the old address.
  - `/workflow/Order/1/new`: with a workflow `new`, `/models/Order/1/workflows/new`; without one (`WorkflowNotFoundError`), `/models/Order/1/workflows`; after any other failure the first, which shows the failure.
  - `/`, `/tasks`, `/models/Order/1/schema` lead to `/models`. A person who signs in without `returnTo` comes to `/models` (`Login.test.tsx`).
- [ ] **Step 2: Write the failing tests of `ModelScreen`.** Known: the screen. Not in the list: "This environment has no model Order 9." with a link "All models". The list was loaded before and lacks the model: it is read again once, a spinner meanwhile, and a model found then is shown. The list cannot be loaded: the screen. An unreadable name or version: "This address names no model." with the link. The entity routes do not use it, as the entity decides its model.
- [ ] **Step 3: Change the tests of the pages.** They pass `modelRef` instead of setting `entityName` and `modelVersion`; the tests of choosing a model in the page go. New expectations:
  - `Workflows`: heading "Workflows", title "Order 1 · Workflows", no model picker and no "Select an entity model…". Open leads to `workflowAddress`. An import into another model leads to that model's workflows; into this one it stays. The import dialog still has its picker and starts with this model.
  - `Entities`: heading "Entities", title "Order 1 · Entities". Rows and their links lead to `entityAddress(id, modelRef)`, with the state they have today. A search in the history state for another model is not used, as today.
  - `StateCount`, `RunDiagram` and the tray's Show them lead to `tabAddress`, with the state they have today.
- [ ] **Step 4:** Run `npx vitest run apps/saas-app/src/routes apps/saas-app/src/features/workflows apps/saas-app/src/features/entities apps/saas-app/src/pages apps/saas-app/src/features/entity/run/RunDiagram.test.tsx` (about 20 seconds; not the rest of the entity folder, which Task 4 changes). Expected: the changed tests FAIL.
- [ ] **Step 5:** Implement. In `LeftSideMenu` one entry, "Models", stands in for Workflow and Instances until Task 5 removes the menu. Then `grep -rnE "['\"\`]/(instances|workflows?)[/?'\"\`]" apps/saas-app/src` finds nothing outside `routes/` and tests of old addresses.
- [ ] **Step 6:** Run again, then `pnpm type-check` and `pnpm lint`. Expected: PASS. Commit `feat(web): workflows and entities at the address of their model`.

### Task 4: The entity page at its address

**Files:** Modify `S/features/entity/{EntityPage,Header}.tsx`, `S/features/entity/useViewState.ts`, `S/features/entity/{EntityPage,useViewState}.test.tsx`

**Interfaces:**
- Consumes: `placeOf`, `entityAddress`, `tabAddress`, `sameModel`, `modelName`, `PageHeading`.
- Produces, in `useViewState.ts`: `useOwnAddress(entityId: string, ref: ModelRef | undefined): void`, which replaces the pathname with `entityAddress(entityId, ref)` when the address names no model or another one, keeping query, hash and state. It compares what `placeOf` reads, not the text, so that another way of encoding a name does not make it go round. `HeaderProps` gets `title: string` and loses `modelRef`.

- [ ] **Step 1: Write the failing tests of `useViewState`.** Move its addresses to `/models/order/1/entities/e1`.
  - `useOwnAddress` replaces `/entities/e1?v=t1#h` with `/models/order/1/entities/e1?v=t1#h`, state kept, history no longer. A wrong model is corrected; the right one, also with `%41` for `A`, makes no navigation; no `ref` makes none; an address of another entity is left alone.
  - A change made in the same event as the correction, before React renders it, ends at the new pathname **with** the change. So "the same page" becomes the same entity id, not the same pathname, in `useViewState`, `change` and `keep`, and `change` and `keep` navigate with `pathname: now.pathname`.
- [ ] **Step 2: Write the failing tests of `EntityPage`**, rendered through the two flat routes.
  - From `/entities/e1`: the address gets the model; `load`, `loadChanges` and the audit were each asked once; an open row stays open and the page was mounted once.
  - Its model in the address is another: the page shows the entity with its own model's types.
  - Not found, or not loaded: the address stays and today's message shows. The way back is "Back to entities" to the model of the address, or "All models" to `/models` where it names none. A deleted entity opens at its last version, under its model.
  - "Back to entities" leads to `tabAddress(ref, 'entities')` with the search it came from, as today.
  - The `<h1>` is the entity's id, in the code font, with Copy id, state and DELETED next to it; the model's name is not in the header. The browser tab says "order 1 · 3f8a1c52", the first 8 characters, or "Entity 3f8a1c52" without a model.
  - With an unsaved edit: `/entities/<other id>`, a tab and `/models` each ask, as leaving does today. `/entities/<this id>` does not ask, and the draft is still there after the correction. Another `v` still asks.
- [ ] **Step 3:** Run `npx vitest run apps/saas-app/src/features/entity/useViewState.test.tsx`, and the new cases of `EntityPage.test.tsx` with `-t`. Expected: the new tests FAIL.
- [ ] **Step 4:** Implement. The blocker compares `placeOf(pathname).entityId` and `v`.
- [ ] **Step 5:** Run the same again until it passes, then once `npx vitest run apps/saas-app/src/features/entity`. Expected: PASS. Commit `feat(entity): the entity's page under its model`.

### Task 5: The bar

**Files:**
- Create: `S/components/{AppBar,ModelMenu,ModelTabs,EntityIdBox,PersonMenu,LogoutDialog}.tsx`, `AppBar.scss`, tests in `S/components/__tests__/`
- Modify: `S/components/AppLayout.tsx`, `AppLayout.scss`, its test, `S/features/entity/EntityPage.css`, `S/features/entities/Entities.css`, `S/features/workflows/{Workflows,WorkflowReadOnly}.tsx` (outer padding), `S/App.tsx` (theme entries only the menu used)
- Delete: `AppHeader.*`, `LeftSideMenu.*`, `S/stores/appStore.ts`, their tests

**Interfaces:**
- Consumes: Tasks 1 and 2; `unsavedWork`, `unsavedWorkText`, `logout`, `useThemeStore`.
- Produces: `AppBar()`, which reads the place from `useLocation` with `placeOf`; `ModelMenu({ place: Place })`, `ModelTabs({ place: Place })`, `EntityIdBox()`, `PersonMenu()`, `LogoutDialog({ open: boolean; onClose(): void })`.

- [ ] **Step 1: Write the failing tests of `ModelMenu`.**
  - The button says "Order 1", or "Choose a model" without one. It opens a panel with the text field "Filter models", which has the focus, one row per name with its versions newest first, and the link "All models" to `/models`.
  - The field is a combobox, the list a listbox, each version an option named "Order version 2", the present one selected. Down and Up go through all options in order, Home and End to the ends, Enter chooses, Escape closes and gives the focus back to the button. The option that is active is scrolled into view.
  - Choosing: from `/models/A/1/workflows/flow`, `/models/Order/2/workflows`; from an entity, from entities with a search in the state, from `/models` and from `/entities/e1`, `/models/Order/2/entities`, with neither query nor state. It is a PUSH.
  - 300 names: 100 are drawn, and a line says "200 more. Type a part of the name." No match: "No model has that name." The list failed: "The models could not be loaded." with Try again.
- [ ] **Step 2: Write the failing tests of the other parts.**
  - `ModelTabs`: a `nav` named "Views of the model" with the links Workflows and Entities; the present one has `aria-current="page"`, also on one workflow and one entity; nothing without a model. Entities leads to the plain list, without a search.
  - `EntityIdBox`: placeholder and name "Paste an entity ID". `'  3F8A1C52-7B0E-4D19-9C4E-5A2D8E61B7F0\n'` and Enter goes to `/entities/3f8a1c52-…` in lower case. `Order-1` goes nowhere: "That is not an entity ID" shows as an alert that describes the box, the text stays, and typing takes the message away. Empty: nothing happens. A button "Open" is in the box while it has text. The text goes once the pathname changes, so it stays when a page with unsaved changes is not left. The box gives up the focus when it goes on, so that the heading takes it.
  - `PersonMenu`: a button with the person's name; the menu starts with the environment's name, then "Light theme" or "Dark theme" (the one it changes to), "Version", "Log out". The version window shows what it shows today; its styles (`LeftSideMenu.scss:277`) move along.
  - `LogoutDialog`: move the cases of `LeftSideMenu.test.tsx:181-292` over, with "Log out", "Log out and clear data" and the title "Log out?". The unsaved work is read when it opens.
  - `AppLayout`: its cases for no session, unconfirmed and signed in stay as they are; those of the menu go.
- [ ] **Step 3:** Run `npx vitest run apps/saas-app/src/components`. Expected: the new tests FAIL.
- [ ] **Step 4:** Implement parts and bar, in the order logo (a link named "Cyoda, all models" to `/models`), picker, tabs, id box, environment, person. Picker and names have a greatest width with `…` and the whole text as title.
- [ ] **Step 5: Layout.** `--app-header-height` is 64px, below 768 px 104px, where the bar is a grid: logo, picker, person; then tabs, id box. The environment's name is then only in the person's menu. The content starts below the bar with `margin-top: var(--app-header-height)`, has the full width and no card, as in the pictures: `.content-wrapper` loses border, radius and shadow and has 24px padding, 12px below 768 px, and `--app-page-height` is the window less the bar and that padding. The pages drop their own outer padding. `.app-page-fill` keeps its meaning.
- [ ] **Step 6:** Run the tests again, `pnpm type-check`, `pnpm lint`, `pnpm build:saas`. Expected: PASS. Commit `feat(web): one bar at the top, with the model, its views and an entity's id`.

### Task 6: One workflow: to the others, and Copy

**Files:** Modify `S/features/workflows/WorkflowReadOnly.tsx`, `S/features/workflows/WorkflowReadOnly.test.tsx`

**Interfaces:** Consumes `useWorkflowsList(modelRef)`, `workflowAddress`, `tabAddress`, `PageHeading`.

- [ ] **Step 1: Write the failing tests.**
  - With two or more workflows, a `nav` named "Workflows of this model" has a link to each in stored order, the present one with `aria-current="page"`, an inactive one as "returns (inactive)". With one, or when the list cannot be loaded, it is not there. It stays while another workflow loads.
  - Going to another workflow keeps Diagram or JSON, forgets the chosen state, and the heading has the focus.
  - Copy, next to Export, puts exactly the text that Export saves on the clipboard, `attachEntity: false` and `1.0` included, and says "Copied"; if the browser refuses, "Copying did not work."
  - The browser tab says "Order 1 · fulfilment". A workflow that is not there shows its message and "Back to workflows".
- [ ] **Step 2:** Run `npx vitest run apps/saas-app/src/features/workflows/WorkflowReadOnly.test.tsx`. Expected: FAIL. Implement: one function gives the text for JSON view, Copy and Export. Run again. Expected: PASS.
- [ ] **Step 3:** Commit `feat(workflows): change between a model's workflows, and copy the JSON`.

### Task 7: In the browser, and the documents

**Files:**
- Create: `e2e/dashboard/frame.spec.ts`
- Modify: `e2e/fixtures/testModel.ts:207`, `e2e/entity/entity.ts` (`entityUrl`, `useTheme`), `e2e/dashboard/dashboard.spec.ts`, all of `e2e/instances`, `e2e/entity`, `e2e/workflows` that name an address, "Instances", the menu or Logout
- Modify: `docs/feature-matrix.md`, `docs/workflows.md`, `README.md`, `apps/saas-app/README.md`, `docs/superpowers/specs/2026-12-16-entity-viewer-design.md` (sections 5 and 11)

- [ ] **Step 1: Bring the present tests to the new frame.** `entityUrl(id)` gives `/entities/<id>`, and `useTheme` uses the person's menu. A test may lose an expectation only if the thing itself is gone: the left menu, its button and its focus ring (`viewer.spec.ts:430-478`), the card's padding (`layout.spec.ts`).
- [ ] **Step 2: Write `frame.spec.ts`.**
  - Sign in at `/`: the start page has `DemoOrder` with its number of entities. By keyboard alone: choose a test model in the picker, go to Workflows, open one, go to Entities, open one. The heading has the focus after each.
  - Change the model on Workflows: the other model's workflows, and Back leads to the first.
  - Paste an id with blanks: the entity opens under its model, and the tree is there. Paste `abc`: the message, and the address stays.
  - One old address of each kind of section 6 leads to its page; Back does not come to the old one.
  - `/models/NoSuchModel/1/entities` says so, and "All models" leads on. A model with a space in its name opens in all its pages, if cyoda-go lets it be made.
  - A model made after the start page was opened: `cyoda.importModel`, then its address by `history.pushState` and a `popstate` event, so that the page is not loaded anew: it opens.
  - An unsaved edit: the picker, a tab, the id box and the logo each ask; staying keeps the edit.
  - At 1440×900 the entities, an entity and a workflow do not scroll the window; at 390 px nothing scrolls sideways on any page, with a model name of 80 characters. The bar has two rows there and everything in it can be reached.
  - `axeFindings` is empty in both themes on the start page, workflows, one workflow, entities and an entity, with the picker open and with the person's menu open.
- [ ] **Step 3:** Serve this branch with `DASHBOARD_ACCESS_RECHECK=5s scripts/dashboard.sh up demo`, then run each changed spec file once, as `npx playwright test <file>`, and after a fix only the test that failed (`-g`). Every address changes, so this comes to most files once; there is no further run of the whole suite here, as CI does that with both sign-in providers. `e2e/entity/large.spec.ts` runs only if it was changed other than through `entityUrl`. Expected: pass.
- [ ] **Step 4: Look at it** at 1440×900 and 390 px, in both themes, and compare with the two pictures. Walk the main flow: start page, model, workflow, state, its entities, one entity, its Workflow, back. Fix what is off.
- [ ] **Step 5: Documents.** Feature matrix: the routes of section 6 in place of today's, the old ones in one row, `GET /entity/stats`, the bar in place of the menu, and "Adding a screen" without the menu entry. READMEs: "Instances" and the folders. Entity viewer's design: sections 5 and 11 say what was replaced, with a link. `grep -rniE "\binstances?\b" apps/saas-app/src docs/*.md README.md apps/saas-app/README.md` leaves only code names and cyoda-go instances.
- [ ] **Step 6:** Commit `test(web): the frame in the browser` and `docs: the model-first frame`. Then superpowers:finishing-a-development-branch. The pull request is opened when Paul says so.

## Decided here, beyond the spec

- The start page has one row per **version**, the name shown once. The mockup had one row per name, with one number; number and links belong to a version.
- No card around the pages any more, as in the pictures. This changes the look of every page.
- The other workflows are a row of links, not a switch: they can be opened in a new tab, and many of them wrap.
- The heading takes the focus after every move to another page made by a click or Enter, not only between tabs. Back leaves it alone.
- `/models/:name/:version/schema` leads to `/models` until pull request 3.
- A workflow called `.` or `..` cannot be opened by address, as today: browsers resolve such a path themselves.
