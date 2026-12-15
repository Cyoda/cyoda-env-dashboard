# Dashboard backend: sign-in, cyoda access and deployment

**Status:** Approved by Paul, 2026-12-12
**Date:** 2026-12-12
**Target:** cyoda-go 0.9.0 and later, in `jwt` mode, tested against 0.9.1

Each decision is marked **[Paul]** (stated or confirmed by Paul) or **[call]** (the author's, open to
change). Background facts about cyoda-go come from its 0.9.0/0.9.1 changelog and `cyoda help`.

## 1. Why

The dashboard is a static site that sends the user's identity-provider token straight to cyoda-go.
cyoda-go 0.9.0 refuses those tokens: it accepts only tokens it signed itself, and its guidance is that
client secrets and cyoda tokens never reach a browser (`cyoda help auth integration`). So the dashboard
cannot sign anyone in to a current cyoda-go.

It needs a backend that signs people in, decides whether they may enter, and calls cyoda-go for them.
It must run properly in a cloud environment, behind an authentication layer. **[Paul]**

## 2. Who uses it

A user who is authorized to access a given cyoda and has privileged access permissions, for any purpose
the dashboard offers. **[Paul]**

The OIDC provider linked to an environment decides who that is: developers on a sandbox or dev stage,
authorized operations staff on a controlled one. This is privileged access and falls under the
organization's PAM rules, but the dashboard knows nothing about stages or PAM. **[Paul]**

## 3. Goals

1. A person signs in through the environment's OIDC provider and uses the Workflows and Instances screens.
2. One build runs in every environment. Everything that differs is configuration at start-up.
3. Every change made through the dashboard is recorded in cyoda-go against the person who made it.
4. Access withdrawn at the provider ends within minutes.
5. The same image runs on Google Cloud Run and in Docker Compose on a laptop.

## 4. Non-goals

- **Cyoda Cloud and the older Java platform.** The `java-platform` branch, cut from `main` at `f1c4b53`,
  keeps that support and is maintained separately for some customers. **[Paul]**
- **Read-only users or other permission levels.** Anyone admitted can do everything. **[Paul]**
- **An environment switcher.** One deployment serves one provider, one cyoda-go and one tenant. **[Paul]**
- **Running cyoda-go or its applications on Cloud Run.** cyoda-go needs HTTP callouts for that, which
  are not built. The dashboard serves no callouts and does not depend on them. **[Paul]**
- **Creating users, roles, clients or keys.** The environment that owns them grants access to the
  dashboard (section 11). **[Paul]**
- **An Entity Viewer.** The present one is built on Java-platform calls that cyoda-go does not have. A new
  one, made for cyoda-go around the best current practice for viewing and navigating JSON, is a project of
  its own with its own design. **[Paul]** for the viewer, **[call]** for doing it separately.
- **Infrastructure code** (Terraform, project set-up). This design states what the image needs; the
  release pipeline project decides how it is deployed. **[call]**
- **cyoda-go in `mock` mode.** It issues no tokens, so there is nothing to exchange. **[call]**
- **A cyoda-go that is itself behind Cloud Run IAM.** Reach it over internal networking. **[call]**

## 5. What would make this a failure

- A cyoda token, provider token, client secret or signing key reaches the browser or a log.
- Missing or wrong access configuration lets somebody in.
- The dashboard writes its own data into the cyoda it inspects.
- It works with Zitadel but not with another compliant OIDC provider.
- It works on a laptop but not with several instances, or not after an instance is stopped.
- Getting it running locally takes more than one command.

## 6. Shape

```
browser ──cookie──▶ dashboard (one Go process) ──on-behalf-of token──▶ cyoda-go
                      │        │
                      │        └── Postgres: sessions only
                      └── OIDC provider: sign-in and rechecks
```

- A Go service in `apps/backend`, its own Go module, in this repository. **[call]**
- It serves the built web pages and the API from one origin, so there is no CORS. **[call]**
- The image is distroless, runs as non-root and contains the backend binary and the web build.

### Routes

| Route | Purpose |
| --- | --- |
| `GET /auth/login` | Start sign-in. Takes an optional in-app return path; anything but a local path is ignored |
| `GET /auth/callback` | Finish sign-in |
| `POST /auth/logout` | End the session; answers the provider's end-session URL |
| `GET /auth/session` | Always the environment name and the provider's display name; the person's display name too when signed in. When a session exists but can't be confirmed (the provider or the session database is down), `"status":"unconfirmed"` and no person: the session is kept, and the pages say so and offer to try again instead of sending the person to sign in |
| `/api/*` | Passed to cyoda-go if on the allow-list (section 9) |
| `GET /health/live`, `GET /health/ready` | Process is up; session database reachable and secrets loaded |
| anything else | Web pages, with `index.html` for in-app paths |

Health paths avoid the `/healthz` form because Cloud Run reserves some paths ending in `z`. Readiness
does not depend on cyoda-go: an unreachable cyoda-go is something the dashboard should report.

## 7. Sign-in and access

**Flow.** Authorization code with PKCE, state and nonce, as a confidential client. Any compliant OIDC
provider works, and the code, the configuration and the image contain nothing specific to one. **[Paul]**
To keep this honest the tests run against two
different providers, Zitadel and Keycloak. **[call]**

**Who gets in.** Signing in is not enough. The verified token must also carry a configured value in a
configured claim. **[Paul]** The claim is named by a JSON Pointer, so nested claims work, and it matches
when it is a string equal to the value, an array containing it, or an object with it as a key. These are
the forms providers commonly use. If either setting is empty the backend refuses to start. **[call]**

**Recheck.** **[Paul]** for the behaviour, **[call]** for the mechanism and numbers:

- On the first request after 5 minutes, the backend uses the refresh token at the provider and checks
  the access claim again. This happens inside a request, never on a timer, because Cloud Run gives an
  idle instance almost no CPU.
- A refusal, or a missing claim, ends the session at once.
- If the provider cannot be reached, the session continues for one more interval, then requests answer
  503 until the provider is back. The session itself is kept.
- Refreshing omits `scope`, which OAuth 2.0 defines as "the same as originally granted" and which every
  provider must accept.
- If the refresh answer has no ID token, the claim is read from the userinfo endpoint.
- If a provider issues no refresh token, the session ends at the recheck and the person signs in again.
- Providers rotate refresh tokens, so one row lock per session makes sure only one request, on any
  instance, refreshes at a time. The others wait and use its result.

**Session limits [call].** 30 minutes idle, 8 hours in total. Both configurable.

**What the person sees.** The login page has one button, named by configuration. Refusals go to that page
with one of three plain messages: not authorized, provider unavailable, or sign-in failed. Detail goes to
the log only. The page header shows the environment name, so nobody mistakes production for a sandbox.
After "not authorized" the person is still signed in at the provider, so the login button then asks the provider
for a fresh sign-in (`prompt=login`, part of OpenID Connect). Otherwise the wrong account would be refused again
without a question.

## 8. Sessions

Sessions live in Postgres. **[call]** It can be a separate database on the server cyoda-go
already uses, with its own login. cyoda-go's own database is never touched.

- The cookie holds a random 256-bit value and nothing else: `HttpOnly`, `SameSite=Lax`, `Secure` and
  `__Host-` prefixed on HTTPS. When the public URL is `http://localhost`, the last two are dropped.
- The database stores a hash of that value, so a copy of the table cannot be used to sign in.
- The refresh token is stored encrypted with a key held outside the database.
- Logging out deletes the row. An in-flight request must not bring it back.
- The backend creates its tables at start-up under an advisory lock. Expired rows are removed during
  sign-in.

**Cross-site requests.** Writes are refused unless `Sec-Fetch-Site` and `Origin`, when present, show the
dashboard's own origin, and bodies must be JSON.

## 9. Calling cyoda-go

- The backend signs a short assertion naming the person, exchanges it for an on-behalf-of token, and
  adds that token to the request. Tokens last at most 5 minutes; they are cached in memory per person and
  replaced when under 60 seconds remain, or once after a 401. Losing the cache costs one exchange.
- The person is named by the provider's `sub`, as cyoda-go applications do, so one person is the same
  user in cyoda's history whichever application they used. **[call]**
- **History shows ids, not names. [Paul]** cyoda stores only the id, and OIDC has no standard way to look
  up somebody else's name: its userinfo endpoint answers only for the person whose token is presented.
  The rule is to resolve names if a standard way exists and otherwise to leave ids, so they stay ids.
- If no token can be obtained for a person, the request fails. It never falls back to another identity.
- **Allow-list. [call]** Only the method and path combinations that the cyoda-go screens use
  are passed on. The list is derived from the frontend code and covers: listing models, exporting and
  importing workflows, listing, reading, searching, counting by state and updating entities, firing
  transitions, change history, and audit events. Deleting entities, exporting models, client and key
  administration, and `/admin` are refused with 404.
- Applications may refuse the dashboard, and that is correct. An application can, for example, accept an
  approval only from its own client ids. The dashboard shows cyoda's message and does nothing else: an
  application's own approval rules are not to be bypassed from here. **[call]**
- The browser's cookie, `Authorization` and `X-Tx-Token` headers are never passed on. Query strings,
  bodies, status codes and cyoda's error bodies pass through unchanged.
- A cyoda-go 401 that survives one retry reaches the browser as 502, so the frontend never mistakes a
  backend credential problem for an expired login.
- Request bodies are limited to 10 MiB. A request may take up to 60 seconds.

## 10. Configuration and secrets

Settings are environment variables. Secrets are files, whose paths are settings; on Cloud Run these are
Secret Manager mounts. Secrets are never accepted as plain environment variables.

| Setting | Meaning |
| --- | --- |
| `PORT` | Listen port, as Cloud Run sets it |
| `DASHBOARD_PUBLIC_URL` | Address people use; fixes the redirect URL, origin check and cookie mode |
| `DASHBOARD_ENVIRONMENT_NAME` | Shown in the header and logs |
| `DASHBOARD_CYODA_URL`, `_CYODA_TENANT`, `_CYODA_ISSUER` | Which cyoda-go, tenant and assertion audience |
| `DASHBOARD_OIDC_ISSUER`, `_OIDC_CLIENT_ID`, `_OIDC_SCOPES`, `_OIDC_DISPLAY_NAME` | The provider |
| `DASHBOARD_ACCESS_CLAIM`, `DASHBOARD_ACCESS_VALUE` | Who may enter |
| `DASHBOARD_SESSION_IDLE`, `_SESSION_MAX`, `_ACCESS_RECHECK` | Limits from section 7 |

Secret files: OIDC client secret, session encryption key, database URL, and the cyoda credentials (client
id, client secret, key id, private key, key end date). Missing or malformed configuration stops start-up
with a message naming the setting, never its value.

The web build takes **no** per-environment settings. The `VITE_APP_*` addresses, OIDC settings and mode
flags go; the frontend learns what it needs from `GET /auth/session`.

## 11. What the environment provides

The dashboard creates nothing at the provider or in cyoda. Whoever runs the environment grants it access
and hands it the results. **[Paul]** It never holds admin rights.

| From | What |
| --- | --- |
| The OIDC provider | A confidential client (authorization code, PKCE, refresh tokens) with the callback `<public URL>/auth/callback`, and a role or group that appears in the ID token |
| cyoda-go | An on-behalf-of client and a trusted key of the dashboard's own, in the tenant it serves |
| Postgres | An empty database and a login for it |

`docs/connecting-an-environment.md` states this for operators, with the exact cyoda-go requests and the
file formats.

**Rotation.** The environment makes a second client and key, which work beside the first, deploys the new
files, then deletes the old ones. Nothing is interrupted. The backend also re-reads its credentials file
once after cyoda-go refuses them. In the last 30 days before the key's end date it logs a warning, at most
once a day per instance and only while serving requests.

## 12. Running it

**Cloud Run.** No state in an instance matters, so it can scale to zero and to several instances. It
stops cleanly within 10 seconds of SIGTERM, keeps a small database pool, and starts even when cyoda-go or
the provider is down.

**Logs.** One JSON line per event on standard output, with Cloud Logging's `severity` field and a request
id. Recorded: sign-in, refusal with reason, sign-out, session ended by recheck, and every write passed to
cyoda-go (person, method, route, entity or model, status). Never recorded: tokens, cookies, secrets,
request or response bodies.

**On a laptop. [Paul]** Docker Compose, in this repository.

- The default is to connect to a stack that is already running. **[Paul]** Compose holds the dashboard and
  its Postgres, and joins the target's Docker network so that the provider's address works from both the
  browser and the container.
- `scripts/dashboard.sh up <target>` starts it at `http://localhost:5180` with the files the target provides,
  and says what is missing if they are not there. A small settings file per target names the network, the
  addresses and where its files are, so adding an environment needs no code. These files are local and
  git-ignored; the repository holds an example. `down` and `logs` exist too.
  **[call]**
- Secrets stay in git-ignored folders.
- `up` checks the target's cyoda-go version and stops with a clear message below 0.9.0.
- `pnpm dev` still gives instant reload on port 5173, passing `/api` and `/auth` to the backend container.
  The person signs in at 5180 first: cookies are shared between ports on `localhost`. The development
  proxy rewrites `Origin` so the cross-site check accepts its writes.
- A self-contained stack, with its own cyoda-go, provider and test user, is an optional Compose profile.
  **[Paul]** as an optional extra. Its set-up is a test fixture that plays the environment's part, so the
  dashboard can be built and tested before an environment provides its access.
- `scripts/zitadel/` goes: registering the dashboard is the environment's job.

## 13. Changes to the frontend

- Remove browser-side OIDC, the username and password form, token storage and token refresh.
- API calls go to `/api` on the same origin with no `Authorization` header. A 401 leads to the login page.
- Only Workflows and Instances are routed. Reporting, Tasks, Processing and the old Entity Viewer stop
  being routed, and the Business/Technical switch goes. Until the new viewer exists, Instances is where
  entities are browsed, opened and updated.
- The Trino screens are hidden: they need `/sql/schema/*`, which cyoda-go does not have yet
  (Cyoda/cyoda-go#382). **[call]**
- Deleting the now unused Java-platform packages from `main` is a separate change afterwards, so that
  this one stays reviewable. **[call]**

## 13a. Workflow changes

**Why.** Workflows are designed with coding agents and the model-editor MCP. They reach controlled
environments through CI/CD, and local development environments by import. Changing the workflows of a
running system by hand is risky and not recommended. So the dashboard does not edit what is inside a
workflow. It offers a few actions on whole workflows, and before each one it checks that the action leaves
no entity stuck.

**What the Workflows screen offers.**
- The list; a workflow opened read-only, as a graph and as JSON; export.
- Import a workflow file into a model. It adds the workflow, or replaces the stored one of the same name in
  its place. Before importing, the screen shows what changes against the stored one: states, transitions,
  criterion, active.
- Activate, deactivate, copy (stored inactive, at the end) and rename (in its place).
- No editing of a workflow's content. No delete: an inactive copy does no harm, and cleaning up is done
  by a full workflow deployment.

**Switching it off.** An environment can forbid these actions. The setting belongs to cyoda-go
(Cyoda/cyoda-go#760), and the dashboard hides the actions when cyoda-go reports it. Without the setting they are on.

**What "safe" means.** cyoda-go chooses a model's workflow anew on every call: the first active workflow, in
stored order, whose criterion matches the entity, otherwise its built-in default workflow. An entity whose
current state the chosen workflow does not declare is stuck: named transitions are refused and automatic
ones do nothing. Before an action the dashboard compares which existing entities each workflow handles,
before and after:
1. The entities an active workflow handles are those matching its criterion and none of the criteria of the
   active workflows before it. The rest go to the default workflow.
2. One grouped count per workflow (`POST /entity/stats/{name}/{version}/query`, grouped by state) gives the
   number of entities in each state under each workflow, before and after.
3. When afterwards any existing entity would be in a state its workflow does not declare, the dashboard
   gives a strong warning naming workflow, state and number of entities, and recommends the way out: keep
   the old states in the workflow and move the entities out of them first, as part of a planned change. A
   CI/CD check would not catch this either. The person can still go ahead, by typing the workflow's name.
4. The action is refused when no active workflow would be left, and when the workflow it activates or
   imports would be active but never chosen, because an earlier active workflow matches every entity.
5. cyoda-go cannot count with a criterion that holds a function condition. Then the dashboard says what it
   could not check and asks for a confirmation that names it.
6. The import also names the new workflow's own cycles of automatic transitions; cyoda-go checks cycles as
   usual.

The check is a snapshot. Entities written in the meantime, or a criterion over a field that changes later,
can still move an entity. The dashboard reads the stored workflows again right before writing, and stops if
they changed since the check.

**Writing.** Every action is a workflow import. Activate, deactivate and the import of a workflow that
exists replace it in place. Copy adds at the end, inactive. Rename writes the whole list in the same order,
because a new name would otherwise go to the end and change which workflow is chosen.

## 14. Proving it works

- Go tests with a fake provider and a fake cyoda cover: access claim forms, missing configuration,
  state and nonce checks, recheck outcomes, two instances refreshing one session, logout during a
  request, the allow-list, header stripping, and no secrets in logs.
- One browser test on the self-contained stack with real cyoda-go 0.9.1, run once with Zitadel and once
  with Keycloak: sign in, list workflows, update an entity from Instances, find the person's id in its
  history, remove the role, and be signed out. A person without the role is refused.
- CI builds the image and runs both.

## 15. Order of work

1. This project.
2. **cyoda-go 0.9.1 compatibility** of the Workflows and Instances screens: done as part of this project,
   with workflow changes as in section 13a. Left over, each small enough for an issue of its own:
   - cyoda-go 0.9.1 exports a processor's `attachEntity: false` by leaving it out, and an import without it
     means `true`. The dashboard puts the `false` back; cyoda-go should export it (Cyoda/cyoda-go#729).
   - cyoda-go: a setting that forbids changing workflows through its API outside CI/CD (section 13a,
     Cyoda/cyoda-go#760).
   - Instances: an advanced search with more than 1,000 matches is refused (`SEARCH_RESULT_LIMIT`)
     instead of paged.
3. **The new Entity Viewer**, starting with its own design.
4. **Removing Java-platform code** from `main`: done, as described in
   `docs/superpowers/plans/2026-12-15-remove-java-platform.md`.
5. **Release pipeline and versioning**, including deployment to Cloud Run.

## 16. Left to the builder

Package layout inside `apps/backend`, libraries (`go-oidc`, `oauth2` and `pgx` are expected), table
definitions, exact error wording, and script internals.
