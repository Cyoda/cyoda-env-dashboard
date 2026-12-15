#!/usr/bin/env bash
# Tests of scripts/dashboard.sh with "docker" replaced by a stub on PATH.
# Run: bash scripts/dashboard.test.sh
set -u

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO=$(cd "$HERE/.." && pwd)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

pass=0
failed=0

ok() { pass=$((pass + 1)); }
bad() {
  failed=$((failed + 1))
  printf 'FAIL: %s\n' "$1" >&2
  if [ -n "${2:-}" ]; then printf '%s\n' "$2" | sed 's/^/      /' >&2; fi
}

# expect_status <name> <wanted> <got> <output>
expect_status() {
  if [ "$2" = "$3" ]; then ok; else bad "$1: exit status $3, wanted $2" "$4"; fi
}
expect_has() {
  case "$3" in *"$2"*) ok ;; *) bad "$1: output lacks \"$2\"" "$3" ;; esac
}
expect_lacks() {
  case "$3" in *"$2"*) bad "$1: output has \"$2\"" "$3" ;; *) ok ;; esac
}

# A fake docker. What it knows comes from variables of the test:
#   STUB_NETWORK, STUB_CONTAINER, STUB_VERSION, STUB_RUNNING (targets with a dashboard),
#   STUB_UP_FAILS=1
# Every call is appended to $STUB_LOG, one line per call, arguments separated by spaces.
mkdir -p "$WORK/bin"
cat >"$WORK/bin/docker" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$STUB_LOG"
case "$1" in
  network)
    [ "$2" = inspect ] && [ "$3" = "${STUB_NETWORK:-}" ] && exit 0
    exit 1 ;;
  info)
    [ -z "${STUB_DOCKER_DOWN:-}" ] || exit 1
    exit 0 ;;
  inspect)
    last=${*: -1}
    [ "$last" = "${STUB_CONTAINER:-}" ] || exit 1
    case "$*" in *--format*) printf '%s %s\n' "${STUB_CONTAINER_RUNNING:-true}" "${STUB_VERSION:-}" ;; esac
    exit 0 ;;
  ps)
    for t in ${STUB_RUNNING:-}; do printf '%s\n' "$t"; done
    case "$*" in *" -a "*) for t in ${STUB_STOPPED:-}; do printf '%s\n' "$t"; done ;; esac
    exit 0 ;;
  compose)
    case "$*" in
      *" up "*)
        env | grep -E '^DASHBOARD_(ACCESS_RECHECK|SESSION_IDLE|SESSION_MAX|OIDC_SCOPES|OIDC_ISSUER|OIDC_DISPLAY_NAME)=' >"$STUB_LOG.env" || true
        [ -z "${STUB_UP_FAILS:-}" ] || exit 1 ;;
      *" logs "*) echo "stub log line" ;;
    esac
    exit 0 ;;
esac
exit 0
EOF
chmod +x "$WORK/bin/docker"

# new_tree makes a copy of the script with an empty deploy folder and one valid target "acme".
new_tree() {
  TREE=$WORK/tree-$1
  rm -rf "$TREE"
  mkdir -p "$TREE/scripts" "$TREE/deploy/local/targets"
  cp "$REPO/scripts/dashboard.sh" "$TREE/scripts/"
  cp "$REPO/deploy/local/compose.yaml" "$TREE/deploy/local/"
  cat >"$TREE/deploy/local/targets/acme.env" <<'ENV'
# a comment
TARGET_NETWORK=acme_default
TARGET_CYODA_CONTAINER=acme-cyoda-1
DASHBOARD_ENVIRONMENT_NAME=Acme local
DASHBOARD_CYODA_URL=http://acme-cyoda-1:8080
DASHBOARD_CYODA_TENANT=acme
DASHBOARD_CYODA_ISSUER=cyoda
DASHBOARD_OIDC_ISSUER=http://idp.acme.localhost:8080
DASHBOARD_OIDC_DISPLAY_NAME="Acme sign-in"
ENV
  : >"$TREE/deploy/local/targets/example.env"
  HAND=$TREE/handover
  mkdir -p "$HAND"
  cat >"$HAND/dashboard.env" <<'ENV'
DASHBOARD_OIDC_CLIENT_ID=dashboard
DASHBOARD_OIDC_SCOPES=openid profile
DASHBOARD_ACCESS_CLAIM=/roles
DASHBOARD_ACCESS_VALUE=dashboard-admin
ENV
  printf 'oidc-secret-value-1234' >"$HAND/oidc-client-secret"
  printf '{"clientSecret":"cyoda-secret-value-5678"}' >"$HAND/cyoda-credentials.json"
  chmod 600 "$HAND"/*
  export DASHBOARD_TARGET_FILES=$HAND
  STUB_LOG=$TREE/docker.log
  : >"$STUB_LOG"
  export STUB_LOG STUB_NETWORK=acme_default STUB_CONTAINER=acme-cyoda-1 STUB_VERSION=0.9.1
  export STUB_RUNNING='' STUB_STOPPED='' STUB_UP_FAILS='' STUB_DOCKER_DOWN='' STUB_CONTAINER_RUNNING=true
  unset DASHBOARD_ACCESS_RECHECK DASHBOARD_SESSION_IDLE DASHBOARD_SESSION_MAX
}

# run <args...> sets OUT and STATUS.
run() {
  OUT=$(cd "$TREE" && PATH="$WORK/bin:$PATH" bash scripts/dashboard.sh "$@" 2>&1)
  STATUS=$?
}

# ---------------------------------------------------------------------------
new_tree unknown
run up nope
expect_status "unknown target" 1 "$STATUS" "$OUT"
expect_has "unknown target lists known" "acme" "$OUT"
expect_has "unknown target points to example" "example.env" "$OUT"
run up example
expect_status "example is refused" 1 "$STATUS" "$OUT"
expect_has "example is refused like unknown" "unknown target" "$OUT"
for n in ../acme Acme 'ac me' 'acme/../acme' ''; do
  run up "$n"
  expect_status "target name \"$n\" is refused" 1 "$STATUS" "$OUT"
done
run down '../acme'
expect_status "down refuses a name that can leave the folder" 1 "$STATUS" "$OUT"
if [ ! -s "$STUB_LOG" ]; then ok; else bad "an unknown target reached docker" "$(cat "$STUB_LOG")"; fi

# ---------------------------------------------------------------------------
new_tree network
STUB_NETWORK=other
run up acme
expect_status "network missing" 1 "$STATUS" "$OUT"
expect_has "network missing message" "acme is not running (no Docker network acme_default)" "$OUT"

# ---------------------------------------------------------------------------
new_tree version
STUB_VERSION=0.8.3
run up acme
expect_status "old version" 1 "$STATUS" "$OUT"
expect_has "old version names it" "0.8.3" "$OUT"
expect_has "old version names the minimum" "0.9.0" "$OUT"
case "$(cat "$STUB_LOG")" in *"compose"*) bad "an old version still started compose" ;; *) ok ;; esac

for v in 0.9.0 0.9.1 0.10.0 0.9.1-rc1 v1.0.0 0.9.0+build5 1.2; do
  new_tree "v-$v"
  STUB_VERSION=$v
  run up acme
  expect_status "version $v is accepted" 0 "$STATUS" "$OUT"
done
for v in 0.8.99 0.9.0-rc1x 0.08.9 garbage; do
  new_tree "w-$v"
  STUB_VERSION=$v
  run up acme
  if [ "$v" = 0.9.0-rc1x ]; then
    expect_status "version $v is accepted (suffix)" 0 "$STATUS" "$OUT"
  else
    expect_status "version $v is refused" 1 "$STATUS" "$OUT"
  fi
done

new_tree nolabel
STUB_VERSION=
run up acme
expect_status "no label goes on" 0 "$STATUS" "$OUT"
expect_has "no label warns" "warning" "$OUT"

# ---------------------------------------------------------------------------
new_tree missing
rm "$HAND/oidc-client-secret"
: >"$HAND/cyoda-credentials.json"
run up acme
expect_status "hand-over missing" 1 "$STATUS" "$OUT"
expect_has "lists the missing secret" "oidc-client-secret" "$OUT"
expect_has "lists the empty credentials" "cyoda-credentials.json" "$OUT"
expect_lacks "does not list a present file" "  dashboard.env" "$OUT"
expect_has "points to the document" "docs/connecting-an-environment.md" "$OUT"

new_tree missing-all
rm -rf "$HAND"
run up acme
expect_has "lists dashboard.env too" "dashboard.env" "$OUT"
expect_status "hand-over folder missing" 1 "$STATUS" "$OUT"

new_tree missing-keys
printf 'DASHBOARD_OIDC_CLIENT_ID=x\n' >"$HAND/dashboard.env"
run up acme
expect_status "dashboard.env incomplete" 1 "$STATUS" "$OUT"
expect_has "names the missing key" "DASHBOARD_ACCESS_CLAIM" "$OUT"

new_tree default-folder
unset DASHBOARD_TARGET_FILES
mkdir -p "$TREE/deploy/local/secrets/acme"
cp "$HAND"/* "$TREE/deploy/local/secrets/acme/"
run up acme
expect_status "default hand-over folder is used" 0 "$STATUS" "$OUT"

# ---------------------------------------------------------------------------
new_tree other
STUB_RUNNING=sandbox
run up acme
expect_status "another target is running" 1 "$STATUS" "$OUT"
expect_has "says which" "sandbox" "$OUT"
expect_has "gives the command" "scripts/dashboard.sh down sandbox" "$OUT"
STUB_RUNNING=acme
run up acme
expect_status "the same target may be started again" 0 "$STATUS" "$OUT"

# ---------------------------------------------------------------------------
new_tree files
run up acme
expect_status "up" 0 "$STATUS" "$OUT"
expect_has "up prints the address" "http://localhost:5180" "$OUT"
GEN=$TREE/deploy/local/secrets/.generated/acme
# shellcheck disable=SC2012
mode() { ls -ld "$1" | cut -c1-10; }
for f in session-key postgres-password database-url; do
  if [ "$(mode "$GEN/$f")" = "-rw-------" ]; then ok; else bad "$f has mode $(mode "$GEN/$f")"; fi
done
for d in "$TREE/deploy/local/secrets" "$TREE/deploy/local/secrets/.generated" "$GEN"; do
  if [ "$(mode "$d")" = "drwx------" ]; then ok; else bad "$d has mode $(mode "$d")"; fi
done
if [ "$(wc -c <"$GEN/session-key" | tr -d ' ')" = 44 ]; then ok; else bad "session key is not 32 bytes in base64"; fi
expect_has "database url holds the password" "$(cat "$GEN/postgres-password")" "$(cat "$GEN/database-url")"
case "$(cat "$STUB_LOG")" in *"--force-recreate"*) ok ;; *) bad "a new password did not recreate the database" ;; esac

# secrets in the output or the arguments of docker
all="$OUT
$(cat "$STUB_LOG")"
for s in "$(cat "$GEN/session-key")" "$(cat "$GEN/postgres-password")" "$(cat "$GEN/database-url")" \
  oidc-secret-value-1234 cyoda-secret-value-5678; do
  expect_lacks "no secret in output or docker arguments" "$s" "$all"
done

# a second start keeps the files
before=$(cat "$GEN"/session-key "$GEN"/postgres-password "$GEN"/database-url)
: >"$STUB_LOG"
run up acme
after=$(cat "$GEN"/session-key "$GEN"/postgres-password "$GEN"/database-url)
if [ "$before" = "$after" ]; then ok; else bad "a second start changed generated files"; fi
case "$(cat "$STUB_LOG")" in *"--force-recreate"*) bad "a kept password still recreated the database" ;; *) ok ;; esac

# empty, half-written or wrong files are made again
: >"$GEN/session-key"
printf 'abc' >"$GEN/postgres-password"
printf 'postgres://dashboard:' >"$GEN/database-url"
chmod 644 "$GEN/database-url"
run up acme
if [ "$(wc -c <"$GEN/session-key" | tr -d ' ')" = 44 ]; then ok; else bad "empty session key was kept"; fi
if [ "$(wc -c <"$GEN/postgres-password" | tr -d ' ')" = 48 ]; then ok; else bad "short password was kept"; fi
expect_has "database url made again" "$(cat "$GEN/postgres-password")" "$(cat "$GEN/database-url")"
for f in session-key postgres-password database-url; do
  if [ "$(mode "$GEN/$f")" = "-rw-------" ]; then ok; else bad "$f has mode $(mode "$GEN/$f") after repair"; fi
done
printf 'short' >"$GEN/session-key"
run up acme
if [ "$(wc -c <"$GEN/session-key" | tr -d ' ')" = 44 ]; then ok; else bad "half-written session key was kept"; fi
for f in "$GEN"/*.new.*; do
  [ ! -e "$f" ] || bad "a temporary file was left behind"
done

# ---------------------------------------------------------------------------
new_tree data
printf 'FOO=1\n' >>"$TREE/deploy/local/targets/acme.env"
run up acme
expect_status "unknown key in a target file" 1 "$STATUS" "$OUT"
expect_has "names the key" "FOO" "$OUT"

new_tree data2
# shellcheck disable=SC2016
printf 'TARGET_NETWORK=$(touch %s/pwned)\n' "$TREE" >>"$TREE/deploy/local/targets/acme.env"
run up acme
if [ ! -e "$TREE/pwned" ]; then ok; else bad "a target file was executed"; fi
printf 'touch %s/pwned2\n' "$TREE" >>"$TREE/deploy/local/targets/acme.env"
run up acme
if [ ! -e "$TREE/pwned2" ]; then ok; else bad "a target file line was executed"; fi
expect_status "a line that is not KEY=value" 1 "$STATUS" "$OUT"

new_tree data3
# shellcheck disable=SC2016
printf 'DASHBOARD_ACCESS_VALUE=$(touch %s/pwned3)\nFOO=1\n' "$TREE" >>"$HAND/dashboard.env"
run up acme
expect_status "unknown key in dashboard.env" 1 "$STATUS" "$OUT"
if [ ! -e "$TREE/pwned3" ]; then ok; else bad "dashboard.env was executed"; fi

# ---------------------------------------------------------------------------
new_tree env
run up acme
expect_lacks "limits reached the program without being set" "DASHBOARD_ACCESS_RECHECK" "$(cat "$STUB_LOG.env")"
export DASHBOARD_ACCESS_RECHECK=1m DASHBOARD_SESSION_IDLE=2m DASHBOARD_SESSION_MAX=
run up acme
unset DASHBOARD_ACCESS_RECHECK DASHBOARD_SESSION_IDLE DASHBOARD_SESSION_MAX
expect_has "recheck is passed on" "DASHBOARD_ACCESS_RECHECK=1m" "$(cat "$STUB_LOG.env")"
expect_has "idle is passed on" "DASHBOARD_SESSION_IDLE=2m" "$(cat "$STUB_LOG.env")"
expect_lacks "an empty value is not passed on" "DASHBOARD_SESSION_MAX" "$(cat "$STUB_LOG.env")"
expect_has "scopes of the hand-over are passed on" "DASHBOARD_OIDC_SCOPES=openid profile" "$(cat "$STUB_LOG.env")"

# ---------------------------------------------------------------------------
new_tree fails
STUB_UP_FAILS=1
run up acme
expect_status "start fails" 1 "$STATUS" "$OUT"
expect_has "failure shows the log" "stub log line" "$OUT"
expect_has "failure points to the issuer address" "issuer address" "$OUT"

new_tree option
run up acme --provider x
expect_status "an option nobody knows" 1 "$STATUS" "$OUT"

# ---------------------------------------------------------------------------
new_tree down
STUB_RUNNING=sandbox
run down
expect_status "down without target" 0 "$STATUS" "$OUT"
expect_has "down stops the running one" "-p dashboard-sandbox" "$(cat "$STUB_LOG")"
expect_has "down uses compose down" " down" "$(cat "$STUB_LOG")"
for bad_arg in "network rm" "network disconnect" "--volumes" " -v" "rm "; do
  expect_lacks "down never uses \"$bad_arg\"" "$bad_arg" "$(cat "$STUB_LOG")"
done
: >"$STUB_LOG"
run down acme
expect_has "down with a target" "-p dashboard-acme" "$(cat "$STUB_LOG")"
STUB_RUNNING=''
run down
expect_status "down with nothing running" 0 "$STATUS" "$OUT"
expect_has "down says so" "No dashboard is running" "$OUT"
run logs
expect_status "logs with nothing running" 1 "$STATUS" "$OUT"

# ---------------------------------------------------------------------------
new_tree docker-down
STUB_DOCKER_DOWN=1
run up acme
expect_status "Docker does not answer" 1 "$STATUS" "$OUT"
expect_has "says Docker does not answer" "Docker does not answer" "$OUT"
expect_lacks "does not blame the network" "no Docker network" "$OUT"

new_tree stopped-cyoda
STUB_CONTAINER_RUNNING=false
run up acme
expect_status "cyoda container stopped" 1 "$STATUS" "$OUT"
expect_has "says the container is stopped" "acme-cyoda-1 is stopped" "$OUT"

new_tree bad-file
: >"$TREE/deploy/local/targets/my_env.env"
run up nope
expect_status "invalid target file name, unknown target" 1 "$STATUS" "$OUT"
expect_has "still lists the known targets" "known targets: acme" "$OUT"
expect_has "names the ignored file" "my_env.env" "$OUT"
expect_has "says which characters a name may have" "lower-case letters, digits" "$OUT"
run up my_env
expect_status "invalid target file name" 1 "$STATUS" "$OUT"
expect_has "invalid target file name gives a message" "unknown target" "$OUT"

new_tree stopped-only
STUB_STOPPED=sandbox
run down
expect_has "down finds a stopped dashboard" "-p dashboard-sandbox" "$(cat "$STUB_LOG")"
new_tree one-running-one-stopped
STUB_RUNNING=acme
STUB_STOPPED=sandbox
run down
expect_status "down with one running and one stopped" 0 "$STATUS" "$OUT"
expect_has "down picks the running one" "-p dashboard-acme" "$(cat "$STUB_LOG")"
expect_lacks "down leaves the stopped one's name out" "dashboard-sandbox" "$(cat "$STUB_LOG")"
run logs
expect_status "logs with one running and one stopped" 0 "$STATUS" "$OUT"

new_tree dbhost
run up acme
expect_has "database host is specific to the target" "@dashboard-acme-sessions-db:5432" "$(cat "$TREE/deploy/local/secrets/.generated/acme/database-url")"
printf 'postgres://dashboard:%s@postgres:5432/dashboard?sslmode=disable' "$(cat "$TREE/deploy/local/secrets/.generated/acme/postgres-password")" >"$TREE/deploy/local/secrets/.generated/acme/database-url"
run up acme
expect_has "an address with the old host is made again" "@dashboard-acme-sessions-db:5432" "$(cat "$TREE/deploy/local/secrets/.generated/acme/database-url")"
# nothing started here may answer to a generic name on the target's network
if grep -qE '^  (dashboard|postgres):$' "$REPO/deploy/local/compose.yaml" &&
  ! grep -A8 -E '^  postgres:$' "$REPO/deploy/local/compose.yaml" | grep -q 'sessions-db'; then
  bad "compose.yaml has a generic service name"
else
  ok
fi
if grep -qE '^  dashboard:$' "$REPO/deploy/local/compose.yaml"; then bad "the dashboard service has a generic name"; else ok; fi

# ---------------------------------------------------------------------------
# demo_tree adds the target "demo" with a set-up that only notes how it is
# called. STUB_DEMO is the provider of the demo stack that runs, if any.
demo_tree() {
  new_tree "$1"
  # The demo makes its own hand-over files; this folder must not be used.
  export DASHBOARD_TARGET_FILES=$TREE/nowhere
  STUB_NETWORK=dashboard-demo-net
  STUB_CONTAINER=dashboard-demo-cyoda
  export STUB_DEMO='' STUB_SETUP_FAILS=''
  cp "$REPO/deploy/local/targets/demo.env" "$TREE/deploy/local/targets/"
  mkdir -p "$TREE/deploy/local/demo"
  cat >"$TREE/deploy/local/demo/setup.sh" <<'SETUP'
printf 'setup %s\n' "$*" >>"$STUB_LOG"
case "$1" in
  check) [ "$2" = "$STUB_DEMO" ] || { echo "check failed: stub" >&2; exit 1; } ;;
  up)
    [ -z "$STUB_SETUP_FAILS" ] || exit 1
    dir=$(cd "$(dirname "$0")/.." && pwd)/secrets/demo
    mkdir -p "$dir"
    printf 'DASHBOARD_OIDC_CLIENT_ID=d\nDASHBOARD_ACCESS_CLAIM=/r\nDASHBOARD_ACCESS_VALUE=v\n' >"$dir/dashboard.env"
    echo x >"$dir/oidc-client-secret"
    echo x >"$dir/cyoda-credentials.json" ;;
esac
SETUP
}
# calls prints the calls that start, stop or prepare something, in order.
calls() { grep -oE 'setup .*|-p dashboard-demo .* (up|down)( |$)' "$STUB_LOG" | sed -E 's/ -f [^ ]*//; s/ +$//' | tr '\n' ';'; }
expect_calls() {
  if [ "$(calls)" = "$2" ]; then ok; else bad "$1: wrong calls" "$(calls)"; fi
}

demo_tree demo-default
run up demo
expect_status "demo starts" 0 "$STATUS" "$OUT"
expect_calls "the default provider is zitadel" "setup check zitadel;-p dashboard-demo --progress quiet down;setup up zitadel;-p dashboard-demo up;"
expect_has "demo says who may sign in" "ada" "$OUT"
expect_has "demo says where the passwords are" "deploy/local/secrets/demo/fixture.json" "$OUT"
expect_has "the issuer is Zitadel's" "DASHBOARD_OIDC_ISSUER=http://auth.localtest.me:8191
" "$(cat "$STUB_LOG.env")
"
expect_has "the button names Zitadel" "DASHBOARD_OIDC_DISPLAY_NAME=Zitadel" "$(cat "$STUB_LOG.env")"
: >"$STUB_LOG"
STUB_DEMO=zitadel
run up demo
expect_status "demo starts again" 0 "$STATUS" "$OUT"
expect_calls "a stack that works is kept" "setup check zitadel;-p dashboard-demo up;"
expect_has "says that it is kept" "already running" "$OUT"

: >"$STUB_LOG"
run up demo --provider keycloak
expect_status "demo with another provider" 0 "$STATUS" "$OUT"
expect_calls "another provider replaces the stack and the dashboard" "setup check keycloak;-p dashboard-demo --progress quiet down;setup up keycloak;-p dashboard-demo up;"
expect_has "the issuer is Keycloak's" "DASHBOARD_OIDC_ISSUER=http://auth.localtest.me:8191/realms/demo" "$(cat "$STUB_LOG.env")"
expect_has "the button names Keycloak" "DASHBOARD_OIDC_DISPLAY_NAME=Keycloak" "$(cat "$STUB_LOG.env")"

mkdir -p "$TREE/deploy/local/secrets/acme" "$TREE/deploy/local/secrets/.generated/acme"
: >"$STUB_LOG"
run down demo
expect_status "down demo" 0 "$STATUS" "$OUT"
expect_calls "down removes the dashboard, then the stack" "-p dashboard-demo down;setup down;"
for d in demo .generated/demo; do
  if [ ! -e "$TREE/deploy/local/secrets/$d" ]; then ok; else bad "down demo leaves secrets/$d behind"; fi
done
for d in acme .generated/acme; do
  if [ -d "$TREE/deploy/local/secrets/$d" ]; then ok; else bad "down demo removed secrets/$d"; fi
done
: >"$STUB_LOG"
run down acme
expect_calls "down of another target leaves the demo alone" ""

demo_tree demo-options
run up demo --provider okta
expect_status "unknown provider" 1 "$STATUS" "$OUT"
expect_has "unknown provider is named" "okta" "$OUT"
expect_has "unknown provider lists the known" "zitadel or keycloak" "$OUT"
run up demo --provider
expect_status "provider without a name" 1 "$STATUS" "$OUT"
expect_has "provider without a name says so" "zitadel or keycloak" "$OUT"
run up demo --colour
expect_status "unknown option for demo" 1 "$STATUS" "$OUT"
run up acme --provider keycloak
expect_status "provider for another target" 1 "$STATUS" "$OUT"
expect_has "provider for another target says why" "only for the target demo" "$OUT"
expect_calls "a wrong option starts nothing" ""

demo_tree demo-other
STUB_RUNNING=acme
run up demo
expect_status "demo while another dashboard runs" 1 "$STATUS" "$OUT"
expect_has "demo names the other one" "scripts/dashboard.sh down acme" "$OUT"
expect_calls "the demo stack is not started for nothing" ""

demo_tree demo-fails
STUB_SETUP_FAILS=1
run up demo
expect_status "the set-up fails" 1 "$STATUS" "$OUT"
expect_has "says how to clean up" "scripts/dashboard.sh down demo" "$OUT"
expect_calls "no dashboard without its stack" "setup check zitadel;-p dashboard-demo --progress quiet down;setup up zitadel;"

demo_tree demo-tools
mkdir "$TREE/bin"
for t in bash cat cut dirname basename env grep head id sort tr; do ln -s "$(command -v "$t")" "$TREE/bin/$t"; done
for t in docker curl openssl; do ln -s "$WORK/bin/docker" "$TREE/bin/$t"; done
OUT=$(cd "$TREE" && PATH="$TREE/bin" bash scripts/dashboard.sh up demo 2>&1)
STATUS=$?
expect_status "a tool is missing" 1 "$STATUS" "$OUT"
expect_has "names the missing tool" "needs jq" "$OUT"
expect_calls "a missing tool starts nothing" ""

# The real set-up: a stack of one provider does not pass for the other's.
if command -v jq >/dev/null; then
  demo_tree demo-real
  cp -R "$REPO/deploy/local/demo" "$TREE/deploy/local/"
  mkdir -p "$TREE/deploy/local/secrets/demo"
  printf '{"provider":"zitadel"}' >"$TREE/deploy/local/secrets/demo/fixture.json"
  OUT=$(PATH="$WORK/bin:$PATH" bash "$TREE/deploy/local/demo/setup.sh" check keycloak 2>&1)
  STATUS=$?
  expect_status "the check refuses another provider's stack" 1 "$STATUS" "$OUT"
  expect_has "the check says why" "no demo stack with keycloak" "$OUT"
  OUT=$(bash "$TREE/deploy/local/demo/setup.sh" up okta 2>&1)
  expect_status "the set-up refuses an unknown provider" 2 "$?" "$OUT"

  # A stack whose hand-over files are not all there is of no use to the dashboard.
  mkdir "$TREE/bin"
  # shellcheck disable=SC2016
  printf '#!/bin/sh\nprintf "curl\\n" >>"$STUB_LOG"\nexit 7\n' >"$TREE/bin/curl"
  chmod +x "$TREE/bin/curl"
  for f in dashboard.env oidc-client-secret cyoda-credentials.json; do
    for state in missing empty; do
      for g in dashboard.env oidc-client-secret cyoda-credentials.json; do
        echo x >"$TREE/deploy/local/secrets/demo/$g"
      done
      if [ "$state" = missing ]; then rm "$TREE/deploy/local/secrets/demo/$f"; else : >"$TREE/deploy/local/secrets/demo/$f"; fi
      : >"$STUB_LOG"
      OUT=$(PATH="$TREE/bin:$WORK/bin:$PATH" bash "$TREE/deploy/local/demo/setup.sh" check zitadel 2>&1)
      expect_status "the check with $f $state" 1 "$?" "$OUT"
      expect_has "the check with $f $state names it" "check failed: the hand-over file $f is missing or empty" "$OUT"
      expect_lacks "the check with $f $state asks nobody" "curl" "$(cat "$STUB_LOG")"
    done
  done

  # "down demo" must never take the dashboard of a target for a part of the stack.
  : >"$STUB_LOG"
  OUT=$(PATH="$WORK/bin:$PATH" bash "$TREE/deploy/local/demo/setup.sh" down 2>&1)
  project=$(sed -n 's/.* -p \([^ ]*\) .*/\1/p' "$STUB_LOG")
  case "$project" in
    dashboard-demo*_*) ok ;;
    *) bad "the stack's project \"$project\" can be that of a target" ;;
  esac
fi
for f in "$REPO"/deploy/local/demo/compose.yaml "$REPO"/deploy/local/compose.yaml; do
  if grep -E '^ +image: .*/|^ +image: postgres' "$f" | grep -qv '@sha256:'; then bad "$f has an image without a digest"; else ok; fi
  if grep -E '^ +- "[^"]*:[0-9]+:[0-9]+"' "$f" | grep -qv '"127\.0\.0\.1:'; then bad "$f opens a port to the network"; else ok; fi
done

# ---------------------------------------------------------------------------
run
expect_status "no command" 2 "$STATUS" "$OUT"

printf '%s passed, %s failed\n' "$pass" "$failed"
[ "$failed" -eq 0 ]
