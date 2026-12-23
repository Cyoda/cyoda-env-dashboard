# Entity Viewer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the entity page with a viewer that shows an entity's data, structure, types, versions and changes, lets a person correct it safely, and finds entities with the same values.

**Architecture:** Everything that decides whether the viewer tells the truth (paths, model, comparison, versions, types, conditions) is plain TypeScript in `features/entity/lib`, without React. React Query holds what cyoda-go answered; the address holds what is shown. One tree component draws reading, comparing and editing from the same row list.

**Tech Stack:** React 18, antd 5, React Query 5, react-router 7, `@tanstack/react-virtual`, CodeMirror 6, Vitest, Playwright, Go (backend allow-list).

**Spec:** `docs/superpowers/specs/2026-12-16-entity-viewer-design.md`, with the mockup next to it. Read both. The mockup settles layout and wording where neither the spec nor this plan does; its code is throwaway.

The plan has four parts. Each is one branch and one pull request that works by itself, merged before the next begins:

| Part | Branch | Tasks |
| --- | --- | --- |
| 1 Stop damage on the present page | `fix/entity-save-safety` | 1–2 |
| 2 The viewer for reading | `feat/entity-viewer` | 3–14 |
| 3 Editing and transitions | `feat/entity-viewer-editing` | 15–22 |
| 4 Finding entities | `feat/find-entities` | 23–26 |

## Global Constraints

- cyoda-go 0.9.0 and later. The viewer must not need cyoda-go issue #763 (a detailed transitions answer).
- The dashboard never edits workflows or models. Correcting entity data is allowed.
- Numbers are shown, copied, compared, searched and saved digit for digit, and sent as JSON numbers, never as text.
- Entity values never go into the address. They stay within the browser tab.
- No statement the viewer cannot back: "not compared yet" is never shown as "unchanged"; "was" is never used for another version's value.
- Every new cyoda-go call goes on `apps/backend/internal/cyoda/routes.go` in the part that first uses it, with a test. No other call is opened.
- Features do not import each other, except `features/graph`, which Workflows and Instances share already.
- No new visual style: antd, the theme, and the `--refine-*` variables of `main.scss`. WCAG 2.2 AA in light and dark.
- The repository is public: no private project, network or person is named in a file, commit, issue or pull request.
- Run the test files of the changed area, not `pnpm test:run`; CI runs everything. Browser screenshots go to `.playwright-mcp/` only.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Commands below run from the repository root. `T` stands for `apps/saas-app/src/features/entity`.

## Review Focus

1. **Save pressed twice, or Enter held down**: exactly one request goes out. A second save would be refused as "somebody else saved" and name the person themselves. (Task 19)
2. **A link without the model, with an unknown version or a field that is gone**: the viewer takes the model from the entity's own `meta.modelKey`, shows the latest version and says what it could not find. (Task 10)
3. **Several writes in one transaction, or versions in the same microsecond**: one version per transaction id, in cyoda-go's order, never sorted by time. (Task 7)
4. **Text that looks like something else** (`""`, `" "`, `"null"`, `"5"` in a field that may be INTEGER or STRING): shown in quotes, distinct from `null`, not set and the number, and saved as text. (Tasks 4 and 15)
5. **Fields called `__proto__`, `constructor` or `toString`**: shown, compared and saved like any other field. (Tasks 4 and 6)

## Files

```
apps/saas-app/src/
  api/exactJson.ts             moved from api/workflows (Task 1)
  api/instances/               moved from features/instances/gateway (Task 3); search jobs (Task 24)
  api/models.ts                SIMPLE_VIEW, validate (Tasks 3, 18)
  api/entityStats.ts           moved from features/workflows/actions (Task 23)
  components/CodeView.tsx      CodeMirror, read-only or editing (Tasks 10, 17)
  features/entity/
    EntityPage.tsx  Header.tsx  Notice.tsx  Toolbar.tsx
    useEntity.ts               the queries of one entity
    useViewState.ts            what the address holds
    lib/    json  path  model  compare  versions  rows  search  typeCheck  draft  rebase  misfits  transitions  conditions
    tree/   Tree.tsx  Row.tsx  ValueCell.tsx  ValueEditor.tsx  tree.css
    side/   SidePanel.tsx  FieldHistory.tsx
    timeline/  Timeline.tsx  VersionLine.tsx  VersionList.tsx
    edit/   useDraft.ts  Review.tsx  Transitions.tsx  useSave.ts
    tray/   SearchTray.tsx
```

Each `lib/x.ts` has `lib/x.test.ts` next to it; so have the components.

---

# Part 1: Stop damage on the present page

### Task 1: Exact numbers on the entity page

**Files:**
- Move: `api/workflows/exactJson.ts` and its test → `api/exactJson.ts`, `api/exactJson.test.ts`; update the imports in `HttpWorkflowGateway.ts`, `actions/importFile.ts`, `WorkflowReadOnly.test.tsx` and the comments that name it
- Modify: `features/instances/gateway/HttpInstancesGateway.ts` (`load`), `features/instances/JsonEditor.tsx`, `tabs/DetailsTab.tsx`, `tabs/WorkflowTab.tsx`
- Test: `api/exactJson.test.ts`, `gateway/HttpInstancesGateway.test.ts`, `tabs/__tests__/DetailsTab.test.tsx`

**Interfaces:**
- Produces, in `api/exactJson.ts`: `ExactNumber` and `parseKeepingNumbers(text): unknown` as they are; `parseExact(text: string): unknown`, which throws `SyntaxError` on what is not JSON; `keepsNumbers(): boolean`, whether this browser can; `exactResponse`, the axios config fragment `{ transformResponse }` that `HttpWorkflowGateway` has inline today

- [ ] **Step 1: First commit**: on the new branch, commit the pending `.gitignore` line, the spec, the mockup and this plan as `docs: design and plan of the entity viewer`.
- [ ] **Step 2: Write the failing tests**

```ts
// exactJson.test.ts
it('parseExact refuses what is not JSON', () => expect(() => parseExact('{"a":')).toThrow(SyntaxError));
it('parseExact keeps digits', () => {
  const text = '{"big":12345678901234567890,"price":532.50}';
  expect(JSON.stringify(parseExact(text))).toBe(text);
});
// HttpInstancesGateway.test.ts: axios.get answers through the transformResponse it is given, as in HttpWorkflowGateway.test.ts
it('load keeps every digit', async () => {
  expect(JSON.stringify((await gw.load(id)).data)).toBe('{"big":12345678901234567890,"price":532.50}');
});
// DetailsTab.test.tsx
it('sends a long number unchanged after another field was edited', /* edit "name" in the editor, fire loopback */
  () => expect(JSON.stringify(fireLoopback.mock.calls[0][1])).toBe('{"big":12345678901234567890,"name":"b"}'));
it('offers no editing or transition when the browser cannot keep numbers', /* mock keepsNumbers → false */
  () => expect(screen.queryByRole('button', { name: 'loopback' })).toBeNull());
```

- [ ] **Step 3: Run** `pnpm vitest run apps/saas-app/src/api/exactJson.test.ts apps/saas-app/src/features/instances`. Expected: FAIL, `parseExact` is not exported.
- [ ] **Step 4: Implement.** `load` uses `exactResponse`; `JsonEditor` parses with `parseExact`. Without `keepsNumbers()`, `DetailsTab` and `WorkflowTab` show the editor read-only, leave `TransitionList` out and show: "This browser cannot keep long numbers exact, so entities can be viewed here but not changed. A current version of Chrome, Edge, Firefox or Safari can."
- [ ] **Step 5: Run** the same command and `pnpm vitest run apps/saas-app/src/features/workflows apps/saas-app/src/api`. Expected: PASS.
- [ ] **Step 6: Commit** `fix: keep every digit of a number when an entity is saved`

### Task 2: A save does not overwrite somebody else's

**Files:**
- Modify: `gateway/InstancesGateway.ts`, `gateway/HttpInstancesGateway.ts`, `TransitionList.tsx`, `tabs/DetailsTab.tsx`, `tabs/WorkflowTab.tsx`, `e2e/fixtures/testModel.ts`
- Create: `apps/saas-app/src/api/cyodaProblem.ts` and its test
- Test: the test files of those, and `e2e/instances/conflict.spec.ts`

**Interfaces:**
- Produces: `fireTransition(entityId, transition, body, ifMatch: string)` and `fireLoopback(entityId, body, ifMatch: string)`, both `Promise<void>` and muted (`muteErrors`), so that the caller shows the failure
- Produces: `problemOf(error: unknown): { status?: number; code?: string; detail?: string }` (code is `properties.errorCode`) and `isStale(error: unknown): boolean`

- [ ] **Step 1: Write the failing tests**

```ts
it.each([
  [412, 'ENTITY_MODIFIED', true], [409, 'CONFLICT', true],
  [409, 'UNIQUE_VIOLATION', false], [409, 'COMMIT_IN_JOINED_TRANSACTION', false], [400, 'VALIDATION_FAILED', false],
])('%i %s is stale: %s', (status, code, stale) => expect(isStale(axiosError(status, code))).toBe(stale));
it('sends the loaded version as If-Match', async () => {
  await gw.fireTransition(id, 'Ship', { n: 1 }, 'tx-1');
  expect(axios.put).toHaveBeenCalledWith(`/entity/JSON/${id}/Ship`, { n: 1 },
    expect.objectContaining({ headers: { 'If-Match': 'tx-1' }, muteErrors: true }));
});
// TransitionList.test.tsx
it('says that nothing was overwritten when somebody else saved', /* fireLoopback rejects with 412 */);
it('sends nothing without the version it loaded', /* meta without transactionId: buttons disabled */);
```

- [ ] **Step 2: Run** `pnpm vitest run apps/saas-app/src/features/instances apps/saas-app/src/api/cyodaProblem.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `TransitionList` gets a prop `ifMatch?: string`, from `meta.transactionId`. On `isStale` it opens an error dialog: "Somebody else saved this entity after you opened it. Your save was refused, so nothing of theirs is overwritten. Copy your changes, then reload the page to see the new version." Every other failure shows `problemOf(e).detail`.
- [ ] **Step 4: Write the browser test** `conflict.spec.ts`: open the order, change it with `cyoda.updateEntity` to `quantity: 7`, press `loopback` and confirm; expect the text "Somebody else saved this entity" and, read through the `cyoda` fixture, `quantity` still 7. Add `readEntity(id): Promise<string>` (the answer's text) to `Cyoda` in `e2e/fixtures/testModel.ts`. In the same file, an entity with `quantity: 12345678901234567890` on a model of the test's own keeps its digits after `loopback`. The fixture `Cyoda` needs for this: `createEntity` takes the data as text too, as `importWorkflow` does; `importModel(model, sample?)` takes a sample; `lockModel(model)`, which storing entities needs. The fixture `model` has to delete the model's entities and unlock it (`PUT model/{name}/{version}/unlock`) before it deletes it.
- [ ] **Step 5: Run** the unit tests again, then `DASHBOARD_ACCESS_RECHECK=5s scripts/dashboard.sh up demo` and `pnpm exec playwright test --project=instances`. Expected: PASS.
- [ ] **Step 6: Commit** `fix: refuse to overwrite an entity that somebody else saved`, then open the pull request of Part 1.

---

# Part 2: The viewer for reading

### Task 3: Calls for the model, and shared entity calls

**Files:**
- Modify: `apps/backend/internal/cyoda/routes.go`, `routes_test.go`
- Move: `features/instances/gateway/*` → `api/instances/*`; update imports and `vi.mock` paths
- Create: `apps/saas-app/src/api/models.ts`, `models.test.ts`

**Interfaces:**
- Produces: `GET /model/export/SIMPLE_VIEW/{name}/{version}` allowed, `Write: false`
- Produces: `loadSimpleView(ref: ModelRef): Promise<unknown>` in `api/models.ts`, muted

- [ ] **Step 1: Write the failing Go tests**: move `GET /model/export/SIMPLE_VIEW/Order/1` from `TestRefused` to `TestAllowed` with `params{"name": "Order", "version": "1"}`; add to `TestRefused`: `GET /model/export/JSON_SCHEMA/Order/1`, `GET /model/export/simple_view/Order/1`, `POST /model/export/SIMPLE_VIEW/Order/1`. Adjust the comment there.
- [ ] **Step 2: Run** `cd apps/backend && go test ./internal/cyoda`. Expected: FAIL, "is refused".
- [ ] **Step 3: Add the route, move the gateway, add `loadSimpleView`** with a test that a name with a space is encoded.
- [ ] **Step 4: Run** the Go tests, `pnpm type-check` and `pnpm vitest run apps/saas-app/src/api apps/saas-app/src/features/instances`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: let the dashboard read a model's types`

### Task 4: JSON values and paths

**Files:** Create `T/lib/json.ts`, `T/lib/path.ts` and tests.

**Interfaces (used by every later task):**

```ts
export type Json = null | boolean | string | number | ExactNumber | Json[] | { [field: string]: Json };
export type Kind = 'null' | 'boolean' | 'string' | 'number' | 'list' | 'object';
export function kindOf(value: Json): Kind;
export function sameValue(a: Json, b: Json): boolean;      // numbers by their text; fields in any order
export function showValue(value: Json): string;            // one value as JSON text
export function formatJson(value: Json): string;           // two spaces, fields sorted

export type Path = readonly (string | number)[];
export function formatPath(path: Path): string;            // $.legs[0].mode
export function parsePath(text: string): Path | undefined;
export function getAt(value: Json, path: Path): Json | undefined;
export function isInside(path: Path, parent: Path): boolean; // also true for parent itself
export function searchPath(path: Path, list: 'any' | 'position'): string | undefined; // undefined: cyoda-go cannot search it
```

- [ ] **Step 1: Write the failing tests**

```ts
expect(sameValue(parse('1.0'), parse('1'))).toBe(false);
expect(sameValue(parse('{"a":1,"b":2}'), parse('{"b":2,"a":1}'))).toBe(true);
expect(['""', '" "', '"null"', '"5"', 'null', '5'].map((t) => showValue(parse(t)))).toEqual(['""', '" "', '"null"', '"5"', 'null', '5']);
expect(kindOf(parse('12345678901234567890'))).toBe('number');
expect(formatPath(['legs', 0, 'mode'])).toBe('$.legs[0].mode');
expect(formatPath([])).toBe('$');
expect(formatPath(['a b', 'x'])).toBe('$["a b"].x');
for (const p of [[], ['legs', 0, 'mode'], ['a b', 'x'], ['a-b', '1x']]) expect(parsePath(formatPath(p))).toEqual(p);
expect(getAt(parse('{"__proto__":{"constructor":1}}'), ['__proto__', 'constructor'])).toBe(1);
expect(getAt({}, ['toString'])).toBeUndefined();
expect(searchPath(['legs', 0, 'mode'], 'any')).toBe('$.legs[*].mode');
expect(searchPath(['legs', 0, 'mode'], 'position')).toBe('$.legs[0].mode');
expect(searchPath(['a b'], 'any')).toBeUndefined(); // cyoda-go: A-Z a-z 0-9 _ - only
```

- [ ] **Step 2: Run** `pnpm vitest run apps/saas-app/src/features/entity/lib`. Expected: FAIL, no such module.
- [ ] **Step 3: Implement.** Own fields only (`Object.hasOwn`); new objects are built with `Object.defineProperty` or `Object.fromEntries`, since `o['__proto__'] = x` loses the field.
- [ ] **Step 4: Run** again. Expected: PASS. **Commit** `feat(entity): values and paths`

### Task 5: The model's types

**Files:** Create `T/lib/model.ts` and test.

**Interfaces:**

```ts
export interface ModelNode {
  types: string[];                  // simple types, e.g. ['INTEGER', 'STRING']; ['NULL'] = only ever null
  fields?: Map<string, ModelNode>;  // present: it may be an object
  element?: ModelNode;              // present: it may be a list
}
export interface Model { root: ModelNode; uniqueKeys: { id: string; fields: string[] }[] }
export function parseSimpleView(answer: unknown): Model;   // throws on a form it does not know
export function nodeAt(model: Model, path: Path): ModelNode | undefined;
export function typesLabel(node: ModelNode): string;       // 'INTEGER | STRING', 'ARRAY of OBJECT'
export function choices(node: ModelNode): string[];        // simple types, then 'OBJECT', 'ARRAY'
export function uniqueKeysOf(model: Model, path: Path): string[]; // ids of the keys the field is part of
```

- [ ] **Step 1: Write the failing test** with this answer, in the form cyoda-go 0.9.1 gives:

```ts
const answer = { currentState: 'LOCKED', model: {
  $: { '#.legs': 'OBJECT', '#.mix': 'OBJECT', '#.o': 'OBJECT', '.deep[*][*]': 'INTEGER', '.em[*]': 'NULL', '.mix[*]': 'INTEGER',
       '.n': 'INTEGER', '.o': 'INTEGER', '.p': '[INTEGER, STRING]', '.tags[*]': 'STRING' },
  '$.legs[*]': { '#': 'ARRAY_ELEMENT', '.m': 'STRING' },
  '$.mix[*]': { '#': 'ARRAY_ELEMENT', '.a': 'INTEGER' },
  '$.o': { '.q': 'INTEGER' },
}, uniqueKeys: [{ id: 'by-n', fields: ['$.n'] }] };
const label = (...p: Path) => typesLabel(nodeAt(model, p)!);
expect(label('p')).toBe('INTEGER | STRING');
expect(label('o')).toBe('INTEGER | OBJECT');
expect(label('legs')).toBe('ARRAY of OBJECT');
expect(label('mix')).toBe('ARRAY of INTEGER | OBJECT');
expect(label('deep')).toBe('ARRAY of ARRAY of INTEGER');
expect(label('em')).toBe('ARRAY of NULL');
expect(label('legs', 7, 'm')).toBe('STRING');
expect(nodeAt(model, ['nope'])).toBeUndefined();
expect(uniqueKeysOf(model, ['n'])).toEqual(['by-n']);
expect(() => parseSimpleView({ model: 5 })).toThrow();
```

- [ ] **Step 2: Run, implement, run.** FAIL, then PASS. **Commit** `feat(entity): read the types of a model`

### Task 6: Comparing two versions

**Files:** Create `T/lib/compare.ts` and test.

**Interfaces:**

```ts
export type ChangeKind = 'changed' | 'added' | 'removed';
export interface DiffNode {
  state: 'same' | ChangeKind;         // an object or list with changes inside is 'same' with inside > 0
  inside: number;                     // changes below it
  before?: Json; after?: Json;
  fields?: Map<string, DiffNode>;     // sorted by name
  elements?: { before?: number; after?: number; node: DiffNode }[]; // in the order of after, removed ones where they were
}
export interface Change { kind: ChangeKind; path: Path; beforePath?: Path; before?: Json; after?: Json }
export function compare(before: Json, after: Json): DiffNode;
export function changesOf(diff: DiffNode): Change[];  // path is the one in after; for 'removed' the one in before
```

- [ ] **Step 1: Write the failing tests**

```ts
const changes = (a: string, b: string) => changesOf(compare(parse(a), parse(b))).map((c) => `${c.kind} ${formatPath(c.path)}`);
expect(changes('{"n":1}', '{"n":1.0}')).toEqual(['changed $.n']);
expect(changes('{}', '{"n":null}')).toEqual(['added $.n']);
expect(changes('{"o":{"a":1}}', '{"o":5}')).toEqual(['changed $.o']);
// one element in front is one addition
expect(changes('{"l":[{"a":1},{"a":2}]}', '{"l":[{"a":0},{"a":1},{"a":2}]}')).toEqual(['added $.l[0]']);
// an element that was edited stays the same element, also when another is inserted before it
expect(changes('{"l":[{"a":1,"b":1,"c":1}]}', '{"l":[{"a":9,"b":9,"c":9},{"a":1,"b":1,"c":2}]}')).toEqual(['added $.l[0]', 'changed $.l[1].c']);
expect(changes('{"l":[1,2,3]}', '{"l":[1,3]}')).toEqual(['removed $.l[1]']);
expect(changes('{"l":[1,2]}', '{"l":[1,5]}')).toEqual(['changed $.l[1]']);
expect(changes('{}', '{"__proto__":1}')).toEqual(['added $.__proto__']);
it('compares two unrelated lists of 5,000 objects within 2 s'); // {"id":n,"v":"a…"} against {"id":n+5000,"v":"b…"}
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** lists in this order, since the tests do not settle it: cut off the equal beginning and end; match equal elements of the rest by longest common subsequence over a hash of their canonical text; in each gap between matches pair elements in order when both sides have the same number, otherwise pair each with the most similar one not yet paired, keeping the order, from a share of 0.5 equal leaves; the rest are additions and removals. If the rest has more than 1,000,000 pairs to look at, pair by position instead: less helpful, still true.
- [ ] **Step 4: Run.** Expected: PASS. **Commit** `feat(entity): compare two versions`

### Task 7: Versions, and what changed in each

**Files:** Create `T/lib/versions.ts`, `T/useEntity.ts` and tests.

**Interfaces:**

```ts
export interface Version {
  number: number;                  // 1 is the oldest
  transactionId?: string;          // none for a deletion
  time: string; person?: string;
  kind: 'created' | 'saved' | 'deleted';
  transitions: string[];           // those that fired, in order
  state?: string;                  // undefined: not known (yet)
}
export function buildVersions(changes: EntityChange[], events: AuditEvent[]): Version[]; // oldest first
export function versionLabel(v: Version): string;          // 'Book, Auto' | 'Saved' | 'Created' | 'Deleted'
export function workflowOf(events: AuditEvent[]): string | undefined; // of the newest WORKFLOW_FOUND
export type Mark = 'changed' | 'same' | 'unknown';
export function markOf(versions: Version[], loaded: ReadonlyMap<string, Json>, index: number, path: Path): Mark;
export function historyOf(versions: Version[], loaded: ReadonlyMap<string, Json>, path: Path): { version: Version; value: Json | undefined }[];

// useEntity.ts
export function useEntity(entityId: string, ref: ModelRef | undefined): {
  latest: UseQueryResult<EntityEnvelopeResponse>;   // of a deleted entity: its last version
  deleted?: Version;
  ref?: ModelRef;                                   // the entity's own meta.modelKey; the one given until it is known
  model: UseQueryResult<Model>;
  versions: Version[]; versionsFailed: boolean; auditFailed: boolean; retryVersions(): void;
};
export function useVersion(entityId: string, transactionId: string | undefined): UseQueryResult<EntityEnvelopeResponse>;
export function useVersionData(entityId: string, versions: Version[], wanted: boolean): {
  loaded: ReadonlyMap<string, Json>; failed: ReadonlySet<string>; loading: boolean;
  older: number;                                    // versions not asked for yet
  tooLarge?: number;                                // bytes, when it waits for a yes
  loadOlder(): void; agree(): void; retry(): void;
};
```

- [ ] **Step 1: Write the failing tests** for `buildVersions`, with the changes newest first as cyoda-go sends them:

```ts
// three changes in the same microsecond keep cyoda-go's order
expect(buildVersions(sameTime('c', 'b', 'a'), []).map((v) => v.transactionId)).toEqual(['a', 'b', 'c']);
// two changes of one transaction are one version, at the place of the later one
expect(buildVersions([upd('b'), upd('a'), create('a')], []).map((v) => [v.number, v.transactionId, v.kind])).toEqual([[1, 'a', 'created'], [2, 'b', 'saved']]);
// TRANSITION_MAKE data.transition, STATE_MACHINE_FINISH data.state; events come newest first
expect(book).toMatchObject({ transitions: ['Book', 'Auto'], state: 'DONE' });
// a scheduled firing has no FINISH: SCHEDULED_TRANSITION_FIRE data.transition, outer state
expect(expire).toMatchObject({ transitions: ['Expire'], state: 'EXPIRED' });
expect(buildVersions([del(), upd('b')], []).at(-1)).toMatchObject({ kind: 'deleted', transactionId: undefined });
expect(buildVersions([upd('b')], [])[0].state).toBeUndefined();
```

  and for marks: `unknown` if the version or the one before it is not loaded; the first version is `changed` when it has the field; `historyOf` holds only versions with the mark `changed`, newest first.
- [ ] **Step 2: Write the failing hook tests**: a version is asked for once (`staleTime` and `gcTime` infinite); with 120 versions `useVersionData` loads the newest 50 and one more to compare the oldest of them with, at most 4 at a time, `older` is 69; above 1,000,000 bytes (the latest version's `formatJson` length) nothing loads before `agree()`; a 404 of the entity with a deletion among its changes opens the last version; the audit is read with `eventType: 'StateMachine'`, `limit: 1000`, at most 10 pages; an audit failure leaves `versions` complete without states; `latest` and `changes` are read afresh each time the page opens (`staleTime: 0`, the app's default is 5 minutes), and `latest` once more when `changes` names a newer version than it has.
- [ ] **Step 3: Run, implement, run.** Query keys: `['entity', id, 'latest' | 'changes' | 'events']` and `['entity', id, 'version', transactionId]`. All calls muted. `loadChanges` must keep a missing `transactionId` as `''`, as today.
- [ ] **Step 4: Commit** `feat(entity): versions and field history`

### Task 8: The tree

**Files:** Create `T/lib/rows.ts`, `T/tree/Tree.tsx`, `Row.tsx`, `ValueCell.tsx`, `tree.css` and tests. Add `@tanstack/react-virtual`.

**Interfaces:**

```ts
export interface RowsInput {
  data: Json; model?: Model; root: Path; open: ReadonlySet<string>; // formatPath of each open row
  showUnset: boolean; diff?: DiffNode; only?: ReadonlySet<string>;  // rows to keep, with their parents
}
export interface Row {
  id: string;               // formatPath; a removed element is `$.legs[-2]`, an unset list's element `$.legs[*]`
  path: Path; depth: number; name: string | number; parent?: string;
  shape: 'leaf' | 'object' | 'list'; set: boolean; value?: Json; node?: ModelNode;
  open: boolean; change?: ChangeKind; other?: Json; inside: number;
  position: number; siblings: number;
}
export function visibleRows(input: RowsInput): Row[];
export function preview(value: Json): string;  // at most 60 characters
// Tree.tsx
export interface TreeProps {
  rows: Row[]; typed: boolean; selected?: string; otherVersion?: string; // 'version 5'
  onSelect(id: string): void; onToggle(id: string): void; onCopy(row: Row, what: 'value' | 'path'): void; onOpenAlone(row: Row): void;
  picks?: ReadonlySet<string>; onPick?(row: Row): void;   // Part 4
  editor?: TreeEditor;                                    // Part 3
}
```

- [ ] **Step 1: Write the failing tests for rows**: fields sorted by name, elements in their order; an unset field only with `showUnset`, as `set: false`; `null` is `set: true, value: null`; an empty list with `showUnset` gives `$.legs[*].m` once; a field the model lacks has no `node`; `only` keeps parents; `inside` counts on a closed parent; `{}` gives no rows.
- [ ] **Step 2: Write the failing tests for the tree** (Testing Library):
  - the text is `"5"` for a string, `5` for a number, `null`, "not set", and "not in the model" in the types column
  - keys: ↑ ↓ Home End move, → opens, then goes in, ← closes, then goes to the parent, Enter opens and closes; the tree is one Tab stop (`aria-activedescendant`)
  - `role="tree"`, rows `treeitem` with `aria-level`, `aria-expanded`, `aria-selected`, `aria-posinset`, `aria-setsize`
  - 10,000 rows: fewer than 100 `treeitem` in the document, and End shows the last one
  - a changed row reads "version 5: 240", never "was"
- [ ] **Step 3: Run, implement, run.** Deep data per spec 6.1: the indent is 18 px up to depth 6, then 8 px; the name column is `min(560, 220 + 18 × deepest)` px until dragged (double-click resets); from a scroll offset on, one sticky line names the parents of the first visible row as buttons. Row height is fixed; long values are cut and shown in full in the side panel. Copy and Path are per spec 6.1: a string copies as its text, everything else as JSON.
- [ ] **Step 4: Commit** `feat(entity): the tree`

### Task 9: Search inside the entity

**Files:** Create `T/lib/search.ts` and test.

**Interfaces:**

```ts
export interface Found { here: string[]; outside: number; unset: number } // here: row ids in row order
export function findInEntity(query: string, input: RowsInput): Found;       // open has no influence
export function parentsOf(ids: string[]): Set<string>;                      // rows to open
export function splitMatch(text: string, query: string): { text: string; hit: boolean }[];
```

- [ ] **Step 1: Write the failing tests**: names and values, ignoring case; `12345678901234567890` found by its last digits; `legs[0].mode`, `$.legs[0].mode` and `$.legs[*].mode` find `$.legs[0].mode`, and `$.legs[*].mode` also finds `$.legs[1].mode`; `.5` finds the value `1.5` too; matches in unset fields count in `unset` unless shown; with `root` at `$.legs`, a match in `$.ref` counts in `outside`; a blank query finds nothing.
- [ ] **Step 2: Run, implement, run, commit** `feat(entity): search names, values and paths`

### Task 10: The page

**Files:**
- Create: `T/EntityPage.tsx`, `Header.tsx`, `Notice.tsx`, `Toolbar.tsx`, `useViewState.ts`, `components/CodeView.tsx` and tests
- Modify: `features/index.ts`, `features/instances/InstanceDetail.tsx`, `routes/index.tsx`
- Add: `@codemirror/state`, `view`, `language`, `lang-json`, `search`, `lint`, `commands`

**Interfaces:**

```ts
export interface ViewState {
  version?: string; field?: string; compareWith?: string;   // transaction id, formatPath, transaction id
  view: 'tree' | 'json'; alone?: string;
}                                                            // address: v, field, with, view=json, alone
export function useViewState(): [ViewState, (change: Partial<ViewState>, how?: 'push' | 'replace') => void];
export interface EntityPageProps { entityId: string; modelRef?: ModelRef; embedded: boolean } // embedded: as a tab, no Header of its own
export interface CodeViewProps { text: string; label: string; query?: string; hit?: number; onHits?(count: number): void;
  onChange?(text: string): void; problems?: { line: number; message: string }[] }
```

- [ ] **Step 1: Write the failing tests**
  - the frame (toolbar, "Loading…") is there before the entity is
  - a link without `entityName` shows types: the model comes from `meta.modelKey`
  - `?v=` with an unknown id shows the latest version and "The version in this link was not found. This is the latest one."
  - `?field=$.gone` shows the entity and "The field $.gone does not exist in this version."
  - Back after choosing a version shows the one before; the other query parameters stay
  - no entity value appears in `location.href` after searching, selecting and comparing
  - search: Enter and Shift+Enter step, "Collapse all" afterwards stays closed, `/` focuses, Escape clears, "2 more in unset fields" shows them
  - Copy JSON copies `formatJson` with every digit
  - Open alone shows one object by itself, with the path back to the whole entity; a search then offers "3 more outside this part"
  - Only matches keeps the matching rows and their parents
  - without a model: the tree without types, Show unset fields off with the reason as its description
- [ ] **Step 2: Run, implement, run.** Choosing a version or a field pushes; searching and toggles do not touch the address. `CodeView` needs real layout: in unit tests check its text only, the rest is in Task 14. It comes into the page with `React.lazy`.
- [ ] **Step 3: Put it in place** as the first tab "Data" of `InstanceDetail`, through a prop `dataTab: React.ReactNode`: the route composes both, since features do not import each other. The old tabs can still save until Part 3, so `TransitionList` also invalidates `['entity', entityId]`; test that a transition fired there shows in the viewer as a new version.
- [ ] **Step 4: Commit** `feat(entity): the viewer as the first tab`

### Task 11: The side panel

**Files:** Create `T/side/SidePanel.tsx`, `FieldHistory.tsx` and tests.

**Interfaces:** Consumes `Row`, `Model`, `historyOf`, `useVersionData`. Produces `SidePanelProps { row?: Row; data: Json; model?: Model; entityId: string; versions: Version[]; onSelect(id?: string): void; onOpenVersion(transactionId: string): void }`.

- [ ] **Step 1: Write the failing tests**
  - nothing selected: "14 values set. The model has 3 more fields that are not set here.", the unique keys, the shortcuts (`/`, `[ ]`, `↑ ↓`, `→ ←`, `Esc`; `Space` arrives in Part 4)
  - a field with the type `NULL`: "The model has only seen null here."
  - a field in a list: the first five elements, then "Show all 12"; and "This follows the position, not the element: if one was inserted before it, position 0 was another element."
  - history: value, time, person, transition; a click opens the version; "Load the 69 older versions"; for a large entity "Each version is about 1.4 MB. Load 50 of them?"; a failed version "could not be loaded" with Try again
  - a value of 10,000 characters is shown whole and scrolls in its box
- [ ] **Step 2: Run, implement, run.** Esc goes back to the whole entity. Hide and show keep the focus on the button. **Commit** `feat(entity): the side panel with the history of a field`

### Task 12: The timeline

**Files:** Create `T/timeline/*` and tests.

**Interfaces:** Consumes `Version`, `markOf`. Produces `TimelineProps { versions: Version[]; shown?: string; marks?: ReadonlyMap<string, Mark>; deleted?: Version; failed: boolean; onRetry(): void; onOpen(transactionId: string): void; onOpenEvents(): void }` and `fitsLine(width: number, count: number): boolean` (104 px each).

- [ ] **Step 1: Write the failing tests**
  - `fitsLine(1040, 10)` is true, `fitsLine(1039, 10)` false; Line | List overrides it until the page is left
  - each entry names number, transition, state, time and person; the deletion is there and cannot be opened
  - the three marks have different text for screen readers ("changed this field", "did not change it", "not compared yet") and different shapes; the legend shows only with a field selected
  - the list groups by day and filters by person, transition, state or date ("14 Dec", "2026-12-14")
  - times in the browser's zone, which is named once; UTC in the tooltip; the year only if it is not this year
  - `[` and `]` open the previous and next version, but not while typing in a field
  - arrow keys move inside, one Tab stop; 5,000 versions draw fewer than 100 entries
  - versions failed: "The versions could not be loaded." and Try again, with the data still shown
- [ ] **Step 2: Run, implement, run.** An earlier version shows the notice "This is version 3 of 8, from 14 Dec 09:12." with "Back to the latest". **Commit** `feat(entity): the timeline`

### Task 13: Compare

**Files:** Modify `Toolbar.tsx`, `EntityPage.tsx`, `tree/*`; create `T/CompareWith.tsx` and test.

- [ ] **Step 1: Write the failing tests**
  - Compare takes the version before; on version 1 it takes the next one; with one version only it is off, with the reason
  - the list to choose from leaves out the shown version; `?with=` equal to the shown version switches comparing off
  - the second line: "3 changes", arrows, Only changes; stepping opens closed parents and selects the row
  - "no differences" is said in words; while the other version loads it says "Comparing…", never 0 changes
  - removed elements and fields have rows, "only in version 4", without Copy path
  - in the JSON view Compare is not shown
- [ ] **Step 2: Run, implement, run. Commit** `feat(entity): compare two versions`

### Task 14: Missing pieces, browser tests, and the pull request

**Files:** Modify `EntityPage.tsx`, `Notice.tsx`; create `e2e/entity/viewer.spec.ts`, `e2e/entity/large.spec.ts`; modify `playwright.config.ts` (project `entity`), `docs/feature-matrix.md`. Add `@axe-core/playwright` (dev).

- [ ] **Step 1: Write failing component tests** for each row of spec section 12 that concerns reading. The texts: "There is no entity with this id, or you may not see it." with "Back to Instances"; on a deleted entity "This entity was deleted on 14 Dec 10:31 by ada. You see its last version."
- [ ] **Step 2: Run, implement, run.**
- [ ] **Step 3: Write the browser tests** against the demo, on models of their own:
  - every reading point of spec section 2, one test each
  - the whole of it once by keyboard alone
  - a deleted entity opens at its last version
  - axe with `wcag2a`, `wcag2aa`, `wcag22aa` finds nothing, in light and dark, in tree, JSON, compare and list
  - at 1100 px the data is at least 480 px wide with the list timeline and the side panel open; at 390 px nothing scrolls sideways
  - `large.spec.ts`: an entity with 10,000 leaves, all open. Typing, selecting and opening reach the next painted frame in under 100 ms, the median of 10. If CI turns out too noisy for it, raise the limit there only, and say so in the pull request
- [ ] **Step 4: Run** `pnpm exec playwright test --project=entity --project=instances`, `pnpm lint`, `pnpm type-check`. Expected: PASS.
- [ ] **Step 5: Look at it** next to the mockup at 1440, 1100 and 390 px in both themes; fix what differs without a reason in the spec.
- [ ] **Step 6: Update** `docs/feature-matrix.md` (the tab, the new call; its sentence that exporting a model answers 404 is now true only for other formats). **Commit**, open the pull request.

---

# Part 3: Editing and transitions

### Task 15: Checking a value, and the draft

**Files:** Create `T/lib/typeCheck.ts`, `T/lib/draft.ts` and tests.

**Interfaces:**

```ts
export type Checked = { value: Json } | { problem: string };
export function checkInput(text: string, type: string): Checked;  // text as typed; strings without quotes
export function typeOf(value: Json, node: ModelNode): string | undefined; // which of its choices it has now
export function setAt(data: Json, path: Path, value: Json): Json;         // copies, never changes data
export function removeAt(data: Json, path: Path): Json;
export function emptyOf(type: string): Json;                              // OBJECT {}, ARRAY []
```

- [ ] **Step 1: Write the failing tests.** The rules are cyoda-go's (`docs/numeric-classification.md` there):

| Type | Fits | Does not fit |
| --- | --- | --- |
| `INTEGER` | `5`, `5.0`, `-2147483648` | `5.5`, `2147483648`, empty, `5a` |
| `LONG` | `9223372036854775807` | one more |
| `BIG_INTEGER` | 2¹²⁷−1 | 2¹²⁷ |
| `UNBOUND_INTEGER` | 50 digits | `1.5` |
| `DOUBLE` | `1.5`, `1000`, `123456789012345` | `9007199254740993` (16 digits), `1e-400` |
| `BIG_DECIMAL` | up to 2¹²⁷/10¹⁸ in size | beyond |
| `UNBOUND_DECIMAL` | any number | `abc` |
| `BOOLEAN` | `true`, `false` | `yes` |
| `LOCAL_DATE` | `2024-02-29` | `2023-02-29`, `2024-02` |
| `LOCAL_DATE_TIME` | `2024-01-02T10:00:00` | with `Z` |
| `ZONED_DATE_TIME` | `2024-01-02T10:00:00Z`, `+01:00` | without a zone |
| `LOCAL_TIME`, `YEAR`, `YEAR_MONTH` | `10:15:00`, `2024`, `2024-01` | `25:00`, `24`, `2024-13` |
| `STRING` | everything, `""`, `5`, `null` as text | |

  A type not in this table takes the text as it is; validate has the last word (Task 19). Further: `checkInput('532.50', 'DOUBLE')` keeps `532.50`; `checkInput('5', 'STRING')` gives `"5"`; `setAt` on `__proto__` keeps the field; `setAt` of a field whose parent is unset creates the parent objects; `data` is unchanged afterwards.
- [ ] **Step 2: Run, implement with `BigInt` on the digits, never with `Number`; run. Commit** `feat(entity): check values against their types`

### Task 16: Editing in the tree

**Files:** Create `T/edit/useDraft.ts`, `T/tree/ValueEditor.tsx` and tests; modify `tree/*`, `Header.tsx`, `SidePanel.tsx`, `EntityPage.tsx`.

**Interfaces:**

```ts
export interface TreeEditor {
  inputOf(row: Row): { text: string; type: string; problem?: string };
  setText(row: Row, text: string): void; setType(row: Row, type: string): void;
  setNull(row: Row): void; remove(row: Row): void; undo(row: Row): void;
}
export function useDraft(loaded: Json | undefined, model: Model | undefined): {
  editing: boolean; start(): void; discard(): void;
  data: Json; changes: Change[]; problems: ReadonlyMap<string, string>; // by row id
  tree: TreeEditor; replace(data: Json): void;                          // from the JSON editor, or a rebase
};
```

- [ ] **Step 1: Write the failing tests**
  - Edit is off on an earlier version, a deleted entity, without a model and without `keepsNumbers()`, each with its reason
  - a field with one type has an input; with several a choice, and OBJECT or ARRAY starts empty
  - "abc" in an INTEGER field: the reason in the row, `aria-invalid`, not in `data`, Review blocked and leading to it
  - emptying a number is a problem, neither `null` nor removed; emptying a string gives `""`
  - Set to null is there for simple values only; list elements have no Remove field; unset fields can be set
  - a changed row shows the old value and Undo; undoing all leaves no changes; Undo of an invalid value works
  - Tab goes to the next input, also to one not drawn yet; the focus survives every edit
  - every row action is in the side panel too, as Open alone is (spec 6.1)
  - Cancel with changes asks "Discard 2 changes?"; without, it does not ask
- [ ] **Step 2: Run, implement, run. Commit** `feat(entity): edit values in the tree`

### Task 17: Editing as JSON

**Files:** Modify `components/CodeView.tsx`, `EntityPage.tsx`; create `apps/saas-app/src/api/readJson.ts` and test.

**Interfaces:** Produces `readJson(text: string): { value: Json } | { line: number; message: string }`, built on the `lang-json` parser for positions and `parseExact` for the value.

- [ ] **Step 1: Write the failing tests**: a missing comma gives its line; `{"a":1,\n"a":2}` gives line 2 and "a is there twice in this object", and so does a name written once as `a` and once as `a`; a list or `5` at the top gives "An entity is a JSON object."; digits are kept; with invalid text Tree stays off, the text stays and the reason is shown; an element added here appears in the tree as added.
- [ ] **Step 2: Run, implement, run. Commit** `feat(entity): edit as JSON`

### Task 18: Saving, without a screen

**Files:**
- Modify: `routes.go`, `routes_test.go`, `api/models.ts`, `api/instances/*`
- Create: `T/lib/misfits.ts`, `lib/rebase.ts`, `lib/transitions.ts`, `T/edit/useSave.ts` and tests

**Interfaces:**

```ts
// POST /model/validate/{name}/{version} and GET /entity/{id}/transitions, both Write: false
export function validateData(ref: ModelRef, data: unknown): Promise<{ fits: boolean; message: string }>;
gateway.loadTransitionNames(entityId: string): Promise<string[]>;

export interface Misfits { placed: { path: Path; message: string }[]; rest?: string }
export function parseMisfits(message: string): Misfits;

export interface Offer { name: string; to?: string }      // to: undefined if the workflows disagree
export function offersOf(names: string[], state: string, workflows: WorkflowDoc[]): Offer[];

export interface Rebased { data: Json; overlapping: Change[]; unplaced: Change[] }
export function rebase(mine: Change[], loaded: Json, theirs: Json): Rebased;

export type SaveResult =
  | { kind: 'saved'; transactionId: string }
  | { kind: 'stale'; by?: Version; partly: boolean }
  | { kind: 'refused'; detail: string; path?: Path; code?: string }
  | { kind: 'unknown'; detail?: string }
  | { kind: 'not sent'; reason: 'newer version' | 'transition gone' };
export function useSave(entityId: string, ref: ModelRef): (how: {
  data: Json; loaded: string; transition?: string; changesModel: boolean }) => Promise<SaveResult>;
```

- [ ] **Step 1: Write the failing tests**

```go
// TestAllowed: {"POST", "/model/validate/Order/1", …, false}, {"GET", "/entity/" + anID + "/transitions", …, false}
// TestRefused: "GET /model/validate/Order/1", "POST /entity/" + anID + "/transitions"; platform-api stays refused
```

```ts
expect(parseMisfits('Validation failed: zz: unexpected field not present in model; legs[0].m: value of type INTEGER is not compatible with [STRING]')).toEqual({
  placed: [{ path: ['zz'], message: 'unexpected field not present in model' },
           { path: ['legs', 0, 'm'], message: 'value of type INTEGER is not compatible with [STRING]' }] });
expect(parseMisfits('something new')).toEqual({ placed: [], rest: 'something new' });

// In state NEW: a has Book → BOOKED (manual), Auto → DONE (automatic), Odd → X (manual); b has Book → BOOKED (manual),
// Odd → Y (manual). A name is left out only if it is automatic in every active workflow that has it in this state.
expect(offersOf(['Book', 'Auto', 'Odd'], 'NEW', [a, b])).toEqual([{ name: 'Book', to: 'BOOKED' }, { name: 'Odd' }]);
```

  - `rebase`: my `$.a` and their `$.b` give both, nothing overlapping; both `$.a` with different values: theirs stays in `data`, mine is in `overlapping`; the same change on both sides is no conflict; their change of the number or order of a list puts my changes inside that list into `unplaced`
  - `useSave`: 200 is `saved`; 412 and 409 `CONFLICT` are `stale`, with the newest version's person; `partly` if one of the newer versions has this person, since a processor may have committed part of it; 409 `UNIQUE_VIOLATION` and 400 are `refused`; no answer, 502, 503 and 504 are `unknown`, and nothing is sent again
  - with `changesModel`, first `GET /entity/{id}` and the transitions: a newer version or a missing transition gives `not sent`, and no `PUT` goes out. Without it, neither call is made
  - with `changesModel`, the model is loaded again after every outcome
- [ ] **Step 2: Run, implement, run** (`go test ./internal/cyoda` and the `lib` tests). `partly` compares the person of the version with the session's `displayName`; if that cannot be told, treat it as true and let the text say "may". **Commit** `feat(entity): save safely`

### Task 19: The review

**Files:** Create `T/edit/Review.tsx` and test; modify `EntityPage.tsx`.

**Interfaces:** Consumes Tasks 15–18. Produces `ReviewProps { loaded: Json; data: Json; version: Version; modelRef: ModelRef; model: Model; onSaved(transactionId: string): void; onBack(): void; onRebased(data: Json, transactionId: string): void }`.

- [ ] **Step 1: Write the failing tests**
  - every change with both values in full, built with `compare(loaded, data)`; what is sent is the same `data` object
  - "The data fits the model." or the warning: "This data does not fit the model of Shipment.1. Either cyoda-go refuses the save, or it changes the model for every Shipment.1, if the model allows that. The model change stays even if the save itself fails."; Save off until "Save anyway, and let it change the model" is ticked
  - a misfit stands at its change; one that no change explains stands under "Did not fit before you edited"; the rest as cyoda-go wrote it
  - validate not reachable: Save off, "The model could not be asked whether the data fits." and Try again
  - a changed unique key: "Part of the unique key by-reference. The save fails if another entity has this value."
  - Keep the state BOOKED, with "Automatic transitions may still run after the save."; then each offer, "Depart, to IN_TRANSIT", or "Odd" alone when its target is not known
  - two clicks on Save, or Enter twice, send one request
  - `refused`: the reason, at its change if it names a path; back to editing with everything kept; `TRANSITION_NOT_FOUND` adds "Your changes may have moved the entity to another workflow."
  - `stale`: "ada saved version 9 at 10:31, after you opened this one. Your changes are kept."; with `partly` also "Part of your save may be in it."; "Review against version 9" shows the rebased changes, the overlapping ones with both values and a choice of theirs (the default) or mine, the unplaced ones as a list to redo
  - `unknown`: "It is not known whether this was saved." and Check, which loads the versions and says which it was: a newer version by this person, or no newer version "so far"
  - after saving a new model: "The model changed: $.zz, INTEGER, is new." or "The model is unchanged."
- [ ] **Step 2: Run, implement, run.** After `saved` the page shows the new version, compared with the one before. The results are announced (`role="status"`, errors `role="alert"`). **Commit** `feat(entity): review before saving`

### Task 20: Transitions and workflow events

**Files:** Create `T/edit/Transitions.tsx` and test; move `StateMachineAuditModal.tsx` with its test to `T/WorkflowEvents.tsx`; move `tabs/WorkflowTab.tsx` with its test to `T/WorkflowPage.tsx`; modify `routes/index.tsx`, `Header.tsx`.

- [ ] **Step 1: Write the failing tests**
  - Transitions lists `offersOf`; none: "No manual transition leads out of BOOKED."; names failed: Try again
  - the question: "Fire Cancel? The state goes from BOOKED to CANCELLED. The data stays as it is, unless the workflow changes it." with "Fire Cancel" and "Keep as BOOKED"; without a target "The workflow decides the next state."
  - it sends the loaded data with `If-Match` through `useSave`; every result of Task 19 is shown here too; off while editing
  - the events dialog: this version or the whole entity, and "cyoda-go does not keep the events of most failed attempts."
  - `/instances/:instanceId/workflow` shows the graph with the present state, of the workflow `workflowOf` names, else the one `useResolvedWorkflowName` finds for the entity's own model; it has no transition buttons, as the viewer has them
- [ ] **Step 2: Run, implement, run. Commit** `feat(entity): transitions and workflow events`

### Task 21: Nothing typed is lost

**Files:** Modify `App.tsx`, `api/redirect.ts`, `auth/session.ts`, `T/edit/useDraft.ts`; tests next to them.

**Interfaces:** Produces `beforeLoginRedirect(listener: () => void): () => void` in `api/redirect.ts`, called by `redirectToLogin` before it leaves.

- [ ] **Step 1: Write the failing tests**
  - leaving by link, Back, reload or closing the tab asks when there are changes, and only then
  - when the session ends while editing, the draft goes to `sessionStorage` under `entity-draft`, with the entity id, the loaded transaction id and the person's id, and the leave question is not asked
  - back on the same entity as the same person, the draft is there, with "Your changes from before signing in are back."; invalid input is kept too; if there is a newer version meanwhile, saving takes the `stale` way
  - another person gets no draft, and it is deleted; Save, Cancel and Logout delete it
- [ ] **Step 2: Run, implement, run.** `useBlocker` needs a data router: `App.tsx` gets `createBrowserRouter([{ path: '*', element: <AppRoutes /> }])` instead of `BrowserRouter`; the routes stay as they are. **Commit** `feat(entity): keep changes when leaving or signing in again`

### Task 22: The viewer becomes the page

**Files:**
- Delete: `InstanceDetail.tsx`, `tabs/`, `JsonEditor.tsx`, `EntityAtTransactionModal.tsx`, `TransitionList.tsx`, `monaco.ts`, their tests, the `.monaco-editor` rules in `App.scss`; the dependencies `monaco-editor`, `@monaco-editor/react`
- Move: `useResolvedWorkflowName.ts` → `features/entity/`
- Modify: `routes/index.tsx`, `features/index.ts`, `features/instances/Instances.tsx`, `T/EntityPage.tsx`, `T/useEntity.ts`, `docs/feature-matrix.md`, `e2e/dashboard/dashboard.spec.ts:83`

**The address carries only the entity.** The id names the entity, and the entity names its model (`meta.modelKey`); a second model in the address can only disagree with it. So `/instances/:instanceId` takes no `entityName`, `modelVersion` or `workflowName`: the Instances list stops writing them, the viewer ignores them in old addresses (they stay, so a bookmark still opens), and `useEntity(entityId)` loses its `ref` parameter. "Back to Instances", the workflow lookup and the title use the entity's own model. The address keeps what the viewer shows: `v`, `field`, `with`, `view`, `alone`.
- Create: `e2e/entity/editing.spec.ts`; rewrite what is in `e2e/instances/` for the old tabs

- [ ] **Step 1: Write the browser tests**, each checked in cyoda-go through the `cyoda` fixture:
  - edit, review, save; the new version is shown compared with the one before
  - `12345678901234567890` in an untouched field survives
  - a save after `cyoda.updateEntity` is refused, overwrites nothing, and goes through after reviewing against the new version
  - a misfit at each `changeLevel` (none, `ARRAY_LENGTH`, `ARRAY_ELEMENTS`, `TYPE`, `STRUCTURAL`), as checked on 0.9.1: a text in an INTEGER field is refused below `TYPE` and widens the model from there; a new field is refused below `STRUCTURAL`. `Cyoda.setChangeLevel(model, level)` is new in the fixture
  - a transition with two workflows that share a name offers the right ones
  - edit and save by keyboard alone; axe in the editing tree, the review and the dialogs
  - at 1100 px with the list timeline and the side panel open, the editing tree keeps 480 px and its Types column
  - Open from the Instances list gives `/instances/<id>` with no model in the address; an old address with a wrong `entityName` and `modelVersion` shows the entity's own model's types, and "Back to Instances" leads to the list of the entity's own model
- [ ] **Step 2: Make the change, then run** `pnpm exec playwright test`, `pnpm lint`, `pnpm type-check`, and `git grep -il monaco -- apps e2e`. Expected: PASS, and the last prints nothing.
- [ ] **Step 3: Check** that the workflow screen needs nothing: its JSON view (`ConfigView.tsx`) does not use Monaco. Compare `pnpm build:saas` before and after; put both sizes in the pull request.
- [ ] **Step 4: Look at it** next to the mockup as in Task 14. **Commit** `feat(entity): the viewer replaces the entity page`, open the pull request.

---

# Part 4: Finding entities

### Task 23: Conditions and the tray

**Files:** Move `features/workflows/actions/entityStats.ts` and its test → `api/entityStats.ts`; create `T/lib/conditions.ts`, `T/tray/SearchTray.tsx` and tests; modify `tree/*`, `EntityPage.tsx`, the shortcuts in `SidePanel.tsx`.

**Interfaces:**

```ts
export interface Pick { path: Path; value: Json; fromVersion: number; list: 'any' | 'position' }
export function canPick(row: Row): boolean;                           // a set, simple value with a searchPath
export function conditionOf(picks: Pick[], state?: string): QueryCondition;
export function pickText(pick: Pick): string;                         // '$.legs[*].mode = "SEA"'
export function looseLists(picks: Pick[]): string[];                  // lists with two 'any' conditions
export interface FindRequest { modelRef: ModelRef; conditions: { text: string; condition: QueryCondition }[]; columns: string[] }
// api/entityStats.ts
export function countMatching(ref: ModelRef, condition: QueryCondition): Promise<number>;  // the sum of countByState
```

- [ ] **Step 1: Write the failing tests**

```ts
expect(JSON.stringify(conditionOf([{ path: ['big'], value: parse('12345678901234567890') as Json, fromVersion: 1, list: 'any' }]))).toBe(
  '{"type":"group","operator":"AND","conditions":[{"type":"simple","jsonPath":"$.big","operatorType":"EQUALS","value":12345678901234567890}]}');
expect(conditionOf([{ path: ['ref'], value: null, fromVersion: 1, list: 'any' }]).conditions[0]).toEqual({ type: 'simple', jsonPath: '$.ref', operatorType: 'IS_NULL' });
expect(pickText({ path: ['ref'], value: null, fromVersion: 1, list: 'any' })).toBe('$.ref is null or not set');
expect(conditionOf([{ path: ['ref'], value: 'x', fromVersion: 1, list: 'any' }], 'BOOKED').conditions[1]).toEqual({ type: 'lifecycle', field: 'state', operatorType: 'EQUALS', value: 'BOOKED' });
```

  The tray: ticks by mouse and Space; a pick stays when another version is opened, with "from version 3"; in any element | at this position; the sentence for `looseLists`: "These may be met by different elements of legs."; the count, "Counting…", and after a failure or 10 s "The number is not known." with Show them still on; a count that is overtaken by a newer one is dropped; removing the last pick closes the tray and puts the focus on the tree.
- [ ] **Step 2: Run, implement, run.** Show them goes to `/instances` with the model in the address and the `FindRequest` in `location.state`. Its `modelRef` is the entity's own model. Put `FindRequest` in `api/instances`, since both features use it. **Commit** `feat(entity): find entities with the same values`

### Task 24: Searches in the background

**Files:** Modify `routes.go`, `routes_test.go`; create `apps/saas-app/src/api/instances/searchJob.ts` and test.

**Interfaces:**

```ts
// {"POST", "/search/async/{name}/{version}"}, {"GET", "/search/async/{id}"}, {"GET", "/search/async/{id}/status"}, {"PUT", "/search/async/{id}/cancel"}, all Write: false
export interface FoundEntity extends EntitySummary { data: Json }
export function startSearch(ref: ModelRef, condition: unknown): Promise<string>;
export function searchStatus(jobId: string): Promise<{ state: 'running' | 'done' | 'failed' | 'cancelled' | 'expired'; count: number; millis: number }>;
export function searchPage(jobId: string, page: number, size: number, ref: ModelRef): Promise<{ items: FoundEntity[]; total: number }>;
export function cancelSearch(jobId: string): Promise<void>;
export function useSearchJob(ref?: ModelRef, condition?: unknown): {
  state: 'idle' | 'running' | 'done' | 'failed' | 'expired'; detail?: string; seconds: number; total?: number;
  page(n: number): UseQueryResult<{ items: FoundEntity[]; total: number }>; again(): void };
```

- [ ] **Step 1: Write the failing tests**: the Go rows, and refused `GET /search/async/Order/1`, `POST /search/async/{id}/cancel`, `DELETE /search/async/{id}`; `startSearch` keeps digits in the condition; the answer's form is `{content: [{data, meta}], page: {totalElements}}`; 404 `SEARCH_JOB_NOT_FOUND` is `expired`; the status is asked after 0.3 s, then at growing intervals up to 3 s; leaving the page, or a new search, cancels one that runs, and does not cancel one that is done; a status call that fails once is tried again.
- [ ] **Step 2: Run, implement, run. Commit** `feat: searches that run in the background`

### Task 25: Results in Instances

**Files:** Modify `features/instances/Instances.tsx`, `api/instances/HttpInstancesGateway.ts` and tests.

- [ ] **Step 1: Write the failing tests**
  - a `FindRequest` shows a chip for each condition and a column for each picked field, with exact numbers, lists joined, "not set" where missing
  - removing a chip searches again; removing the last shows the plain list; reload and Back keep them; none of it is in the address
  - the advanced search runs as a job too, and finds more than 1,000 matches page by page: "1,204 found", pages of 20
  - running: "Searching… 4 s" and Cancel; expired: "This result has expired." and Search again; failed: cyoda-go's reason and Search again
  - the plain list and the search by id work as before; choosing another model drops the conditions
  - the list and the search read numbers exactly, with `exactResponse`; today they parse them lossily
- [ ] **Step 2: Run, implement, run.** The search by id keeps `search/direct`, at most 100 ids. **Commit** `feat(instances): results page by page, with the searched fields as columns`

### Task 26: Browser tests and the last pull request

**Files:** Create `e2e/entity/find.spec.ts`; modify `e2e/instances/advanced-search.spec.ts`, `docs/feature-matrix.md`.

- [ ] **Step 1: Write the browser tests**: tick a value and a list field, read the number, Show them, open a result; `12345678901234567890` finds only its own entity; an advanced search with 1,100 matches shows the last page; the tray by keyboard alone; axe on tray and results; at 1100 px with the tray open, the tree keeps its Types column.
- [ ] **Step 2: Run** `pnpm exec playwright test`, `pnpm lint`, `pnpm type-check` and the Go tests. Expected: PASS.
- [ ] **Step 3: Go through spec sections 2 to 15** once more against the running dashboard; anything missing is fixed here or filed as an issue, not listed in the pull request.
- [ ] **Step 4: Update** `docs/feature-matrix.md` and set the spec's status to "Built". **Commit**, open the pull request.
