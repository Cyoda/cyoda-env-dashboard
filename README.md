# Cyoda Env Dashboard

A web dashboard for people with privileged access to a cyoda-go environment.
It starts with the environment's models. It lists a model's workflows and changes whole workflows after a safety check,
and it lists, searches, opens and updates entities.

A Go backend signs people in through the environment's OIDC provider, decides
whether they may enter, and calls cyoda-go on their behalf. It serves the React
pages from the same origin. Both are in one image, which runs on Google Cloud
Run and in Docker Compose. The browser never holds a token; it holds a session
cookie.

The dashboard supports **cyoda-go 0.9.0 and later**, in `jwt` mode. It is
tested against 0.9.1. Support for the older Java platform and Cyoda Cloud lives
on the branch [`java-platform`](https://github.com/Cyoda/cyoda-env-dashboard/tree/java-platform).

## Starting it

All commands run from the repository root.

### With its own demo environment

```bash
scripts/dashboard.sh up demo
```

This starts cyoda-go, a sign-in provider (Zitadel) with two people, ada and
bob, sample data, and the dashboard at <http://localhost:5180>. ada may use the dashboard and bob may not. Their
passwords:

```bash
jq .users deploy/local/secrets/demo/fixture.json
```

It needs Docker with Compose, `curl`, `openssl` and `jq`, and the free ports
5180, 8191 and 8192. Your machine must resolve `auth.localtest.me` to
`127.0.0.1`. Public DNS does that; if your network blocks such answers, add the
line `127.0.0.1 auth.localtest.me` to `/etc/hosts`.

To use Keycloak instead of Zitadel:

```bash
scripts/dashboard.sh up demo --provider keycloak
```

The sample data is a small shop (`deploy/local/demo/samples.jq`):

| Model | What there is to see |
| --- | --- |
| Customer 1 | A unique key, and a workflow that goes back and forth |
| Invoice 1 | An automatic step that follows from a change of the data, and a scheduled one |
| Order 1, Order 2 | Two versions of a model. Order 2 has three workflows, one of them inactive, automatic steps, entities with several versions, and more than one page of them |
| Product 1 | No workflow of its own |
| DemoOrder 1 | One order and a workflow of two states. The browser tests need it as it is |

To remove the demo with all its data, passwords and keys:

```bash
scripts/dashboard.sh down demo
```

### Next to an environment that already runs

```bash
scripts/dashboard.sh up acme
```

`acme` stands for a target: a settings file `deploy/local/targets/acme.env`
and the files the environment hands over, in `deploy/local/secrets/acme/`.
[docs/connecting-an-environment.md](docs/connecting-an-environment.md) says what
the environment must provide and how to set up a target (section 6). Stop it
with `scripts/dashboard.sh down acme`; follow its log with
`scripts/dashboard.sh logs acme`.

### With instant reload, for work on the web pages

This needs Node.js 22 or later and pnpm 9, which Corepack provides:

```bash
corepack enable
pnpm install
pnpm dev
```

`pnpm dev` serves the pages at <http://localhost:5173> and passes `/api` and
`/auth` to the dashboard at <http://localhost:5180>, so one of the two commands
above must run too. Sign in at <http://localhost:5180> first; the session cookie
is shared between ports on `localhost`.

## Deploying it

The image is built from the repository root:

```bash
docker build -f apps/backend/Dockerfile -t cyoda-env-dashboard .
```

[apps/backend/README.md](apps/backend/README.md) describes what it needs on
Cloud Run. [docs/connecting-an-environment.md](docs/connecting-an-environment.md)
describes the environment's part and every setting.

## Workflow changes

The dashboard does not edit what is inside a workflow. It imports workflow
files and activates, deactivates, copies and renames whole workflows, each
after a check that no entity is left in a state its workflow does not declare.
[docs/workflows.md](docs/workflows.md) describes all of it.

## Tests

| What | Command | Needs |
| --- | --- | --- |
| Backend | `cd apps/backend && go vet ./... && go test -race ./...` | Go 1.26, Docker for a test Postgres |
| `scripts/dashboard.sh` | `bash scripts/dashboard.test.sh` | bash |
| Web pages | `pnpm vitest run apps/saas-app` | `pnpm install` |
| Lint, types | `pnpm lint` and `pnpm type-check` | `pnpm install` |
| Browser | see below | the demo |

The browser tests sign in at a real provider and work with a real cyoda-go.
They take a role away and wait until the dashboard notices, so the dashboard
must ask the provider every 5 seconds:

```bash
pnpm exec playwright install chromium
DASHBOARD_ACCESS_RECHECK=5s scripts/dashboard.sh up demo
pnpm exec playwright test
scripts/dashboard.sh down demo
```

CI (`.github/workflows/ci.yml`) runs all of these, the browser tests once with
Zitadel and once with Keycloak, and builds the image.

## Repository layout

```
apps/backend/          Go backend: sign-in, sessions, calls to cyoda-go
apps/saas-app/         The web pages (Vite and React)
deploy/local/          Docker Compose for the local runs, and the demo environment
scripts/dashboard.sh   up, down and logs of the local runs
e2e/                   Browser tests (Playwright)
docs/                  Documentation
```

[docs/feature-matrix.md](docs/feature-matrix.md) lists the screens and the
cyoda-go calls behind them. [PORTS.md](PORTS.md) lists the ports.

## License

Apache License 2.0. See [LICENSE](LICENSE).
