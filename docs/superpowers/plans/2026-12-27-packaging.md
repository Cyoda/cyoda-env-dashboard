# Packaging Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Adopters can run a released dashboard from a published image, with Compose or with Helm, without cloning or building.

**Architecture:** The existing Dockerfile gets version arguments and cross-compiles. Compose files and a Helm chart use only the published image. Shell scripts hold the install tests, so that CI, the release and a developer run the same ones. Two tag-driven workflows publish the image and the chart.

**Tech Stack:** Docker buildx, Compose, Helm 4, kind, GitHub Actions, cosign, Go 1.26, Vite/React.

**Spec:** `docs/superpowers/specs/2026-12-27-packaging-design.md`

## Global Constraints

- Image: `ghcr.io/cyoda/cyoda-env-dashboard:<version>`, `linux/amd64` and `linux/arm64`; exact versions only, no `latest`.
- First version `0.1.0`, for the image and the chart. Tags: `v<version>` and `cyoda-env-dashboard-<chart version>`.
- Chart repository: `https://cyoda.github.io/cyoda-env-dashboard`. `kubeVersion: ">=1.31.0"`.
- No secret has a default, and the chart never renders a Secret.
- No new backend setting. `scripts/dashboard.sh` and `deploy/local/` keep their behaviour and ports.
- This repository is public: examples use invented names (`acme`), never a real project that uses the dashboard.
- Actions are pinned by commit with the version in a comment; `actions/checkout` has `persist-credentials: false` unless the job pushes; each job has only the permissions it needs.
- Shell scripts work with bash 3.2, start with `set -euo pipefail`, and remove what they started on exit.
- Run only the tests a step names. Whole suites are left to CI.

## Review Focus

1. **Secret files that end in a line end** (`echo`, `kubectl --from-file`): the dashboard starts. → Tasks 2 and 5 use such files.
2. **Secret files the container's user cannot read** (Linux, mode 0600, another owner): the start fails and the log names the setting. → Task 2.
3. **`publicUrl` with a port:** the HTTPRoute and Ingress host has no port. → Task 4.
4. **Helm turning a value into a number** (`--set access.value=123`): refused by the schema with the value's name, not passed on in a changed form. → Task 4.
5. **A release run repeated after it failed halfway:** it completes, and never puts a version tag on another digest. → Task 6.

---

### Task 1: The version, and an image for two platforms

**Files:**
- Modify: `apps/backend/cmd/dashboard/main.go`, `apps/backend/Dockerfile`, `apps/saas-app/src/components/PersonMenu.tsx:8-12`, `apps/saas-app/src/vite-env.d.ts`
- Test: `apps/backend/cmd/dashboard/main_test.go`, `apps/saas-app/src/components/__tests__/AppBar.test.tsx:156-165`

**Interfaces:**
- Produces: build arguments `VERSION`, `COMMIT`, `BUILD_TIME` (all optional). `/dashboard version` prints one line: `cyoda-env-dashboard 0.1.0 (a1b2c3d)`, or `cyoda-env-dashboard development build` when built without arguments.

- [ ] **Step 1: Write the failing backend test.** `TestVersion` (not parallel, because it sets the package variables `version` and `commit` and restores them): `command(ctx, []string{"version"}, nothing, &out)` returns nil and writes `cyoda-env-dashboard development build\n`; with `version = "0.1.0"`, `commit = "a1b2c3d"` it writes `cyoda-env-dashboard 0.1.0 (a1b2c3d)\n`. In `TestLogLines`, assert that the line `the dashboard is ready` has `version` equal to `development build`.
- [ ] **Step 2: Run it.** `cd apps/backend && go test ./cmd/dashboard -run 'TestVersion|TestArguments|TestLogLines'`. Expected: FAIL.
- [ ] **Step 3: Implement.** `var version, commit string` in package main, set by `-ldflags "-X main.version=… -X main.commit=…"`. `command` handles `version` before any setting is read; the error for unknown arguments names both `healthcheck` and `version`. The ready line gets `version`, and `commit` when it is set.
- [ ] **Step 4: Run it again.** Expected: PASS.
- [ ] **Step 5: Write the failing web tests.** Replace "shows the version of the web pages, and no other" by two tests using `vi.stubEnv` and `vi.unstubAllEnvs`:
  - without values: names `['Version:']`, values `['development build']`;
  - with `VITE_APP_UI_VERSION=0.1.0`, `VITE_APP_UI_BUILD_TIME=2026-12-27T10:00:00Z`, `VITE_APP_UI_COMMIT=a1b2c3d`: names `['Version:', 'Build Time:', 'Commit:']` and those values.
- [ ] **Step 6: Run them.** `pnpm vitest run apps/saas-app/src/components/__tests__/AppBar.test.tsx`. Expected: FAIL.
- [ ] **Step 7: Implement.** Replace the constant `VERSION` by a function `versionRows(): [string, string][]` called in the component; rename `VITE_APP_UI_BRANCH_NAME` to `VITE_APP_UI_COMMIT` in `vite-env.d.ts`. Run the test again: PASS. Run `pnpm type-check`.
- [ ] **Step 8: Change the Dockerfile.** Both build stages start `FROM --platform=$BUILDPLATFORM`. Go builds with `GOOS=$TARGETOS GOARCH=$TARGETARCH` and the ldflags. The three arguments are declared directly before the build commands, so that a new version does not repeat the installs; the web stage passes them as the three `VITE_*` values. The last stage has the labels `org.opencontainers.image.{source,version,revision,created,licenses}`. Check that the pinned digests of `node` and `golang` are multi-platform indexes; if not, pin the index digest of the same version.
- [ ] **Step 9: Check the image.**
  ```bash
  docker build -f apps/backend/Dockerfile --build-arg VERSION=0.1.0 --build-arg COMMIT=a1b2c3d --build-arg BUILD_TIME=2026-12-27T10:00:00Z -t cyoda-env-dashboard:test .
  docker run --rm cyoda-env-dashboard:test version        # cyoda-env-dashboard 0.1.0 (a1b2c3d)
  docker buildx build --platform linux/amd64,linux/arm64 -f apps/backend/Dockerfile --output type=cacheonly .
  ```
- [ ] **Step 10: Commit.** `feat: the dashboard says which version it is, and builds for amd64 and arm64`

---

### Task 2: Compose

**Files:**
- Create: `deploy/docker/compose.yaml`, `deploy/docker/example.env`, `deploy/docker/README.md`, `deploy/docker/test.sh`
- Modify: `.github/workflows/ci.yml` (new job `install`), `.gitignore` (`deploy/docker/secrets/`; `.env` is already ignored), `PORTS.md`

**Interfaces:**
- Consumes: the image of Task 1.
- Produces: `deploy/docker/test.sh <image>`: exit 0 when the image works with the shipped Compose file. Settings `DASHBOARD_IMAGE` (default `ghcr.io/cyoda/cyoda-env-dashboard`) and `DASHBOARD_VERSION` (required; `0.1.0@sha256:…` works too). `example.env` holds the line `DASHBOARD_VERSION=` with nothing after it, which Task 6 fills in.

- [ ] **Step 1: Write `test.sh` first.** In a temporary folder, with a project name of its own and a free port, it follows the README: copies `compose.yaml` and `example.env` (as `.env`), fills in `acme` values, makes the secrets (every file ends in a line end), and re-tags the given image so that `DASHBOARD_IMAGE:DASHBOARD_VERSION` names it. The provider and cyoda-go addresses need not answer. It checks:
  1. `docker compose up -d --wait` succeeds;
  2. `GET /login` answers 200 with HTML, and `GET /auth/session` holds the environment name;
  3. after `docker compose down` and `up -d --wait` again, the session table still has the same `oid` (`select 'dashboard_session'::regclass::oid`), so the volume was kept;
  4. without `DASHBOARD_PUBLIC_URL`, `docker compose config` fails and names it;
  5. without `secrets/session-key`, `up` fails and names the file;
  6. Linux only: with files of mode 0600 and a `DASHBOARD_UID` that does not own them, the log names `DASHBOARD_OIDC_CLIENT_SECRET_FILE`.
- [ ] **Step 2: Run it.** `bash deploy/docker/test.sh cyoda-env-dashboard:test`. Expected: FAIL, no `compose.yaml`.
- [ ] **Step 3: Write `compose.yaml`.** Services `dashboard` and `postgres` (the pinned image of `deploy/local/compose.yaml`), volume `sessions`. Required settings use `${NAME:?…}`; optional ones are passed by bare name, so that unset ones keep the backend's defaults. Host port `127.0.0.1:${DASHBOARD_PORT:-5180}:8080`; user `${DASHBOARD_UID:-65532}:${DASHBOARD_GID:-65532}`; hardening and health checks as in `deploy/local/compose.yaml`; `restart: unless-stopped`. Secrets: `secrets/oidc-client-secret`, `secrets/cyoda-credentials.json`, `secrets/session-key`, `secrets/postgres-password`, `secrets/database-url`. The database is reached as `postgres` on a network of the two services only.
- [ ] **Step 4: Write `example.env`.** Required settings first, each with one line of explanation, then the optional ones commented out with their defaults (values from section 7 of `docs/connecting-an-environment.md`). It states that a value with `$` goes in single quotes.
- [ ] **Step 5: Run `test.sh` again.** Expected: PASS.
- [ ] **Step 6: Write the README**, only what is particular to Compose: download, settings, commands that make the three secrets (password in hex, so that the address needs no escaping), `DASHBOARD_UID`/`DASHBOARD_GID` from `id -u`/`id -g` on Linux, start, an override file that joins cyoda-go's network, HTTPS through one's own proxy (60 seconds, 10 MiB), restart after replacing any secret, upgrade by changing `DASHBOARD_VERSION`, removal. Links are absolute, because the file is also attached to releases.
- [ ] **Step 7: Add the CI job `install`** (`ubuntu-24.04`, 20 minutes): build the image with `VERSION=0.0.0-ci`, run `test.sh`. Add a job `image-arm64` that builds `--platform linux/arm64` without pushing. Take "Build the image" out of the job `backend`. Run `actionlint`.
- [ ] **Step 8: Commit.** `feat: a Compose file for a released dashboard`

---

### Task 3: The installation guide, and private certificate authorities

**Files:**
- Create: `docs/installing.md`, `deploy/docker/test-private-ca.sh`
- Modify: `docs/connecting-an-environment.md` (introduction, sections 3, 6, 8), `.github/workflows/ci.yml` (job `install`)

**Interfaces:**
- Consumes: the image; `deploy/docker/README.md`.
- Produces: `docs/installing.md` with the sections *Choosing*, *Before you start*, *Session key*, *Database*, *HTTPS*, *Private certificate authority*, *Cloud Run*, *Checking the signature*, *Upgrading and going back*. `test-private-ca.sh <image>`. The documented way: a folder of `.crt` files mounted at `/etc/dashboard/ca`, and `SSL_CERT_DIR=/etc/dashboard/ca`.

- [ ] **Step 1: Write `test-private-ca.sh`.** It makes a CA and a certificate for `idp.acme.test`, serves a static OIDC discovery document over HTTPS with that certificate from a pinned nginx image on a private network, and starts Postgres and the dashboard there. `GET /auth/login` must answer:
  1. without the CA: a redirect to `/login?reason=…`;
  2. with the documented mount and variable: a redirect to `https://idp.acme.test/…`;
  3. with the same mount and `DASHBOARD_OIDC_ISSUER=https://accounts.google.com`: a redirect to `https://accounts.google.com/…`, so public authorities still work.
- [ ] **Step 2: Run it.** Expected: PASS without a change of the backend. If check 3 fails, stop and report: the spec's claim about `SSL_CERT_DIR` is then wrong.
- [ ] **Step 3: Write `docs/installing.md`.** The signature section gives a `cosign verify` with `--certificate-identity-regexp '^https://github.com/Cyoda/cyoda-env-dashboard/\.github/workflows/release\.yml@refs/tags/v'` and `--certificate-oidc-issuer https://token.actions.githubusercontent.com`. *Database*: special characters in a password must be percent-encoded in the address, and 5 connections per instance. *Going back*: possible, since the database holds only sessions; at worst people sign in again. *Cloud Run*: an Artifact Registry remote repository for `ghcr.io` or a copy of the image, then `apps/backend/README.md`. The Postgres case names `sslmode=verify-full`.
- [ ] **Step 4: Correct `connecting-an-environment.md`.** It covers installed dashboards next to the local run, and section 8 says that with Compose a replaced credentials file needs a restart, while with Helm it reaches the pod by itself.
- [ ] **Step 5: Add the script to the job `install`** and commit. `docs: how to install a released dashboard, also with a private certificate authority`

---

### Task 4: The Helm chart

**Files:**
- Create in `deploy/helm/cyoda-env-dashboard/`: `Chart.yaml`, `values.yaml`, `values.schema.json`, `.helmignore`, `templates/{_helpers.tpl,deployment.yaml,service.yaml,serviceaccount.yaml,httproute.yaml,ingress.yaml,pdb.yaml,NOTES.txt}`, `templates/tests/test-ready.yaml`
- Create: `deploy/helm/test-render.sh`
- Modify: `.github/workflows/ci.yml` (new job `chart`)

Model: `deploy/helm/cyoda` of github.com/cyoda/cyoda-go, for helpers, labels and the order of values.

**Interfaces:**
- Produces: the chart, `test-render.sh`, and these values:

| Value | Setting or use |
| --- | --- |
| `replicas`, `image.{repository,tag,pullPolicy}`, `imagePullSecrets`, `resources`, `serviceAccount.*`, `podDisruptionBudget.*`, `podAnnotations`, `podLabels`, `nodeSelector`, `tolerations`, `affinity`, `nameOverride`, `fullnameOverride`, `extraEnv`, `service.type` | as in the cyoda chart |
| `extraVolumes`, `extraVolumeMounts` | lists, passed on |
| `publicUrl`, `environmentName` | `DASHBOARD_PUBLIC_URL`, `DASHBOARD_ENVIRONMENT_NAME`; required |
| `cyoda.url`, `cyoda.tenant`; `cyoda.issuer` | required; optional |
| `cyoda.credentials.{existingSecret,existingSecretKey}` | key `cyoda-credentials.json` |
| `oidc.issuer`, `oidc.clientId`; `oidc.scopes`, `oidc.displayName` | required; optional |
| `oidc.clientSecret.{existingSecret,existingSecretKey}` | key `oidc-client-secret` |
| `access.claim`, `access.value`; `access.recheck` | required; optional |
| `session.key.{existingSecret,existingSecretKey}`; `session.idle`, `session.max` | key `session-key`; optional |
| `postgres.{existingSecret,existingSecretKey}` | key `database-url` |
| `gateway.{enabled,parentRefs,hostnames}` | enabled by default; hostnames default to the host of `publicUrl` |
| `ingress.{enabled,className,host,annotations,tls}` | host defaults to the host of `publicUrl` |

- [ ] **Step 1: Write `test-render.sh`** with `helm lint`, `helm template` and `kubeconform -strict -kubernetes-version 1.31.0 -skip HTTPRoute`. Cases:
  - Gateway, Ingress, neither, and `replicas=3` render and validate; the budget is there only with 3.
  - `publicUrl=https://dashboard.acme.example:8443` gives the host `dashboard.acme.example` in the HTTPRoute and the Ingress.
  - No rendered object is a `Secret`, and no `subPath` appears.
  - With optional values unset, their variables are absent from the Deployment.
  - `extraVolumes`, `extraVolumeMounts` and `extraEnv` carry the private-CA set-up of Task 3.
  - Refused, with the value's name in the message: each required value left out, one at a time, including the four `existingSecret`; Gateway without `parentRefs`; Gateway and Ingress together; `publicUrl=http://dashboard.acme.example`; `--set access.value=123`.
- [ ] **Step 2: Run it.** Expected: FAIL, no chart.
- [ ] **Step 3: Write the chart.** Decisions the tests do not fix:
  - `Chart.yaml`: `version: 0.1.0`, `appVersion: "0.1.0"`.
  - The schema allows `http` in `publicUrl` only for `localhost` and `127.0.0.1`, and refuses unknown keys at the top level and in the dashboard's own groups, so that a typing mistake is seen.
  - Each secret is a volume of its own under `/etc/dashboard/<name>/`, mode 0440, with `fsGroup: 65532`.
  - Container port 8080 named `http`; service port 80 to `http`.
  - Probes: start-up `/health/ready` every 5 seconds, 18 failures; readiness `/health/ready`; liveness `/health/live`.
  - Pod: `runAsNonRoot`, user and group 65532, `seccompProfile: RuntimeDefault`, `automountServiceAccountToken: false`; container: read-only root, all capabilities dropped, no privilege escalation. The test pod has the same, and its image is pinned by digest.
  - `terminationGracePeriodSeconds: 30`. Resources: requests 50m and 64Mi, limit 256Mi memory, no CPU limit.
  - NOTES: the address, the callback and post-logout addresses to register at the provider, and the port-forward command when there is no routing.
- [ ] **Step 4: Run `test-render.sh` again.** Expected: PASS.
- [ ] **Step 5: Add the CI job `chart`** (helm v4.1.4 through `azure/setup-helm@2f5e7bc67f1f9972ab16657bb795f36d8f04de0e # v5.1.0`, kubeconform 0.6.7 with its checksum verified) and commit. `feat: a Helm chart for the dashboard`

---

### Task 5: The chart on a cluster

**Files:**
- Create: `deploy/helm/test-kind.sh`, `deploy/helm/cyoda-env-dashboard/README.md`
- Modify: `.github/workflows/ci.yml` (job `install`), `docs/installing.md` (links)

**Interfaces:**
- Consumes: the chart and values of Task 4; the image.
- Produces: `test-kind.sh <image>`, which uses the kind cluster `dashboard-chart-test`, creates it if needed and removes it only if it created it.

- [ ] **Step 1: Write `test-kind.sh`.** Load the image; run Postgres in a namespace of its own; create the namespace `dashboard` with `pod-security.kubernetes.io/enforce=restricted`; make the four secrets in one Secret with `--from-file`, from files that end in a line end; install with `replicas=2`, `gateway.enabled=false`, `image.pullPolicy=Never`, `--wait`. Check: two ready pods; `helm test` passes; through a port-forward, `/login` answers 200 and `/auth/session` holds the environment name; after replacing the credentials in the Secret, the new content reaches the pod's volume (wait up to 2 minutes; the image has no shell, so read it from the node with `docker exec … cat /var/lib/kubelet/pods/<uid>/volumes/…`). On failure print the pods, events and logs.
- [ ] **Step 2: Run it.** `bash deploy/helm/test-kind.sh cyoda-env-dashboard:test`. Expected: PASS. Fix the chart where it does not, and add what was missing to `test-render.sh` if it can be seen there.
- [ ] **Step 3: Write the chart's README**, only what is particular to Helm: prerequisites, creating the Secret from files, installing with a values file, the table of values, Gateway and Ingress (60 seconds, 10 MiB), replicas and database connections, private CA, GitOps (nothing is generated), which secret needs `kubectl rollout restart` (all but the credentials), upgrade, removal.
- [ ] **Step 4: Add it to the job `install`**, with `helm/kind-action@ea822c7bf1874f08e5a491df991c228edffc3376 # v1.15.2` making the cluster `dashboard-chart-test` on Kubernetes 1.31. Commit. `test: install the chart on a cluster in CI`

---

### Task 6: Releasing

**Files:**
- Create: `.github/workflows/release.yml`, `.github/workflows/release-chart.yml`, `scripts/release-version.sh`, `scripts/release-version.test.sh`, `RELEASING.md`
- Modify: `.github/workflows/ci.yml` (`workflow_call` trigger; run the new test in the job `backend`)

**Interfaces:**
- Consumes: `deploy/docker/test.sh`, `deploy/helm/test-render.sh`, the build arguments.
- Produces: `release-version.sh <tag> <prefix>`: prints the version, or fails with a reason.

Action pins: `docker/setup-qemu-action@99012661954931238ded8c8b007157a8430204e1 # v4.4.0`, `docker/setup-buildx-action@f87e5991a6d7451dcb8d9637bfbc97413f497069 # v4.4.1`, `docker/login-action@8aa5831fb8d48d8f76594c7ddde61ae58019f550 # v4.8.0`, `docker/build-push-action@c3c9e263c25d99ce0380d002d59b67737d91b0dc # v7.4.0`, `sigstore/cosign-installer@881c63bd87e38389154debd8331404ce7ca8a3ab # v4.1.4`, `anchore/sbom-action@dfcb83b97731532d72be422cbc51ee64adb6fd56 # v0.24.4`, `aquasecurity/trivy-action@ed142fd0673e97e23eac54620cfb913e5ce36c25 # v0.36.0`, `helm/chart-releaser-action@92c6b97fa9f664492a2592e0d1d80bc6bf378957 # v1.9.0`.

- [ ] **Step 1: Write the failing test of `release-version.sh`.** `v0.1.0 v` → `0.1.0`; `v0.2.0-rc.1 v` → `0.2.0-rc.1`; `cyoda-env-dashboard-0.1.0 cyoda-env-dashboard-` → `0.1.0`; refused: `v1`, `v01.0.0`, `v1.0.0+build`, `0.1.0 v`, `v1.0.0-`, an empty tag. Run: FAIL. Write the script. Run: PASS.
- [ ] **Step 2: Write `release.yml`** (on tags `v*`; a concurrency group of its own that never cancels). Jobs in order:
  1. `check`: the version; the commit is an ancestor of `origin/main`; fail if a published GitHub release of this tag exists.
  2. `ci`: `uses: ./.github/workflows/ci.yml`.
  3. `image` (`packages: write`, `id-token: write`): if the version tag already exists on ghcr.io, take its digest and skip the build and push. Otherwise build both platforms with `VERSION`, short `COMMIT` and `BUILD_TIME` = `git show -s --format=%cI`, and push by digest without a tag. Then for the digest: `version` on both platforms equals the expected line; `deploy/docker/test.sh`; `cosign sign --yes`; an SPDX SBOM through `cosign attest`; Trivy (`CRITICAL,HIGH`, `exit-code: 0`, `ignore-unfixed: true`) into the summary. Last, `docker buildx imagetools create` puts the version tag on the digest.
  4. `publish` (`contents: write`): a GitHub release with generated notes and the digest, `--prerelease` when the version has a suffix, with `compose.yaml`, `example.env` with `DASHBOARD_VERSION=<version>` filled in, and `compose-README.md`. It is made as a draft with its files and then published; a draft left by an earlier run is replaced. For the notes, the previous tag is the last `v*` tag, never a chart tag.
- [ ] **Step 3: Write `release-chart.yml`** (on tags `cyoda-env-dashboard-*`; `contents: write`): the tag's version equals `version` in `Chart.yaml`; the commit is on `main`; `docker buildx imagetools inspect` finds the image of `appVersion`; `test-render.sh`; `helm package` into `.cr-release-packages`; chart-releaser with `skip_packaging: true` and `mark_as_latest: false`; then, for up to 10 minutes, `helm pull` of that version from the public repository until it succeeds, else fail.
- [ ] **Step 4: Check without publishing.** `actionlint`. Run the build with `--output type=cacheonly`, the fill-in of `example.env`, and `helm package` by hand. The workflows themselves first run at the first release; say so in the pull request.
- [ ] **Step 5: Write `RELEASING.md`:** the steps for the image and the chart; the pull request between them that raises `version` and `appVersion`; repeating a failed run; a bad version is followed by the next number; the one-time set-up (`gh-pages` is done, checking that the package on ghcr.io is public is not).
- [ ] **Step 6: Commit** and open the pull request with Tasks 1 to 6. `ci: publish the image and the chart from tags`

---

### Task 7: The first release

Starts after Paul has merged the pull request. Paul pushes both tags, the chart's after the image's release is published, and checks that the package is public.

**Files:**
- Modify: `README.md`, `RELEASING.md` (package is public: done), and whatever the walk-through shows to be wrong

- [ ] **Step 1: Check what was published,** without being logged in to ghcr.io: both platforms of the image, the `cosign verify` of `docs/installing.md`, the release's three files, `helm pull` of the chart, and that the image's release is the one marked "Latest".
- [ ] **Step 2: Walk through Compose** in a folder outside the repository, from the published documentation alone, against the demo's provider and cyoda-go (`deploy/local/demo/setup.sh up zitadel`, which leaves port 5180 free; its files are in `deploy/local/secrets/demo/`). ada signs in and sees the models; bob is refused; the Version dialog shows `0.1.0`.
- [ ] **Step 3: Walk through Helm** the same way on kind, with a port-forward on 5180. The node joins `dashboard-demo-net`, and CoreDNS answers `auth.localtest.me` and the cyoda name with the containers' addresses. Same three results. Remove the cluster and the demo.
- [ ] **Step 4: Change the README.** "Installing it" comes first, with Compose, Helm and Cloud Run in a few lines each and links to `docs/installing.md`; running from source comes after it, and "Deploying it" goes. Add `deploy/docker/`, `deploy/helm/` and `RELEASING.md` to the layout.
- [ ] **Step 5: Commit** and open the second pull request. `docs: the README starts with installing a release`
