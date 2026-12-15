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

`packages/ui-lib-react`, `packages/http-api-react` and
`packages/statemachine-react` are libraries with no dev server of their own.
The screens of the dashboard are listed in
[docs/feature-matrix.md](./docs/feature-matrix.md).

## Where each port is defined

| Port   | Source                                                                                  |
|--------|-----------------------------------------------------------------------------------------|
| `5173` | `apps/saas-app/vite.config.ts` (`server.port`)                                          |
| `5180` | `deploy/local/compose.yaml` (`ports`)                                                    |
| `8191`, `8192` | `deploy/local/demo/compose.yaml` (`ports`)                                       |

## Rules

1. **Do not change the ports of the dashboard.** For local runs, the sign-in
   provider must allow `http://localhost:5180/auth/callback` as callback
   address, and the browser tests use `5180`. `5173` is where `pnpm dev` serves
   the pages.
2. **No two workspaces may share a port.** When adding a new package, pick an
   unused port from this file and update the table.

## Adding a new workspace

1. Pick an unused port (check this file).
2. Set `server.port` in the new `vite.config.ts`.
3. Add a row to both tables above.
4. Commit the change in the same PR that adds the workspace.
