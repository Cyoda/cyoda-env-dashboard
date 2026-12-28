# The dashboard's backend

One Go program, `dashboard`. It signs people in through the environment's OIDC
provider, keeps their sessions in Postgres, and passes the calls of the web
pages on to cyoda-go with an on-behalf-of token for each person. It also serves
the web build. The image holds both.

[docs/connecting-an-environment.md](../../docs/connecting-an-environment.md)
lists every setting and the files an environment hands over. This document is
about the code and about running the image.

## Packages

```
cmd/dashboard/          start, wait for the database, serve, stop; "dashboard healthcheck"
internal/config/        settings and secret files; a fault names the setting, never its value
internal/signin/        OIDC sign-in, the access claim, rechecks, end-session address
internal/session/       sessions in Postgres, limits, rechecks under a row lock, sealed refresh tokens
internal/cyoda/         credentials file, signed assertion, token per person, allow-list, proxy
internal/web/           routes, session guard, same-origin check, web build, audit log lines
internal/testkit/       fake provider, fake cyoda-go, test Postgres
```

## Building

From the repository root:

```bash
docker build -f apps/backend/Dockerfile -t cyoda-env-dashboard .
```

The image is distroless and runs as a non-root user. It holds `/dashboard` and
the web build in `/web`. Its base images are pinned by digest.

## Tests

```bash
cd apps/backend
go vet ./...
go test -race ./...
```

The session tests need Postgres. Each test binary starts a container of
`postgres:17.12-alpine` with Docker and removes it when it ends. To use a
server of your own instead, set `DASHBOARD_TEST_DATABASE_URL` to an address with
the right to create databases, for example
`postgres://postgres:secret@localhost:5432/postgres?sslmode=disable`. Every test
gets a database of its own.

The browser tests of the whole dashboard are described in the
[repository README](../../README.md#tests).

## Log

Every line on standard output is one JSON object with `severity` (`INFO`,
`WARNING`, `ERROR`), `message` and, for a request, `requestId`. The same id is
in the `X-Request-Id` header of the answer and in the body of an error answer.
Tokens, cookies, secrets, query strings and bodies are never written.

Events of people have the message `audit` and these fields:

| `event` | When | Other fields |
| --- | --- | --- |
| `signed_in` | A person signed in | `person` |
| `sign_in_refused` | A sign-in was refused; the login page shows one of three plain reasons | `reason`, and `person` when known |
| `signed_out` | A person logged out | `person` |
| `session_ended` | A recheck at the provider refused the person | `person`, `reason` |
| `write` | A call that can change something was passed to cyoda-go | `person`, `method`, `pattern`, `params` (names and ids from the path), `status` |

`person` is the provider's `sub`, which is also the user id cyoda-go records.
Every event also carries `environment`.

Other lines worth an alert:

| `message` | Meaning |
| --- | --- |
| `the provider rejected the dashboard's own client credentials; check the client ID and secret` | The OIDC client id or secret is wrong. Rechecks then count as "the provider cannot be reached": sessions are kept, and requests answer 503 after one more interval |
| `access cannot be rechecked` | The provider cannot be reached. After one more interval, requests answer 503 until it is back |
| `cyoda signing key ends soon; replace the credentials file` | The key in the cyoda credentials file ends within 30 days. At most once a day per instance |
| `cyoda signing key has ended; replace the credentials file` | It has ended; calls to cyoda-go fail |
| `not ready` | `/health/ready` failed, mostly because the database does not answer |

## Cloud Run

The same image runs on Cloud Run. It keeps no state in an instance, so it can
scale to zero and to several instances.

- **Port.** It listens on `PORT`, which Cloud Run sets (default `8080`).
- **Settings** are environment variables; the table in
  [connecting-an-environment.md](../../docs/connecting-an-environment.md#7-settings)
  lists them. `DASHBOARD_PUBLIC_URL` must be the `https` address people use.
- **HTTPS.** With an `https` public URL every answer carries `Strict-Transport-Security: max-age=31536000`, without `includeSubDomains` or `preload`, because the dashboard does not own its parent domain; not on a loopback host, where it would force https on every local port.
- **Content-Security-Policy.** Every answer carries a policy that lets the pages load from and send to the dashboard only. Pages that need something from elsewhere need a change of `contentSecurityPolicy` in `internal/web/server.go`; the browser tests fail on anything the policy blocks.
- **Secrets** are files. Mount each Secret Manager secret as a file and set the
  setting to its path: `DASHBOARD_OIDC_CLIENT_SECRET_FILE`,
  `DASHBOARD_CYODA_CREDENTIALS_FILE`, `DASHBOARD_SESSION_KEY_FILE` and
  `DASHBOARD_DATABASE_URL_FILE`. A secret in a plain environment variable is not
  accepted. The program reads the cyoda credentials file again once after
  cyoda-go refuses the credentials; it reads the other files only at start-up,
  so a change to them needs a new revision or a restart.
- **Probes.** Liveness: `GET /health/live`, which answers 200 while the process
  runs. Startup and readiness: `GET /health/ready`, which answers 200 when the
  session database answers. Neither depends on cyoda-go or the provider, so the
  dashboard starts while they are down and reports it to the person.
- **Start-up.** The program waits up to 30 seconds for the database before it
  listens, and ends with an error naming `DASHBOARD_DATABASE_URL_FILE` if the
  database does not come. Give the startup probe at least that long.
- **Database.** Each instance opens at most 5 connections. Size the database's
  connection limit as 5 times the maximum number of instances, plus what else
  uses it. The program creates its tables itself at start-up.
- **Stopping.** After SIGTERM it stops within 10 seconds; requests in flight get
  7 seconds to finish.
- **Limits.** Request bodies are limited to 10 MiB, and a request may take 60
  seconds. Set the service's request timeout to at least 60 seconds.
- **cyoda-go** must be reachable from the service, for example over internal
  networking. A cyoda-go that is itself behind Cloud Run IAM is not supported.
