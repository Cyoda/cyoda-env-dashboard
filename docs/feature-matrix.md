# Screens and the calls behind them

The dashboard serves cyoda-go 0.9.0 and later. It has two screens, Workflows and
Instances.

## Routed screens

The routes are in `apps/saas-app/src/routes/index.tsx`; the menu is in
`apps/saas-app/src/components/LeftSideMenu.tsx`. The login page is in
`apps/saas-app/src/pages/`, the other screens are in
`apps/saas-app/src/features/`.

| Route | Page | What it shows |
| --- | --- | --- |
| `/login` | `apps/saas-app/src/pages/Login.tsx` | One button that starts the sign-in at the environment's provider, and the reason when a sign-in was refused |
| `/workflows` | `Workflows` | A model's workflows, with import, activate, deactivate, copy and rename, each checked first ([workflows.md](./workflows.md)) |
| `/workflow/:entityName/:modelVersion/:workflowName` | `WorkflowReadOnly` | One workflow, read-only, as a graph or as JSON, with Export |
| `/workflow/:entityName/:modelVersion/new` | `WorkflowReadOnly` | The address of the former new-workflow page: shows a workflow named `new` if the model has one, and otherwise leads to the model's list of workflows |
| `/instances` | `Instances` | The entities of a model; search by id, and an advanced search by condition |
| `/instances/:instanceId` | `InstanceDetail` | One entity in four tabs, Details, Workflow, Audit and Data Lineage: its data, which can be changed, its transitions, which can be fired, its history, the state machine audit and the data lineage |
| anything else | | Redirects to `/workflows` |

The menu has Workflow, Instances, Logout, the version of the app and the
light or dark theme.

## What the screens call

The browser calls `/api/...` on the dashboard's own origin. The backend passes a
call on to cyoda-go only if it is on its allow-list,
`apps/backend/internal/cyoda/routes.go`:

| Call | Used for |
| --- | --- |
| `GET /model/` | The model picker |
| `GET /model/{name}/{version}/workflow/export` | Listing and opening workflows |
| `GET /model/export/SIMPLE_VIEW/{name}/{version}` | The types of a model, for the entity viewer |
| `POST /model/{name}/{version}/workflow/import` | Every workflow action |
| `POST /entity/stats/{name}/{version}/query` | The check before a workflow action |
| `GET /entity/{name}/{version}` | The list of entities |
| `POST /search/direct/{name}/{version}` | The advanced search |
| `GET /entity/{id}`, `GET /entity/{id}/changes`, `GET /audit/entity/{id}` | One entity, its history and its audit |
| `PUT /entity/JSON/{id}`, `PUT /entity/JSON/{id}/{transition}` | Changing an entity, firing a transition |

Any other call answers 404 without reaching cyoda-go, among them deleting an
entity and exporting a model in any other format. A new screen that needs another call has to add it
to the allow-list.

The web build takes no settings. The page learns the environment's name and the
provider's display name from `GET /auth/session`.

## Adding a screen

1. Add the route to `apps/saas-app/src/routes/index.tsx` and the menu entry to
   `apps/saas-app/src/components/LeftSideMenu.tsx`.
2. Add every cyoda-go call it makes to `apps/backend/internal/cyoda/routes.go`,
   with a test, and mark the calls that change something as writes, so that the
   backend logs them.
3. Add a row to the tables above.
