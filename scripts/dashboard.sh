#!/usr/bin/env bash
# Starts the dashboard on this machine, next to a Docker stack that already
# runs cyoda-go and a sign-in provider. See docs/connecting-an-environment.md.
# The target "demo" brings such a stack along.
#
#   scripts/dashboard.sh up demo [--provider zitadel|keycloak]
#   scripts/dashboard.sh up <target>
#   scripts/dashboard.sh down [target]
#   scripts/dashboard.sh logs [target]
#
# Works with bash 3.2 (macOS) and later.
set -eu
set -o pipefail
# Character ranges such as a-z must mean ASCII letters, whatever the user's locale.
export LC_ALL=C

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
LOCAL="$ROOT/deploy/local"
COMPOSE_FILE="$LOCAL/compose.yaml"
TARGET_LABEL="org.cyoda-env-dashboard.target"
MIN_VERSION="0.9.0"
ADDRESS="http://localhost:5180"
DOC="docs/connecting-an-environment.md"

die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

warn() { printf 'warning: %s\n' "$*" >&2; }

usage() {
  cat >&2 <<'EOF'
usage: scripts/dashboard.sh up demo [--provider zitadel|keycloak]
       scripts/dashboard.sh up <target>
       scripts/dashboard.sh down [target]
       scripts/dashboard.sh logs [target]

up      builds the dashboard and starts it at http://localhost:5180
down    stops it and removes its containers, never anything of the target
logs    follows the dashboard's log

The target "demo" brings its own cyoda-go, sign-in provider (zitadel unless
chosen) and test data; "down demo" removes those too.
EOF
  exit 2
}

# --- targets ---------------------------------------------------------------

valid_name() {
  case "$1" in
    "" | *[!a-z0-9-]*) return 1 ;;
  esac
}

known_targets() {
  local f n
  for f in "$LOCAL"/targets/*.env; do
    [ -f "$f" ] || continue
    n=$(basename "$f" .env)
    [ "$n" = example ] && continue
    if valid_name "$n"; then printf '%s ' "$n"; fi
  done
}

# invalid_target_files lists target files whose names a target cannot have.
invalid_target_files() {
  local f n
  for f in "$LOCAL"/targets/*.env; do
    [ -f "$f" ] || continue
    n=$(basename "$f" .env)
    [ "$n" = example ] && continue
    if ! valid_name "$n"; then printf '%s ' "$(basename "$f")"; fi
  done
}

require_target() {
  local name=$1 known invalid
  if ! valid_name "$name" || [ "$name" = example ] || [ ! -f "$LOCAL/targets/$name.env" ]; then
    known=$(known_targets)
    invalid=$(invalid_target_files)
    {
      printf 'error: unknown target "%s"\n' "$(printf '%s' "$name" | tr -cd 'A-Za-z0-9._-')"
      printf 'known targets: %s\n' "${known:-none}"
      printf 'A target is a file deploy/local/targets/<name>.env, with a name of lower-case letters,\n'
      printf 'digits and "-". Copy deploy/local/targets/example.env and edit the copy.\n'
      if [ -n "$invalid" ]; then
        printf 'Ignored, because a target name may only have lower-case letters, digits and "-": %s\n' "$invalid"
      fi
    } >&2
    exit 1
  fi
}

# parse_file <file> <allowed keys> reads KEY=value lines as data. A key that is
# not allowed stops the script; the message names the key and the line, never a value.
parse_file() {
  local file=$1 allowed=$2 line key value n=0 k ok
  while IFS= read -r line || [ -n "$line" ]; do
    n=$((n + 1))
    line=${line%$'\r'}
    # trim surrounding blanks
    line=${line#"${line%%[![:space:]]*}"}
    line=${line%"${line##*[![:space:]]}"}
    case "$line" in "" | "#"*) continue ;; esac
    case "$line" in *=*) ;; *) die "$file line $n: expected KEY=value" ;; esac
    key=${line%%=*}
    value=${line#*=}
    key=${key%"${key##*[![:space:]]}"}
    value=${value#"${value%%[![:space:]]*}"}
    ok=
    for k in $allowed; do [ "$k" = "$key" ] && ok=1; done
    [ -n "$ok" ] || die "$file line $n: the key \"$(printf '%s' "$key" | tr -cd 'A-Za-z0-9_')\" is not accepted; accepted keys: $allowed"
    case "$value" in
      \"*\") value=${value#\"}; value=${value%\"} ;;
      \'*\') value=${value#\'}; value=${value%\'} ;;
    esac
    printf -v "$key" '%s' "$value"
  done <"$file"
}

TARGET_KEYS="TARGET_NETWORK TARGET_CYODA_CONTAINER DASHBOARD_ENVIRONMENT_NAME DASHBOARD_CYODA_URL DASHBOARD_CYODA_TENANT DASHBOARD_CYODA_ISSUER DASHBOARD_OIDC_ISSUER DASHBOARD_OIDC_DISPLAY_NAME"
HANDOVER_KEYS="DASHBOARD_OIDC_CLIENT_ID DASHBOARD_OIDC_SCOPES DASHBOARD_ACCESS_CLAIM DASHBOARD_ACCESS_VALUE"

load_target() {
  local name=$1 k
  for k in $TARGET_KEYS; do printf -v "$k" '%s' ''; done
  parse_file "$LOCAL/targets/$name.env" "$TARGET_KEYS"
  local missing=''
  for k in $TARGET_KEYS; do
    [ -n "${!k}" ] || missing="$missing $k"
  done
  [ -z "$missing" ] || die "deploy/local/targets/$name.env lacks:$missing (see deploy/local/targets/example.env)"
  docker_name_ok "$TARGET_NETWORK" || die "TARGET_NETWORK in $name.env is not a Docker network name"
  docker_name_ok "$TARGET_CYODA_CONTAINER" || die "TARGET_CYODA_CONTAINER in $name.env is not a Docker container name"
  for k in $TARGET_KEYS; do export "${k?}"; done
}

docker_name_ok() {
  case "$1" in
    "" | [!A-Za-z0-9]* | *[!A-Za-z0-9_.-]*) return 1 ;;
  esac
}

# --- docker ----------------------------------------------------------------

# need_docker stops with a clear message when Docker does not answer, so that
# that is not mistaken for a missing network.
need_docker() {
  docker info >/dev/null 2>&1 || die "Docker does not answer. Is Docker running?"
}

compose() {
  docker compose -p "dashboard-$TARGET" -f "$COMPOSE_FILE" "$@"
}

# dashboard_targets prints the target of every dashboard container, one per line.
# "all" includes stopped containers.
dashboard_targets() {
  local flag=
  [ "${1:-}" = all ] && flag=-a
  # shellcheck disable=SC2086
  docker ps $flag --filter "label=$TARGET_LABEL" --format "{{.Label \"$TARGET_LABEL\"}}" | sort -u
}

# --- numbers ---------------------------------------------------------------

# version_at_least <version> <minimum> compares numbers, not text. A suffix
# such as -rc1 or +build is ignored.
version_at_least() {
  local v=${1#v} min=$2 a b i x y
  v=${v%%[-+]*}
  case "$v" in "" | *[!0-9.]*) return 1 ;; esac
  IFS=. read -r -a a <<<"$v"
  IFS=. read -r -a b <<<"$min"
  for i in 0 1 2; do
    x=${a[$i]:-0}
    y=${b[$i]:-0}
    [ -n "$x" ] || return 1
    # force base 10, so that 08 is not octal
    x=$((10#$x))
    y=$((10#$y))
    [ "$x" -gt "$y" ] && return 0
    [ "$x" -lt "$y" ] && return 1
  done
  return 0
}

# --- files -----------------------------------------------------------------

handover_dir() {
  # The demo's files are its own, made by its set-up.
  if [ -n "${DASHBOARD_TARGET_FILES:-}" ] && [ "$1" != demo ]; then
    printf '%s' "$DASHBOARD_TARGET_FILES"
  else
    printf '%s' "$LOCAL/secrets/$1"
  fi
}

# check_handover loads the hand-over folder or lists what is wrong with it.
check_handover() {
  local dir=$1 missing='' f k
  for f in dashboard.env oidc-client-secret cyoda-credentials.json; do
    [ -s "$dir/$f" ] || missing="$missing $f"
  done
  if [ -n "$missing" ]; then
    {
      printf 'error: the environment has not handed over everything. Missing or empty in %s:\n' "$dir"
      for f in $missing; do printf '  %s\n' "$f"; done
      printf 'What each file holds is described in %s.\n' "$DOC"
    } >&2
    exit 1
  fi
  for k in $HANDOVER_KEYS; do printf -v "$k" '%s' ''; done
  parse_file "$dir/dashboard.env" "$HANDOVER_KEYS"
  missing=''
  for k in DASHBOARD_OIDC_CLIENT_ID DASHBOARD_ACCESS_CLAIM DASHBOARD_ACCESS_VALUE; do
    [ -n "${!k}" ] || missing="$missing $k"
  done
  [ -z "$missing" ] || die "$dir/dashboard.env lacks:$missing (see $DOC)"
  for k in $HANDOVER_KEYS; do export "${k?}"; done
  [ -n "$DASHBOARD_OIDC_SCOPES" ] || unset DASHBOARD_OIDC_SCOPES
}

# make_dir creates a folder with mode 0700 if it is not there, and fixes the mode if it is.
make_dir() {
  [ -d "$1" ] || (umask 077 && mkdir -p "$1")
  chmod 700 "$1"
}

# write_secret <file> <content> replaces the file in one step, with mode 0600.
write_secret() {
  local tmp="$1.new.$$"
  (umask 077 && printf '%s' "$2" >"$tmp")
  chmod 600 "$tmp"
  mv -f "$tmp" "$1"
}

# generate makes the files the dashboard needs and the user does not provide.
# A file that is already there is kept, unless it is empty or incomplete.
# It sets RECREATE_DB if the database password changed.
generate() {
  local dir=$1 key pw url
  # A name that no target has: the dashboard also sits on the target's network,
  # where a plain "postgres" may be the target's own database.
  make_dir "$LOCAL/secrets"
  make_dir "$LOCAL/secrets/.generated"
  make_dir "$dir"

  key=$(cat "$dir/session-key" 2>/dev/null || true)
  [[ $key =~ ^[A-Za-z0-9+/]{43}=$ ]] || key=
  if [ -z "$key" ]; then
    key=$(head -c 32 /dev/urandom | base64 | tr -d '\n')
    write_secret "$dir/session-key" "$key"
  fi

  pw=$(cat "$dir/postgres-password" 2>/dev/null || true)
  case "$pw" in
    *[!0-9a-f]*) pw= ;;
  esac
  if [ "${#pw}" -ne 48 ]; then
    pw=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
    write_secret "$dir/postgres-password" "$pw"
    RECREATE_DB=1
  fi

  url="postgres://dashboard:$pw@dashboard-$TARGET-sessions-db:5432/dashboard?sslmode=disable"
  [ "$(cat "$dir/database-url" 2>/dev/null || true)" = "$url" ] || write_secret "$dir/database-url" "$url"

  chmod 600 "$dir/session-key" "$dir/postgres-password" "$dir/database-url"
}

# --- commands --------------------------------------------------------------

issuer_hint() {
  cat >&2 <<EOF

If the log says the sign-in provider cannot be reached: the issuer address
(DASHBOARD_OIDC_ISSUER) must work from inside the dashboard container as well
as from your browser. On a Docker network that takes a network alias on the
provider's container. See "The issuer address" in $DOC
and the comments in deploy/local/targets/example.env.
EOF
}

# stop_if_other_runs stops the script while another target's dashboard uses the port.
stop_if_other_runs() {
  local other
  other=$(dashboard_targets | grep -vx "$TARGET" | head -n 1 || true)
  if [ -n "$other" ]; then
    die "the dashboard of target $other is running and uses port 5180. Stop it first: scripts/dashboard.sh down $other"
  fi
}

# demo_up <provider> starts the demo's own stack, unless it runs and works.
demo_up() {
  local provider=$1 setup="$LOCAL/demo/setup.sh" tool
  for tool in docker curl openssl jq; do
    command -v "$tool" >/dev/null 2>&1 || die "the demo needs $tool, which is not installed"
  done
  need_docker
  stop_if_other_runs

  # The target file holds Zitadel's values.
  if [ "$provider" = keycloak ]; then
    DASHBOARD_OIDC_ISSUER=$DASHBOARD_OIDC_ISSUER/realms/demo
    DASHBOARD_OIDC_DISPLAY_NAME=Keycloak
  fi

  if bash "$setup" check "$provider" >/dev/null 2>&1; then
    printf 'The demo stack with %s is already running; it keeps its data.\n' "$DASHBOARD_OIDC_DISPLAY_NAME"
    return
  fi
  # The dashboard goes first: it is on the stack's network, and its session
  # and its files belong to the stack that is replaced.
  prepare_compose
  compose --progress quiet down
  bash "$setup" up "$provider" ||
    die "the demo stack is not ready. Run the command again, or remove what is there: scripts/dashboard.sh down demo"
}

cmd_up() {
  [ $# -ge 1 ] || usage
  TARGET=$1
  shift
  local provider=zitadel
  # Options for a target are read here, after its name.
  while [ $# -gt 0 ]; do
    case "$1" in
      --provider)
        [ "$TARGET" = demo ] || die "--provider is only for the target demo; any other target has its own provider"
        provider=${2:-}
        case "$provider" in
          zitadel | keycloak) ;;
          *) die "unknown provider \"$(printf '%s' "$provider" | tr -cd 'A-Za-z0-9._-')\"; choose zitadel or keycloak" ;;
        esac
        shift 2
        ;;
      *) die "unknown option \"$(printf '%s' "$1" | tr -cd 'A-Za-z0-9_-')\"" ;;
    esac
  done

  require_target "$TARGET"
  load_target "$TARGET"
  [ "$TARGET" != demo ] || demo_up "$provider"
  need_docker

  docker network inspect "$TARGET_NETWORK" >/dev/null 2>&1 ||
    die "$TARGET is not running (no Docker network $TARGET_NETWORK)"
  local state version
  state=$(docker inspect --type container --format '{{.State.Running}} {{ index .Config.Labels "org.opencontainers.image.version" }}' "$TARGET_CYODA_CONTAINER" 2>/dev/null) ||
    die "$TARGET is not running (no container $TARGET_CYODA_CONTAINER)"
  [ "${state%% *}" = true ] || die "$TARGET is not running (container $TARGET_CYODA_CONTAINER is stopped)"
  version=${state#* }
  if [ -z "$version" ]; then
    warn "$TARGET_CYODA_CONTAINER has no org.opencontainers.image.version label; its cyoda-go version is not checked. $MIN_VERSION or later is required."
  elif ! version_at_least "$version" "$MIN_VERSION"; then
    die "$TARGET_CYODA_CONTAINER runs cyoda-go $version; $MIN_VERSION or later is required"
  fi

  local hand
  hand=$(handover_dir "$TARGET")
  check_handover "$hand"
  hand=$(cd "$hand" && pwd)

  stop_if_other_runs

  local gen="$LOCAL/secrets/.generated/$TARGET"
  RECREATE_DB=
  generate "$gen"

  DASHBOARD_UID=$(id -u)
  DASHBOARD_GID=$(id -g)
  DASHBOARD_HANDOVER_DIR=$hand
  DASHBOARD_GENERATED_DIR=$gen
  export TARGET DASHBOARD_UID DASHBOARD_GID DASHBOARD_HANDOVER_DIR DASHBOARD_GENERATED_DIR
  # An empty value would reach the program as a setting; leave it unset instead.
  local v
  for v in DASHBOARD_ACCESS_RECHECK DASHBOARD_SESSION_IDLE DASHBOARD_SESSION_MAX; do
    if [ -z "${!v:-}" ]; then unset "$v"; fi
  done

  local recreate=
  [ -z "$RECREATE_DB" ] || recreate=--force-recreate

  printf 'Building and starting the dashboard for %s ...\n' "$TARGET"
  # shellcheck disable=SC2086
  if ! compose up -d --build --wait --wait-timeout 120 $recreate; then
    printf '\nThe dashboard did not become healthy. Last log lines:\n' >&2
    compose logs --no-color --tail 40 cyoda-env-dashboard >&2 || true
    issuer_hint
    exit 1
  fi
  printf '\nThe dashboard of %s is ready at %s\n' "$TARGET" "$ADDRESS"
  if [ "$TARGET" = demo ]; then
    printf 'Sign in as ada, who may use it, or as bob, who may not. Their passwords:\n'
    printf '  jq .users deploy/local/secrets/demo/fixture.json\n'
  fi
}

# pick_target sets TARGET from the argument, or from the dashboard that runs.
pick_target() {
  local running count
  if [ $# -ge 1 ]; then
    valid_name "$1" || die "\"$(printf '%s' "$1" | tr -cd 'A-Za-z0-9._-')\" is not a target name (lower-case letters, digits and \"-\")"
    TARGET=$1
    need_docker
    return
  fi
  need_docker
  # A dashboard that runs wins; stopped ones count only when none runs.
  running=$(dashboard_targets)
  [ -n "$running" ] || running=$(dashboard_targets all)
  count=$(printf '%s' "$running" | grep -c . || true)
  if [ "$count" -eq 0 ]; then
    TARGET=
    return
  fi
  [ "$count" -eq 1 ] || die "more than one dashboard exists ($(printf '%s' "$running" | tr '\n' ' ')); name one"
  TARGET=$running
}

# prepare_compose gives compose what it needs to read its file. "down" and
# "logs" work on what exists, so they neither read the target's file nor
# require a valid hand-over: the file's defaults cover the rest.
prepare_compose() {
  export TARGET
  DASHBOARD_UID=$(id -u)
  DASHBOARD_GID=$(id -g)
  DASHBOARD_HANDOVER_DIR=$(handover_dir "$TARGET")
  DASHBOARD_GENERATED_DIR="$LOCAL/secrets/.generated/$TARGET"
  export DASHBOARD_UID DASHBOARD_GID DASHBOARD_HANDOVER_DIR DASHBOARD_GENERATED_DIR
}

cmd_down() {
  pick_target "$@"
  if [ -z "$TARGET" ]; then
    printf 'No dashboard is running.\n'
    return 0
  fi
  prepare_compose
  # Only this project's containers and its private network go. The target's
  # own network is external to the project, so compose leaves it alone.
  compose down
  if [ "$TARGET" = demo ]; then
    bash "$LOCAL/demo/setup.sh" down
    # Nothing is left that these passwords and keys open.
    rm -rf "$LOCAL/secrets/demo" "$LOCAL/secrets/.generated/demo"
  fi
}

cmd_logs() {
  pick_target "$@"
  [ -n "$TARGET" ] || die "no dashboard is running"
  prepare_compose
  compose logs --follow --tail 100 cyoda-env-dashboard
}

[ $# -ge 1 ] || usage
command=$1
shift
case "$command" in
  up) cmd_up "$@" ;;
  down) cmd_down "$@" ;;
  logs) cmd_logs "$@" ;;
  *) usage ;;
esac
