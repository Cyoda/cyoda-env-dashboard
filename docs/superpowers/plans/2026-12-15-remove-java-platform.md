# Remove the Java platform from main

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task.

**Goal:** `main` supports only cyoda-go 0.9.0 and later, as one app (`apps/saas-app`) and one backend (`apps/backend`). The Java platform lives on the branch `java-platform`, so nothing is kept for it.

**Base:** `feat/dashboard-backend` at 26b4f92 (pull request #39).

## Decisions

These settle every "unsure" mark and every "owner question" below.

1. The old workflow editor (forms, tabular view, condition editor, validator, editor store) and the gateway's save, delete, copy and rename methods are deleted.
2. `docs/cyoda-cloud/` is deleted. The code comments that cite it point to cyoda-go's own API reference (`cyoda help`).
3. `tools/`, `.ai/package-refactor/` and the "Platform" and "Client" sections of the Version modal are deleted.
4. The packages that remain (`statemachine-react`, `ui-lib-react`, `http-api-react`) are folded into `apps/saas-app` after the removal (C9). They are not published, the app already compiles them from source, and one `package.json` means one version of each dependency.
5. Unused generic code (for example `CodeEditor` without `monacoWorkers.ts`) is deleted too.

## Global constraints

- The routed screens behave and look as before. This is a removal and a move, not a redesign.
- Saved browser settings survive: the keys `cyoda-sass-app-storage`, the theme key and the saved graph positions keep their names and formats.
- The backend and its allow-list do not change.
- The repository is public: no private project, network or person is named in any file or commit.
- The full monorepo unit run (`pnpm test:run`) is left to CI. Locally, run the test files of the changed areas.

## 0. How reachability was found

I parsed the code with the TypeScript compiler (apps/saas-app tsconfig) and followed each named import to the file that declares it, so barrel files don't pull in everything. The starting points were:
- `apps/saas-app/src/main.tsx` and `monaco.ts`
- the cyoda-go side of each routed screen: `WorkflowsCloud.tsx`, `cloud-workflow-editor/WorkflowReadOnly.tsx`, `cloud-instances/InstancesCloud.tsx` and `cloud-instances/InstanceDetailCloud.tsx`

The route's `import('@cyoda/statemachine-react')` loads the whole barrel, so I traced from the screens it uses instead. The result is 74 source files. The backend's allow-list (`apps/backend/internal/cyoda/routes.go`) matches exactly the calls these files make. The e2e tests (`e2e/dashboard`, `e2e/cloud-instances`, `e2e/cloud-workflow-editor`) only drive these screens over HTTP and import no package code.

## 1. Inventory

### 1.1 Delete whole

| Path | Files | Why |
|---|---|---|
| `packages/processing-manager-react` | 377 | Nothing depends on it |
| `packages/reporting-react` | 164 | Nothing depends on it |
| `packages/source-configuration-react` | 33 | Nothing depends on it |
| `packages/tasks-react` | 49 | Nothing depends on it |
| `packages/cobi-react` | 269 | After cleanup, nothing imports it (see 1.3) |
| `packages/cyoda-sass-react` | 59 | Only `useAppStore` is used; it moves to the app (see 1.3) |
| `packages/statemachine-react/src/components/GraphicalStateMachine.reactflow.backup/` | 17 | Old copy, excluded from tsconfig |
| `packages/http-api-react/e2e/` and `packages/http-api-react/playwright.config.ts` | 2 | Entity Viewer e2e; its config starts cobi-react's dev server |
| `docs/cyoda-cloud/` | 7 | The old platform's OpenAPI files (owner question 2) |
| `tools/` | 115 | Old manual scripts, screenshots, a mock server for Processing/Tasks, Tableau results. Not in the workspace (owner question 3) |
| `.ai/package-refactor/` | 12 | Notes for refactoring the old packages (owner question 3) |

Keep:
- `docs/superpowers/`: history, and kept code comments cite its specs.
- `.augment/rules/`: general agent rules, nothing platform-specific.

### 1.2 Files to change, and what in them belongs to the old platform

| File | Old-platform content |
|---|---|
| `package.json` (root) | `type-check` script excludes cobi-react and cyoda-sass-react. The dependencies `event-source-polyfill`, `file-saver`, `html-entities`, `js-beautify`, `mark.js`, `prismjs`, `uuid` and the devDeps `@types/file-saver`, `buffer` are used by no remaining code (optional prune, C8) |
| `pnpm-lock.yaml` | Regenerate (`pnpm install`) in every commit that changes a package.json. CI uses `--frozen-lockfile` |
| `apps/backend/Dockerfile` | `COPY packages/<x>/package.json` for the six deleted packages. Comment "Every package of the workspace…" |
| `.dockerignore` | No change (it lists `packages` as a whole) |
| `.github/workflows/ci.yml` | No package names, so no change. All jobs stay |
| `eslint.config.mjs` | Ignores `packages/cobi-react/**` and `packages/cyoda-sass-react/**`. The `files` list names tasks, reporting, source-configuration and processing-manager |
| `vitest.config.ts` | `exclude` lists cobi and cyoda-sass. Aliases for `@cyoda/tasks-react` and `@cyoda/reporting-react`. The `@` alias to ui-lib src and the http-api sub-path aliases are no longer needed after C5/C6 |
| `vitest.setup.ts` (lines 140-208) | Global `vi.mock('@cyoda/ui-lib-react')` with stand-ins for `HelperStorage`, `HelperDictionary` and `HelperFormat`, all of which are being deleted. Drop the block in C5 |
| `playwright.config.ts` | No change. Its three projects are all cyoda-go |
| `PORTS.md` | Rows 3000, 3001, 3008, 3010, 3011, 3014 and 5176, the "Packages (standalone development)" section, and the sentence about the Java platform |
| `README.md` | Line 129, "some serve only the Java platform". Keep lines 14-15, which point to the `java-platform` branch |
| `apps/saas-app/package.json` | `@cyoda/cyoda-sass-react` dependency. Also add `sass` to devDependencies: today it reaches the app only through ui-lib-react's devDependencies |
| `apps/saas-app/tsconfig.json` | `@/*` falls back to statemachine and ui-lib src only for reporting-react (comment, lines 26-38). Paths for `@cyoda/cyoda-sass-react` and `@cyoda/cobi-react` |
| `apps/saas-app/vite.config.ts` | Line 8, `process.env.VITE_FEATURE_FLAG_IS_CYODA_GO = 'true'`, and its comment. Remove it last, in C6. Also cyoda-sass-react in `optimizeDeps.exclude` and `resolve.alias` |
| `apps/saas-app/src/cobi-react.d.ts` | Whole file: stubs for `@cyoda/cobi-react` and `@cyoda/ui`, neither used once the packages are gone |
| `apps/saas-app/src/components/AppLayout.tsx` (+ test, line 6 mock) | `useAppStore` from cyoda-sass-react, changes to `../stores/appStore` |
| `apps/saas-app/src/auth/startup.ts` (+ `__tests__/startup.test.ts`) | `resetTechnicalView()` uses `useGlobalUiSettingsStore` (Technical view = old platform). Replace with `localStorage.removeItem('cyoda_global_ui_settings')`. Keep the token clean-up and the back/forward-cache reload |
| `apps/saas-app/README.md` | Line 67, "Technical view setting" |
| `apps/saas-app/src/components/LeftSideMenu.tsx` (lines 303-340) | The Version modal's "Platform" and "Client" sections always show "-"; they belonged to the old platform's version endpoints. Unsure: owner question 3 |
| `packages/statemachine-react/package.json` | Deps `@cyoda/cobi-react`, `@xyflow/react` (backup copy only), `@tanstack/react-query-devtools`, `buffer` (standalone dev setup only), `immer` (editor store), `js-beautify`, `prismjs`. Scripts `dev`/`build`/`preview` (standalone dev setup). Add `dayjs`, which only tasks-react declares today |
| `packages/statemachine-react/tsconfig.json` | Path `@cyoda/cobi-react`, `exclude` of `*.backup`, `references` to `tsconfig.node.json` |
| `packages/statemachine-react/README.md` | Section "Code for the Java platform" |
| `packages/ui-lib-react/package.json` | Dep `@cyoda/http-api-react`, which nothing remaining uses. Optional prune: `sortablejs`, `@types/sortablejs`, `classnames`, `lodash`, `mark.js`, `moment`, `react-resizable`, `react-router-dom`, `zustand`, `axios`, `@monaco-editor/react` |
| `packages/http-api-react/package.json` | `exports` entries `./api/config`, `./api/reports`, `./hooks`, `./components`, `./pages`, `./stores`, `./stores/globalUiSettingsStore`, `./utils/HelperEntities`, `./types`. Deps `lodash`, `@tanstack/react-query-devtools` |
| `packages/http-api-react/README.md` | Rewrite: it describes reports, `/platform-api` and `/platform-processing` |
| `docs/feature-matrix.md` | Section "How the pages choose the cyoda-go variant" (lines 47-64) and "Not routed" (66-80). The Page column says `Workflows → WorkflowsCloud` |
| `docs/workflows.md`, `docs/connecting-an-environment.md` | Nothing about the old platform, no change |
| `apps/backend/**` | No change. The allow-list and its docs don't mention the old platform. `routes_test.go:47` keeps `GET /platform-api/...` as a path that must be refused, which is still correct |
| Code comments citing `docs/cyoda-cloud/api/*` | `statemachine-react/src/gateways/CloudWorkflowGateway.ts:5` and `gateways/workflowDocTypes.ts:5` (`conditionCatalog.ts` is deleted). Repoint to cyoda-go's API reference |

### 1.3 What the remaining code takes from cobi-react and cyoda-sass-react

**cobi-react.** The remaining code needs none of its exports.
- `FilterBuilderCondition` and the types `FilterCondition` and `ColumnInfo` are imported only by `statemachine-react/src/components/RangeCondition/RangeCondition.tsx`. Its only user is `pages/InstancesLegacy.tsx`, an old-platform screen.
- `FilterBuilderGroup` and `FilterBuilderCondition` are imported by reporting-react, which is being deleted.
- Decision: neither move nor replace; delete them along with their importers.

**cyoda-sass-react.** The remaining code uses only `useAppStore` (`src/stores/appStore.ts`) and its type `AppStore` (`src/types/index.ts`), from `apps/saas-app/src/components/AppLayout.tsx:6`.
- Decision: move it to `apps/saas-app/src/stores/appStore.ts`, next to `themeStore.ts`.
- Keep the state `isToggledMenu` and the action `toggleMenu`. Drop `activeMenuLink`, which nothing reads.
- Keep the persist name `cyoda-sass-app-storage` and `partialize`, so people keep their folded-menu setting. `startup.test.ts` already checks that this key survives.
- Declare the type inline.

## 2. The `isCyodaGo()` switches (and the switches tied to them)

The cyoda-go side stays everywhere.

| Location | Switch | What stays |
|---|---|---|
| `statemachine-react/src/components/cloud-workflows/WorkflowsTable.tsx:49` | `go` | Button label "Open". No Delete button. `wouldOrphanActive` and its tooltip branch go. The `onDelete` and `pendingActiveNames` props go |
| `statemachine-react/src/gateways/CloudWorkflowGateway.ts:42` | `withAttachEntity` guard | Always fill `attachEntity: false` |
| `CloudWorkflowGateway.ts:62` | `exportedWorkflows` | Always `transformResponse` with `parseKeepingNumbers`, plus the `checked` validation |
| `CloudWorkflowGateway.ts:85` | `reimport` | Always `{ importMode, workflows: workflows.map(withAttachEntity), allowCycles: true }` |
| `statemachine-react/src/pages/WorkflowsCloud.tsx:99` (used at 119, 148, 164-167, 221-229) | `go` | Checked-action dialogs (`ActionCheck`) and "Import workflow". "+ Create new workflow", the direct mutations, the Delete dialog and `pendingActiveNames` go |
| `statemachine-react/src/pages/cloud-instances/StateMachineAuditModal.tsx:22` | `go` | Default severity `'ALL'`, label "Severity:", the `ALL` option |
| `statemachine-react/src/pages/cloud-workflow-editor/WorkflowEditorCloud.tsx:30` | `go` | `WorkflowReadOnly`. The editor (`WorkflowEditor`, `PageBody`, `SaveBar`) goes |
| `http-api-react/src/utils/HelperFeatureFlags.ts:70, 78, 87, 96, 105` | Internal (`isCyodaCloud`, `isCyodaGo`, `isReportingAvailable`, `isTasksAvailable`, `isProcessingManagerAvailable`) | The whole class goes |
| Tests: `HelperFeatureFlags.test.ts` (6), `CloudWorkflowGateway.test.ts:11` (mock), `__tests__/edge-cases/error-handling.test.tsx:26` (mock), plus `vi.stubEnv('VITE_FEATURE_FLAG_IS_CYODA_GO','true')` in WorkflowsTable, WorkflowsCloud, StateMachineAuditModal and WorkflowEditorCloud.cyodaGo tests | | Delete the first and the third. In the others, drop the mock or stubEnv and the non-go `describe` blocks |

Related switches that also go:
- `isCyodaCloud()` in `gateways/index.ts:48`: always `CloudWorkflowGateway`.
- `isCloudBusinessActive(entityType)` in `pages/Workflows.tsx:65`, `pages/Instances.tsx:13` and `pages/InstanceDetail.tsx:13`: always the `*Cloud` variant.
- In unreachable files: `isCyodaCloud` in `hooks/useEntity.ts:75` and `InstanceDetailLegacy.tsx:360`, and in ui-lib's `DataLineageCompare`, `EntityAudit`, `EntityDetailModal`, `EntityTransitions`, `TransitionChangesTable` and `PageEntityViewer`. `isUseModelsInfo` in `entities.ts:246`, `statemachineStore.ts:106`, `WorkflowForm.tsx:50` and `InstancesLegacy.tsx:115`.

**Can `HelperFeatureFlags` go?** Yes. Once these files are cleaned up or deleted, nothing reads a `VITE_FEATURE_FLAG_*` variable. It goes in C6, together with line 8 of `apps/saas-app/vite.config.ts`. Removing that line earlier would switch the app back to the old platform's screens. The `entityType` store (`useGlobalUiSettingsStore`) goes as well, since only the switches and `startup.ts` use it.

## 3. Candidates inside http-api-react, ui-lib-react and statemachine-react

### 3.1 What stays (reachable)

**statemachine-react** (`src/`):
- `pages/WorkflowsCloud.tsx`
- `pages/cloud-instances/**` (all 12 files)
- `pages/cloud-workflow-editor/`: `WorkflowReadOnly.tsx`, `views/GraphicalView.tsx`, `views/ConfigView.tsx`, `workflowDocToGraphShape.ts`, `index.ts`
- `components/cloud-workflows/`: `ActionCheck`, `ImportWorkflowDialog`, `ModelPicker`, `NameInputDialog`, `WorkflowsTable`, `actions/{check,runCheck,importFile,findUnguardedCycles}.ts`
- `components/GraphicalStateMachine/**` (without the backup copy)
- `gateways/`: `index`, `CloudWorkflowGateway`, `CloudInstancesGateway`, `WorkflowGateway`, `InstancesGateway`, `entityStats`, `errors`, `exactJson`, `workflowDocTypes`
- `hooks/useStatemachine.ts` (trimmed)
- `shared/positionsStorage.ts`
- `types/index.ts` (trimmed)
- `index.ts` (trimmed)

**ui-lib-react:**
- `components/AppLogo/*`
- `components/ErrorBoundary/*`
- `components/GraphicalStateMachinePanel/*`
- `components/CodeEditor/monacoWorkers.ts`
- `src/index.ts` (new, four exports)

**http-api-react:**
- `config/axios.ts` (default instance only)
- `config/redirect.ts`
- `utils/{storage,errors,serializeParams,index}.ts`
- `dictionaries/errorMessages.json`
- `api/entities.ts`, trimmed to `getEntityModelList`, `EntityModelListItem`, `extractCyodaEntityData`, `extractCyodaEntityMeta`, `CyodaCloudEntityEnvelope` and `CyodaCloudEntityMeta`
- `api/index.ts`, `index.ts`, `vite-env.d.ts`

**Mixed modules to trim:**
- `useStatemachine.ts`: keep `statemachineKeys` (`all`, `workflows`, `workflowsList`, `workflowDoc`, `entityModelList`), `useWorkflowsList`, `useWorkflowDoc` and `useEntityModelList`. The mutation hooks go: on cyoda-go, writes go through `runCheck` → `importWorkflows`.
- statemachine `types/index.ts`: keep `Transition`, `Criteria`, `Condition`, `Process`, `Position`, `PositionsMap`, `NodeConfig`.
- `errors.ts`: keep `WorkflowNotFoundError` and `TooManyEntityIdsError`.
- `WorkflowGateway` interface: keep `listWorkflows` and `loadWorkflow`.
- `axios.ts`: drop `axiosPublic`, `axiosPlatform`, `axiosProcessing`, `axiosGrafana` and `axiosAI`.

### 3.2 statemachine-react candidates

| Candidate | Mark | Reason |
|---|---|---|
| `pages/Workflows.tsx` (`WorkflowsLegacy`), `Instances.tsx`, `InstanceDetail.tsx` | unreachable (switch) | Replace with barrel aliases to the `*Cloud` screens |
| `pages/InstancesLegacy.tsx`, `InstanceDetailLegacy.tsx`, `WorkflowDetail.tsx`, `State.tsx`, `Transition.tsx`, `Criteria.tsx`, `Process.tsx`, `Menu.tsx` + their `.scss` + tests | unreachable | Old-platform screens, not routed |
| `routes/index.tsx`, `App.tsx`, `main.tsx`, `index.html`, `App.css`, `index.css`, `vite.config.ts`, `tsconfig.node.json`, `src/__mocks__/@cyoda/http-api-react.ts` | unreachable | Standalone dev setup on port 3014. It routes the old pages, and the `vite.config.ts` alias swaps http-api-react for an old-platform mock |
| `components/WorkflowForm`, `TransitionsList`, `ProcessesList`, `CriteriaList`, `CriteriaForm`, `ProcessForm`, `ConfigWorkflow`, `StatesListModal`, `StateIndicator/`, `ExportImport/`, `FilterBuilder/`, `RangeCondition/` + `.scss`/`.css` + tests | unreachable | Used only by the old pages |
| `hooks/useEntity.ts`, `useExportImport.ts`, `useQueryInvalidation.ts`, `useTableState.ts` + tests | unreachable | Old pages only |
| `stores/statemachineStore.ts`, `stores/graphicalStatemachineStore.ts` + tests | unreachable | Calls the old platform's endpoints. Only legacy hooks and the legacy gateway use them |
| `utils/helpers.ts` + test | unreachable | `getPersistedType` etc., old pages only |
| `gateways/LegacyPlatformWorkflowGateway.ts` + test | unreachable | Always picks the Cloud gateway once the flag is gone |
| `CloudWorkflowGateway` `saveWorkflow`/`deleteWorkflow`/`copyWorkflow`/`renameWorkflow`; errors `MustHaveActiveWorkflowError`, `RenameIncompleteError`, `NotImplementedInLegacyError`; `components/cloud-workflows/DeleteWorkflowDialog` + test | unreachable (unsure only per owner question 1) | Called only by the mutation hooks in the non-go branches of `WorkflowsCloud`. cyoda-go writes through `importWorkflows` |
| Editor: `WorkflowEditorCloud.tsx`, `TransitionEditDrawer.tsx`, `views/TabularView.tsx`, `nodes/*`, `storeContext.ts`, `useDirtyGuard.ts`, `validateWorkflowDoc.ts`, `workflowEditorStore.ts`, `components/cloud-workflows/QueryConditionEditor.tsx`, `conditionCatalog.ts` + tests (`WorkflowEditorCloud.test`, `TabularView`, `TransitionEditDrawer`, `nodes/__tests__/*`, `workflowEditorStore`, `validateWorkflowDoc` incl. perf, `QueryConditionEditor`) | unsure | Unreachable on cyoda-go: `WorkflowEditorCloud` shows `WorkflowReadOnly`. But it speaks the document API that cyoda-go also serves (owner question 1) |
| `__tests__/edge-cases/error-handling.test.tsx`, `__tests__/integration/workflow-creation*.test.tsx`, `components/StateIndicator.integration.test.tsx` | unreachable | Test the old Workflows/WorkflowDetail pages |
| `gateways/index.test.ts` | rewrite | Its legacy case goes; keep "returns a CloudWorkflowGateway" and the per-call instance |
| `gateways/__test_utils__/mockGateway.ts` | trim | Only `listWorkflows`/`loadWorkflow` remain |
| `src/cobi-react.d.ts` | unreachable | Stub for RangeCondition only |

### 3.3 ui-lib-react candidates (all unreachable unless noted)

Nothing remaining imports any of these:
- **Components:** AlertMessage, AuditEventViewers, BaseLayout, BlotterDetailForm, BooleanSelect, Breadcrumbs, Button, ButtonComponent, CardComponent, CardContainer, CardWrapper, ChatBot*, ChatMessage*, CheckboxComponent, CheckboxField, ColComponent, CollapseComponent, ConfigEditorStreamGrid, Consistency*, DataLineage, DataLineageCompare, DataLineageFilter, DataLineageTransactions, DataTable, DateTimePicker, DividerComponent, DividerLine, DrawerComponent, EmptyState, EntityDetailModal, EntityTypeSwitch, EntityViewer, ErrorDetailView, ErrorHandler, ErrorNotification, ErrorTable, ExportImportResult, ExportVariants, FormComponent, Home, InputField, JsonFileUpload, List, ListComponent, LoadingSpinner, Login, LoginLayout, LogOutButton, Mark, Markdown, ModalComponent, Modelling (incl. Alias), PageTitle, PopoverComponent, ProgressBar, QueryPlanDetailRaw, RadioField, ResizableTitle, RowComponent, Section, SectionDivider, SelectField, SpaceComponent, SpinLoader, StateForm, StateMachineConsistency, StateMachineLegend, StateMachineMapControls, StatusBadge, SwitchField, TableComponent, TabsComponent, TagLabel, TasksNotifications, TextAreaField, TooltipWrapper, Transfer, TransferPanel, TransitionChangesTable, VersionInfo, VersionMismatch.
- **Loose files in `components/`:** `MapperParametersDialog.*`, `ReportEditorTabModel.*`, `components/index.ts`.
- **Folders:** `contexts/`, `hooks/`, `pages/PageEntityViewer/`, `stores/` (entityViewer, modelling), `styles/` (incl. README), `types/`, `utils/`.
- **Other:** `test-utils.tsx`, used only by deleted packages.

Most of these are old-platform screens (Entity Viewer, Modelling, Consistency, Tasks, Data Lineage, audit viewers, entity type switch). The generic ones (Button, List, etc.) have no remaining caller either.

| Candidate | Mark | Reason |
|---|---|---|
| `components/CodeEditor/CodeEditor.tsx`, `monacoTheme.ts`, `CodeEditor.scss`, `index.ts`, `CodeEditor.test.tsx` | unsure | Generic and not old-platform, but unused: the routed `JsonEditor` uses `@monaco-editor/react` directly. Only `monacoWorkers.ts` is used |

### 3.4 http-api-react candidates (all unreachable)

| Candidate | Reason |
|---|---|
| `api/audit.ts`, `api/config.ts` (+test), `api/reports.ts` (+test) | Old-platform endpoints, no caller |
| `api/entities.ts`, everything except the six kept items | `/platform-api/*` calls plus unused Cloud helpers (`getCyodaCloudEntity`, `getEntityAuditEvents`, `updateCyodaCloudEntity*`, `parseModelNameVersion`, `isCyodaCloudEntityFormat`, `getEntityModelExport`). Trim `entities.test.ts` to `extractCyodaEntityData`, `extractCyodaEntityMeta` and `getEntityModelList` |
| `config/axios.ts`: the five secondary instances | No remaining caller. `axios.test.ts:35-50` uses `axiosPlatform`; rewrite "goes to the login page once" with the main instance |
| `hooks/*` (+`useReports.test`), `providers/QueryProvider.tsx`, `components/StreamGrid/*`, `pages/index.ts` | No remaining caller. The app has its own `queryClient.ts` |
| `stores/globalUiSettingsStore.ts` (+test), `stores/index.ts` | Only the switches and `startup.ts` use it (see 1.2) |
| `types/index.ts` (91 exports) | Used only by functions being removed from `entities.ts`. Delete it and its `export *` |
| `utils/HelperEntities.ts`, `HelperFeatureFlags.ts`, `eventBus.ts` (+tests) | Not used by the routed screens |

## 4. Config, docs, CI and Docker

- **Root `package.json`:**
  - `type-check` becomes `pnpm -r --if-present run type-check` (C4, once both exclusions point at deleted packages).
  - `build:saas` stays. It runs `build` in the app and the packages it depends on.
  - After C3a statemachine-react has no `build` script, so pnpm skips it. Check that pnpm still runs the others.
- **`eslint.config.mjs`:**
  - Drop the two ignores (C2, C4).
  - The `files` list keeps `packages/{http-api,ui-lib,statemachine}-react/**` and `apps/saas-app/**` (C1).
- **`vitest.config.ts`:**
  - Drop the exclude entries and the tasks/reporting aliases.
  - After C6, drop the http-api sub-path aliases and the `@` alias.
- **`apps/saas-app`:** `tsconfig.json` paths, `vite.config.ts` alias and exclude entries, and the flag line in C6.
- **`apps/backend/Dockerfile`:**
  - Remove a `COPY …/package.json` line in the same commit as each package removal: C1 (4), C2 (1), C4 (1).
  - Reword the comment.
  - CI's `backend` job runs `docker build`, so a stale COPY line breaks CI.
- **`.dockerignore`, `ci.yml`, `playwright.config.ts`:** no change.
- **Docs:**
  - `feature-matrix.md`: replace the switch section with one line saying the app has no feature flags and always goes through the backend to cyoda-go; delete "Not routed"; simplify the Page column.
  - `PORTS.md`: drop the packages section.
  - `README.md` line 129.
  - `apps/saas-app/README.md` line 67.
  - `packages/statemachine-react/README.md`: drop "Code for the Java platform".
  - `packages/http-api-react/README.md`: rewrite as a short list of what's left.
  - `.devcontainer/README.md:44`: optionally add `packages/ui-lib-react/src` to the vitest line.
  - Delete `docs/cyoda-cloud/` and update the two code comments.

## 5. Commits (each keeps type-check and the build green)

For every commit, `V` means `pnpm vitest run apps/saas-app/src packages/http-api-react/src packages/statemachine-react/src packages/ui-lib-react/src`. `L` means `pnpm lint`. In every commit that changes a `package.json`, run `pnpm install` and commit the lockfile.

**C0 (no commit), baseline.** On HEAD, run `pnpm type-check`, `pnpm build:saas`, `V` and `L`, and record the failures that already exist. Save the CSS and JS from `apps/saas-app/dist/assets`, and screenshots of `/workflows`, a workflow, `/instances` and an instance in dark and light themes, to compare against at C7.

**C1. Delete processing-manager-react, reporting-react, source-configuration-react and tasks-react.**
- Also: 4 Dockerfile lines, eslint `files`, vitest aliases, PORTS rows, feature-matrix rows, add `dayjs` to statemachine-react, lockfile.
- Checks: `pnpm type-check`, `pnpm build:saas`, `V`, `L`, `docker build -f apps/backend/Dockerfile .`

**C2. Move the menu store into the app; delete cyoda-sass-react.**
- New `apps/saas-app/src/stores/appStore.ts` (same persist key); update `AppLayout.tsx` and its test mock.
- Remove the package from saas-app `package.json`, `tsconfig.json` and `vite.config.ts`; root `type-check` filter; eslint ignore; vitest exclude; Dockerfile; PORTS; feature-matrix; lockfile. Add `sass` to saas-app devDependencies.
- Checks: type-check, build:saas, `V`, `L`, docker build.

**C3a. statemachine-react renders only the cyoda-go screens.**
- Delete `pages/Workflows.tsx`, `Instances.tsx`, `InstanceDetail.tsx` and `cloud-workflow-editor/WorkflowEditorCloud.tsx`.
- `src/index.ts` exports only the four screens, aliased to the `*Cloud` and read-only components, so `apps/saas-app/src/routes/index.tsx` doesn't change.
- `cloud-workflow-editor/index.ts` re-exports `WorkflowReadOnly as WorkflowEditorCloud`.
- Remove the `isCyodaGo` branches (section 2); `getWorkflowGateway()` always returns Cloud.
- Delete the standalone dev setup (routes, App, main, index.html, css, `vite.config.ts`, `tsconfig.node.json` + its `references` entry, `__mocks__`) and the `dev`/`build`/`preview` scripts. Remove the PORTS 3014 row.
- Tests:
  - Delete those of the removed switches (`Workflows`, `Instances`, `InstanceDetail`, `error-handling`, `workflow-creation*`, `WorkflowEditorCloud.test`).
  - Merge the non-go and "on cyoda-go" blocks of the WorkflowsTable, WorkflowsCloud, StateMachineAuditModal and CloudWorkflowGateway tests, dropping the old-platform-only tests (Create, Delete, orphan rule, pending names, "Edit" label, DEBUG default) and the stubEnv lines.
  - Point `WorkflowEditorCloud.cyodaGo.test.tsx` at `WorkflowReadOnly`.
  - Rewrite `gateways/index.test.ts`.
- Checks: type-check, build:saas, `V`, `L`. `vite.config.ts` still forces the flag, which is harmless.

**C3b. Delete statemachine-react code that nothing reaches any more** (section 3.2).
- Covers the legacy pages, components, hooks, stores and utils, the backup copy, `LegacyPlatformWorkflowGateway`, the gateway write methods, `DeleteWorkflowDialog` and the unused error classes. If owner question 1 says delete, also the editor modules, `QueryConditionEditor` and `conditionCatalog`.
- Trim `useStatemachine.ts`, `types/index.ts`, `errors.ts`, `WorkflowGateway.ts`, `mockGateway.ts`, `useStatemachine.test.tsx` and `errors.test.ts`.
- Remove the `@cyoda/cobi-react` dependency, `src/cobi-react.d.ts`, the tsconfig path and `exclude`. Remove the unused deps (`@xyflow/react`, `immer`, `buffer`, devtools, `js-beautify`, `prismjs`). Lockfile.
- Can be squashed into C3a.
- Checks: type-check, build:saas, `V`, `L`.

**C4. Delete cobi-react.**
- Also: `apps/saas-app/src/cobi-react.d.ts`, the saas-app tsconfig path, root `type-check` becomes unfiltered, eslint ignore, vitest exclude, Dockerfile, PORTS, `packages/http-api-react/e2e` + `playwright.config.ts`, lockfile.
- Checks: type-check, build:saas, `V`, `L`, docker build.

**C5. Trim ui-lib-react to four exports.**
- New `src/index.ts`; delete everything in 3.3 (and CodeEditor except `monacoWorkers.ts`, unless the owner wants it).
- Remove the `@cyoda/http-api-react` dependency; drop the `vi.mock('@cyoda/ui-lib-react')` block in `vitest.setup.ts`. Lockfile.
- Checks: type-check, build:saas (still runs ui-lib's library build), `V`, `L`.

**C6. Trim http-api-react; delete `HelperFeatureFlags` and the `entityType` store.**
- Delete everything in 3.4.
- New `index.ts` and `api/index.ts`; trim `axios.ts`, `entities.ts` and the `exports` map; rewrite part of `axios.test.ts`; trim `entities.test.ts`.
- `startup.ts`: remove the stored setting instead of resetting it; update `startup.test.ts`.
- Remove `vite.config.ts` line 8 and its comment. Drop the http-api sub-path aliases and the `@` alias from `vitest.config.ts`. Deps `lodash` and devtools. Lockfile.
- Checks: type-check, build:saas, `V`, `L`, and `git grep -n "isCyodaGo\|isCyodaCloud\|VITE_FEATURE_FLAG\|platform-api"` should match only `apps/backend/internal/cyoda/routes_test.go`.

**C7. Docs and leftovers.**
- `feature-matrix.md`, `PORTS.md`, `README.md`, the app and package READMEs, delete `docs/cyoda-cloud/` and update the two comments, delete `tools/` and `.ai/package-refactor/` (per owner question 3).
- Checks: type-check, build:saas, `V`, `L`.
- Compare the built CSS and the screenshots with C0.

**C8 (optional). Prune unused root dependencies** (1.2). Lockfile; type-check, build:saas, `V`.

**C9. Fold the remaining packages into the app** (after C8, as the last change to the code).
- Move with `git mv`, so that git records renames. Everything lands under `apps/saas-app/src/`:
  - `api/`: axios instance, login redirect, storage, errors, `serializeParams`, the entity helpers, `errorMessages.json`
  - `components/`: `AppLogo`, `ErrorBoundary`, next to `AppLayout` and `LeftSideMenu`
  - `features/workflows/`: the list, the read-only view, the checked actions, import, and the workflow gateway
  - `features/instances/`: the list, the detail page with its tabs, and the instances gateway
  - `features/graph/`: `GraphicalStateMachine`, its panel, and `positionsStorage`
  - `monaco.ts` keeps the worker setup from `monacoWorkers.ts`
- Tests move with the file they test.
- Two commits: first the pure moves with their import changes, then the renames that drop the "Cloud" suffix (`WorkflowsCloud` becomes `Workflows`, and so on).
- Delete `packages/`. Remove the workspace entry, the `@cyoda/*` aliases in `tsconfig.json`, `vite.config.ts` and `vitest.config.ts`, the `COPY packages/...` lines in the Dockerfile, `packages` in `.dockerignore`, and the package entries in `eslint.config.mjs`.
- Every dependency the app imports is declared in `apps/saas-app/package.json`.
- The screens stay lazy: the build still puts monaco and the screens in chunks of their own.
- `build:saas` builds only the app. Documentation that names `packages/` is updated.
- Checks: type-check, build:saas, the app's Vitest files, lint, docker build, and the browser suite with both providers.

**At the end:**
- `docker build -f apps/backend/Dockerfile .`
- `DASHBOARD_ACCESS_RECHECK=5s scripts/dashboard.sh up demo --provider zitadel`, then `pnpm exec playwright test` (projects dashboard, cloud-instances, cloud-workflow-editor; `--project dashboard` at minimum), then `scripts/dashboard.sh down demo`.
- Repeat with `--provider keycloak`, as CI does.

## 6. Risks

**Risks:**
- **Lost site-wide styles.** Today the lazy route loads the whole statemachine-react barrel, and the app loads the ui-lib-react and cyoda-sass-react barrels. Their stylesheets come along, and about 24 of them contain site-wide rules (`.ant-*`, `body`), for example `ui-lib-react/src/styles/button-fix.scss`, `EntityDetailModal.scss` and `statemachine-react/src/pages/Instances.scss`. Deleting them can change how the routed screens look. Compare the built CSS and screenshots from C0 against C7, and move any rule the screens need into `apps/saas-app/src/main.scss`.
- **Lockfile and Dockerfile.** CI installs with `--frozen-lockfile`, and the image build copies each package's `package.json`. Both must change in the same commit as each package removal.
- **Undeclared dependencies.** With the hoisted `node_modules` layout, `dayjs` (declared only by tasks-react) and `sass` (declared only by ui-lib, cyoda-sass and others) reach the app indirectly. Declare them explicitly before deleting their only declarers.
- **The forced flag.** Never remove `VITE_FEATURE_FLAG_IS_CYODA_GO` before the switches are gone.
- **Saved browser settings.** Keep the `cyoda-sass-app-storage` key when moving `useAppStore`, so people keep their folded-menu setting.
- **`build:saas` and the statemachine build.** It runs each dependency's `build`, so statemachine's standalone build must go in the same commit as its dev setup.
- **Mixed test blocks.** Some kept tests mix old-platform and shared assertions. Delete only the old-platform assertions; for example, the StateMachineAuditModal tests assume the DEBUG default.
