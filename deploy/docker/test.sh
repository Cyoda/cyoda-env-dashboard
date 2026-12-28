#!/usr/bin/env bash
# Installs the dashboard as README.md in this folder describes, with throwaway
# secrets, and checks that it works. Everything it starts is removed at the end.
#
#   deploy/docker/test.sh <image>
#
# The image must be on this machine already. The addresses of the sign-in
# provider and of cyoda-go are invented: the dashboard starts without them.
#
# Works with bash 3.2 (macOS) and later. Needs Docker with Compose, curl and openssl.
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

[ $# -eq 1 ] || {
  printf 'usage: deploy/docker/test.sh <image>\n' >&2
  exit 2
}
IMAGE=$1

# Settings in the caller's shell would win over those in .env.
for name in $(compgen -e | grep -E '^(DASHBOARD|COMPOSE)_' || true); do unset "$name"; done

WORK=$(mktemp -d)
# The name of the Compose project, the version under which Compose finds the
# image, and a network that stands for the one of cyoda-go.
export COMPOSE_PROJECT_NAME="dashboard-install-test-$$"
VERSION="0.0.0-test.$$"
TAG="ghcr.io/cyoda/cyoda-env-dashboard:$VERSION"
OTHER="$COMPOSE_PROJECT_NAME-other"

cleanup() {
  local status=$?
  trap - EXIT
  if [ -f "$WORK/started" ]; then
    if [ "$status" -ne 0 ]; then docker compose logs --no-color --tail 40 >&2 || true; fi
    docker compose down --volumes --timeout 5 >/dev/null 2>&1 ||
      printf 'warning: the Compose project %s was not removed\n' "$COMPOSE_PROJECT_NAME" >&2
  fi
  docker rm -f -v "$OTHER" >/dev/null 2>&1 || true
  docker network rm "$OTHER" >/dev/null 2>&1 || true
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
  if [ -n "${2:-}" ]; then printf '%s\n' "$2" | sed 's/^/      /' >&2; fi
  exit 1
}
ok() { printf 'ok: %s\n' "$1"; }

# expect_has <name> <wanted> <text>
expect_has() {
  case "$3" in *"$2"*) ;; *) fail "$1: lacks \"$2\"" "$3" ;; esac
}

# A port that nothing listens on, below the range that systems give to clients.
free_port() {
  local port
  while :; do
    port=$((20000 + RANDOM % 10000))
    (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null || break
  done
  printf '%s' "$port"
}

# set_value <setting> <value> fills in a line of .env, which must be there.
set_value() {
  grep -q "^$1=" .env || fail "example.env has no line $1="
  sed "s|^$1=.*|$1=$2|" .env >.env.new
  mv .env.new .env
}

start() { docker compose up -d --wait --wait-timeout 120; }

table_id() {
  docker compose exec -T postgres psql -U dashboard -d dashboard -Atc "select 'dashboard_session'::regclass::oid"
}

# --- install, as in the README ---------------------------------------------

cd "$WORK"
cp "$HERE/compose.yaml" .
cp "$HERE/example.env" .env
docker tag "$IMAGE" "$TAG"

PORT=$(free_port)
set_value DASHBOARD_VERSION "$VERSION"
set_value DASHBOARD_PUBLIC_URL "http://localhost:$PORT"
# With a "$", which single quotes must keep as it is.
set_value DASHBOARD_ENVIRONMENT_NAME "'Acme \$HOME test'"
set_value DASHBOARD_CYODA_URL https://cyoda.acme.example
set_value DASHBOARD_CYODA_TENANT acme
set_value DASHBOARD_OIDC_ISSUER https://idp.acme.example
set_value DASHBOARD_OIDC_CLIENT_ID dashboard-acme
set_value DASHBOARD_ACCESS_CLAIM /roles
set_value DASHBOARD_ACCESS_VALUE dashboard-admin
REQUIRED=$(sed -n 's/^\(DASHBOARD_[A-Z_]*\)=.*/\1/p' .env)
printf 'DASHBOARD_PORT=%s\nDASHBOARD_OIDC_DISPLAY_NAME=Acme sign-in\n' "$PORT" >>.env
if [ "$(uname)" = Linux ]; then
  printf 'DASHBOARD_UID=%s\nDASHBOARD_GID=%s\n' "$(id -u)" "$(id -g)" >>.env
fi

mkdir -m 700 secrets
(
  umask 077
  # The environment hands over these two.
  printf 'acme-client-secret\n' >secrets/oidc-client-secret
  key=$(openssl genrsa 2048 2>/dev/null | awk '{printf "%s\\n", $0}')
  printf '{"clientId":"dashboard-obo","clientSecret":"acme","keyId":"acme-key","privateKey":"%s","validTo":"2099-01-01T00:00:00Z"}\n' \
    "$key" >secrets/cyoda-credentials.json
  openssl rand -base64 32 >secrets/session-key
  openssl rand -hex 24 >secrets/postgres-password
  printf 'postgres://dashboard:%s@postgres:5432/dashboard?sslmode=disable\n' \
    "$(cat secrets/postgres-password)" >secrets/database-url
)

# --- what stops the start --------------------------------------------------

for name in $REQUIRED; do
  grep -v "^$name=" .env >without.env
  if out=$(docker compose --env-file without.env config 2>&1); then
    fail "compose accepts settings without $name"
  fi
  expect_has "the message about a missing setting" "$name" "$out"
done
ok "each missing required setting is named"

touch started
mv secrets/session-key session-key
if out=$(start 2>&1); then fail "it starts without secrets/session-key"; fi
expect_has "the message about a missing secret" secrets/session-key "$out"
mv session-key secrets/session-key
docker compose down --volumes
ok "a missing secret is named"

# --- it works --------------------------------------------------------------

start
ok "it starts and is healthy"

status=$(curl -sS --max-time 10 -o login.html -w '%{http_code} %{content_type}' "http://localhost:$PORT/login")
expect_has "GET /login" "200 text/html" "$status"
expect_has "GET /login" "<html" "$(cat login.html)"
session=$(curl -sS --max-time 10 "http://localhost:$PORT/auth/session")
# shellcheck disable=SC2016 # a literal "$HOME"
expect_has "GET /auth/session" '"environmentName":"Acme $HOME test"' "$session"
expect_has "GET /auth/session" '"displayName":"Acme sign-in"' "$session"
ok "it serves the login page and the names from .env"

# The second start is also on a network of another project, as in the README. That
# project has a "postgres" of its own, which must not be taken for the dashboard's.
before=$(table_id)
docker compose down
docker network create "$OTHER" >/dev/null
docker run -d --name "$OTHER" --network "$OTHER" --network-alias postgres --entrypoint sleep \
  "$(docker compose config --images | grep '^postgres:')" 600 >/dev/null
cat >compose.override.yaml <<YAML
services:
  cyoda-env-dashboard:
    networks:
      cyoda: {}
networks:
  cyoda:
    name: $OTHER
    external: true
YAML
start
after=$(table_id)
[ "$before" = "$after" ] || fail "the session table was made again: $before, then $after"
ok "the sessions survive a restart, also next to another postgres"

# What the other project sees on its network: one container of ours, and only
# under a name that nobody else uses.
address_of() { docker exec "$OTHER" getent hosts "$1" | awk '{print $1}' || true; }
ours=$(address_of cyoda-env-dashboard)
[ -n "$ours" ] || fail "cyoda-env-dashboard is not known on the other network"
[ "$(address_of dashboard)" != "$ours" ] || fail "the dashboard answers to the name \"dashboard\" on the other network"
members=$(docker network inspect --format '{{range .Containers}}{{println .Name}}{{end}}' "$OTHER" | grep . | sort)
wanted=$(printf '%s\n' "$OTHER" "$COMPOSE_PROJECT_NAME-cyoda-env-dashboard-1" | sort)
[ "$members" = "$wanted" ] || fail "unexpected containers on the other network" "$members"
ok "it takes no generic name on the other network"

# Docker Desktop gives every user access to the files, so this shows on Linux only.
if [ "$(uname)" = Linux ]; then
  DASHBOARD_UID=$(($(id -u) + 1)) DASHBOARD_GID=$(($(id -g) + 1)) docker compose up -d
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    log=$(docker compose logs --no-color cyoda-env-dashboard 2>&1)
    case "$log" in *DASHBOARD_OIDC_CLIENT_SECRET_FILE*) break ;; esac
    sleep 1
  done
  expect_has "the log about a file of someone else" DASHBOARD_OIDC_CLIENT_SECRET_FILE "$log"
  ok "a secret that cannot be read is named"
fi

printf 'The Compose installation works with %s\n' "$IMAGE"
