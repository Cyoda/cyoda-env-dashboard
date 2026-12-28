# Connecting an environment to the dashboard

This document is for the person who runs an environment (a cyoda-go instance and
the OIDC provider that signs its people in) and wants the dashboard to work
with it. It lists what the environment must provide, the exact cyoda-go
requests, the files to hand over, every setting, and how to replace the secrets
later. It holds for every dashboard: for one installed from a release, which
[Installing the dashboard](installing.md) describes, and for the local run, which
is built from this repository on your own machine (section 6).

All names and values below are invented. The tenant is `acme`; the dashboard is
reached at `https://dashboard.acme.example` (for the local run, at
`http://localhost:5180`).

## Read this first

Everybody the dashboard admits can change any entity and any workflow of the
tenant.
The dashboard calls cyoda-go with an on-behalf-of token. Such a token carries
the roles of the dashboard's cyoda client, never the roles of the person, and
cyoda-go has no per-person permissions. The only protection is the access rule
you configure (below): the claim and value a person's ID token must carry. Set
it to a role that only the people you trust have.

The dashboard creates nothing at the provider and nothing in cyoda-go, and it
never holds admin rights. You grant it access and hand over the results.

`scripts/dashboard.sh up demo` starts a complete example environment on your
machine. Its set-up, in `deploy/local/demo/`, carries out this document for
Zitadel and for Keycloak, so it shows what each step looks like with a real
provider.

## What the environment provides

| From | What |
| --- | --- |
| The OIDC provider | A confidential client, and a role or group that appears in the ID token |
| cyoda-go | An on-behalf-of client and a trusted key of its own, in the tenant that the instance serves |
| Postgres | An empty database and a login for it, described in [Installing the dashboard](installing.md#database). Compose and the local run bring their own |

## 1. The OIDC provider

Any provider that follows OIDC works; nothing in the dashboard is specific to
one. Create a client with these properties:

- Confidential: it has a client secret. The dashboard sends it with HTTP Basic
  (`client_secret_basic`), or in the request body if the provider's discovery
  document lists only `client_secret_post`.
- Grant: authorization code, with PKCE, and refresh tokens. Most providers need
  `offline_access` allowed for the client to issue refresh tokens.
- Callback (redirect) address: `<public URL>/auth/callback`, for example
  `https://dashboard.acme.example/auth/callback`.
- Post-logout address: `<public URL>/login`, for example
  `https://dashboard.acme.example/login`. Register it at the provider if the
  provider requires a list of allowed addresses. The dashboard sends the
  browser to the provider's end-session address with `client_id` and this
  `post_logout_redirect_uri`. It sends no ID token hint, because that would put
  a provider token into a browser address.
- The role (or group) that admits a person must be a claim of the ID token.
  The dashboard reads the claim again about every 5 minutes with the refresh
  token. If the provider returns no ID token on refresh, the dashboard reads the
  same claim from the userinfo endpoint instead, so the claim must be in that
  answer too.
- The dashboard shows the person's name from the ID token: `name`, else
  `preferred_username`, else `email`. If the ID token has none of them, it
  shows the person's id. Some providers put these claims into the ID token only
  when the client is set up so.
- If the provider issues no refresh token, the session ends at the first recheck
  and the person signs in again.

Anyone whose token does not carry the configured value is refused, even if the
provider signed them in.

## 2. cyoda-go

The instance must run in `jwt` mode (`CYODA_IAM_MODE=jwt`) and, for the
registration below, with `CYODA_IAM_TRUSTED_KEY_REGISTRATION_ENABLED=true` on
every node. cyoda-go 0.9.0 or later is required; the dashboard is tested
against 0.9.1. The settings and requests below are those of `cyoda help auth
trusted-keys` and `cyoda help auth clients` of cyoda-go 0.9.

You need a token with `ROLE_ADMIN` for the tenant, here in `ADMIN_TOKEN`.
`cyoda help auth integration` shows how the platform operator gets the first one
and how a tenant admin gets the next. Secrets go through standard input in the
commands below (`-H @-`), so that other users of the machine cannot read
them from the process list.

### The on-behalf-of client

```bash
curl -X POST "https://cyoda.example.com/api/clients?clientId=dashboard-obo&onBehalfOf=true" \
  -H @- <<<"Authorization: Bearer ${ADMIN_TOKEN}"
```

The answer holds `client_id` and `client_secret`. The secret is shown only once;
write it down now. Save the answer's two values for the credentials file below.

### The trusted key

Make a key pair where you build the credentials file. The private key goes into
the credentials file and nowhere else.

```bash
openssl genrsa -out dashboard-key.pem 2048
N=$(openssl rsa -in dashboard-key.pem -noout -modulus | cut -d= -f2 \
    | xxd -r -p | openssl base64 -A | tr '+/' '-_' | tr -d '=')

curl -X POST https://cyoda.example.com/api/oauth/keys/trusted \
  -H @- -H "Content-Type: application/json" \
  -d "{\"keyId\":\"dashboard-key-2026-12\",\"jwk\":{\"kty\":\"RSA\",\"n\":\"${N}\",\"e\":\"AQAB\"},\"validTo\":\"2027-12-01T00:00:00Z\"}" \
  <<<"Authorization: Bearer ${ADMIN_TOKEN}"
```

(`openssl genrsa` uses the public exponent 65537, which is `AQAB` in a JWK.)

Register it **without an `issuers` field**. When a key has `issuers`, cyoda-go
requires the assertion's `iss` claim to be one of them. The dashboard signs
assertions that carry `sub`, `caas_org_id`, `aud`, `iat` and `exp` and no `iss`,
so a key registered with `issuers` would refuse every exchange. `aud` is the
`CYODA_JWT_ISSUER` of the instance (`DASHBOARD_CYODA_ISSUER`); `caas_org_id` is
the tenant.

Keep `validTo` as the one you hand over in the credentials file (below), so the
dashboard can warn you before the key ends. cyoda-go accepts RSA keys only, of
2048 to 4096 bits. The `keyId` may use letters, digits, `.`, `_` and `-`.

## 3. The files to hand over

The environment hands over one folder. Give the files mode 0600 and the folder
mode 0700.

For an installed dashboard, the folder goes to the person who installs it. The
values of `dashboard.env` become settings there, and the other two files stay
secrets. The README [of Compose](../deploy/docker/README.md) and that
[of the Helm chart](../deploy/helm/cyoda-env-dashboard/README.md) say where each goes; for
Cloud Run, [the README of the backend](../apps/backend/README.md#cloud-run) does. For
the local run, the folder is `deploy/local/secrets/<target>/` (git-ignored), or the
one that `DASHBOARD_TARGET_FILES` names.

| File | Content |
| --- | --- |
| `dashboard.env` | `DASHBOARD_OIDC_CLIENT_ID`, `DASHBOARD_OIDC_SCOPES`, `DASHBOARD_ACCESS_CLAIM`, `DASHBOARD_ACCESS_VALUE`, one `KEY=value` per line |
| `oidc-client-secret` | The provider client's secret, nothing else |
| `cyoda-credentials.json` | The cyoda client and key, one JSON object (below) |

`dashboard.env`:

```
DASHBOARD_OIDC_CLIENT_ID=dashboard-acme
DASHBOARD_OIDC_SCOPES=openid profile email offline_access
DASHBOARD_ACCESS_CLAIM=/roles
DASHBOARD_ACCESS_VALUE=dashboard-admin
```

`DASHBOARD_OIDC_SCOPES` may be left out; the default is `openid profile email
offline_access`, and `openid` is always required. The script of the local run
accepts only these four keys and reads the file as data: nothing in it is run.

`oidc-client-secret` is the secret exactly as the provider shows it. Leading
and trailing blanks and line ends are ignored.

`cyoda-credentials.json` has five members. `privateKey` is the PEM text of the
private key (PKCS#1 `RSA PRIVATE KEY` or PKCS#8 `PRIVATE KEY`), `validTo` is the
end date of the trusted key in RFC 3339, and `keyId` and `validTo` are the
values you registered:

```json
{
  "clientId": "dashboard-obo",
  "clientSecret": "<the secret from the client request>",
  "keyId": "dashboard-key-2026-12",
  "privateKey": "-----BEGIN RSA PRIVATE KEY-----\n...\n-----END RSA PRIVATE KEY-----\n",
  "validTo": "2027-12-01T00:00:00Z"
}
```

To build it without typing the secret into a command line, put the secret into
a file `client-secret.txt` and run:

```bash
jq -n \
  --arg clientId dashboard-obo \
  --rawfile clientSecret client-secret.txt \
  --arg keyId dashboard-key-2026-12 \
  --rawfile privateKey dashboard-key.pem \
  --arg validTo 2027-12-01T00:00:00Z \
  '{clientId: $clientId, clientSecret: ($clientSecret | rtrimstr("\n")),
    keyId: $keyId, privateKey: $privateKey, validTo: $validTo}' \
  > cyoda-credentials.json
chmod 600 cyoda-credentials.json
rm client-secret.txt dashboard-key.pem
```

## 4. The access rule

`DASHBOARD_ACCESS_CLAIM` is a JSON Pointer (RFC 6901) into the claims of the ID
token, and `DASHBOARD_ACCESS_VALUE` is the value that admits a person. A person
is admitted when the pointed-to claim is:

- a string equal to the value,
- an array that contains the value, or
- an object that has the value as a key.

Both settings are required; the dashboard does not start with either empty. A
`/` inside a claim name is written `~1` and a `~` is written `~0`.

| Claims in the ID token | `DASHBOARD_ACCESS_CLAIM` | `DASHBOARD_ACCESS_VALUE` |
| --- | --- | --- |
| `{"role": "dashboard-admin"}` | `/role` | `dashboard-admin` |
| `{"roles": ["viewer", "dashboard-admin"]}` | `/roles` | `dashboard-admin` |
| `{"urn:acme:roles": {"dashboard-admin": {"org": "acme"}}}` | `/urn:acme:roles` | `dashboard-admin` |
| `{"acme": {"access": {"roles": ["dashboard-admin"]}}}` | `/acme/access/roles` | `dashboard-admin` |

## 5. The issuer address

`DASHBOARD_OIDC_ISSUER` must be the issuer exactly as the provider names it in
its discovery document and its tokens. It is used from two places: your
browser is sent to the provider at addresses taken from the discovery document,
and the dashboard container fetches the discovery document and the keys from the
issuer address. So **the same address must work in the browser and in the
container**. `localhost` does not (inside the container it is the container
itself), and a Docker service name does not (the browser cannot resolve it).

On a Docker network this works with a network alias on the provider's
container. Give the alias a name that ends in `.localhost`: most browsers
resolve such names to your own machine, and if yours does not, add the line
`127.0.0.1 idp.acme.localhost` to `/etc/hosts`. Publish the provider on the
same port number that it listens on inside the network. In the Compose file of
the stack that runs the provider, for a provider that listens on 8080:

```yaml
services:
  idp:
    ports:
      - "8080:8080"
    networks:
      default:
        aliases:
          - idp.acme.localhost
```

Recreate the provider's container (`docker compose up -d`), set the provider's
external address to `http://idp.acme.localhost:8080`, and use
`DASHBOARD_OIDC_ISSUER=http://idp.acme.localhost:8080` in the target file.
The dashboard container joins the target's network, so the alias resolves there
too. A dashboard installed with Compose has this setting in `.env`, and joins the
network with the override file that its README shows.

The dashboard reaches the provider only when somebody signs in, so it starts and
reports healthy even if the issuer address does not work from the container; the
login page then says the provider is unavailable and the log holds a
`sign_in_refused` event with the reason.

## 6. Running it on your machine

This section is about the local run, which builds the dashboard from this
repository. To run a release instead, see [Installing the dashboard](installing.md).
The local run always uses port 5180. An installation with Compose uses it too, unless
you change its `DASHBOARD_PORT`, so the two cannot run together on that port.

Without an environment of your own, `scripts/dashboard.sh up demo` is all it
takes. It needs Docker with Compose, `curl`, `openssl` and `jq`, the ports 5180,
8191 (the provider) and 8192 (cyoda-go), and it says where to find the
passwords. `--provider keycloak` replaces Zitadel by Keycloak. Your machine must
resolve `auth.localtest.me` to `127.0.0.1`. Public DNS does that; if your network
blocks such answers, or you are offline, add the line
`127.0.0.1 auth.localtest.me` to `/etc/hosts`.

Running it again keeps a stack that works and replaces one that does not.
`scripts/dashboard.sh down demo` removes the containers, the networks, all data
and the generated passwords and keys. The Docker images stay.

For an environment of your own you need Docker with Compose, and a stack that
already runs cyoda-go and the provider on a Docker network.

1. Find the names the script needs: `docker network ls` for the network, and
   `docker ps` for the cyoda-go container.
2. Make the target file. Its name is the target's name (lower-case letters,
   digits and `-`), and the folder `deploy/local/targets/` is git-ignored:

   ```bash
   cp deploy/local/targets/example.env deploy/local/targets/acme.env
   ```

   Edit `acme.env`. Every key is explained in the file. It is read as data;
   only its listed keys are accepted.
3. Put the three files of section 3 into `deploy/local/secrets/acme/` (or set
   `DASHBOARD_TARGET_FILES` to another folder).
4. Start it:

   ```bash
   scripts/dashboard.sh up acme
   ```

   The script checks that the network and the cyoda-go container exist; reads
   the container's `org.opencontainers.image.version` label and refuses a
   version below 0.9.0 (a missing label is a warning); lists any file that is
   missing or empty; and refuses to start while another target's dashboard
   runs, because both want port 5180. It makes the session key, the database
   password and the database address in `deploy/local/secrets/.generated/acme/`
   (mode 0600, in folders with mode 0700, kept by later starts). Then it builds
   the image, starts the dashboard and its Postgres, waits until they are
   healthy and prints `http://localhost:5180`. The Postgres keeps its data in
   memory only, so sessions of one environment can never be presented to another.
5. Stop it:

   ```bash
   scripts/dashboard.sh down          # whichever dashboard runs
   scripts/dashboard.sh down acme
   ```

   `down` removes the dashboard's containers and its own private network. It
   never touches the target's network or containers. `scripts/dashboard.sh logs
   [acme]` follows the dashboard's log.

The limits can be changed for one start by setting `DASHBOARD_ACCESS_RECHECK`,
`DASHBOARD_SESSION_IDLE` and `DASHBOARD_SESSION_MAX` in the shell that runs the
script, for example `DASHBOARD_ACCESS_RECHECK=30s scripts/dashboard.sh up acme`.
Unset, the defaults below apply.

`pnpm dev` keeps serving the web pages on port 5173. Sign in at 5180 first;
cookies are shared between ports on `localhost`.

## 7. Settings

The dashboard reads environment variables. Secrets are read from files whose
paths are settings; a secret is never accepted as a plain variable. A missing
or malformed setting stops the start with a message that names the setting and
never its value. The script sets all of them for the local run. The Compose file
sets the paths of the secrets and takes the others from `.env`, except `PORT` and
`DASHBOARD_WEB_DIR`: those keep their defaults, and a line for them in `.env` has no
effect. The Helm chart has a
[value for each setting](../deploy/helm/cyoda-env-dashboard/README.md#all-values) that you
may need to change.

| Setting | Meaning | Default |
| --- | --- | --- |
| `PORT` | Port to listen on | `8080` |
| `DASHBOARD_PUBLIC_URL` | The address people use, as `scheme://host[:port]`. Fixes the callback address, the origin check and the cookie mode. `http` is allowed only for `localhost` | required (local run: `http://localhost:5180`) |
| `DASHBOARD_ENVIRONMENT_NAME` | Shown in the page header and the logs | required |
| `DASHBOARD_WEB_DIR` | Where the web build is | `/web` |
| `DASHBOARD_CYODA_URL` | Address of cyoda-go, as `scheme://host[:port]` | required |
| `DASHBOARD_CYODA_TENANT` | The tenant of the client and the key | required |
| `DASHBOARD_CYODA_ISSUER` | The `CYODA_JWT_ISSUER` of the instance; the audience of the assertion | `cyoda` |
| `DASHBOARD_CYODA_CREDENTIALS_FILE` | Path of `cyoda-credentials.json` | required |
| `DASHBOARD_OIDC_ISSUER` | The provider's issuer address (section 5) | required |
| `DASHBOARD_OIDC_CLIENT_ID` | The provider client's id | required |
| `DASHBOARD_OIDC_CLIENT_SECRET_FILE` | Path of the file with the client secret | required |
| `DASHBOARD_OIDC_SCOPES` | Scopes to ask for; must include `openid` | `openid profile email offline_access` |
| `DASHBOARD_OIDC_DISPLAY_NAME` | Text of the button on the login page | `SSO` |
| `DASHBOARD_ACCESS_CLAIM` | JSON Pointer to the claim that admits a person | required |
| `DASHBOARD_ACCESS_VALUE` | The value that admits a person | required |
| `DASHBOARD_SESSION_KEY_FILE` | Path of a file with 32 random bytes, base64 encoded (standard alphabet, 44 characters); encrypts refresh tokens. [How to make it](installing.md#session-key) | required |
| `DASHBOARD_DATABASE_URL_FILE` | Path of a file with the Postgres address, `postgres://user:password@host:5432/database` | required |
| `DASHBOARD_SESSION_IDLE` | A session ends after this long without a request | `30m` |
| `DASHBOARD_SESSION_MAX` | A session ends after this long in total | `8h` |
| `DASHBOARD_ACCESS_RECHECK` | How often the access claim is checked again at the provider | `5m` |

Durations are written as `30s`, `5m`, `8h`. Request bodies are limited to 10 MiB
and a request may take 60 seconds; these are not settings.

## 8. Rotation

The new client and key work beside the old ones, so nobody has to sign in again:

1. Make a second on-behalf-of client and register a second trusted key (section
   2), with a new `keyId`. Build a new `cyoda-credentials.json` from them.
2. Replace the credentials file with the new one in a single step (write the new
   file next to it, then rename it over the old one). Then make sure that the
   dashboard has it:

   - **Compose:** restart the dashboard, as
     [its README](../deploy/docker/README.md#changing-a-setting-or-replacing-a-secret)
     says. Each secret is a mount of a single file, so the container keeps the old
     file until then.
   - **Helm:** replace the file in the Kubernetes Secret, as
     [the README of the chart](../deploy/helm/cyoda-env-dashboard/README.md#changing-a-value-or-replacing-a-secret)
     says. It reaches the running
     pod by itself, usually within two minutes; wait for that before step 3. The
     dashboard reads the file again when cyoda-go refuses the old credentials, so
     it needs no restart.
   - **Cloud Run:** see [the README of the backend](../apps/backend/README.md#cloud-run).
   - **Local run:** `scripts/dashboard.sh down acme`, then
     `scripts/dashboard.sh up acme`. Its sessions are in memory, so here people do
     sign in again.
3. Delete the old client and the old key, with an admin token (`ADMIN_TOKEN`):

   ```bash
   curl -X DELETE https://cyoda.example.com/api/clients/dashboard-obo \
     -H @- <<<"Authorization: Bearer ${ADMIN_TOKEN}"

   curl -X DELETE https://cyoda.example.com/api/oauth/keys/trusted/dashboard-key-2026-12 \
     -H @- <<<"Authorization: Bearer ${ADMIN_TOKEN}"
   ```

   Use the `clientId` and `keyId` of the old pair, here the ones from section 2.

During the last 30 days before the key's `validTo`, the dashboard writes a
warning to its log, at most once a day, and only while it serves requests.

The provider's client secret is rotated the same way: make the new secret
valid, replace `oidc-client-secret`, restart, then retire the old secret. The
dashboard reads this file only at start-up, so it needs a restart however it was
installed. The same holds for the session key and the database address.

## Problems

| What the script or the log says | What to do |
| --- | --- |
| `acme is not running (no Docker network ...)` | The stack is down, or `TARGET_NETWORK` is wrong. See `docker network ls` |
| `runs cyoda-go 0.8.3; 0.9.0 or later is required` | Use cyoda-go 0.9.0 or later |
| `Missing or empty in ...` | Add the listed files to the hand-over folder (section 3) |
| The login page says the provider is unavailable | Section 5: the issuer address must work in the container too. If the provider's certificate comes from an authority of your own, see [Private certificate authority](installing.md#private-certificate-authority) |
| The log names a setting | Read the setting's row in section 7 |
| Sign-in works but requests answer 502 | Open the response in the browser's network tab; its `code` member tells the two causes apart. `cyoda_refused`: cyoda-go does not accept the dashboard's credentials. Check `clientId`, `clientSecret`, `keyId`, `validTo`, that the key was registered without `issuers`, and that `DASHBOARD_CYODA_TENANT` and `DASHBOARD_CYODA_ISSUER` are the tenant of the client and the `CYODA_JWT_ISSUER` of the instance (a wrong value of either counts as refused credentials). `cyoda_unreachable`: the dashboard cannot reach cyoda-go. Check `DASHBOARD_CYODA_URL` (from inside the container, on the target's network) and that cyoda-go runs. The log line "the call to cyoda-go failed" names the cause for either |
