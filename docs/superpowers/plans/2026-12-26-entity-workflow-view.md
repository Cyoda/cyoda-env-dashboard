# Entity Workflow View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An entity's page gets a Workflow view: its workflow as a diagram with the path of the chosen version, next to the state machine audit, which says step by step what ran and why it stopped.

**Architecture:** What the audit says is decided in plain TypeScript, `features/entity/lib/audit.ts`: words, runs, path. Two hooks ask cyoda-go for one version's events and its workflow. A `run/` folder draws them; `EntityPage` only switches between Data and Workflow. The events window and the separate workflow page go.

**Tech Stack:** React 18, antd 5, React Query 5, react-router 7, `@cyoda/workflow-react` 0.8.0, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-26-model-first-design.md`, sections 11, 12, 14 and 15, and from section 10 the switch, its address and what it replaces. This is pull request 1 of 3; the frame, the new addresses, "Back to entities" and the id as heading are pull request 2. Pictures: `docs/superpowers/specs/2026-12-26-model-first/entity-workflow.png`.

**Branch:** `feat/entity-workflow-view`, from `docs/model-first-design` rebased on `main` after pull request #50 is merged.

## Global Constraints

- cyoda-go 0.9.0 and later. No new backend call: everything used here is on the allow-list.
- The dashboard never edits workflows. The diagram is in `inspect` mode.
- Words come from an event's `data`, never from its `details`, except where the spec's table says `details`. An unknown type or a missing field never breaks the list.
- Numbers in event data are shown and copied digit for digit.
- Entity values never go into the address. The new parameter is `show=workflow`; Data has none.
- Exact copy: "State machine audit", "This version", "All versions", "No new version", "cyoda-go does not keep the events of most failed attempts.", "cyoda-go has no events for this version.", "cyoda-go does not give the order of these steps for certain."
- States, workflows and fields may be called `__proto__` or `constructor`: use `Map`, or objects without a prototype.
- No new visual style: antd, the theme, the page's own variables. WCAG 2.1 AA in both themes. At 1440×900 the diagram and the audit are usable without scrolling the page; at 390 px nothing scrolls sideways.
- The repository is public: no private project, network or person in a file, commit or pull request.
- Run the tests of the changed area, not `pnpm test:run`; CI runs everything. Screenshots go to `.playwright-mcp/` only.
- Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- `T` stands for `apps/saas-app/src/features/entity`. Commands run from the repository root.

## Review Focus

1. **Another version is chosen while a step is open or its events still load**: the step closes, and the events of the version before are never shown under the new one. (Tasks 3 and 5)
2. **An entity with thousands of events**: "All versions" opens quickly, as it draws the newest 50 runs and offers older ones. (Task 5)
3. **A state the workflow no longer has**: the mark and the path leave it out and the view says so, instead of showing nothing without a word. (Task 4)
4. **Edit or a restored edit while the address says `show=workflow`**: the page goes to Data, so that an edit is never running unseen. (Task 6)
5. **The severity filter hides all steps of a version**: it says that none has this severity, not that there are no events. (Task 5)

## Files

```
apps/saas-app/src/
  api/instances/HttpInstancesGateway.ts   events with every digit (3)
  components/time.ts                      secondText (5)
  features/graph/WorkflowDiagram.tsx      takes overlays; currentState goes (4)
  features/graph/overlays.ts              counts only; currentState goes (6)
  features/entity/
    lib/audit.ts           new: stepText, stateAfter (1), runsOf, pathOf, laterRuns (2, 7)
    lib/versions.ts        Version.deletedIn (2)
    run/useRunEvents.ts    new: the events of one transaction (3)
    run/useRunWorkflow.ts  new: the workflow to draw, from WorkflowPage (3)
    run/runOverlays.ts     new: path and mark (4)
    run/RunDiagram.tsx     new: the diagram with its notices (4)
    run/AuditPanel.tsx     new: the audit (5)
    run/WorkflowView.tsx   new: both together, scope, severity, chosen step (6)
    run/run.css            new (5, 6)
    useViewState.ts        show (6)
    EntityPage.tsx Header.tsx timeline/Timeline.tsx   (6)
    edit/Transitions.tsx   the question (8)
  routes/index.tsx         the old address leads to the view (6)
Deleted in 6: T/WorkflowEvents.tsx, T/WorkflowPage.tsx, T/EntityWorkflowState.test.tsx and their tests
```

---

### Task 1: What a step says

**Files:** Create `T/lib/audit.ts`, `T/lib/audit.test.ts`

**Interfaces:**
- Consumes: `AuditEvent` from `api/instances`.
- Produces: `stepText(event: AuditEvent, time: (ms: number) => string): { what: string; why?: string }` (`time` writes a scheduled time) and `stateAfter(event: AuditEvent): string | undefined`.

- [ ] **Step 1: Write the failing test.** `ev(eventType, data, more?)` builds an `AuditEvent`. One `it.each` row per line, `[event, what, why]`:

| Event | `data` and other fields | what | why |
| --- | --- | --- | --- |
| `STATE_MACHINE_START` | `{}`, state `APPROVED` | `Started` | `From APPROVED` |
| `STATE_MACHINE_START` | `{}`, no state | `Started` | none |
| `WORKFLOW_FOUND` | workflowName `fulfilment` | `Workflow fulfilment chosen` | none |
| `WORKFLOW_SKIP` | workflowName `returns`, reason `no match` | `Workflow returns passed over` | `no match` |
| `TRANSITION_MAKE` | transition `ship`, newState `SHIPPED`; state `APPROVED` | `ship: APPROVED → SHIPPED` | none |
| `TRANSITION_NOT_MATCH_CRITERION` | transition `auto`, reason `criterion did not match` | `auto did not run` | `criterion did not match` |
| `TRANSITION_NOT_FOUND` | transition `x`; details `it is disabled` | `x could not be made` | `it is disabled` |
| `TRANSITION_ABORTED` | transition `x`, reason `ENTITY_MODIFIED` | `x stopped` | `The entity had changed since it was read.` |
| `TRANSITION_ABORTED` | reason `ENTITY_MODIFIED` | `The save stopped` | `The entity had changed since it was read.` |
| `PAUSE_FOR_PROCESSING` | transition `ship`, processNames `['a','b']` | `Processors to run: a, b` | `ship` |
| `STATE_PROCESS_RESULT` | processorName `a`, success true, executionMode `SYNC` | `Processor a finished` | `SYNC` |
| `STATE_PROCESS_RESULT` | processorName `a`, success false, failReason `boom`, executionMode `SYNC` | `Processor a failed` | `boom · SYNC` |
| `STATE_MACHINE_FINISH` | state `A`, stopReason.description `No automated transition from state "A"` | `Stopped in A` | that description |
| `SCHEDULED_TRANSITION_ARM` | transition `later`, scheduledTime `1798324896540` | `later scheduled` | `For <time(1798324896540)>` |
| `SCHEDULED_TRANSITION_FIRE` | transition `later`, sourceState `A` | `later fired by its schedule` | `From A` |
| `SCHEDULED_TRANSITION_EXPIRE` | transition `later`; details `too late` | `later expired` | `too late` |
| `SCHEDULED_TRANSITION_CANCEL` | transition `later` | `later was cancelled` | none |
| `SCHEDULED_TRANSITION_FAIL` | transition `later`, reason `R`; details `D` | `later failed` | `R` |
| `NEW_KIND` | details `Something new` | `Something new` | none |
| `NEW_KIND` | no details | `NEW_KIND` | none |
| `TRANSITION_MAKE` | `data` missing, `null`, a list, or transition `7`; details `D` | `D` | none |

`scheduledTime` may be an `ExactNumber`: read it with `Number(String(value))`; not finite counts as missing, then `later scheduled` has no why. `stateAfter`: `TRANSITION_MAKE` gives `data.newState`; `STATE_MACHINE_FINISH` gives `data.state`, else `event.state`; every other type gives `event.state`; no state gives `undefined`.

- [ ] **Step 2:** Run `npx vitest run apps/saas-app/src/features/entity/lib/audit.test.ts`. Expected: FAIL, no module `./audit`.
- [ ] **Step 3:** Implement both. When a field that `what` needs is missing or not text, use the last row (`details`, else the type). `dataOf` and `text` of `versions.ts` do this reading: export them from there.
- [ ] **Step 4:** Run it again. Expected: PASS.
- [ ] **Step 5:** Commit `feat(entity): what the state machine audit says about each step`.

### Task 2: Runs and their path

**Files:** Modify `T/lib/audit.ts`, `T/lib/audit.test.ts`, `T/lib/versions.ts`, `T/lib/versions.test.ts`

**Interfaces:**
- Produces:

```ts
export interface Run {
  /** The transaction whose events these are. */
  transactionId: string;
  /** Oldest first: cyoda-go's order, reversed. Empty when it has none. */
  steps: AuditEvent[];
  /** The versions it made, oldest first. None: the entity stayed as it was. */
  versions: Version[];
}
/** `events` newest first, as useEntity has them. Runs oldest first. */
export function runsOf(versions: Version[], events: AuditEvent[]): Run[];
/** The runs without a version after `run` and before the next one with a version. */
export function laterRuns(runs: Run[], run: Run): Run[];
export type RunPath = { kind: 'path'; states: string[] } | { kind: 'none' } | { kind: 'uncertain' };
export function pathOf(steps: AuditEvent[]): RunPath;
```
- `Version.deletedIn?: string`: the transaction of a deletion. `transactionId` stays undefined for it.

- [ ] **Step 1: Write the failing tests.**
  - `buildVersions` gives a deletion `deletedIn: 'd'` and still no `transactionId`; an empty id gives neither.
  - `runsOf`: versions `a`, `b` and events of `a`, `b` give runs `['a','b']`, steps oldest first.
  - Versions keep their own order, also when two have the same time.
  - A version without events is a run with `steps: []`.
  - An event transaction `x` that is no version, timed between `a` and `b`, gives `['a','x','b']` with `versions: []` for `x`; timed as `a` it comes after `a`; after all, last.
  - Events of a deletion's transaction belong to the deletion's run, not to one of their own.
  - `laterRuns(runs, a)` is `[x]`; `laterRuns(runs, b)` is `[]`.
  - `pathOf`: `NEW→VALIDATED` gives `['NEW','VALIDATED']`; `APPROVED→SHIPPED, SHIPPED→IN_TRANSIT` gives three states; a loop `A→A` gives `['A','A']`; no `TRANSITION_MAKE` gives `none`; `A→B, C→D` gives `uncertain`; a `TRANSITION_MAKE` without `state` or `newState` gives `uncertain`.
- [ ] **Step 2:** Run `npx vitest run apps/saas-app/src/features/entity/lib`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement. Compare times with `Date.parse`; a time that cannot be read puts the run last.
- [ ] **Step 4:** Run again. Expected: PASS, with the older tests of `versions` unchanged.
- [ ] **Step 5:** Commit `feat(entity): the runs of the state machine and the path of each`.

### Task 3: Events and workflow of a run

**Files:** Create `T/run/useRunEvents.ts`, `T/run/useRunWorkflow.ts` and a test of each; modify `api/instances/HttpInstancesGateway.ts` (`loadAuditEvents`) and its test, `T/useEntity.ts`

**Interfaces:**
- Produces:

```ts
/** Every state machine event of one transaction, newest first. Nothing is asked without one. */
export function useRunEvents(entityId: string, transactionId: string | undefined): UseQueryResult<AuditEvent[]>;

export type RunWorkflow =
  | { kind: 'loading' }
  | { kind: 'ready'; doc: WorkflowDoc; notice?: 'guessed' | 'guessed without events' }
  | { kind: 'gone'; name: string }
  | { kind: 'none' } | { kind: 'no model' }
  | { kind: 'failed'; what: 'events' | 'workflows' | 'workflow'; name?: string; retry(): void };
export function useRunWorkflow(args: {
  ref?: ModelRef; refKnown: boolean;             // refKnown: the entity is loaded
  runEvents: UseQueryResult<AuditEvent[]>;       // of the shown run
  events: UseQueryResult<AuditEvent[]>;          // of the whole entity
}): RunWorkflow;
```
- `useEntity` also returns `eventsCut: boolean`: true when there are more events than the 10,000 it loads. The events query's data stays `AuditEvent[]`; keep the flag in a second query-cache entry or change the query to `{ items, cut }` with `select`.

- [ ] **Step 1: Write the failing tests.**
  - Gateway: an answer whose `data` holds `12345678901234567890` and `1.0` keeps both, as `JSON.stringify` shows (skip as the present tests of exact numbers do).
  - `useRunEvents` asks with `{ eventType: 'StateMachine', transactionId, limit: 1000, cursor, muteErrors: true }`, page after page until `hasNext` is false, and joins them.
  - Changing the transaction gives `data: undefined` until the new events are there (no `placeholderData`).
  - `useRunWorkflow`: the name comes from `workflowOf(runEvents)`, else `workflowOf(events)`, else `useResolvedWorkflowName` with `notice: 'guessed'`; with failed events and a fallback, `'guessed without events'`; a `WorkflowNotFoundError` gives `gone` with the name; another failure gives `failed` and `retry` asks again; a model without workflows gives `none`; `refKnown` without `ref` gives `no model`.
- [ ] **Step 2:** Run both test files and the gateway's. Expected: FAIL.
- [ ] **Step 3:** Implement. Query key of the events: `['entity', entityId, 'events', transactionId]`; `staleTime: 0`. Add `...exactResponse` to the request of `loadAuditEvents`. Take the logic from `WorkflowPage.tsx:33-60`; that page stays until Task 6.
- [ ] **Step 4:** Run again, with `T/useEntity.test.tsx`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(entity): load the events and the workflow of one version`.

### Task 4: The diagram of a run

**Files:** Create `T/run/runOverlays.ts`, `T/run/RunDiagram.tsx` and tests; modify `features/graph/WorkflowDiagram.tsx` and its test

**Interfaces:**
- Consumes: `RunPath` (2), `RunWorkflow` (3).
- Produces:

```ts
export type Mark = { state: string; why: 'version' | 'step' | 'deleted' };
export function runOverlays(states: readonly string[], path: RunPath, mark?: Mark): Record<string, StateOverlay>;
export function RunDiagram(props: { modelRef?: ModelRef; workflow: RunWorkflow; path: RunPath; mark?: Mark; named: string[] }): JSX.Element;
```
  `named` holds the states and transitions the shown steps name, to compare with the workflow. `WorkflowDiagramProps` gains `overlays?: Readonly<Record<string, StateOverlay>>`, used instead of `counts` and `currentState` when given.

- [ ] **Step 1: Write the failing tests.**
  - Path `['A','B','C']`: labels `start`, `1`, `2`; descriptions `Where this version started`, `Reached by transition 1 of this version`, `… 2 …`.
  - `['A','B','A','B','A','B','A','B']`: `A` is `start, 2, 4…`, `B` is `1, 3, 5…`: three at most, then `…`. The description names all: `Where this version started. Reached by transitions 2, 4 and 6 of this version`.
  - `none` and `uncertain` give no labels.
  - The mark sets `marked` and `markedLabel`: `Where this version left the entity`, `The state at the chosen step`, `The last state of the deleted entity`.
  - A state the workflow does not have gets no overlay. A state called `__proto__` works.
  - `RunDiagram`: each kind of `RunWorkflow` shows its text. The texts of `WorkflowPage.tsx:16-22` stay word for word; `gone` shows `The workflow <name> is no longer in this model. It may have been renamed or replaced.` and a link `Workflows of this model` to `/workflows?entityName=…&modelVersion=…`; `failed` has a button `Try again`.
  - With `named` holding `OLD`, which the workflow lacks: `This is the workflow as it is now. It no longer has: OLD.` Without such a name, no such line.
- [ ] **Step 2:** Run the tests in `T/run` and `features/graph`. Expected: FAIL.
- [ ] **Step 3:** Implement. Draw with `LazyWorkflowDiagram`.
- [ ] **Step 4:** Run again. Expected: PASS.
- [ ] **Step 5:** Commit `feat(entity): the path of a version on its workflow`.

### Task 5: The audit

**Files:** Create `T/run/AuditPanel.tsx`, `T/run/AuditPanel.test.tsx`, `T/run/run.css`; modify `components/time.ts` and its test

**Interfaces:**
- Consumes: `Run`, `laterRuns`, `stepText`, `pathOf`.
- Produces: `secondText(time: string, options?: TimeOptions): string` ("26 Dec 14:29:38"), and

```ts
export type Severity = AuditEvent['severity'];
/** Names one step, also where cyoda-go gave no eventId: transaction id and place in the run. */
export interface StepRef { transactionId: string; index: number }
export function AuditPanel(props: {
  scope: 'version' | 'all'; onScope(scope: 'version' | 'all'): void;
  severity: Severity | 'ALL'; onSeverity(severity: Severity | 'ALL'): void;
  runs: Run[];                       // those of the scope, oldest first
  later: Run[];                      // for scope 'version'
  chosen?: StepRef; onChoose(step: StepRef | undefined): void;
  onOpenVersion(transactionId: string): void;
  onCopy(text: string): void;
  loading: boolean; failed: boolean; onRetry(): void;
  cut: boolean;                      // older events are not loaded
}): JSX.Element;
```

- [ ] **Step 1: Write the failing tests.** The panel is a region named `State machine audit`, with a radio group `Events of` (`This version`, `All versions`) and a select `Severity` (`All severities`, `DEBUG`, `INFO`, `WARN`, `ERROR`).
  - A run's heading has `Version 4`, the time to the second, the person and the first 8 characters of the transaction, with the whole id as `title` and a button `Copy transaction id`. With `all`, `Version 4` is a button that calls `onOpenVersion`; a deletion says `Version 5, deleted` and is no button; a run without versions says `No new version`.
  - Steps are a list of buttons with `aria-expanded`. Clicking one calls `onChoose` with its place, clicking the open one calls it with `undefined`. Open, it shows the data as indented JSON with every digit, `Copy data`, the event type and the actor.
  - `ERROR` shows a tag, `INFO` none. A step whose `secondText` differs from its heading's shows its own time.
  - Severity `ERROR` hides the others and keeps the places of `StepRef`; a run left without steps says `No events of this severity.`; a run without any says `cyoda-go has no events for this version.`
  - `uncertain` shows `cyoda-go does not give the order of these steps for certain.`
  - `later` with one run of two events: a button `2 later events without a new version`; with one, `1 later event without a new version`. It calls `onScope('all')`, and the first of those headings gets the focus.
  - 120 runs with `all`: the newest 50 are drawn, above them a button `Show 50 older`, then `Show 20 older`. A chosen or focused run that is older is drawn.
  - `cut` with `all` says `Older events are not shown.` The sentence about failed attempts is always there. `failed` shows `The events could not be loaded.` with `Try again`; `loading` shows `Loading…`.
- [ ] **Step 2:** Run `npx vitest run apps/saas-app/src/features/entity/run`. Expected: FAIL.
- [ ] **Step 3:** Implement. The data is written with `formatJson`. Transitions that were made are bold, and have a filled dot where others have a ring.
- [ ] **Step 4:** Run again, with the tests of `components/time`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(entity): the state machine audit`.

### Task 6: The view in the page

**Files:** Create `T/run/WorkflowView.tsx` and its test; modify `T/useViewState.ts`, `T/EntityPage.tsx`, `T/EntityPage.css`, `T/Header.tsx`, `T/timeline/Timeline.tsx`, `routes/index.tsx`, `features/index.ts`, `features/graph/overlays.ts` and the tests of each; delete `T/WorkflowEvents*`, `T/WorkflowPage*`, `T/EntityWorkflowState.test.tsx`

**Interfaces:**
- Consumes: everything above.
- Produces: `ViewState.show: 'data' | 'workflow'`, and

```ts
export function WorkflowView(props: {
  entityId: string; modelRef?: ModelRef; refKnown: boolean;
  versions: Version[]; shown?: string; state?: string; deleted: boolean;
  events: UseQueryResult<AuditEvent[]>; cut: boolean;
  onOpenVersion(transactionId: string): void; onCopy(text: string): void;
}): JSX.Element;
```

- [ ] **Step 1: Write the failing tests of `WorkflowView`**, with the diagram stubbed as in `WorkflowPage.test.tsx`.
  - The mark is `state` of the version shown (`deleted` when the entity is); choosing `ship` marks `SHIPPED`; choosing a step without a state leaves the mark; choosing it again brings the version's back. Without `state` the mark is that of the version's `Version.state`.
  - With `all`, the diagram has the mark and no path.
  - Another `shown` closes the open step. While its events load, no step of the version before is there.
  - Severity `ERROR` does not change the path.
  - The events fail: the diagram is there. The workflow fails: the steps are there.
- [ ] **Step 2: Write the failing tests of the page, the address and the route.**
  - `show=workflow` shows the view; `Data` in the radio group `Show` removes the parameter and keeps `v`, `field`, `view`, `with` and `alone`. Each switch is a new history entry.
  - In Workflow: no tree, no side panel, no tray, no toolbar; header, notices and timeline are there; ticks are there again in Data; `/` and Escape do nothing; `[` and `]` change the version.
  - While editing, `Workflow` is off with the page's `FINISH_FIRST` text as its reason. `Edit` in Workflow goes to Data, and so does a restored edit.
  - `Back to the latest` in Workflow puts the focus on the audit's heading.
  - A click on a state in the diagram changes nothing in the audit.
  - The header has no `Workflow` and the timeline no `Workflow events`.
  - `/instances/abc/workflow?v=t1` leads to `/instances/abc?v=t1&show=workflow`, replaces the entry and keeps its state (`from`, `picks`).
  - The two tests of `EntityPage.test.tsx` that leave an edit through the link `Workflow` (near lines 2003 and 2024) leave through `Back to Instances`.
- [ ] **Step 3:** Run `npx vitest run apps/saas-app/src/features/entity apps/saas-app/src/routes apps/saas-app/src/features/graph`. Expected: the new tests FAIL.
- [ ] **Step 4:** Implement. The switch is a `Segmented` below the timeline. The version's events are asked from the transaction of its run in `runsOf(versions, events)`, else from `shown`. Layout: diagram and audit side by side in the page's second grid row, the audit 400 px and scrolling inside; below 1100 px the audit comes under the diagram, which then is 420 px high. Remove `currentState` from `WorkflowDiagram` and `overlaysOf`.
- [ ] **Step 5:** Run again, then `pnpm type-check` and `pnpm lint`. Expected: PASS, no errors, and `git grep -nE "WorkflowEvents|WorkflowPage|currentState=" apps` finds nothing.
- [ ] **Step 6:** Commit `feat(entity): Data and Workflow on the page of an entity`.

### Task 7: One run, several versions

The spec asks for a real example first: this case was only read in `cyoda help`.

**Files:** Modify `T/lib/audit.ts`, `T/run/AuditPanel.tsx`, `T/run/WorkflowView.tsx` and their tests; create `T/lib/splitRun.fixture.json`

**Interfaces:**
- Produces: `runsOf(versions, events, workflows?: WorkflowDoc[])`. `useEntity` returns the `workflows` it has already.

- [ ] **Step 1: Record an example.** Follow the skill `cyoda:compute`. In the scratchpad, start a second cyoda-go of the installed binary, in memory, on free ports, not the demo and not 5173; and a small compute node that answers one processor. Workflow: `A --go (manual), processor p with COMMIT_BEFORE_DISPATCH--> B --next (automated)--> C`. Create an entity, fire `go`, and save the answers of `/changes`, `/audit/entity/{id}?eventType=StateMachine` and each version's `meta` as the fixture, with neutral names and no tokens. Do it with `startNewTxOnDispatch` false and true. Stop both processes.
- [ ] **Step 2: Compare it with section 11.3 of the spec.** As described: go on. Divided differently: write what was seen into 11.3, follow it, and tell Paul in the pull request. No example possible: stop and ask Paul; do not build it from the text alone.
- [ ] **Step 3: Write the failing tests**, from the fixture.
  - The later version, which has no events, is in `versions` of the earlier one's run, and there is no run of its own.
  - A version without events after a run without such a processor stays a run with `steps: []`. So does one where another version with events is between.
  - A `PAUSE_FOR_PROCESSING` alone joins them only if `workflows` give the named processor this mode.
  - The panel says `This run saved the entity more than once: versions 3 and 4.`; with `all` the run is there once, headed `Versions 3 and 4`, each number a button.
  - With version 3 shown, the mark is version 3's own state and the path is the whole run's.
- [ ] **Step 4:** Run the tests of `T/lib` and `T/run`. Expected: FAIL. Implement. Run again. Expected: PASS.
- [ ] **Step 5:** Commit `feat(entity): a run that saved the entity more than once`.

### Task 8: The question before a transition

**Files:** Modify `T/lib/transitions.ts`, `T/edit/Transitions.tsx:141` and their tests, `e2e/entity/editing.spec.ts:238`

**Interfaces:** Produces `goesOn(state: string, workflows: WorkflowDoc[]): boolean` in `lib/transitions.ts`: whether an active workflow has a transition from this state that is not manual, not disabled and has no schedule.

- [ ] **Step 1: Write the failing tests.** `goesOn` is true for an automated transition, with or without a criterion; false for one that is manual, disabled or scheduled, for an inactive workflow, and for a state it does not have. The dialog says `ship leads from APPROVED to SHIPPED. Automated transitions may then take the entity further. The data stays as it is, unless the workflow changes it.`; without automated transitions the second sentence is gone; without a known target it still says `The workflow decides the next state.` Change the two present expectations in `Transitions.test.tsx` (125, 214) and the browser test.
- [ ] **Step 2:** Run `npx vitest run apps/saas-app/src/features/entity/edit/Transitions.test.tsx apps/saas-app/src/features/entity/lib/transitions.test.ts`. Expected: FAIL. Implement. Run again. Expected: PASS.
- [ ] **Step 3:** Commit `fix(entity): say that automated transitions may follow`.

### Task 9: In the browser, and the documents

**Files:** Create `e2e/entity/workflow-view.spec.ts`; modify `e2e/instances/state-machine-audit.spec.ts` (delete, its cases move), `e2e/workflows/diagram.spec.ts:51-53`, `docs/feature-matrix.md`, `docs/superpowers/specs/2026-12-16-entity-viewer-design.md`

- [ ] **Step 1: Write the browser tests.** Workflow `run`: `NEW --validate (automated)--> VALIDATED`; `VALIDATED --auto_approve (automated, criterion never true)--> APPROVED`; `VALIDATED --approve (manual)--> APPROVED`; `APPROVED --ship (manual)--> SHIPPED --notify (automated)--> IN_TRANSIT`; and `IN_TRANSIT --later (schedule 1.5 s, criterion never true)--> LOST`.
  - Version 1 shows `validate: NEW → VALIDATED` and `auto_approve did not run`.
  - After `approve` and `ship`: steps `ship: APPROVED → SHIPPED` and `notify: SHIPPED → IN_TRANSIT`, `IN_TRANSIT` marked and labelled `2`; choosing `ship` marks `SHIPPED`.
  - The refused schedule: `later event` leads to `No new version` in All versions (wait for it with `expect.poll` on the audit).
  - `/instances/<id>/workflow` leads to the view; the state is marked and nothing in the diagram can be edited (the present test, at its new address).
  - By keyboard alone: switch to Workflow, open a step, switch to All versions, choose a version.
  - `axeFindings` is empty in both themes. At 1440×900 the page does not scroll and the audit is wholly in the window; at 390 px `scrollWidth` is no more than `clientWidth`.
- [ ] **Step 2:** Build and serve this branch in the demo with `scripts/dashboard.sh up demo`, then run `npx playwright test --project=entity --project=instances --project=workflows`. Expected: all pass. Port 5173 is taken by another project: leave it alone.
- [ ] **Step 3: Look at it** at 1440×900 and 390 px, in both themes, and compare with the picture of the spec. Fix what is off.
- [ ] **Step 4: Documents.** Feature matrix: the row of the entity page gains the view and `show`; the row of `/instances/:instanceId/workflow` says that it leads there. In the entity viewer's design, sections 5 and 6.5 say that the Workflow button and the events window were replaced, with a link to the new design.
- [ ] **Step 5:** Commit `test(entity): the workflow view in the browser` and `docs: the workflow view of an entity`. Then superpowers:finishing-a-development-branch. The pull request is opened when Paul says so.

## Decided here, beyond the spec

- "All versions" draws the newest 50 runs first, with a button for older ones.
- Edit pressed in the Workflow view goes to Data.
- The diagram stays on the shown version's workflow, also when a step of another version is chosen in "All versions".
