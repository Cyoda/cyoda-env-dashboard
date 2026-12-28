#!/usr/bin/env bash
# Checks what docs/installing.md says about a private certificate authority: with
# its certificate mounted and SSL_CERT_DIR set, the dashboard accepts a sign-in
# provider whose certificate comes from it, and public authorities still work.
# Everything it starts is removed at the end.
#
#   deploy/docker/test-private-ca.sh <image>
#
# The image must be on this machine already. Needs access to
# https://accounts.google.com, which stands for any provider with a public
# certificate.
#
# Works with bash 3.2 (macOS) and later. Needs Docker with Compose, curl and openssl.
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

[ $# -eq 1 ] || {
  printf 'usage: deploy/docker/test-private-ca.sh <image>\n' >&2
  exit 2
}
IMAGE=$1

# Settings in the caller's shell would win over those in .env.
for name in $(compgen -e | grep -E '^(DASHBOARD|COMPOSE)_' || true); do unset "$name"; done

WORK=$(mktemp -d)
export COMPOSE_PROJECT_NAME="dashboard-ca-test-$$"
VERSION="0.0.0-ca-test.$$"
TAG="ghcr.io/cyoda/cyoda-env-dashboard:$VERSION"

cleanup() {
  local status=$?
  trap - EXIT
  if [ -f "$WORK/started" ]; then
    if [ "$status" -ne 0 ]; then docker compose logs --no-color --tail 40 >&2 || true; fi
    docker compose down --volumes --timeout 5 >/dev/null 2>&1 ||
      printf 'warning: the Compose project %s was not removed\n' "$COMPOSE_PROJECT_NAME" >&2
  fi
  docker rmi "$TAG" >/dev/null 2>&1 || true
  cd /
  rm -rf "$WORK"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  exit 1
}

# openssl writes its progress to standard error, so that is shown only on failure.
run_openssl() {
  openssl "$@" 2>"$WORK/openssl.log" || {
    cat "$WORK/openssl.log" >&2
    fail "openssl $1"
  }
}

# expect_login <name> <start of the address that /auth/login must redirect to>
expect_login() {
  local address location
  docker compose up -d --wait --wait-timeout 120
  address=$(docker compose port cyoda-env-dashboard 8080)
  location=$(curl -sS --max-time 30 -o /dev/null -D - "http://$address/auth/login" |
    tr -d '\r' | sed -n 's/^[Ll]ocation: //p')
  case "$location" in
    "$2"*) printf 'ok: %s\n' "$1" ;;
    *) fail "$1: expected a redirect to $2, got \"$location\"" ;;
  esac
}

# --- a provider with a certificate from an authority of its own ------------

cd "$WORK"
cat >openssl.cnf <<'CNF'
[req]
prompt = no
distinguished_name = name
x509_extensions = ca
[name]
CN = Acme test CA
[ca]
basicConstraints = critical, CA:true
keyUsage = critical, keyCertSign
[idp]
subjectAltName = DNS:idp.acme.test
CNF
mkdir ca idp
run_openssl req -x509 -config openssl.cnf -newkey rsa:2048 -nodes -days 2 -keyout ca.key -out ca/acme-ca.crt
run_openssl req -new -config openssl.cnf -subj /CN=idp.acme.test -newkey rsa:2048 -nodes -keyout idp/tls.key -out idp.csr
run_openssl x509 -req -in idp.csr -CA ca/acme-ca.crt -CAkey ca.key -set_serial 1 \
  -extfile openssl.cnf -extensions idp -days 2 -out idp/tls.crt

cat >idp/openid-configuration <<'JSON'
{
  "issuer": "https://idp.acme.test",
  "authorization_endpoint": "https://idp.acme.test/authorize",
  "token_endpoint": "https://idp.acme.test/token",
  "jwks_uri": "https://idp.acme.test/keys",
  "response_types_supported": ["code"],
  "subject_types_supported": ["public"],
  "id_token_signing_alg_values_supported": ["RS256"]
}
JSON
cat >idp/default.conf <<'CONF'
server {
  listen 443 ssl;
  ssl_certificate /idp/tls.crt;
  ssl_certificate_key /idp/tls.key;
  location = /.well-known/openid-configuration {
    default_type application/json;
    alias /idp/openid-configuration;
  }
}
CONF
cat >idp.yaml <<'YAML'
services:
  idp:
    image: nginx:1.29.4-alpine@sha256:4870c12cd2ca986de501a804b4f506ad3875a0b1874940ba0a2c7f763f1855b2
    volumes:
      - ./idp:/idp:ro
      - ./idp/default.conf:/etc/nginx/conf.d/default.conf:ro
    networks:
      private:
        aliases: [idp.acme.test]
    healthcheck:
      test: ["CMD", "curl", "-fsk", "https://127.0.0.1/.well-known/openid-configuration"]
      interval: 1s
      timeout: 3s
      retries: 30
YAML

# --- the dashboard ---------------------------------------------------------

cp "$HERE/compose.yaml" .
docker tag "$IMAGE" "$TAG"
# Port 0: Docker chooses a free one.
cat >.env <<ENV
DASHBOARD_VERSION=$VERSION
DASHBOARD_PORT=0
DASHBOARD_PUBLIC_URL=http://localhost:5180
DASHBOARD_ENVIRONMENT_NAME=Acme test
DASHBOARD_CYODA_URL=https://cyoda.acme.test
DASHBOARD_CYODA_TENANT=acme
DASHBOARD_OIDC_ISSUER=https://idp.acme.test
DASHBOARD_OIDC_CLIENT_ID=dashboard-acme
DASHBOARD_ACCESS_CLAIM=/roles
DASHBOARD_ACCESS_VALUE=dashboard-admin
ENV
if [ "$(uname)" = Linux ]; then
  printf 'DASHBOARD_UID=%s\nDASHBOARD_GID=%s\n' "$(id -u)" "$(id -g)" >>.env
fi
mkdir -m 700 secrets
(
  umask 077
  printf 'acme-client-secret\n' >secrets/oidc-client-secret
  key=$(run_openssl genrsa 2048 | awk '{printf "%s\\n", $0}')
  printf '{"clientId":"dashboard-obo","clientSecret":"acme","keyId":"acme-key","privateKey":"%s","validTo":"2099-01-01T00:00:00Z"}\n' \
    "$key" >secrets/cyoda-credentials.json
  openssl rand -base64 32 >secrets/session-key
  openssl rand -hex 24 >secrets/postgres-password
  printf 'postgres://dashboard:%s@postgres:5432/dashboard?sslmode=disable\n' \
    "$(cat secrets/postgres-password)" >secrets/database-url
)

# The override file of docs/installing.md.
cat >ca.yaml <<'YAML'
services:
  cyoda-env-dashboard:
    environment:
      SSL_CERT_DIR: /etc/dashboard/ca
    volumes:
      - ./ca:/etc/dashboard/ca:ro
YAML

# --- the three cases -------------------------------------------------------

export COMPOSE_FILE=compose.yaml:idp.yaml
touch started
expect_login "without the certificate of the authority, the provider cannot be used" "/login?reason=provider-unavailable"

export COMPOSE_FILE=compose.yaml:idp.yaml:ca.yaml
expect_login "with it, people are sent to the provider" "https://idp.acme.test/authorize?"

export DASHBOARD_OIDC_ISSUER=https://accounts.google.com
expect_login "with it, a provider with a public certificate works too" "https://accounts.google.com/"

printf 'Private certificate authorities work with %s\n' "$IMAGE"
