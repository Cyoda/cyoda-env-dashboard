# Model First Schema Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A model gets its third view, Schema: its fields with their types, its Simple Schema and its JSON Schema, and a way from a field to a search for it.

**Architecture:** Both exports are loaded as text and stay text: the two JSON views show that text, indented, and Fields reads it with the entity page's own reader. That reader moves from `features/entity/lib` to `api/schema`, because features never import from each other. A field goes to Entities in the history state, where the Advanced drawer opens with a condition that lacks its value.

**Tech Stack:** React 18, antd 5, React Query 5, react-router 7, CodeMirror 6, Go (allow-list), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-26-model-first-design.md`, section 7, and what sections 5, 6, 13, 14 and 15 say about Schema. This is pull request 3 of 3. There is no picture of this page.

**Branch:** `feat/model-first-schema`, from `main` at `3a3348d7` or later.

## Global Constraints

- cyoda-go 0.9.0 and later. One new backend call, `GET /model/export/JSON_SCHEMA/{name}/{version}`, reading only. All other formats stay refused.
- Nothing in a model can be changed here.
- Both exports are "shown indented but otherwise as sent, every digit kept".
- Exact copy: "Schema", "Fields", "Simple Schema", "JSON Schema", "Search by this", "Try again", "Copy", "Download". Files: `<name>.<version>.simple.json`, `<name>.<version>.schema.json`.
- `components/` and `api/` never import from `features/`, and features not from each other. `components/CodeView` is loaded lazily, as in `EntityPage.tsx:41`.
- Field names may be `__proto__`, `10` or, in old models, `a b`: use `Map`, never a plain object, for what is keyed by them.
- No new visual style: antd, the theme, the `--refine-*` variables. WCAG 2.1 AA in both themes, everything by keyboard with a visible focus. At 390 px nothing scrolls sideways.
- The repository is public: no private project, network or person in a file, commit or pull request.
- **Docker: not before Paul says that it is free again** (load tests of another project were running on 2026-12-27). This covers the demo, Playwright, and the Go tests of `internal/web`, which start a Postgres container. Tasks 1 to 5 need none of it; Task 6 starts with the question.
- **Tests: run what the change can break, no more.** Only the files a step names; after a fix only what failed. Never `pnpm test:run`: CI runs everything on the pull request. `S/features/entity` as a whole takes a minute and a half and runs once, in Task 2.
- Screenshots go to `.playwright-mcp/` only. Port 5173 belongs to another project.
- Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- `S` stands for `apps/saas-app/src`. Commands run from the repository root.

## What cyoda-go 0.9.1 answers

Recorded on 2026-12-27 from the 0.9.1 binary. Use these as test data.

- Both formats answer `{"currentState":"UNLOCKED"|"LOCKED","model":{…},"uniqueKeys":[…]}` on one line; `uniqueKeys` is missing when there are none. A model without fields is `{"$":{}}`. A missing model is a 404 problem with a `detail`.
- Fields may be called `1` or `2024`. `JSON.parse` moves such names to the front in numeric order, so text that went through it is no longer as sent.
- A field of several kinds has all of them: `".x":"INTEGER"` with `".x[*]":"INTEGER"`, `".o":"INTEGER"` with `"$.o":{".q":"INTEGER"}`, `".mix[*]":"INTEGER"` with `"$.mix[*]":{".a":"INTEGER"}`. A search takes `$.x`, `$.x[*]`, `$.o`, `$.mix[*]` and `$.deep[*][*]`.
- A field seen only as null has the type `NULL`. `EQUALS` with any value is refused for it (`CONDITION_TYPE_MISMATCH`).
- `EQUALS ""` is refused for a `LOCAL_DATE` field. For a field that is `INTEGER` and `STRING`, a text value is taken.

## Review Focus

1. **Fields called `10` and `9`**: the exports show and save them in the order sent, not in the order of `JSON.parse`. (Task 1)
2. **A model with thousands of fields**: at most 200 rows are drawn at a time, also with a filter that finds them all, and the page says that there are more. (Tasks 3 and 5)
3. **Search pressed before a value is filled in**: it cannot be; no search for an empty text runs. (Task 4)
4. **Reload, or Back and Forward, after Search by this**: the drawer does not open a second time over the page. (Task 4)
5. **Rereading fails while the schema shows** (a short outage): the schema stays, with open rows and filter; it is not replaced by an error. (Task 5)

## Files

```
apps/backend/internal/cyoda/routes.go     JSON_SCHEMA (1)
S/api/models.ts queries.ts    exportModel, useModelExport (1)
S/api/indentJson.ts           new: indents JSON text without parsing it into objects (1)
S/api/schema/model.ts path.ts from features/entity/lib, with tests and model.fixture.json (2)
S/components/ChoiceSwitch.tsx from features/entity (2)
S/components/textActions.ts   new: download and copy, from WorkflowReadOnly (2)
S/api/instances/askedField.ts new: the field that Schema hands to Entities (4)
S/features/entities/          Entities.tsx, AdvancedSearchDrawer.tsx (4)
S/features/schema/
  fields.ts                   new: the model as rows; which of them show (3)
  Schema.tsx schema.css       new: heading, switch, the view of the address (5)
  FieldsView.tsx              new (5)
  ExportView.tsx              new: Simple Schema and JSON Schema (5)
S/addresses.ts S/routes/index.tsx S/features/index.ts                 (5)
S/components/ModelTabs.tsx ModelMenu.tsx S/features/models/Models.tsx (5)
e2e/dashboard/schema.spec.ts  new (6)
```

---

### Task 1: The exports as cyoda-go sends them

**Files:**
- Modify: `apps/backend/internal/cyoda/routes.go`, `routes_test.go:31,64-66`, `apps/backend/internal/web/api_test.go:190`, `S/api/models.ts`, `S/api/models.test.ts`, `S/api/queries.ts`, `S/api/queries.test.tsx`
- Create: `S/api/indentJson.ts`, `S/api/indentJson.test.ts`

**Interfaces:**
- Produces:

```ts
// api/models.ts
export type ExportFormat = 'SIMPLE_VIEW' | 'JSON_SCHEMA';
/** The export as text, exactly as sent. */
export async function exportModel(ref: ModelRef, format: ExportFormat): Promise<string>;
// api/indentJson.ts: two spaces a level; text that is not JSON comes back unchanged
export function indentJson(text: string): string;
// api/queries.ts: key ['model-export', format, entityName, modelVersion], staleTime 0
export function useModelExport(ref: ModelRef, format: ExportFormat): UseQueryResult<string>;
```

- [ ] **Step 1: Backend, test first.** In `routes_test.go` allow `{"GET", "/model/export/JSON_SCHEMA/Order/1", "/model/export/JSON_SCHEMA/{name}/{version}", params{"name": "Order", "version": "1"}, false}`. In the refused calls replace `GET /model/export/JSON_SCHEMA/Order/1` with `GET /model/export/json_schema/Order/1`, `GET /model/export/SAMPLE_DATA/Order/1`, `GET /model/export/JSON_SCHEMA/Order`, `POST /model/export/JSON_SCHEMA/Order/1`, and correct the comment above them. In `api_test.go` the refused call becomes `/api/model/export/SAMPLE_DATA/Order/1`.
- [ ] **Step 2:** Run `cd apps/backend && go test ./internal/cyoda/`. Expected: FAIL. Add `{http.MethodGet, "/model/export/JSON_SCHEMA/{name}/{version}", false}` to `routes`. Run again: PASS. Then `go vet ./internal/web/`: no output. Its tests need Docker and run in CI.
- [ ] **Step 3: Write the failing web tests.**

```ts
// indentJson.test.ts
const same = (text: string) => expect(indentJson(text)).toBe(JSON.stringify(JSON.parse(text), null, 2));
it('indents as JSON.stringify does', () => {
  same('{"a":[1,{"b":null}],"c":{},"d":[],"e":"x"}');
  same(' [ true , "a" ] ');
  same('3');
});
it('keeps order, digits and texts as sent', () => {
  expect(indentJson('{"b":1.0,"10":12345678901234567890,"9":1e3}'))
    .toBe('{\n  "b": 1.0,\n  "10": 12345678901234567890,\n  "9": 1e3\n}');
  expect(indentJson('{"a\\"{,":"\\u00e9 : [x]"}')).toBe('{\n  "a\\"{,": "\\u00e9 : [x]"\n}');
});
it('leaves what is not JSON alone', () => {
  for (const text of ['', '<html>', '{"a":', '{"a":1}}']) expect(indentJson(text)).toBe(text);
});
```

  - `exportModel`: calls `/model/export/JSON_SCHEMA/Purchase%20Order%2Fx/12`, muted. Its `transformResponse` returns the text of a 200 unchanged, and for a 404 the parsed problem, so that `problemOf` finds the `detail`.
  - `useModelExport`: the two formats and two versions of a model are four queries; a second mount reads again and shows the text it has meanwhile.
- [ ] **Step 4:** Run `npx vitest run apps/saas-app/src/api/indentJson.test.ts apps/saas-app/src/api/models.test.ts apps/saas-app/src/api/queries.test.tsx`. Expected: the new tests FAIL.
- [ ] **Step 5:** Implement. `indentJson` tests the text with `JSON.parse`, then goes through its tokens (a string, a punctuation mark, or a run of anything else but blanks) and writes them with new blanks. `transformResponse` gets the status as its third argument.
- [ ] **Step 6:** Run again. Expected: PASS. Commit `feat: read a model's JSON Schema, and exports as text`.

### Task 2: What two features need moves out of the entity page

No change of behaviour; no new tests but for the moved ones.

**Files:**
- Move with `git mv`: `S/features/entity/lib/{model.ts,model.test.ts,model.fixture.json,path.ts,path.test.ts}` to `S/api/schema/`; `S/features/entity/ChoiceSwitch.tsx` to `S/components/`
- Create: `S/components/textActions.ts`, `S/components/__tests__/textActions.test.tsx`
- Modify: `S/features/entity/lib/json.ts` and `json.test.ts` (get `getAt` and its cases from `path`, as `path.ts` must not import from the entity page), every file that imports from the moved ones, `S/features/workflows/WorkflowReadOnly.tsx`

**Interfaces:**
- Produces, besides the exports at their new places:

```ts
// api/schema/model.ts: now exported. null is `[*]`
export type Step = string | null;
export function modelPath(steps: Step[]): string;
// components/textActions.ts
export function downloadText(fileName: string, text: string): void;   // type application/json
/** Puts text on the clipboard and says "Copied" or "Could not copy". */
export function useCopyText(): (text: string) => Promise<void>;
```

- [ ] **Step 1:** Move the files and correct the imports. No re-exports at the old places.
- [ ] **Step 2:** Write the tests of `textActions`: the link's `download` name, the text of the Blob, the URL revoked later; "Copied"; "Could not copy" when `writeText` rejects. Move the code out of `WorkflowReadOnly.tsx`, whose tests stay as they are.
- [ ] **Step 3:** Run `pnpm type-check`, `pnpm lint`, then once `npx vitest run apps/saas-app/src/api/schema apps/saas-app/src/components/__tests__/textActions.test.tsx apps/saas-app/src/features/workflows/WorkflowReadOnly.test.tsx apps/saas-app/src/features/entity`. Expected: PASS.
- [ ] **Step 4:** `grep -rnE "lib/(model|path)'|entity/ChoiceSwitch" apps/saas-app/src` finds nothing. Commit `refactor(web): the model's reader, paths and the switch are shared`.

### Task 3: The model as rows

**Files:** Create `S/features/schema/fields.ts`, `S/features/schema/fields.test.ts`, `S/api/instances/askedField.ts` (the type only). Modify `S/api/instances/index.ts`

**Interfaces:**
- Consumes: `parseSimpleView`, `typesLabel`, `uniqueKeysOf`, `modelPath`, `Step` from `api/schema/model`.
- Produces:

```ts
// api/instances/askedField.ts
/** A field to search by: its path as a search writes it, and its simple types. */
export interface AskedField { path: string; types: string[] }

// features/schema/fields.ts
export interface Field {
  /** As SIMPLE_VIEW writes it, `[*]` for list elements: `$.legs[*].m`. Unique. */
  path: string;
  name: string;
  /** 0 for the fields of the entity itself. */
  depth: number;
  /** typesLabel: 'INTEGER | ARRAY of OBJECT'. */
  types: string;
  /** Path of the row above it in the tree. */
  parent?: string;
  /** It has rows below it. */
  container: boolean;
  uniqueKeys: { id: string; fields: string[] }[];
  /** What it can be searched by: its own simple types, then those of its elements. */
  searches: AskedField[];
}
/** Depth first, names in the order of localeCompare. Throws when the text cannot be read as a model. */
export function readFields(text: string): { fields: Field[]; unlocked: boolean };
/** The rows to draw. With a filter: the fields with it in name or path, and those they are in. */
export function shownFields(fields: Field[], filter: string, isOpen: (path: string) => boolean): Field[];
```

- [ ] **Step 1: Write the failing tests.** Test data: the `SIMPLE_VIEW` text of this model, in the form given under "What cyoda-go answers": `$` with `.n` `[INTEGER, STRING]`, `.nul` `NULL`, `.10` and `.9` `INTEGER`, `.o` `INTEGER`, `.x` and `.x[*]` `INTEGER`, `.deep[*][*]` `INTEGER`, `.em[*]` `NULL`, `.mix[*]` `INTEGER`, `#.legs`, `#.eo`; `$.legs[*]` with `.m` `STRING`; `$.mix[*]` with `.a` `INTEGER`; `$.o` with `.q` `INTEGER`; `$.eo` `{}`; the unique keys `by-n` on `$.n` and `by-n-q` on `$.n`, `$.o.q`.
  - The fields of list elements are directly below the list, without a row for the element: `$.legs` (depth 0, `ARRAY of OBJECT`, container), then `$.legs[*].m` (depth 1, parent `$.legs`). `$.eo` is `OBJECT` and no container.
  - `searches`, one row each:

| Field | Searches |
| --- | --- |
| `$.n` | `{ path: '$.n', types: ['INTEGER', 'STRING'] }` |
| `$.legs[*].m` | `{ path: '$.legs[*].m', types: ['STRING'] }` |
| `$.x` | `$.x` and `$.x[*]`, each `['INTEGER']` |
| `$.mix`, `$.deep` | `$.mix[*]`; `$.deep[*][*]` |
| `$.o` | `$.o` |
| `$.legs`, `$.eo`, `$.nul`, `$.em` | none |

  - `NULL` next to another type is left out of `types`. A field `a b`, and all in it, has no search, as cyoda-go cannot search it; its path is `$["a b"]`. A field `__proto__` is a row like any other.
  - `$.n` has the unique keys `by-n` and `by-n-q` with their fields, `$.o.q` has `by-n-q`, the others none.
  - `unlocked` is true for `UNLOCKED` only, not for `LOCKED` and not when `currentState` is missing. `{"currentState":"LOCKED","model":{"$":{}}}` has no fields. `<html>`, `[]` and `{"model":{"x":1}}` throw.
  - `shownFields` without a filter: closed containers hide everything in them, also what is open deeper down. With `' LEGS '`: `$.legs` and all in it, as their paths have it. With `q`: `$.o` and `$.o.q`. `isOpen` counts with a filter too. `[*]` and `.` are plain text.
  - 2,000 fields in 100 objects, all closed: 100 rows; with the path of one field as the filter, that field and its object.
- [ ] **Step 2:** Run `npx vitest run apps/saas-app/src/features/schema/fields.test.ts`. Expected: FAIL, no such module.
- [ ] **Step 3:** Implement. A name that a search takes matches `^[A-Za-z0-9_-]+$`, as in `searchPath`. `uniqueKeysOf` wants a number where a path goes into a list: give 0.
- [ ] **Step 4:** Run again. Expected: PASS. Commit `feat(schema): a model as rows, with what each can be searched by`.

### Task 4: A search that waits for its value

**Files:** Modify `S/api/instances/askedField.ts`, `S/features/entities/{Entities,AdvancedSearchDrawer}.tsx`, their tests in `S/features/entities/__tests__/`. Create `S/api/instances/askedField.test.ts`

**Interfaces:**
- Consumes: `AskedField`.
- Produces:

```ts
// api/instances/askedField.ts
export function writeAskedField(field: AskedField): { ask: AskedField };       // history state for Entities
export function readAskedField(state: unknown): AskedField | undefined;        // undefined for anything malformed
/** The text for the Advanced drawer, without the value, and where the value goes. */
export function draftOf(field: AskedField): { text: string; at: number };
// AdvancedSearchDrawerProps gets
draft?: { text: string; at: number };
```

- [ ] **Step 1: Write the failing tests of `draftOf`.** For `{ path: '$.n', types: ['INTEGER'] }` the text is exactly

```
{
  "type": "group",
  "operator": "AND",
  "conditions": [
    {
      "type": "simple",
      "jsonPath": "$.n",
      "operatorType": "EQUALS",
      "value": 
    }
  ]
}
```

  with a blank after `"value":`, and `at` right after that blank. The slot is bare when all types are among `INTEGER`, `LONG`, `BIG_INTEGER`, `UNBOUND_INTEGER`, `DOUBLE`, `BIG_DECIMAL`, `UNBOUND_DECIMAL`, `BOOLEAN`, so that numbers go as numbers. Otherwise, as for `['INTEGER', 'STRING']`, `['LOCAL_DATE']` or an unknown type, it is `""` with `at` between the quotes. Putting `5` or `x` at `at` gives JSON with that value. `readAskedField(writeAskedField(f))` equals `f`; `null`, `{}`, `{ ask: 'x' }`, `{ ask: { path: 1, types: [] } }` give undefined.
- [ ] **Step 2: Write the failing tests of drawer and page.**
  - The drawer with a draft: it shows the text, the text box has the focus, its cursor is at `at`. Search is off while the text is the draft unchanged, and it says "Fill in the value." as a hint, without "Invalid JSON". Typing `5` makes Search possible, and `onSearch` gets the number 5. Text spoilt later says "Invalid JSON" as today. Without `draft`, all as today.
  - `Entities`, opened with the state `{ ask }`: the drawer is open with the draft, the plain list is behind it and no search was started. The history entry has lost `ask` and is still the same one: mounted anew from the router's present location, as after a reload or Forward, the drawer is closed. Back leads to the page before.
  - Cancel closes it, the focus goes to "Advanced search", and that button then opens the example, not the draft. Search runs the condition as one typed in Advanced, with its chip.
  - A malformed `ask`: the plain list, drawer closed.
- [ ] **Step 3:** Run `npx vitest run apps/saas-app/src/api/instances/askedField.test.ts apps/saas-app/src/features/entities`. Expected: the new tests FAIL.
- [ ] **Step 4:** Implement. `Entities` takes the field from the state once, when it mounts, and replaces the entry without it. Focus and cursor are set in the drawer's `afterOpenChange`.
- [ ] **Step 5:** Run again. Expected: PASS. Commit `feat(entities): Advanced opens for a field, waiting for its value`.

### Task 5: The page, and the ways to it

**Files:**
- Create: `S/features/schema/{Schema,FieldsView,ExportView}.tsx`, `schema.css`, `S/features/schema/Schema.test.tsx`
- Modify: `S/addresses.ts`, `S/routes/index.tsx`, `S/features/index.ts`, `S/components/{ModelTabs,ModelMenu}.tsx`, `S/features/models/Models.tsx`, and the tests of these

**Interfaces:**
- Consumes: everything above; `PageHeading`, `CodeView`, `ChoiceSwitch`, `tabAddress`, `modelName`, `problemOf`.
- Produces: `Tab = 'schema' | 'workflows' | 'entities'` in `addresses.ts`; `Schema({ modelRef }: { modelRef: ModelRef })`; `FieldsView({ modelRef })`; `ExportView({ modelRef, format }: { modelRef: ModelRef; format: ExportFormat })`.

- [ ] **Step 1: Write the failing tests of the ways.**
  - `addresses`: the round trip of `tabAddress(ref, 'schema')` for all names; `placeOf('/models/Order/1/schema/x')` is `{ model, tab: 'schema' }`, with no `entityId`.
  - `routes`: `/models/a%252Fb/1/schema?view=json` shows Schema with the model `a%2Fb`. `/models/Order/1/schema` leaves the list of addresses that lead to `/models`; `/models/Order/1/schema/x` joins it.
  - `ModelTabs`: Schema, Workflows, Entities, in this order; `aria-current` on Schema. `ModelMenu`: from `/models/A/1/schema?view=json`, choosing Order 2 leads to `/models/Order/2/schema`, without the query.
  - `Models`: the links are Schema, Workflows, Entities; "Schema of Order 2" leads to `/models/Order/2/schema`.
- [ ] **Step 2: Write the failing tests of the page**, with `axios.get` mocked and a data router (`allowRouterRequests`, `fakeCodeLayout`).
  - Heading "Schema", title "Order 1 · Schema". A switch named "View" with Fields, Simple Schema, JSON Schema. No parameter, `view=fields` and `view=x` show Fields; `view=simple` and `view=json` the others. Changing it adds a history entry, sets or removes `view`, keeps other parameters, and leaves the focus on the switch.
  - Fields and Simple Schema ask for `SIMPLE_VIEW` only; `JSON_SCHEMA` is asked for when its view shows.
  - **Fields**, a table with the columns Field, Path, Types, Unique keys, Search. A container has a button "Fields of $.legs" with `aria-expanded`. With at most 200 fields all are open at first, with more only the top level shows. "Expand all" and "Collapse all".
  - A key's id shows as a tag; its description is "Unique key by-n-q: $.n, $.o.q".
  - "Search by this" is a link to `/models/Order/1/entities` with `writeAskedField(…)` as its state, and nothing of the field in the address. Its name for a screen reader is "Search by this: $.n". `$.x` has two: "Search by this" and "Search by its elements: $.x[*]". `$.legs` has none.
  - The box "Filter fields", with the placeholder "Filter by name or path": rows that match show opened, with what they are in; they can be closed; the next letter opens them again; an empty box brings back what was open before. No match: "No field has that in its name or path."
  - 2,000 matches: 200 rows are drawn, and "Show 200 more of 1,800" draws the next 200.
  - "This model is not locked. Its fields may still change." shows for `UNLOCKED` only. No fields: "This model has no fields."
  - An answer that is no model: "cyoda-go's answer cannot be read as fields. Simple Schema shows it as it was sent." Simple Schema shows its text.
  - **Simple Schema and JSON Schema**: `indentJson` of the text, in `CodeView` with the label "Simple Schema" or "JSON Schema". Copy puts exactly the text shown on the clipboard; Download saves it as `Order.1.simple.json` or `Order.1.schema.json`.
  - The box "Find in this schema" marks all matches; Enter and Shift+Enter, or "Next match" and "Previous match", go through them; it says "3 matches", "1 of 3" or "No matches".
  - Failures, each in its own view, with cyoda-go's detail below and Try again: "The fields could not be loaded.", "The Simple Schema could not be loaded.", "The JSON Schema could not be loaded." With `JSON_SCHEMA` failing, Fields and Simple Schema work, and the switch always does. Copy, Download and the box are not there without a text.
  - A failed second reading leaves the fields shown, with the filter and what was open. A second reading with a new field shows it, and what was open stays open.
- [ ] **Step 3:** Run `npx vitest run apps/saas-app/src/addresses.test.ts apps/saas-app/src/routes apps/saas-app/src/components/__tests__/AppBar.test.tsx apps/saas-app/src/components/__tests__/ModelMenu.test.tsx apps/saas-app/src/features/models apps/saas-app/src/features/schema`. Expected: the new tests FAIL.
- [ ] **Step 4:** Implement. The route `models/:name/:version/schema` is a sibling of the others, in a `ModelScreen`. In `placeOf` a part after `schema` must not become an `entityId`. The table gets the rows of `shownFields` flat, not as antd tree data: a cell's indent is 18 px a level, up to depth 6, then 8 px. Which rows are open is one default for all and the set of paths that differ from it; a filter has its own, with the default open. The JSON views fill the window (`.app-page-fill`, a height from `--app-page-height`, at least 280 px for the text); Fields scrolls with the page.
- [ ] **Step 5:** `schema.css`: names, paths and types in the code font, breaking anywhere. Below 768 px the columns Path and Unique keys go; the path is then the title of the name, and the keys' tags stand below it.
- [ ] **Step 6:** Run again, then `pnpm type-check`, `pnpm lint`, `pnpm build:saas`; CodeMirror stays in a chunk of its own. Expected: PASS. Commit `feat(web): the Schema view of a model`.

### Task 6: The documents, and in the browser

**Files:**
- Create: `e2e/dashboard/schema.spec.ts`
- Modify: `e2e/fixtures/addresses.ts` (`schemaOf`), `e2e/dashboard/frame.spec.ts`, `docs/feature-matrix.md`, `docs/workflows.md`, `apps/saas-app/README.md`, `docs/superpowers/specs/2026-12-16-entity-viewer-design.md:295`, `docs/superpowers/specs/2026-12-26-model-first-design.md` (status)

- [ ] **Step 1: Documents.** Feature matrix: "three views", the row of the Schema route with `?view=`, the links of the start page, the views in the bar, `GET /model/export/JSON_SCHEMA/{name}/{version}`, and which formats stay refused. `docs/workflows.md`: a model's Workflows are one of its views. README: `api/schema/`, `features/schema/`, and that `CodeView` is used by both pages. Entity viewer's design: `JSON_SCHEMA` is let through too, with a link. The spec's status: built. Commit `docs: the Schema view`.
- [ ] **Step 2: Write `schema.spec.ts`.** A model of the test's own from the sample `{"code":"A1","n":1,"10":1,"9":1,"legs":[{"m":"SEA"}],"x":[1]}`, with an entity of the same data.
  - From the start page by "Schema of …": the heading has the focus; the fields show with their types. JSON Schema in the switch, reload: it still shows, with `"10"` before `"9"`. Back leads to Fields.
  - Download gives a file `<name>.1.schema.json` with the text that cyoda-go's own answer has, blanks aside.
  - By keyboard alone: Tab to "Search by this: $.legs[*].m", Enter, type `SEA`, Tab to Search, Enter: "1 found", and the entity's row. Reload: the drawer stays closed. For `$.n`, typing `1` finds it too.
  - A model that is not locked says so. In another test the answer to `JSON_SCHEMA` is a 500 at first (`page.route`): its view says so, Fields works, and Try again shows it.
- [ ] **Step 3: `frame.spec.ts`:** add the Schema address to the loops for 390 px and for axe, there also with `?view=json`, and `schemaOf(model)?view=json` to the pages that fit the window. The links of the start page in view get Schema. The parts of the bar must still fit at 800 px and at 390 px with three views: if they do not, the id box gives way first, to no less than 110 px.
- [ ] **Step 4: Ask Paul whether Docker may be used now.** Without a yes, stop here and say what has not been checked: steps 5 and 6, and the Go tests of `internal/web`. CI checks all but step 6.
- [ ] **Step 5:** Serve this branch with `DASHBOARD_ACCESS_RECHECK=5s scripts/dashboard.sh up demo`. Run `npx playwright test e2e/dashboard/schema.spec.ts`, then `e2e/dashboard/frame.spec.ts` and `e2e/instances/advanced-search.spec.ts`, once each; after a fix only the test that failed (`-g`). Expected: pass. Commit `test(web): the Schema view in the browser`.
- [ ] **Step 6: Look at it** at 1440×900 and 390 px, in both themes, with the demo's order model: start page, Schema, open and close, filter, both JSON views, find, Copy, Search by this, fill in a value, open an entity, Back. Fix what is off. End with `scripts/dashboard.sh down demo`.
- [ ] **Step 7:** superpowers:finishing-a-development-branch. The pull request is opened when Paul says so.

## Decided here, beyond the spec

- Fields is a table whose rows open and close, not the entity page's tree: each "Search by this" can then be a real link, seen without hovering and reached with Tab.
- Fields has a column with the whole path, to copy into a condition.
- The two JSON views have a box to find text. `CodeView` draws only the lines in view, so the browser's own search would miss the others.
- A field seen only as null offers no search: cyoda-go refuses every value for it. The same goes for a name that cyoda-go cannot search.
- The value to fill in is left empty, with Search off until something is typed. An example value could be searched for by mistake.
- Another model chosen in the picker opens in Fields, whichever view was shown.
