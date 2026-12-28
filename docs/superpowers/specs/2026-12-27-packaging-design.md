# Packaging: a published image, Compose and a Helm chart

**Status:** Approved by Paul, 2026-12-27
**Date:** 2026-12-27

Each decision is marked **[Paul]** (stated or confirmed by Paul) or **[call]** (the author's, open to
change).

## 1. Why

The dashboard already builds into one image, but nobody gets that image: CI builds it and throws it away,
there are no versions, and whoever wants to run the dashboard must clone this repository and build it.

We do not know who will adopt cyoda-go and its dashboard first, or on what they will run them. **[Paul]**
So the dashboard is offered in the ways cyoda-go itself is offered: an image, Compose and a Helm chart.
**[Paul]** Someone who installed cyoda-go in one of these ways should find the dashboard familiar.

## 2. Goals

1. An adopter runs a released version without cloning or building anything.
2. The same released image serves Compose, Kubernetes, and Cloud Run by hand.
3. What every adopter must provide is described once, for all ways of installing.
4. A running dashboard says which version it is.
5. CI installs with Compose and with Helm on every pull request, so that neither breaks unnoticed.

## 3. Non-goals

- **Terraform**, for any cloud. Paul deals with `cyoda-go-terraform` later. **[Paul]**
- **A Cloud Run recipe.** `apps/backend/README.md` says what the image needs there; this project only adds
  how to get the published image into Artifact Registry. **[Paul]** for leaving out the module, **[call]**
  for the paragraph.
- **Installing cyoda-go, the OIDC provider or, with Helm, Postgres.** They belong to the environment. **[call]**
- **A single binary for download, or the dashboard inside cyoda-go.** **[call]**
- **Changing the demo and the local runs.** `scripts/dashboard.sh` and `deploy/local/` keep building from
  source, on the same ports. **[call]**
- **New settings of the backend**, or a second way to give it secrets. **[call]**

## 4. What would make this a failure

- A default password, session key or other secret that adopters end up sharing.
- A release whose image never passed the tests, or one that runs on only one of its two platforms.
- An adopter is moved to a new version without having asked.
- A published chart or Compose file names an image that does not exist.
- The name of a private project that uses the dashboard appears in this public repository.

## 5. The image

- Published as `ghcr.io/cyoda/cyoda-env-dashboard:<version>`, for `linux/amd64` and `linux/arm64`.
- `apps/backend/Dockerfile` stays where it is and stays the only Dockerfile. Both build stages run on the
  builder's own platform and Go cross-compiles, so that nothing is compiled under emulation. **[call]**
- Tags are exact versions only. There is no `latest` tag, which differs from cyoda-go, and no `0` or `0.1`. The
  documentation shows how to pin by digest. **[call]**, shown to Paul.
- It carries the usual `org.opencontainers.image.*` labels: source, version, revision, created, licenses.

### The version

- The build takes three arguments: version, commit, and time. The time is that of the commit. **[call]**
- **Web pages:** the Version dialog in the person menu shows Version, Build Time and Commit. Commit replaces
  "Branch Name", which says nothing in a release. Without the arguments the dialog shows "development build"
  for the version and leaves the other two out, instead of today's invented "1.0.0", "main" and current time.
- **Backend:** `/dashboard version` prints the version and commit and exits 0, without any setting. The
  start-up log line carries both. **[call]**
- The version is not a secret: it is part of the web build, which anyone who reaches the dashboard can load. It is
  only not displayed before sign-in, and no route is added for it. **[call]**

## 6. Releasing

Versions follow SemVer, start at `0.1.0`, and are independent of cyoda-go's. **[call]**, shown to Paul. The
image and the chart are released by separate tags, as in cyoda-go.

**Image: tag `v<version>`.** A new workflow:

1. refuses a tag that is not SemVer, or whose commit is not on `main`;
2. runs all of the existing CI, by calling it, and goes on only if it passes;
3. builds both platforms and pushes them by digest, without a version tag;
4. tests that digest: `/dashboard version` on each platform, and the Compose test of section 10 on amd64;
5. signs the image with cosign (keyless) and attaches an SBOM, and puts a Trivy report into the job summary
   without failing on findings, all as cyoda-go does; **[call]**
6. puts the version tag on the tested digest, and creates the GitHub release with generated notes. Until then
   nothing is visible under the version, so a run that fails can be repeated. The Compose file, its example
   settings and its README are attached to the release, with this version filled in. A version with a suffix, such as `0.2.0-rc.1`, is marked as a pre-release.

**Chart: tag `cyoda-env-dashboard-<chart version>`.** A second workflow checks that the tag equals the version
in `Chart.yaml` and that the image named by `appVersion` exists, publishes with chart-releaser to GitHub
Pages, as cyoda-go does. The repository address is `https://cyoda.github.io/cyoda-env-dashboard`. The chart's
GitHub release is never marked "Latest". At the end the workflow fetches the chart from the public address, because
chart-releaser can skip a chart it believes unchanged and still succeed.

**Between the two**, one ordinary pull request raises `appVersion` and `version` in `Chart.yaml`. It is made by
hand; cyoda-go has a bot for this, which is not worth it here yet. **[call]** `Chart.yaml` starts with `0.1.0` for
both, so the first release needs no such pull request. The Compose file needs none at any release, because it takes
the version from the settings file.

A version that was published is never replaced. A bad one is followed by the next number. The first tag is
`v0.1.0-rc.1`, because some steps can only be tried by a real tag.

A new `RELEASING.md` holds these steps and the one-time set-up, the branch `gh-pages` with
GitHub Pages switched on for it (done on 2026-12-27), and, for Paul, after the first release check that the package on ghcr.io is public.

Workflows keep this repository's habits: actions pinned by commit, and each job with only the permissions it
needs.

## 7. Compose

`deploy/docker/compose.yaml`, with an example settings file and a short README beside it. The adopter
downloads them from the GitHub release; none of them needs the rest of the repository.

- **Services:** the dashboard from the published image, and Postgres for its sessions. **[Paul]**
- **Settings** come from an `.env` file that the adopter copies from the example. The image version is one of them, so
  an upgrade is a change of one line. The example lists the required
  settings first, then the optional ones with their defaults.
- **Secrets** are files in a `secrets` folder next to the Compose file: the two files the environment hands over,
  under the names `docs/connecting-an-environment.md` gives them, and the session key, the database password and
  the database address. The README gives the commands that make the last three. Nothing has a default; a
  missing file or required setting stops the start with a message that names it.
- **File permissions:** the files are mode 0600, so the container runs as their owner, whose user and group id are
  settings. The default is the image's own 65532.
- **Sessions** are kept in a named volume. Losing it only means that people sign in again.
- **Network:** the dashboard listens on `127.0.0.1` only, port 5180 unless changed. Postgres publishes no port.
  `http` works for `localhost` only, so anything else needs the adopter's own reverse proxy with HTTPS; the README
  says so and names what the proxy must allow: requests of 60 seconds and bodies of 10 MiB. No proxy is included.
  **[call]**
- **cyoda-go in another Compose project** is reached by joining its network. The README shows the few lines of an
  override file for that.
- **Hardening** is that of `deploy/local/compose.yaml`: read-only file system, no capabilities, no new
  privileges, health checks, images pinned.

## 8. Helm chart

`deploy/helm/cyoda-env-dashboard`, following the cyoda chart in names, structure, labels, helpers, values
schema and the way it is tested. Where that chart has a value for the same thing, this one has the same value name.

**What it renders:** a Deployment, a Service, a ServiceAccount, an HTTPRoute or an Ingress, a PodDisruptionBudget
when there is more than one replica, NOTES, and a `helm test` that asks `/health/ready`.

**What it leaves out**, because the dashboard has no use for it: StatefulSet, headless Service, migration job,
GRPCRoute, ServiceMonitor, autoscaler. NetworkPolicy is left out too, since what the dashboard must reach (the
provider, cyoda-go, Postgres) differs everywhere. **[call]**

**Values:**

- The dashboard's own settings get readable names in groups (`publicUrl`, `environmentName`, `cyoda.*`, `oidc.*`,
  `access.*`, `session.*`) that map one to one to the settings in `docs/connecting-an-environment.md`. The schema
  requires what the backend requires, so a mistake fails at install and not in a crashing pod. An unset optional
  value is not passed on, so defaults live in the backend alone.
- **Secrets are only referred to.** Four references, each `existingSecret` and `existingSecretKey`: the OIDC client
  secret, the cyoda credentials file, the session key and the database address. All are required and may name the
  same Secret. The chart never generates or renders a Secret, which also makes it safe with Argo CD. cyoda-go's
  chart generates some; here one more command in the guide replaces that machinery. **[call]**
- Secrets are mounted as whole volumes, not with `subPath`, so that a rotated credentials file reaches the running
  pod. The other three need a restart; the README gives the command.
- **Routing:** `gateway.enabled` is the default and needs `parentRefs`; `ingress.enabled` is the alternative; both at
  once is refused; neither is allowed. The host is taken from `publicUrl` unless hostnames are given. The README
  names the same 60 seconds and 10 MiB as for Compose.
- **Replicas** default to 1. More are safe: sessions are in Postgres, and creating the table takes a lock. The README
  gives the rule of 5 database connections per replica.
- The pod runs as non-root with a read-only file system, no capabilities and no service account token, and passes
  the "restricted" Pod Security Standard.
- **Probes:** liveness `/health/live`, readiness `/health/ready`. The start-up probe allows at least 60 seconds,
  because the program itself waits up to 30 for the database. Before a pod is told to stop, it sleeps for 5 seconds,
  so that it gets no new requests while it stops.

- **For what is not foreseen:** `extraEnv`, as in cyoda-go's chart, and `extraVolumes` with `extraVolumeMounts`.

`kubeVersion` is `>=1.31.0-0`. cyoda-go's chart has `>=1.31.0`, with which Helm 3.16 to 3.18 refuses the versions of
GKE and EKS: it takes a suffix such as `-gke.1000` for that of a pre-release. The chart starts at version `0.1.0`.

## 9. Documentation

- `docs/connecting-an-environment.md` stays the one description of what an environment provides, of all settings and
  of rotation. Where it speaks of the local run only, it also covers installed dashboards. With Compose, a replaced
  credentials file needs a restart, because each secret is a mount of a single file; the document says so.
- A new `docs/installing.md` starts there and holds what is common: choosing between Compose, Helm and Cloud Run,
  making the session key, the Postgres database, HTTPS, checking the image's signature, upgrading and going back.
  It links to the READMEs of the Compose file and the chart, which hold only what is particular to them.
- **A private certificate authority**, for the provider, cyoda-go or Postgres, is likely in companies. It needs no
  change of the backend: Go reads additional certificates from the directory in `SSL_CERT_DIR`. `docs/installing.md`
  shows this for Compose and Helm. **[call]**
- For Cloud Run it says that Cloud Run does not pull from `ghcr.io`: use an Artifact Registry remote repository or
  copy the image, then follow `apps/backend/README.md`.
- The README leads with installing a release; building from source moves below it. This change is merged only after the
  first release exists. It states the supported cyoda-go
  versions, as today.
- All examples use invented names.

## 10. Tests

On every pull request, against an image built from the branch:

- **Compose:** follow the README's own steps with throwaway secrets, start it, wait until it is healthy, and check
  that the login page is served and `/auth/session` answers with the environment name. Restart it and check that the
  session table is still there. Check that it does not start when a required setting is missing.
- **Helm, without a cluster:** lint, render and validate in Gateway mode, Ingress mode and with several replicas; check
  that the schema refuses each missing required value and both kinds of routing at once.
- **Helm, on a kind cluster** with a throwaway Postgres: install with two replicas in a namespace that enforces the
  "restricted" standard, run `helm test`, and make the same requests as for Compose. Routing is checked by rendering
  only; no gateway is installed. **[call]**
- **Version:** unit tests for the dialog with and without the build arguments, and for `/dashboard version`.
- **Private certificate authority:** one test shows that the documented set-up makes the image accept a server whose
  certificate comes from such an authority, and that public ones still work.
- **Both platforms:** the arm64 image is built on pull requests too, not only at a release.

Sign-in itself is not repeated here: the browser tests cover it with the same Dockerfile, on Zitadel and Keycloak.

## 11. Done when

`v0.1.0` and `cyoda-env-dashboard-0.1.0` are published, and both installs were followed once from the published
documentation alone, in a folder outside this repository, up to a person signed in and seeing the models. The builder
does this, with the demo's provider and cyoda-go, and a kind cluster for Helm. Pushing the tags is Paul's decision.

## 12. Left to the builder

Names of workflows, jobs, build arguments and values not named here; how CI jobs share the built image; the exact
resource requests; the split into pull requests, as long as each leaves `main` working.
