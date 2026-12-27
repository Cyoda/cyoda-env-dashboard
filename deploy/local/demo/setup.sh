#!/usr/bin/env bash
# Plays the part of the environment for "scripts/dashboard.sh up demo": starts
# cyoda-go and a sign-in provider, grants the dashboard access and writes the
# hand-over files, as docs/connecting-an-environment.md asks for.
#
#   setup.sh up <zitadel|keycloak>      start from nothing, replacing what is there
#   setup.sh check <zitadel|keycloak>   is a stack with this provider up and usable
#   setup.sh down                       remove the stack
#
# No secret may appear in the output or in the arguments of a program, where
# other users of the machine could read it: secrets go through files with mode
# 0600 and through standard input.
#
# Works with bash 3.2 (macOS) and later.
set -eu
set -o pipefail
export LC_ALL=C
umask 077

DEMO=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
HANDOVER="$DEMO/../secrets/demo"
STACK="$HANDOVER/stack" # what the containers of the stack read and write

CYODA_URL="http://127.0.0.1:8192"
PROVIDER_URL="http://auth.localtest.me:8191"
TENANT=demo
PUBLIC_URL="http://localhost:5180"
ROLE=dashboard-user
PROJECT=dashboard-demo_stack # as in compose.yaml

die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

step() { printf '%s\n' "$*"; }

compose() {
  DEMO_UID=$(id -u) DEMO_GID=$(id -g) DEMO_FILES=$STACK \
    docker compose -p "$PROJECT" --progress quiet -f "$DEMO/compose.yaml" --profile "$1" "${@:2}"
}

# --- requests --------------------------------------------------------------

# config_value makes standard input safe inside the quotes of a curl config line.
config_value() { sed 's/[\\"]/\\&/g'; }

# call <method> <url> [JSON body] sends a request with the token in TOKEN and
# prints the answer. An error names the request and the status only.
call() {
  local method=$1 url=$2 body=${3:-} answer status
  answer=$(
    {
      printf 'header = "Authorization: Bearer %s"\n' "$TOKEN"
      if [ -n "$body" ]; then
        printf 'header = "Content-Type: application/json"\n'
        printf 'data-raw = "%s"\n' "$(printf '%s' "$body" | config_value)"
      fi
    } | curl -sS -K - -X "$method" --max-time 30 -w '\n%{http_code}' "$url"
  ) || die "$method $url: no answer"
  status=${answer##*$'\n'}
  case "$status" in
    2??) printf '%s' "${answer%$'\n'*}" ;;
    *) die "$method $url answered $status" ;;
  esac
}

# wait_for <name> <url> <container> waits until the address answers.
wait_for() {
  local limit=$((SECONDS + 180))
  until curl -fs -o /dev/null --max-time 5 "$2"; do
    [ "$(docker inspect --format '{{.State.Running}}' "$3" 2>/dev/null)" = true ] ||
      die "$1 has stopped. Its log: docker logs $3"
    [ "$SECONDS" -lt "$limit" ] ||
      die "waited 180 seconds for $1 to answer at $2. Its log: docker logs $3"
    sleep 1
  done
}

# --- files -----------------------------------------------------------------

# write <file> replaces a file with standard input, in one step and with mode 0600.
write() {
  cat >"$1.new"
  mv -f "$1.new" "$1"
}

# password prints a password with a lower-case and an upper-case letter, a
# digit and a symbol, which is what Zitadel asks for.
password() {
  local random
  random=$(openssl rand -hex 16) || return 1 # bash does not pass set -e on to $(...)
  printf 'Aa1-%s' "$random"
}

base64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }

# shellcheck source=deploy/local/demo/lib/cyoda.sh
. "$DEMO/lib/cyoda.sh"
# shellcheck source=deploy/local/demo/lib/zitadel.sh
. "$DEMO/lib/zitadel.sh"
# shellcheck source=deploy/local/demo/lib/keycloak.sh
. "$DEMO/lib/keycloak.sh"

# --- commands --------------------------------------------------------------

remove_stack() { compose '*' down --volumes --remove-orphans; }

# check_name stops when this machine cannot resolve the provider's name, which
# some networks block because the answer is a local address.
check_name() {
  local status=0
  curl -s -o /dev/null --max-time 10 "$PROVIDER_URL/" || status=$?
  [ "$status" -ne 6 ] || # 6: the name cannot be resolved
    die "auth.localtest.me does not resolve here. Add this line to /etc/hosts: 127.0.0.1 auth.localtest.me"
}

up() {
  local provider=$1
  check_name
  remove_stack
  rm -rf "$HANDOVER"
  mkdir -p "$STACK/out"
  chmod 700 "$HANDOVER" "$STACK" "$STACK/out"

  openssl genrsa -out "$STACK/cyoda-signing-key.pem" 2048 2>/dev/null
  password | write "$STACK/ada-password"
  password | write "$STACK/bob-password"
  "${provider}_files"

  step "Starting cyoda-go and $provider (the first time, Docker downloads their images) ..."
  compose "$provider" up -d --quiet-pull ||
    die "the demo stack cannot be started. It needs the ports 8191 and 8192 of this machine"
  wait_for cyoda-go "$CYODA_URL/api/health" dashboard-demo-cyoda
  wait_for "$provider" "$(issuer "$provider")/.well-known/openid-configuration" "dashboard-demo-$provider"

  step "Registering the dashboard and the people ada and bob at $provider ..."
  "${provider}_setup"
  step "Giving the dashboard access to cyoda-go ..."
  cyoda_access
  step "Adding the model DemoOrder with one entity ..."
  cyoda_seed
  step "Adding the sample models of a small shop ..."
  cyoda_samples
  write_fixture "$provider"

  step "Checking the result ..."
  check "$provider"
}

# issuer <provider>
issuer() {
  case "$1" in
    keycloak) printf '%s/realms/demo' "$PROVIDER_URL" ;;
    *) printf '%s' "$PROVIDER_URL" ;;
  esac
}

# write_fixture <provider> joins the parts that the set-up left in $STACK into
# the file that tests read.
write_fixture() {
  jq -n \
    --arg provider "$1" --arg providerUrl "$PROVIDER_URL" --arg cyodaUrl "$CYODA_URL" \
    --rawfile adaPassword "$STACK/ada-password" --rawfile bobPassword "$STACK/bob-password" \
    --slurpfile people "$STACK/people.json" \
    --slurpfile admin "$STACK/provider-admin.json" \
    --slurpfile seed "$STACK/seed-client.json" \
    --rawfile entity "$STACK/entity-id" \
    '{provider: $provider, providerUrl: $providerUrl, cyodaUrl: $cyodaUrl,
      users: {ada: {id: $people[0].ada, password: $adaPassword},
              bob: {id: $people[0].bob, password: $bobPassword}},
      providerAdmin: $admin[0], seedClient: $seed[0],
      model: {name: "DemoOrder", version: 1}, entityId: $entity}' |
    write "$HANDOVER/fixture.json"
}

# check_roles <provider> asks the provider whether ada may use the dashboard and
# bob may not: a test may have changed that.
check_roles() {
  local provider=$1 name id roles has
  for name in ada bob; do
    id=$(jq -er --arg name "$name" '.users[$name].id' "$HANDOVER/fixture.json") ||
      die "check failed: the fixture does not name $name"
    roles=$("${provider}_roles" "$id") || die "check failed: $provider does not tell the roles of $name"
    has=$(jq -r --arg role "$ROLE" 'index($role) != null' <<<"$roles")
    case "$name:$has" in
      ada:true | bob:false) ;;
      ada:*) die "check failed: ada does not have the role $ROLE at $provider" ;;
      *) die "check failed: bob has the role $ROLE at $provider" ;;
    esac
  done
}

# check <provider> uses the hand-over files as the dashboard would, and stops
# with the name of the first check that fails.
check() {
  local provider=$1 wanted found file
  jq -e --arg provider "$provider" '.provider == $provider' "$HANDOVER/fixture.json" >/dev/null 2>&1 ||
    die "check failed: there is no demo stack with $provider"
  for file in dashboard.env oidc-client-secret cyoda-credentials.json; do
    [ -s "$HANDOVER/$file" ] || die "check failed: the hand-over file $file is missing or empty"
  done

  wanted=$(issuer "$provider")
  found=$(curl -fsS --max-time 10 "$wanted/.well-known/openid-configuration" 2>/dev/null | jq -r .issuer) ||
    die "check failed: the discovery document of $provider cannot be read at $wanted"
  [ "$found" = "$wanted" ] ||
    die "check failed: the issuer in the discovery document is \"$found\" and not \"$wanted\""

  check_roles "$provider"
  cyoda_check
}

command=${1:-}
provider=${2:-}
case "$command:$provider" in
  up:zitadel | up:keycloak) up "$provider" ;;
  check:zitadel | check:keycloak) check "$provider" ;;
  down:) remove_stack ;;
  *)
    printf 'usage: setup.sh up|check zitadel|keycloak\n       setup.sh down\n' >&2
    exit 2
    ;;
esac
