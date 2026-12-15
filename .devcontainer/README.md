# Dev Container

This folder lets you work on the web pages inside a Docker container managed by
VS Code, with Node.js and pnpm in the container instead of on your machine.

The dashboard itself, its demo environment and the browser tests need Docker
and run on your machine, not in this container: see the
[repository README](../README.md).

## Prerequisites

- Docker Desktop (Windows, macOS, Linux) or OrbStack (macOS)
- VS Code with the Dev Containers extension (`ms-vscode-remote.remote-containers`)

## First start

1. Clone the repository and open the folder in VS Code:

   ```bash
   git clone https://github.com/Cyoda/cyoda-env-dashboard.git
   code cyoda-env-dashboard
   ```

2. VS Code offers to reopen the folder in the container. Click **Reopen in
   Container**. If you missed it, run *Dev Containers: Reopen in Container* from
   the command palette.
3. The first time, VS Code pulls the image and runs `pnpm install`. This takes a
   few minutes.
4. Open a terminal in VS Code. You are inside the container, in
   `/workspaces/cyoda-env-dashboard`:

   ```bash
   node -v   # v22.x
   pnpm -v   # 9.15.4
   ```

No `.env` file is needed: the web build takes no settings.

## What to run in the container

```bash
pnpm lint
pnpm type-check
pnpm vitest run apps/saas-app/src packages/http-api-react/src packages/statemachine-react/src packages/ui-lib-react/src
pnpm build:saas
```

`pnpm dev` passes `/api` and `/auth` to the dashboard at `localhost:5180`, and
inside the container that address is the container itself, not your machine.
Run `pnpm dev` on your machine instead, next to `scripts/dashboard.sh up`.

## Tips

- Rebuild the container after editing `devcontainer.json`: *Dev Containers:
  Rebuild Container*.
- The pnpm store is on a named volume (`cyoda-pnpm-store`) that survives
  rebuilds, so `pnpm install` is fast after the first time.
- `node_modules` is in the bind-mounted workspace, where VS Code's TypeScript
  server finds it.
- *Dev Containers: Reopen Folder Locally* takes you back to a normal window.
