#!/usr/bin/env bash
# Checks the chart without a cluster: it renders in every way it can be routed,
# the results are valid for Kubernetes, and wrong values are refused.
#
#   deploy/helm/test-render.sh
#
# Works with bash 3.2 (macOS) and later. Needs helm and kubeconform, and access
# to the internet: kubeconform downloads the schemas of Kubernetes.
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
CHART="$HERE/cyoda-env-dashboard"
SETTINGS="$HERE/../../docs/connecting-an-environment.md"

for tool in helm kubeconform; do
  command -v "$tool" >/dev/null || {
    printf '%s is needed\n' "$tool" >&2
    exit 2
  }
done

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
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
# expect_lacks <name> <unwanted> <text>
expect_lacks() {
  case "$3" in *"$2"*) fail "$1: has \"$2\"" "$3" ;; esac
}
# expect_is <name> <wanted> <actual>
expect_is() {
  [ "$2" = "$3" ] || fail "$1: expected \"$2\", got \"$3\""
}

# What an adopter must give, whatever the routing.
REQUIRED="publicUrl=https://dashboard.acme.example:8443
environmentName=Acme test
cyoda.url=https://cyoda.acme.example
cyoda.tenant=acme
cyoda.credentials.existingSecret=acme-credentials
oidc.issuer=https://idp.acme.example
oidc.clientId=dashboard-acme
oidc.clientSecret.existingSecret=acme-client-secret
access.claim=/roles
access.value=dashboard-admin
session.key.existingSecret=acme-session-key
postgres.existingSecret=acme-database"

# require_all [<value to leave out>] puts the required values into ARGS.
require_all() {
  local pair
  ARGS=()
  while IFS= read -r pair; do
    if [ "${pair%%=*}" != "${1:-}" ]; then ARGS+=(--set "$pair"); fi
  done <<<"$REQUIRED"
}

GATEWAY=(--set "gateway.parentRefs[0].name=acme-gateway")
INGRESS=(--set gateway.enabled=false --set ingress.enabled=true)
NO_ROUTING=(--set gateway.enabled=false)

# render <name> <arguments of helm>... writes $WORK/<name>.yaml and checks what
# holds for every rendering.
render() {
  local name=$1 out
  shift
  require_all
  helm template dashboard "$CHART" "${ARGS[@]}" "$@" >"$WORK/$name.yaml" || fail "$name: does not render"
  # There is no schema for HTTPRoute: it is not part of Kubernetes itself.
  out=$(kubeconform -strict -kubernetes-version 1.31.0 -skip HTTPRoute -summary "$WORK/$name.yaml" 2>&1) ||
    fail "$name: not valid" "$out"
  if grep -Eq 'kind:[[:space:]]*"?Secret"?[[:space:]]*$' "$WORK/$name.yaml"; then fail "$name: renders a Secret"; fi
  # A file mounted with subPath never changes, so rotation would not work.
  if grep -iq subPath "$WORK/$name.yaml"; then fail "$name: uses subPath"; fi
}

# object <name> <kind> prints the objects of that kind.
object() {
  awk -v kind="kind: $2" '
    function flush() { if (found) printf "%s", text; text = ""; found = 0 }
    /^---/ { flush(); next }
    { text = text $0 "\n"; if ($0 == kind) found = 1 }
    END { flush() }' "$WORK/$1.yaml"
}

# value_of <name> <variable> prints a variable of the Deployment as it is written there.
value_of() {
  object "$1" Deployment | awk -v name="$2" '
    $1 == "-" && $2 == "name:" && $3 == name { getline; sub(/^ *value: /, ""); print }'
}

# refused <name> <value that the message must name> <arguments of helm>...
refused() {
  local name=$1 value=$2 out
  shift 2
  if out=$(helm template dashboard "$CHART" "$@" 2>&1); then fail "$name: is accepted"; fi
  # Versions of helm write /a/b or a.b.
  expect_has "$name" "$value" "$(printf '%s\n' "$out" | tr / .)"
}

# --- it renders ------------------------------------------------------------

require_all
out=$(helm lint --strict "$CHART" "${ARGS[@]}" "${GATEWAY[@]}" 2>&1) || fail "helm lint" "$out"
ok "helm lint"

render gateway "${GATEWAY[@]}"
render ingress "${INGRESS[@]}" --set ingress.className=acme
render no-routing "${NO_ROUTING[@]}"
render replicas "${GATEWAY[@]}" --set replicas=3

route=$(object gateway HTTPRoute)
expect_has "the HTTPRoute" "- name: acme-gateway" "$route"
expect_has "the HTTPRoute" "dashboard.acme.example" "$route"
expect_lacks "the HTTPRoute" 8443 "$route"
expect_is "an Ingress beside the HTTPRoute" "" "$(object gateway Ingress)"
ok "with a Gateway, the host is that of publicUrl"

ingress=$(object ingress Ingress)
expect_has "the Ingress" 'ingressClassName: "acme"' "$ingress"
expect_has "the Ingress" 'host: "dashboard.acme.example"' "$ingress"
expect_is "an HTTPRoute beside the Ingress" "" "$(object ingress HTTPRoute)"
ok "with an Ingress, the host is that of publicUrl"

expect_is "routing that nobody asked for" "" "$(object no-routing HTTPRoute)$(object no-routing Ingress)"
ok "it renders without routing"

render hostnames "${GATEWAY[@]}" --set "gateway.hostnames[0]=other.acme.example"
expect_has "the HTTPRoute" other.acme.example "$(object hostnames HTTPRoute)"
expect_lacks "the HTTPRoute" dashboard.acme.example "$(object hostnames HTTPRoute)"
render host "${INGRESS[@]}" --set ingress.host=other.acme.example
expect_has "the Ingress" 'host: "other.acme.example"' "$(object host Ingress)"
ok "a host of its own wins over that of publicUrl"

expect_is "a budget for one replica" "" "$(object gateway PodDisruptionBudget)"
expect_has "the budget for three" "minAvailable: 1" "$(object replicas PodDisruptionBudget)"
expect_has "the Deployment" "replicas: 3" "$(object replicas Deployment)"
ok "only several replicas have a disruption budget"

# notes <arguments of helm>... prints what an install says at its end.
notes() {
  require_all
  # No cluster is asked, also when the person who runs this has one.
  KUBECONFIG=/dev/null helm install dashboard "$CHART" --dry-run=client "${ARGS[@]}" "$@" | sed -n '/^NOTES:/,$p'
}

out=$(notes "${GATEWAY[@]}")
expect_has "the notes" "https://dashboard.acme.example:8443/auth/callback" "$out"
expect_has "the notes" "https://dashboard.acme.example:8443/login" "$out"
expect_lacks "the notes with routing" port-forward "$out"
out=$(notes "${NO_ROUTING[@]}" --set publicUrl=http://localhost:5190)
expect_has "the notes without routing" "service/dashboard-cyoda-env-dashboard 5190:80" "$out"
ok "the notes give the addresses for the provider, and the way in without routing"

# --- settings --------------------------------------------------------------

OPTIONAL="cyoda.issuer DASHBOARD_CYODA_ISSUER acme-cyoda
oidc.scopes DASHBOARD_OIDC_SCOPES openid acme
oidc.displayName DASHBOARD_OIDC_DISPLAY_NAME Acme sign-in
access.recheck DASHBOARD_ACCESS_RECHECK 1m30s
session.idle DASHBOARD_SESSION_IDLE 15m
session.max DASHBOARD_SESSION_MAX 4h"

optional=()
while read -r value variable content; do
  optional+=(--set "$value=$content")
  expect_lacks "without $value, the Deployment" "$variable" "$(object gateway Deployment)"
done <<<"$OPTIONAL"
ok "an optional value that is not set is not passed on"

render settings "${GATEWAY[@]}" "${optional[@]}"
while read -r _ variable content; do
  expect_is "$variable" "\"$content\"" "$(value_of settings "$variable")"
done <<<"$OPTIONAL
publicUrl DASHBOARD_PUBLIC_URL https://dashboard.acme.example:8443
environmentName DASHBOARD_ENVIRONMENT_NAME Acme test
cyoda.url DASHBOARD_CYODA_URL https://cyoda.acme.example
cyoda.tenant DASHBOARD_CYODA_TENANT acme
oidc.issuer DASHBOARD_OIDC_ISSUER https://idp.acme.example
oidc.clientId DASHBOARD_OIDC_CLIENT_ID dashboard-acme
access.claim DASHBOARD_ACCESS_CLAIM /roles
access.value DASHBOARD_ACCESS_VALUE dashboard-admin"
ok "each value reaches its setting"

# The image fixes the folder of the web pages.
# shellcheck disable=SC2016 # literal backquotes
documented=$(sed -n 's/^| `\(DASHBOARD_[A-Z_]*\)`.*/\1/p' "$SETTINGS" | grep -v '^DASHBOARD_WEB_DIR$')
expect_has "the documented settings" DASHBOARD_PUBLIC_URL "$documented"
for variable in $documented; do
  [ -n "$(value_of settings "$variable")" ] || fail "the chart has no value for $variable"
done
ok "each documented setting has a value"

render keys "${GATEWAY[@]}" \
  --set cyoda.credentials.existingSecretKey=key-1 --set oidc.clientSecret.existingSecretKey=key-2 \
  --set session.key.existingSecretKey=key-3 --set postgres.existingSecretKey=key-4
while read -r variable secret default_key other_key; do
  path=$(value_of gateway "$variable" | tr -d '"')
  for name in gateway keys; do
    expect_is "$variable" "\"$path\"" "$(value_of "$name" "$variable")"
    expect_has "$name: the Deployment" "mountPath: ${path%/*}"$'\n' "$(object "$name" Deployment)"
    if [ "$name" = keys ]; then key=$other_key; else key=$default_key; fi
    # The lines of the volume, without their indentation.
    expect_has "$name: the volume of $secret" \
      "secretName: \"$secret\" defaultMode: 288 items: - key: \"$key\" path: ${path##*/} " \
      "$(object "$name" Deployment | sed 's/0440/288/' | tr -s ' \n' ' ')"
  done
done <<'SECRETS'
DASHBOARD_CYODA_CREDENTIALS_FILE acme-credentials cyoda-credentials.json key-1
DASHBOARD_OIDC_CLIENT_SECRET_FILE acme-client-secret oidc-client-secret key-2
DASHBOARD_SESSION_KEY_FILE acme-session-key session-key key-3
DASHBOARD_DATABASE_URL_FILE acme-database database-url key-4
SECRETS
ok "each secret is mounted where its setting says"

# The values that docs/installing.md gives for a private certificate authority.
cat >"$WORK/private-ca-values.yaml" <<'YAML'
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
YAML
render private-ca "${GATEWAY[@]}" --values "$WORK/private-ca-values.yaml"
expect_is SSL_CERT_DIR /etc/dashboard/ca "$(value_of private-ca SSL_CERT_DIR)"
lines=$(object private-ca Deployment | tr -s ' \n' ' ')
expect_has "the volumes" "- configMap: name: acme-ca name: ca " "$lines"
expect_has "the mounts" "- mountPath: /etc/dashboard/ca name: ca readOnly: true " "$lines"
ok "a private certificate authority can be mounted"

# Helm gives a chart this value when another chart depends on it.
render global "${GATEWAY[@]}" --set global.acme=1
ok "it can be a dependency of another chart"

# --- what is refused -------------------------------------------------------

while IFS= read -r pair; do
  value=${pair%%=*}
  require_all "$value"
  refused "without $value" "$value" "${ARGS[@]}" "${GATEWAY[@]}"
done <<<"$REQUIRED"
ok "each missing required value is named"

require_all
refused "a Gateway without parentRefs" gateway.parentRefs "${ARGS[@]}"
refused "a Gateway and an Ingress" ingress.enabled "${ARGS[@]}" "${GATEWAY[@]}" --set ingress.enabled=true
ok "routing that cannot work is refused"

refused "http for a public host" publicUrl "${ARGS[@]}" "${GATEWAY[@]}" --set publicUrl=http://dashboard.acme.example
refused "http for a host like localhost" publicUrl "${ARGS[@]}" "${GATEWAY[@]}" --set publicUrl=http://localhost.acme.example
render localhost "${NO_ROUTING[@]}" --set publicUrl=http://localhost:5180
render loopback "${NO_ROUTING[@]}" --set publicUrl=http://127.0.0.1:5180
ok "http is for localhost only"

refused "a number as access.value" access.value "${ARGS[@]}" "${GATEWAY[@]}" --set access.value=123
refused "scopes without openid" oidc.scopes "${ARGS[@]}" "${GATEWAY[@]}" --set "oidc.scopes=profile email"
refused "a duration without a unit" session.idle "${ARGS[@]}" "${GATEWAY[@]}" --set-string session.idle=30
refused "a duration of nothing" session.max "${ARGS[@]}" "${GATEWAY[@]}" --set session.max=0s
refused "an unknown value" publicURL "${ARGS[@]}" "${GATEWAY[@]}" --set publicURL=https://dashboard.acme.example
refused "an unknown value in a group" clientID "${ARGS[@]}" "${GATEWAY[@]}" --set oidc.clientID=dashboard-acme
ok "mistakes in values are refused"

printf 'The chart renders and refuses as it should\n'
