# Development server ports

This file lists the dev-server ports used by the workspaces in this monorepo.
Each port is set either in the corresponding `vite.config.ts` or, where the
package's `dev` script overrides it, in that script in `package.json`.

## Application

| Port   | Workspace                  | Start command                                  |
|--------|----------------------------|------------------------------------------------|
| `5173` | `apps/saas-app`            | `pnpm dev` (alias for `pnpm --filter @cyoda/saas-app dev`) |
| `5180` | dashboard container        | `scripts/dashboard.sh up <target>`             |
| `8191` | sign-in provider of the demo | `scripts/dashboard.sh up demo`               |
| `8192` | cyoda-go of the demo       | `scripts/dashboard.sh up demo`                 |

`http://localhost:5173` serves the web pages with instant reload during work
on them, and passes `/api` and `/auth` to the dashboard at `5180`. The port is
set in `apps/saas-app/vite.config.ts`.

`5180` is the local address of the dashboard (backend and web build in one
image) started by `scripts/dashboard.sh up <target>`. It is bound to
`127.0.0.1` only. `pnpm dev` stays on `5173`. The target `demo` also starts a
sign-in provider on `8191` and cyoda-go on `8192`, bound to `127.0.0.1` too.

## Packages (standalone development)

Each package with its own dev server can be run standalone. Use this when
iterating on a single package without bringing up `apps/saas-app`.

| Port   | Workspace                                | Start command                                              |
|--------|------------------------------------------|------------------------------------------------------------|
| `3000` | `packages/reporting-react`               | `pnpm --filter @cyoda/reporting-react dev`                 |
| `3001` | `packages/cobi-react` (legacy)           | `pnpm --filter @cyoda/cobi-react dev`                      |
| `3008` | `packages/processing-manager-react`      | `pnpm --filter @cyoda/processing-manager-react dev`        |
| `3010` | `packages/tasks-react`                   | `pnpm --filter @cyoda/tasks-react dev`                     |
| `3011` | `packages/cyoda-sass-react` (legacy)     | `pnpm --filter @cyoda/cyoda-sass-react dev`                |
| `3014` | `packages/statemachine-react`            | `pnpm --filter @cyoda/statemachine-react dev`              |
| `5176` | `packages/source-configuration-react`    | `pnpm --filter @cyoda/source-configuration-react dev`      |

`packages/ui-lib-react` and `packages/http-api-react` are libraries with no
standalone dev server. Which packages serve screens of the dashboard, and
which serve only the Java platform, is listed in
[docs/feature-matrix.md](./docs/feature-matrix.md).

## Where each port is defined

| Port   | Source                                                                                  |
|--------|-----------------------------------------------------------------------------------------|
| `5173` | `apps/saas-app/vite.config.ts` (`server.port`)                                          |
| `3000` | `packages/reporting-react/package.json` (`dev` script: `vite --port 3000`, overrides config) |
| `3001` | `packages/cobi-react/vite.config.ts`                                                    |
| `3008` | `packages/processing-manager-react/vite.config.ts`                                      |
| `3010` | `packages/tasks-react/vite.config.ts`                                                   |
| `3011` | `packages/cyoda-sass-react/vite.config.ts`                                              |
| `3014` | `packages/statemachine-react/package.json` (`dev` script: `vite --port 3014`)           |
| `5176` | `packages/source-configuration-react/vite.config.ts`                                    |
| `5180` | `deploy/local/compose.yaml` (`ports`)                                                    |
| `8191`, `8192` | `deploy/local/demo/compose.yaml` (`ports`)                                       |

## Rules

1. **Do not change the ports of the dashboard.** For local runs, the sign-in
   provider must allow `http://localhost:5180/auth/callback` as callback
   address, and the browser tests use `5180`. `5173` is where `pnpm dev` serves
   the pages.
2. **No two workspaces may share a port.** When adding a new package, pick an
   unused port from this file and update the table.
3. **Standalone packages do not collide with the app.** You can run
   `apps/saas-app` on `5173` while running any package on its own port at the
   same time.

## Adding a new workspace

1. Pick an unused port (check this file).
2. Set `server.port` in the new `vite.config.ts`.
3. Add a row to both tables above.
4. Commit the change in the same PR that adds the workspace.
