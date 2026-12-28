# The dashboard with Helm

Runs a released dashboard on a Kubernetes cluster.

This page holds only what is particular to Helm. Read these two first:

- [Installing the dashboard](https://github.com/Cyoda/cyoda-env-dashboard/blob/main/docs/installing.md):
  what is common to all ways of installing it.
- [Connecting an environment](https://github.com/Cyoda/cyoda-env-dashboard/blob/main/docs/connecting-an-environment.md):
  what cyoda-go and the sign-in provider must provide, and every setting.

All names below are invented. The release is called `dashboard`, in a namespace
`dashboard`.

## Prerequisites

- Kubernetes 1.31 or later.
- Helm 3.16 or later, also 4.
- An empty Postgres database and its address, as in
  [Database](https://github.com/Cyoda/cyoda-env-dashboard/blob/main/docs/installing.md#database).
  The chart does not install Postgres.
- A Gateway and the resources of the Gateway API, or an Ingress controller. HTTPS
  ends there.

The pods must reach the sign-in provider, cyoda-go and Postgres. The chart makes no
NetworkPolicy; if your cluster has some, allow these.

## 1. Secrets

The environment
[hands over three files](https://github.com/Cyoda/cyoda-env-dashboard/blob/main/docs/connecting-an-environment.md#3-the-files-to-hand-over).
The values of `dashboard.env` are not secret and go into step 2. The other two are
secrets.

The chart never makes a Secret. It refers to one, or several, that you make. Four
files go into it:

| File | Where it comes from |
| --- | --- |
| `cyoda-credentials.json` | Handed over by the environment |
| `oidc-client-secret` | Handed over by the environment, too |
| `session-key` | You make it: [Session key](https://github.com/Cyoda/cyoda-env-dashboard/blob/main/docs/installing.md#session-key) |
| `database-url` | You write it: [Database](https://github.com/Cyoda/cyoda-env-dashboard/blob/main/docs/installing.md#database) |

In the folder with these files:

```bash
kubectl create namespace dashboard
kubectl -n dashboard create secret generic acme-dashboard \
  --from-file=cyoda-credentials.json \
  --from-file=oidc-client-secret \
  --from-file=session-key \
  --from-file=database-url
```

The keys in the Secret are now the names of the files, which the chart expects. For
other keys, set `existingSecretKey` next to `existingSecret`.

The namespace may enforce the "restricted" Pod Security Standard; the pods meet it.

## 2. Values

Put your values into a file `values.yaml`. Those of `dashboard.env` go here:

| In `dashboard.env` | Value |
| --- | --- |
| `DASHBOARD_OIDC_CLIENT_ID` | `oidc.clientId` |
| `DASHBOARD_OIDC_SCOPES`, if it is there | `oidc.scopes` |
| `DASHBOARD_ACCESS_CLAIM` | `access.claim` |
| `DASHBOARD_ACCESS_VALUE` | `access.value` |

Also set `cyoda.issuer` if the `CYODA_JWT_ISSUER` of the cyoda-go instance is not
`cyoda`. Otherwise cyoda-go refuses every request of the dashboard.

This is all that is always required:

```yaml
publicUrl: https://dashboard.acme.example
environmentName: Acme production

cyoda:
  url: http://cyoda.acme.svc:8080
  tenant: acme
  credentials:
    existingSecret: acme-dashboard

oidc:
  issuer: https://idp.acme.example
  clientId: dashboard-acme
  clientSecret:
    existingSecret: acme-dashboard

access:
  claim: /roles
  value: dashboard-admin

session:
  key:
    existingSecret: acme-dashboard

postgres:
  existingSecret: acme-dashboard

gateway:
  parentRefs:
    - name: acme-gateway
      namespace: gateways
```

If a required value is missing or cannot work, Helm stops with a message that names
it. The file holds no secret. All values are [listed below](#all-values).

## 3. Install

```bash
helm repo add cyoda-env-dashboard https://cyoda.github.io/cyoda-env-dashboard
helm repo update
helm search repo cyoda-env-dashboard/cyoda-env-dashboard
```

The last command shows the newest version of the chart, under `CHART VERSION`. Put it
in place of `<version>`:

```bash
helm install dashboard cyoda-env-dashboard/cyoda-env-dashboard --version <version> \
  -n dashboard -f values.yaml --wait
helm test dashboard -n dashboard
```

At the end, the installation prints the two addresses that the sign-in provider must
allow. `helm test` starts a small pod with `curl` from Docker Hub, which asks the
dashboard whether it is ready. Ready does not mean that cyoda-go and the provider can
be reached; signing in shows that.

If the pods do not become ready, their events and their log name the reason:

```bash
kubectl -n dashboard describe pods -l app.kubernetes.io/instance=dashboard
kubectl -n dashboard logs -l app.kubernetes.io/instance=dashboard
```

## Routing

Whatever stands in front of the dashboard must allow requests that take 60 seconds
and bodies of 10 MiB. The chart sets neither, because each controller has its own
way to do so.

**Gateway**, the default. The chart makes an HTTPRoute for the Gateway in
`gateway.parentRefs`. That Gateway needs an HTTPS listener that accepts the host and
routes from this namespace.

**Ingress.** Also switch the Gateway off, which is on by default:

```yaml
gateway:
  enabled: false
ingress:
  enabled: true
  className: acme
  annotations:
    # This one is for ingress-nginx, which allows 1 MiB otherwise.
    nginx.ingress.kubernetes.io/proxy-body-size: 10m
  tls:
    - hosts: [dashboard.acme.example]
      secretName: acme-tls
```

**Neither**, with `gateway.enabled: false` alone. Route to the Service yourself; it
listens on port 80. To try the dashboard without any routing, use
`publicUrl: http://localhost:5180`. The installation then prints the command that
forwards this port.

The host of the route is that of `publicUrl`. If that is an IP address, which cannot
be the host of a route, set `gateway.hostnames` or `ingress.host`.

## Replicas

One replica is the default. More are safe, because the sessions are in Postgres. With
two or more, the chart also makes a PodDisruptionBudget that keeps one running while
nodes are drained.

Each replica opens at most 5 connections to Postgres. During an upgrade, old and new
pods run side by side, so allow 10 for each replica.

## Private certificate authority

If the certificate of the provider, of cyoda-go or of Postgres comes from an authority
of your own, see
[Private certificate authority](https://github.com/Cyoda/cyoda-env-dashboard/blob/main/docs/installing.md#private-certificate-authority).
It has the values for this chart.

## GitOps

The chart generates nothing and asks the cluster nothing, so it renders the same each
time, also with Argo CD or `helm template`. Keep `values.yaml` in your repository. Let
the tool that you use for secrets make the Secret of step 1, with the same keys.

## Changing a value or replacing a secret

After a change of `values.yaml`, run the command of [Upgrading](#upgrading) with the
version that you have.

To replace a file in the Secret and keep the others, here the credentials for
cyoda-go:

```bash
kubectl create secret generic acme-dashboard --from-file=cyoda-credentials.json \
  --dry-run=client -o json |
  kubectl -n dashboard patch secret acme-dashboard --patch-file /dev/stdin
```

| Replaced file | What to do then |
| --- | --- |
| `cyoda-credentials.json` | Nothing. It reaches the running pods by itself, usually within two minutes |
| `oidc-client-secret`, `session-key`, `database-url` | Restart the pods, which read these at their start only |

```bash
kubectl -n dashboard rollout restart deployment/dashboard-cyoda-env-dashboard
kubectl -n dashboard rollout status deployment/dashboard-cyoda-env-dashboard
```

The order of the steps for a rotation is in
[Rotation](https://github.com/Cyoda/cyoda-env-dashboard/blob/main/docs/connecting-an-environment.md#8-rotation).

## Upgrading

The chart has versions of its own. This shows them, each with the version of the
dashboard that it installs:

```bash
helm repo update
helm search repo cyoda-env-dashboard/cyoda-env-dashboard --versions
```

Then, with the version you chose:

```bash
helm upgrade dashboard cyoda-env-dashboard/cyoda-env-dashboard --version <version> \
  -n dashboard -f values.yaml --wait
```

To go back, do the same with the old version. The sessions are kept.

## Removing

```bash
helm uninstall dashboard -n dashboard
kubectl -n dashboard delete secret acme-dashboard
```

Then drop the database, and retire the client and the key at the provider and in
cyoda-go if nothing else uses them.

## All values

[`values.yaml`](https://github.com/Cyoda/cyoda-env-dashboard/blob/main/deploy/helm/cyoda-env-dashboard/values.yaml)
describes each value. The last column of this table names the setting in
[Settings](https://github.com/Cyoda/cyoda-env-dashboard/blob/main/docs/connecting-an-environment.md#7-settings)
that explains it further. A default "backend" is the one given there.

| Value | Default | Setting |
| --- | --- | --- |
| `publicUrl` | required | `DASHBOARD_PUBLIC_URL` |
| `environmentName` | required | `DASHBOARD_ENVIRONMENT_NAME` |
| `cyoda.url` | required | `DASHBOARD_CYODA_URL` |
| `cyoda.tenant` | required | `DASHBOARD_CYODA_TENANT` |
| `cyoda.issuer` | backend | `DASHBOARD_CYODA_ISSUER` |
| `cyoda.credentials.existingSecret` | required | `DASHBOARD_CYODA_CREDENTIALS_FILE` |
| `cyoda.credentials.existingSecretKey` | `cyoda-credentials.json` | |
| `oidc.issuer` | required | `DASHBOARD_OIDC_ISSUER` |
| `oidc.clientId` | required | `DASHBOARD_OIDC_CLIENT_ID` |
| `oidc.scopes` | backend | `DASHBOARD_OIDC_SCOPES` |
| `oidc.displayName` | backend | `DASHBOARD_OIDC_DISPLAY_NAME` |
| `oidc.clientSecret.existingSecret` | required | `DASHBOARD_OIDC_CLIENT_SECRET_FILE` |
| `oidc.clientSecret.existingSecretKey` | `oidc-client-secret` | |
| `access.claim` | required | `DASHBOARD_ACCESS_CLAIM` |
| `access.value` | required | `DASHBOARD_ACCESS_VALUE` |
| `access.recheck` | backend | `DASHBOARD_ACCESS_RECHECK` |
| `session.key.existingSecret` | required | `DASHBOARD_SESSION_KEY_FILE` |
| `session.key.existingSecretKey` | `session-key` | |
| `session.idle` | backend | `DASHBOARD_SESSION_IDLE` |
| `session.max` | backend | `DASHBOARD_SESSION_MAX` |
| `postgres.existingSecret` | required | `DASHBOARD_DATABASE_URL_FILE` |
| `postgres.existingSecretKey` | `database-url` | |

These are about Kubernetes only:

| Value | Default | Meaning |
| --- | --- | --- |
| `replicas` | `1` | Number of pods |
| `image.repository` | `ghcr.io/cyoda/cyoda-env-dashboard` | For a copy in a registry of your own |
| `image.tag` | the chart's `appVersion` | May have a digest: `<version>@sha256:...` |
| `image.pullPolicy` | `IfNotPresent` | |
| `imagePullSecrets` | `[]` | For a registry of your own |
| `resources` | 50m CPU and 64 MiB; at most 256 MiB | Requests and limits |
| `gateway.enabled` | `true` | Make an HTTPRoute |
| `gateway.parentRefs` | required with a Gateway | The Gateway to use |
| `gateway.hostnames` | the host of `publicUrl` | |
| `ingress.enabled` | `false` | Make an Ingress |
| `ingress.className` | none | The Ingress controller to use |
| `ingress.host` | the host of `publicUrl` | |
| `ingress.annotations`, `ingress.tls` | none | As in an Ingress |
| `service.type` | `ClusterIP` | Or `NodePort`, `LoadBalancer` |
| `podDisruptionBudget.enabled` | `true` | Has an effect with two or more replicas only |
| `podDisruptionBudget.minAvailable` | `1` | |
| `serviceAccount.create` | `true` | The pods get no token for it |
| `serviceAccount.name`, `serviceAccount.annotations` | the release's full name, none | |
| `extraEnv` | `[]` | More environment variables, as `{name, value}` or `{name, valueFrom}` |
| `extraVolumes`, `extraVolumeMounts` | `[]` | More volumes, and where the dashboard sees them |
| `podAnnotations`, `podLabels` | `{}` | |
| `nodeSelector`, `tolerations`, `affinity` | none | Where the pods may run |
| `nameOverride`, `fullnameOverride` | none | Other names for the objects |
| `enabled` | not set | Only for the `condition` of a chart that depends on this one; no effect here |
