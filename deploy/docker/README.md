# The dashboard with Docker Compose

Runs a released dashboard, with a Postgres for its sessions, on one machine.
You need Docker with Compose 2.17 or later, also 5, `curl` and `openssl`.
`docker compose version` shows yours.

This page holds only what is particular to Compose. Read these two first:

- [Installing the dashboard](https://github.com/Cyoda/cyoda-env-dashboard/blob/main/docs/installing.md):
  what is common to all ways of installing it.
- [Connecting an environment](https://github.com/Cyoda/cyoda-env-dashboard/blob/main/docs/connecting-an-environment.md):
  what cyoda-go and the sign-in provider must provide, and every setting.

## 1. Download

Download the files of the newest release into a folder of their own:

```bash
mkdir cyoda-env-dashboard && cd cyoda-env-dashboard
curl -fLO "https://github.com/Cyoda/cyoda-env-dashboard/releases/latest/download/compose.yaml"
curl -fLO "https://github.com/Cyoda/cyoda-env-dashboard/releases/latest/download/example.env"
cp example.env .env
```

For another version from the
[releases](https://github.com/Cyoda/cyoda-env-dashboard/releases), write
`download/v<version>` instead of `latest/download` in both addresses.

## 2. Settings

Fill in the first part of `.env`; each setting is explained there. In the
files of a release, `DASHBOARD_VERSION` is filled in already. The environment
[hands over three files](https://github.com/Cyoda/cyoda-env-dashboard/blob/main/docs/connecting-an-environment.md#3-the-files-to-hand-over);
copy the values of `dashboard.env` into `.env`. The other two are secrets (step
3). If a required setting is missing, the start stops with a message that names
it.

To try it on your own machine, use
`DASHBOARD_PUBLIC_URL=http://localhost:5180`. If you change `DASHBOARD_PORT`,
change the port in this address too.

On Linux, the container must run as the owner of the secret files, which only
their owner may read. If that is you:

```bash
printf 'DASHBOARD_UID=%s\nDASHBOARD_GID=%s\n' "$(id -u)" "$(id -g)" >> .env
```

With rootless Docker, set both to `0` instead: there, user 0 in a container is
you on the machine, with no more rights than you have.

## 3. Secrets

Secrets are files in the folder `secrets`:

| File | Where it comes from |
| --- | --- |
| `oidc-client-secret` | Handed over by the environment |
| `cyoda-credentials.json` | Handed over by the environment, too |
| `session-key` | Made below |
| `postgres-password` | Made below |
| `database-url` | Made below; it holds the same password |

```bash
mkdir -m 700 secrets
(
  umask 077
  openssl rand -base64 32 > secrets/session-key
  openssl rand -hex 24 > secrets/postgres-password
  printf 'postgres://dashboard:%s@postgres:5432/dashboard?sslmode=disable\n' \
    "$(cat secrets/postgres-password)" > secrets/database-url
)
```

Copy `oidc-client-secret` and `cyoda-credentials.json` into the folder as well,
and give them the same mode:

```bash
chmod 600 secrets/*
```

## 4. Start

```bash
docker compose up -d --wait
```

The command ends when the dashboard is healthy. If it does not become healthy,
`docker compose logs cyoda-env-dashboard` names the setting at fault. Healthy does not
mean that cyoda-go and the provider can be reached; signing in shows that.

The dashboard listens on `127.0.0.1` only, and starts again with Docker.

## cyoda-go in another Compose project

If cyoda-go runs in Docker on the same machine, let the dashboard join its
network. Find the network's name with `docker network ls`, and put this into a
file `compose.override.yaml` next to `compose.yaml`, here for the network
`acme_default`:

```yaml
services:
  cyoda-env-dashboard:
    networks:
      cyoda: {}
networks:
  cyoda:
    name: acme_default
    external: true
```

`DASHBOARD_CYODA_URL` is then the name of cyoda-go's service or container on that
network and the port it listens on there, such as `http://cyoda:8080`. If the
provider runs in Docker too, read
[The issuer address](https://github.com/Cyoda/cyoda-env-dashboard/blob/main/docs/connecting-an-environment.md#5-the-issuer-address).

## HTTPS

For anyone but yourself, put your own reverse proxy with HTTPS in front of the
dashboard, and set `DASHBOARD_PUBLIC_URL` to its address, such as
`https://dashboard.acme.example`. Where it passes requests on to depends on
where it runs:

- Directly on the same machine: `http://127.0.0.1:5180`.
- In a container: `127.0.0.1` is then the proxy's own container. Let the
  dashboard join the proxy's network, with an override file as above, and use
  `http://cyoda-env-dashboard:8080`.

The proxy must allow requests that take 60 seconds and bodies of 10 MiB. Many
allow less unless told otherwise.

## Changing a setting or replacing a secret

After a change to `.env`, or after replacing any file in `secrets`, the
credentials file included:

```bash
docker compose up -d --wait --force-recreate cyoda-env-dashboard
```

The database keeps the password with which it was first started. To replace that
one, run `docker compose down --volumes`, make `postgres-password` and
`database-url` again, and start. Everybody then has to sign in again.

## Upgrading

Read the notes of the
[releases](https://github.com/Cyoda/cyoda-env-dashboard/releases) first. Then change
`DASHBOARD_VERSION` in `.env` and run `docker compose up -d --wait`. To go back, do
the same with the old version. The sessions are kept, unless the notes tell you to
remove the volume.

Another release may come with a changed `compose.yaml`. Download that of the new
version, and keep changes of your own in `compose.override.yaml`.

## Removing

```bash
docker compose down             # keeps the sessions
docker compose down --volumes   # removes them too
```

Then delete the folder. It holds secrets, so also retire the client and the key
at the provider and in cyoda-go if nothing else uses them.
