# Screens and the calls behind them

The dashboard serves cyoda-go 0.9.0 and later. Its start page lists the
environment's models; each model has three views, Schema, Workflows
and Entities.

## Routed screens

The routes are in `apps/saas-app/src/routes/index.tsx`; every address is
written and read in `apps/saas-app/src/addresses.ts`. The bar at the top is
`apps/saas-app/src/components/AppBar.tsx`. The login page is in
`apps/saas-app/src/pages/`, the other screens are in
`apps/saas-app/src/features/`.

| Route | Page | What it shows |
| --- | --- | --- |
| `/login` | `apps/saas-app/src/pages/Login.tsx` | One button that starts the sign-in at the environment's provider, and the reason when a sign-in was refused |
| `/models` | `Models` | The start page: the models with their versions, the number of entities of each, a filter by name, and links to the schema, the workflows and the entities of each version |
| `/models/:name/:version/schema` | `Schema` | What the model looks like, in three views kept in the address: **Fields** (the default), its fields with all types each may have and its unique keys, which open and close and can be filtered by name or path; **Simple Schema** (`?view=simple`) and **JSON Schema** (`?view=json`), what cyoda-go exports, indented and otherwise as sent, with a search, Copy and Download. Search by this leads from a field to the list of entities, where Advanced opens for that field and waits for the value. It says when the model is not locked |
| `/models/:name/:version/workflows` | `Workflows` | The model's workflows, with import, activate, deactivate, copy and rename, each checked first ([workflows.md](./workflows.md)) |
| `/models/:name/:version/workflows/:workflow` | `WorkflowReadOnly` | One workflow, read-only, as a diagram or as JSON, with Export and Copy, and links to the model's other workflows. The diagram is the Cyoda workflow editor with the workflow locked: states can be moved and laid out again, and the browser keeps their places. Each state shows how many entities of the model are in it, whichever workflow they are in; a chosen state leads to its entities |
| `/models/:name/:version/entities` | `Entities` | The entities of a model; search by id, and searches by condition: typed in Advanced, or sent from the entity viewer's search tray. A search by condition runs in the background and shows its time; its conditions are chips that can be removed, its searched fields are columns, and its result comes page by page with no limit on the matches. Leaving the page cancels it; an expired result says so and can be run again. Conditions stay in the browser tab, never in the address. A click on a row opens its entity; the id is a link. The columns sort as cyoda-go sorts: Entity Id, State, Created, Updated and searched fields outside a list; the plain list, sorted, is a search of every entity. Created and Updated are in the browser's time zone, with UTC in the tooltip |
| `/models/:name/:version/entities/:entityId`, `/entities/:entityId` | `EntityPage` | One entity, the entity viewer ([design](./superpowers/specs/2026-12-16-entity-viewer-design.md)). The id names the entity and the entity names its model, so an address with another model, or with none (`/entities/:entityId`), is corrected to the entity's own; other parameters are left alone. The data as a tree with the model's types, or as JSON; search, copy, unset fields, the timeline of the versions, earlier versions, the past values of a field, and Compare. The switch **Data / Workflow** (`?show=workflow`) shows the workflow of the version instead ([design](./superpowers/specs/2026-12-26-model-first-design.md#11-the-workflow-view)): its diagram, which cannot be edited, with the path the version took and the state it reached, next to the state machine audit, for that version or for all. Ticked values become conditions in a search tray at the bottom, which counts the matching entities and shows them in the list of entities. Its data can be edited in the tree or as JSON and saved after a review, which says whether the data fits the model; its manual transitions can be fired. A deleted entity opens at its last version |
| `/workflows`, `/workflow/...`, `/instances`, `/instances/...` | redirect | The addresses from before: each leads to the page that shows the same now, or to `/models` when it names no model. `/workflow/.../new` leads to the workflow `new` if the model has one, and otherwise to its workflows (`src/routes/oldAddresses.ts`) |
| anything else | | Redirects to `/models`; `/models/:name/:version` alone leads to the model's entities |

A page under `/models/:name/:version` says so when the environment has no such
model.

The bar at the top is on every page but the login page: the logo, which leads to
the start page; the model, which opens the picker; the model's views, Schema,
Workflows and Entities; a box that opens an entity by its id; the environment's name; and
the person's menu with the light or dark theme, the version of the app and Log
out. Another model chosen in the picker opens in the same view.

## What the screens call

The browser calls `/api/...` on the dashboard's own origin. The backend passes a
call on to cyoda-go only if it is on its allow-list,
`apps/backend/internal/cyoda/routes.go`:

| Call | Used for |
| --- | --- |
| `GET /model/` | The start page and the model picker |
| `GET /model/{name}/{version}/workflow/export` | Listing and opening workflows, and where the transitions of an entity lead |
| `GET /model/export/SIMPLE_VIEW/{name}/{version}` | The types and unique keys of a model, for the entity viewer, Fields and Simple Schema |
| `GET /model/export/JSON_SCHEMA/{name}/{version}` | The JSON Schema of a model |
| `POST /model/validate/{name}/{version}` | Whether edited data fits the model, before it is saved; it changes nothing |
| `POST /model/{name}/{version}/workflow/import` | Every workflow action |
| `POST /entity/stats/{name}/{version}/query` | The check before a workflow action, the number of entities in each state of a workflow's diagram, and the number of matching entities in the entity viewer's search tray |
| `GET /entity/stats` | The number of entities of every model, on the start page |
| `GET /entity/{name}/{version}` | The list of entities |
| `POST /search/direct/{name}/{version}` | The search by id |
| `POST /search/async/{name}/{version}` | Starting a search by condition in the background, in the list of entities, sorted with `?sort=` |
| `GET /search/async/{id}/status` | Whether that search still runs, and how many it found |
| `GET /search/async/{id}` | A page of its result, `?pageNumber=&pageSize=` |
| `PUT /search/async/{id}/cancel` | Stopping it when the page leaves it or Cancel is pressed; it changes no entity |
| `GET /entity/{id}`, `GET /entity/{id}/changes`, `GET /audit/entity/{id}` | One entity, its versions (`?transactionId=`), its history and its workflow events |
| `GET /entity/{id}/transitions` | The names of the transitions an entity can take now |
| `PUT /entity/JSON/{id}`, `PUT /entity/JSON/{id}/{transition}` | Saving an entity, with or without a transition, with `If-Match` |

Any other call answers 404 without reaching cyoda-go, among them deleting an
entity and exporting a model in any format other than `SIMPLE_VIEW` and
`JSON_SCHEMA`. A new
screen that needs another call has to add it to the allow-list.

The web build takes no settings. The page learns the environment's name and the
provider's display name from `GET /auth/session`.

## Adding a screen

1. Add the route to `apps/saas-app/src/routes/index.tsx` and its address to
   `apps/saas-app/src/addresses.ts`. A view of a model also needs its entry in
   `apps/saas-app/src/components/ModelTabs.tsx`.
2. Add every cyoda-go call it makes to `apps/backend/internal/cyoda/routes.go`,
   with a test, and mark the calls that change something as writes, so that the
   backend logs them.
3. Add a row to the tables above.
