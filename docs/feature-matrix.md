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
| `/workflow/:entityName/:modelVersion/:workflowName` | `WorkflowReadOnly` | One workflow, read-only, as a diagram or as JSON, with Export. The diagram is the Cyoda workflow editor with the workflow locked: states can be moved and laid out again, and the browser keeps their places. Each state shows how many entities of the model are in it, whichever workflow they are in; a chosen state leads to its entities in Instances |
| `/workflow/:entityName/:modelVersion/new` | `WorkflowReadOnly` | The address of the former new-workflow page: shows a workflow named `new` if the model has one, and otherwise leads to the model's list of workflows |
| `/instances` | `Instances` | The entities of a model; search by id, and searches by condition: typed in Advanced, or sent from the entity viewer's search tray. A search by condition runs in the background and shows its time; its conditions are chips that can be removed, its searched fields are columns, and its result comes page by page with no limit on the matches. Leaving the page cancels it; an expired result says so and can be run again. Conditions stay in the browser tab, never in the address. A click on a row opens its entity; the id is a link. The columns sort as cyoda-go sorts: Entity Id, State, Created, Updated and searched fields outside a list; the plain list, sorted, is a search of every entity. Created and Updated are in the browser's time zone, with UTC in the tooltip |
| `/instances/:instanceId` | `EntityPage` | One entity, the entity viewer ([design](./superpowers/specs/2026-12-16-entity-viewer-design.md)). The id names the entity and the entity names its model, so the address carries no model; other parameters of an older address are left alone. The data as a tree with the model's types, or as JSON; search, copy, unset fields, the timeline of the versions, earlier versions, the past values of a field, and Compare. The switch **Data / Workflow** (`?show=workflow`) shows the workflow of the version instead ([design](./superpowers/specs/2026-12-26-model-first-design.md#11-the-workflow-view)): its diagram, which cannot be edited, with the path the version took and the state it reached, next to the state machine audit, for that version or for all. Ticked values become conditions in a search tray at the bottom, which counts the matching entities and shows them in Instances. Its data can be edited in the tree or as JSON and saved after a review, which says whether the data fits the model; its manual transitions can be fired. A deleted entity opens at its last version |
| `/instances/:instanceId/workflow` | redirect | The former address of the entity's workflow: leads to `/instances/:instanceId?show=workflow` |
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
| `GET /model/{name}/{version}/workflow/export` | Listing and opening workflows, and where the transitions of an entity lead |
| `GET /model/export/SIMPLE_VIEW/{name}/{version}` | The types and unique keys of a model, for the entity viewer; only this format |
| `POST /model/validate/{name}/{version}` | Whether edited data fits the model, before it is saved; it changes nothing |
| `POST /model/{name}/{version}/workflow/import` | Every workflow action |
| `POST /entity/stats/{name}/{version}/query` | The check before a workflow action, the number of entities in each state of a workflow's diagram, and the number of matching entities in the entity viewer's search tray |
| `GET /entity/{name}/{version}` | The list of entities |
| `POST /search/direct/{name}/{version}` | The search by id |
| `POST /search/async/{name}/{version}` | Starting a search by condition in the background, in Instances, sorted with `?sort=` |
| `GET /search/async/{id}/status` | Whether that search still runs, and how many it found |
| `GET /search/async/{id}` | A page of its result, `?pageNumber=&pageSize=` |
| `PUT /search/async/{id}/cancel` | Stopping it when the page leaves it or Cancel is pressed; it changes no entity |
| `GET /entity/{id}`, `GET /entity/{id}/changes`, `GET /audit/entity/{id}` | One entity, its versions (`?transactionId=`), its history and its workflow events |
| `GET /entity/{id}/transitions` | The names of the transitions an entity can take now |
| `PUT /entity/JSON/{id}`, `PUT /entity/JSON/{id}/{transition}` | Saving an entity, with or without a transition, with `If-Match` |

Any other call answers 404 without reaching cyoda-go, among them deleting an
entity and exporting a model in any format other than `SIMPLE_VIEW`. A new
screen that needs another call has to add it to the allow-list.

The web build takes no settings. The page learns the environment's name and the
provider's display name from `GET /auth/session`.

## Adding a screen

1. Add the route to `apps/saas-app/src/routes/index.tsx` and the menu entry to
   `apps/saas-app/src/components/LeftSideMenu.tsx`.
2. Add every cyoda-go call it makes to `apps/backend/internal/cyoda/routes.go`,
   with a test, and mark the calls that change something as writes, so that the
   backend logs them.
3. Add a row to the tables above.
