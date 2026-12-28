# Installing the dashboard

This document is for the person who installs a released dashboard. It holds what
is common to all ways of installing it. The page of each way holds the rest.

All names and values below are invented. The tenant is `acme`; the dashboard is
reached at `https://dashboard.acme.example`.

## Choosing

The dashboard is one image, `ghcr.io/cyoda/cyoda-env-dashboard`, for
`linux/amd64` and `linux/arm64`. There are three ways to run it:

| Way | Choose it for | Postgres | Described in |
| --- | --- | --- | --- |
| Docker Compose | One machine with Docker | Included | [deploy/docker/README.md](../deploy/docker/README.md) |
| Helm | A Kubernetes cluster | You provide it | [deploy/helm/cyoda-env-dashboard/README.md](../deploy/helm/cyoda-env-dashboard/README.md) |
| Cloud Run | Google Cloud without a cluster | You provide it | [Below](#cloud-run) |

The versions are listed under
[releases](https://github.com/Cyoda/cyoda-env-dashboard/releases). An image has
the tag of its exact version, such as `0.1.0`. There is no `latest`, so a
dashboard never changes its version by itself.

## Before you start

Carry out sections 1 to 4 of
[Connecting an environment](connecting-an-environment.md), or have them carried
out by the person who runs the environment. You then have the files of its
section 3 and these facts:

- the address at which people will reach the dashboard; the client at the
  sign-in provider must allow it;
- the provider's issuer address;
- the address of cyoda-go, its tenant and its `CYODA_JWT_ISSUER`.

Every setting is listed in
[section 7](connecting-an-environment.md#7-settings) of that document.

Read its warning too: everybody the dashboard admits can change any entity and any
workflow of the tenant.

You make two more secrets yourself, the session key and the database address.
None of the secrets has a default.

## Session key

The dashboard encrypts the provider's refresh tokens with this key before it
stores them. To make it:

```bash
(umask 077 && openssl rand -base64 32 > session-key)
```

Make a new one for each dashboard. All instances of one dashboard need the same
key. If you replace it, people have to sign in again.

## Database

The dashboard keeps its sessions in Postgres and nothing else, so the database
stays small and needs no backup. It is tested with Postgres 17.

The Compose file brings its own Postgres; its README makes the password and the
address. For the other ways, make a login and an empty database that belongs to
it, here in `psql`:

```sql
CREATE ROLE dashboard LOGIN;
\password dashboard
GRANT dashboard TO CURRENT_USER;
CREATE DATABASE dashboard OWNER dashboard;
```

A superuser does not need the `GRANT`. Any other administrator does, which is
usual at a managed Postgres service.

The dashboard makes its table itself. The address goes into a file, because it
holds the password:

```
postgres://dashboard:<password>@db.acme.example:5432/dashboard?sslmode=verify-full
```

- **Password.** Special characters must be percent-encoded in the address: `@`
  is written `%40`, `/` is `%2F` and `%` is `%25`. A password made with
  `openssl rand -hex 24` has none.
- **Encryption.** With `sslmode=verify-full` the connection is encrypted and the
  certificate of the server is checked. If it does not come from a public
  authority, see [Private certificate authority](#private-certificate-authority).
  Without `sslmode`, the connection falls back to an unencrypted one if the server
  offers no encryption.
- **Connections.** Each instance opens at most 5. Allow 5 times the number of
  instances, and count those that run side by side during an upgrade.

## HTTPS

`DASHBOARD_PUBLIC_URL` must be an `https` address; `http` works for `localhost`
only. The dashboard itself speaks plain HTTP, on port 8080 in its container.
HTTPS ends in front of it: at your reverse proxy, at the Gateway or Ingress of
the cluster, or at Cloud Run.

Whatever stands there must allow requests that take 60 seconds and bodies of
10 MiB. Many allow less unless told otherwise.

## Private certificate authority

The dashboard accepts certificates from the public authorities. If the
certificate of the provider, of cyoda-go or of Postgres comes from another one,
give the dashboard the certificate of that authority: mount a folder with it at
`/etc/dashboard/ca`, and set `SSL_CERT_DIR` to that folder. Public authorities
still work. This is for an authority of your own, and also for managed Postgres
services that use an authority of their vendor; those offer its certificate for
download.

The files are in PEM format (`-----BEGIN CERTIFICATE-----`). Any user must be able
to read them; a file that cannot be read is passed over without a message.
Certificates are not secret, but never put the authority's private key there.

First check that you have the right certificate, here for the provider. With
`--capath /dev/null`, `curl` leaves out the authorities that your machine knows:

```bash
curl --cacert acme-ca.crt --capath /dev/null \
  https://idp.acme.example/.well-known/openid-configuration
```

### With Compose

Put the certificate into a folder `ca` next to `compose.yaml`:

```bash
mkdir -p ca
cp acme-ca.crt ca/
chmod 755 ca
chmod 644 ca/*.crt
```

Put this into `compose.override.yaml`, or add it to the service if you have that
file already:

```yaml
services:
  cyoda-env-dashboard:
    environment:
      SSL_CERT_DIR: /etc/dashboard/ca
    volumes:
      - ./ca:/etc/dashboard/ca:ro
```

Then run `docker compose up -d --wait`.

### With Helm

Put the certificate into a ConfigMap, in the namespace of the dashboard, here
`dashboard`:

```bash
kubectl -n dashboard create configmap acme-ca --from-file=acme-ca.crt
```

Add this to your values:

```yaml
extraEnv:
  - name: SSL_CERT_DIR
    value: /etc/dashboard/ca
extraVolumes:
  - name: ca
    configMap:
      name: acme-ca
extraVolumeMounts:
  - name: ca
    mountPath: /etc/dashboard/ca
    readOnly: true
```

### If it does not work

The dashboard reads the certificates once, so restart it after a change of the
files. With Compose:

```bash
docker compose up -d --wait --force-recreate cyoda-env-dashboard
```

With Helm, using the name that `kubectl -n dashboard get deployments` shows:

```bash
kubectl -n dashboard rollout restart deployment/<name>
```

A missing certificate shows in these ways; the messages do not name it:

| Certificate of | What you see |
| --- | --- |
| The provider | The login page says the provider is unavailable, and the log says `provider unavailable: discovery failed` |
| cyoda-go | People can sign in, but requests answer 502 with the code `cyoda_unreachable` |
| Postgres, with `sslmode=verify-full` | The dashboard does not start, and the log says `DASHBOARD_DATABASE_URL_FILE` and `the connection to the database failed` |

People's browsers open the provider's pages too, so they must trust the authority
as well.

## Cloud Run

Cloud Run does not pull images from `ghcr.io`. Bring the image into Artifact
Registry in one of two ways. The project here is `acme-project`, the region
`europe-west1`. For `<version>`, take one from the
[releases](https://github.com/Cyoda/cyoda-env-dashboard/releases).

- **A remote repository** fetches each version when it is first used:

  ```bash
  gcloud artifacts repositories create ghcr \
    --project=acme-project --location=europe-west1 \
    --repository-format=docker --mode=remote-repository \
    --remote-docker-repo=https://ghcr.io
  ```

  The image is then
  `europe-west1-docker.pkg.dev/acme-project/ghcr/cyoda/cyoda-env-dashboard:<version>`.

- **A copy** in a Docker repository that you have already, here `images`:

  ```bash
  VERSION=<version>
  gcloud auth configure-docker europe-west1-docker.pkg.dev
  docker buildx imagetools create \
    -t "europe-west1-docker.pkg.dev/acme-project/images/cyoda-env-dashboard:$VERSION" \
    "ghcr.io/cyoda/cyoda-env-dashboard:$VERSION"
  ```

  The copy has the same digest. The signatures stay at `ghcr.io`, so check them
  there.

Then follow [the section on Cloud Run](../apps/backend/README.md#cloud-run) in the
README of the backend. It says how to set up secrets, probes and limits.

## Checking the signature

The release workflow of this repository signs each image. To check that an image
comes from there, you need [cosign](https://docs.sigstore.dev/cosign/) 3 or later;
older versions do not find the signature. `<version>` is the one that you install:

```bash
VERSION=<version>
cosign verify "ghcr.io/cyoda/cyoda-env-dashboard:$VERSION" \
  --certificate-identity-regexp '^https://github.com/Cyoda/cyoda-env-dashboard/\.github/workflows/release\.yml@refs/tags/v' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

It fails if there is no such signature. Otherwise it prints the digest of the image
as `docker-manifest-digest`.

A tag can be moved to another image, a digest cannot. To run exactly the image that
you checked, add its digest to the version: `<version>@sha256:...`. With Compose, that
is the value of `DASHBOARD_VERSION`; with Helm, that of `image.tag`.

### What the image contains

The workflow also signs a list of the packages in the image, an SBOM in the format
SPDX. This checks its signature and writes the list into `sbom.spdx.json`. It needs
[jq](https://jqlang.org), and `VERSION` from above:

```bash
cosign verify-attestation "ghcr.io/cyoda/cyoda-env-dashboard:$VERSION" \
  --type spdxjson \
  --certificate-identity-regexp '^https://github.com/Cyoda/cyoda-env-dashboard/\.github/workflows/release\.yml@refs/tags/v' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com |
  jq -s '.[0].payload | @base64d | fromjson | .predicate' > sbom.spdx.json
```

If the check fails, cosign says so and the file stays empty.

## Upgrading and going back

Read the notes of the
[releases](https://github.com/Cyoda/cyoda-env-dashboard/releases) in between, then
change the version. The README
[of Compose](../deploy/docker/README.md#upgrading) and that
[of the chart](../deploy/helm/cyoda-env-dashboard/README.md#upgrading) say how. The
version that runs is shown in the menu of the signed-in person, under Version, and
in the log line `the dashboard is ready`.

You can go back to an older version in the same way. The database holds only
sessions, so nothing else can be lost. If an older version cannot use the
database, give it an empty one; at worst, people have to sign in again.
