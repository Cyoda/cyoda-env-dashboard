# The dashboard's web pages

`@cyoda/saas-app` is the web part of the dashboard: a Vite and React app with
the models of an environment, their workflows and their entities, behind a login
page. The backend in [`apps/backend`](../backend/README.md) serves its build and
everything it calls, from one origin. The
[repository README](../../README.md) says how to start the whole dashboard.

## Requirements

Node.js 22 or later and pnpm 9. Corepack, which comes with Node.js, provides the
pnpm version that `package.json` names:

```bash
corepack enable
pnpm install
```

Run every command from the repository root. Use pnpm only; npm or yarn would
write a second lock file.

## Working on the pages

```bash
pnpm dev
```

Vite serves the pages at <http://localhost:5173> and reloads them on every
change. It passes `/api` and `/auth` to the dashboard at
<http://localhost:5180>, which must run: start it with
`scripts/dashboard.sh up demo` or `scripts/dashboard.sh up <target>`. Sign in at
<http://localhost:5180> first. The session cookie is shared between ports on
`localhost`, so the pages at 5173 use the same session.

The dev server rewrites the `Origin` header of the requests it passes on,
because the backend refuses changes that do not come from its own origin. To
pass them to another address than 5180, set `DASHBOARD_DEV_BACKEND`, for
example `DASHBOARD_DEV_BACKEND=http://localhost:5181 pnpm dev`.

The web build takes no settings per environment and needs no `.env` file. The
page learns the environment's name and the provider's display name from
`GET /auth/session`.

## Building

```bash
pnpm build:saas
```

builds the pages into `apps/saas-app/dist/`. The image of the dashboard
(`apps/backend/Dockerfile`) does this itself, so a deployment needs no separate
build.

## How the pages talk to the backend

- The browser holds one `HttpOnly` session cookie and no token.
- Every call to cyoda-go goes through the axios instance in `src/api/axios.ts`,
  to `/api/...` on the same origin and without an `Authorization` header. The
  backend adds the person's cyoda token and passes the call on if it is on its
  allow-list.
- A 401 from `/api` leads to the login page, once, however many calls fail
  together.
- 502, 503 and 504 are shown as errors and keep the session. 502 means that the
  backend cannot reach cyoda-go, or that cyoda-go refuses the backend's own
  credentials; 504, that cyoda-go did not answer in time. 503 means that the
  backend cannot read the session, or cannot confirm at the provider that the
  person still has access.
- `src/api/errors.ts` shows the errors. A call with `muteErrors: true` shows
  none; the caller does.
- `src/auth/session.ts` asks `GET /auth/session` who is signed in and logs out
  with `POST /auth/logout`, then follows the provider's end-session address.
- `src/auth/startup.ts` removes what older versions of the dashboard left in
  the browser: stored tokens and a setting that nothing reads any more.

## Layout

```
apps/saas-app/src/
  main.tsx            start-up
  App.tsx             providers, theme, router
  addresses.ts        every address of the app, written and read in one place
  routes/             the routes, the check that a model exists, and where the
                      addresses from before lead
  auth/               session, login state, start-up clean-up
  pages/Login.tsx     the login page
  stores/             the theme, kept in the browser
  components/         layout, the bar at the top and its parts, page heading,
                      model picker, error page
  api/                calls to cyoda-go: axios, errors, entity models
  api/schema/         a model's types and unique keys, and the paths of its fields
  api/workflows/      reading and importing the workflows of a model
  features/models/    the start page: the models and their numbers of entities
  features/schema/    a model's fields, Simple Schema and JSON Schema
  features/workflows/ the Workflows screens: the list, one workflow read-only,
                      and the checked actions
  features/entities/  the list of a model's entities, and its searches
  features/entity/    one entity: the viewer, editing, transitions, its workflow
  features/graph/     the graph of a workflow, which the screens share
```

Imports go one way, so that each part can be read and changed alone:

- `features/` imports from `api/` and `components/`, never the other way round.
- The features never import from each other, except from `features/graph/`,
  which the Workflows screens and the entity's workflow both show. What two of
  them need goes into `features/graph/` if it belongs to the graph, and otherwise
  into `api/` or `components/`. The routes put the features together.

The screens and the graph are loaded after the login page, with the first screen
that needs them (`src/routes/index.tsx`); the JSON view of an entity
or a schema (`components/CodeView.tsx`) when it is first shown. Import them from there only,
or they end up in the part that every visitor loads first.

[docs/feature-matrix.md](../../docs/feature-matrix.md) lists the routes, the
screens behind them, and the cyoda-go calls they make.

## Tests

```bash
pnpm vitest run apps/saas-app
pnpm --filter @cyoda/saas-app type-check
```

The Vitest configuration is `vitest.config.ts` in the repository root. The
browser tests in `e2e/` run against the built dashboard, not against
`pnpm dev`; the repository README says how to run them.

## Problems

| What you see | What to do |
| --- | --- |
| `pnpm dev` answers every call with a proxy error | The dashboard at 5180 does not run. Start it, see above |
| The pages at 5173 show the login page after you signed in | Sign in at <http://localhost:5180>, then reload 5173 |
| Port 5173 is in use | Stop the other process (`lsof -i :5173`). The port is fixed in `vite.config.ts` |
| `pnpm -v` shows another version than `package.json` names | Run `corepack enable` again |
