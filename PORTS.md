# Ports

This file lists the ports that the dashboard, its demo environment and the dev
server of the web pages use on your machine.

| Port   | What listens               | Start command                                  |
|--------|----------------------------|------------------------------------------------|
| `5173` | `apps/saas-app`            | `pnpm dev` (alias for `pnpm --filter @cyoda/saas-app dev`) |
| `5180` | dashboard container        | `scripts/dashboard.sh up <target>`             |
| `5180` | dashboard container, installed from a release | `docker compose up -d --wait` in the folder of its files |
| `8191` | sign-in provider of the demo | `scripts/dashboard.sh up demo`               |
| `8192` | cyoda-go of the demo       | `scripts/dashboard.sh up demo`                 |

`http://localhost:5173` serves the web pages with instant reload during work
on them, and passes `/api` and `/auth` to the dashboard at `5180`. The port is
set in `apps/saas-app/vite.config.ts`.

`5180` is the local address of the dashboard (backend and web build in one
image) started by `scripts/dashboard.sh up <target>`. It is bound to
`127.0.0.1` only. `pnpm dev` stays on `5173`. The target `demo` also starts a
sign-in provider on `8191` and cyoda-go on `8192`, bound to `127.0.0.1` too.

An installed dashboard uses `5180` too, unless `DASHBOARD_PORT` in its `.env`
says otherwise, so by default it cannot run next to a local one. Its test,
`deploy/docker/test.sh`, takes a free port between 20000 and 29999.

## Where each port is defined

| Port   | Source                                                                                  |
|--------|-----------------------------------------------------------------------------------------|
| `5173` | `apps/saas-app/vite.config.ts` (`server.port`)                                          |
| `5180` | `deploy/local/compose.yaml` and `deploy/docker/compose.yaml` (`ports`)                   |
| `8191`, `8192` | `deploy/local/demo/compose.yaml` (`ports`)                                       |

## Rules

1. **Do not change the ports of the dashboard.** For local runs, the sign-in
   provider must allow `http://localhost:5180/auth/callback` as callback
   address, and the browser tests use `5180`. `5173` is where `pnpm dev` serves
   the pages.
2. **No two of them may share a port.** For anything new that listens, pick a
   port that is not in this file and add it to both tables.
