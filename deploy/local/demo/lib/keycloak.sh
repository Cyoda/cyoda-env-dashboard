# shellcheck shell=bash
# Keycloak: it reads the realm, with the dashboard's client and two people, when
# it starts. Sourced by setup.sh.

keycloak_files() {
  password | write "$STACK/admin-password"
  openssl rand -hex 32 | tr -d '\n' | write "$HANDOVER/oidc-client-secret"
  {
    printf 'bootstrap-admin-username=admin\n'
    printf 'bootstrap-admin-password=%s\n' "$(cat "$STACK/admin-password")"
  } | write "$STACK/keycloak.conf"
  jq --rawfile client "$HANDOVER/oidc-client-secret" \
    --rawfile ada "$STACK/ada-password" --rawfile bob "$STACK/bob-password" \
    '.clients[0].secret = $client
     | (.users[] | select(.username == "ada")).credentials = [{type: "password", value: $ada}]
     | (.users[] | select(.username == "bob")).credentials = [{type: "password", value: $bob}]' \
    "$DEMO/keycloak-realm.json" | write "$STACK/keycloak-realm.json"
}

keycloak_setup() {
  write "$HANDOVER/dashboard.env" <<ENV
DASHBOARD_OIDC_CLIENT_ID=dashboard
DASHBOARD_OIDC_SCOPES=openid profile email offline_access
DASHBOARD_ACCESS_CLAIM=/realm_access/roles
DASHBOARD_ACCESS_VALUE=$ROLE
ENV
  jq '.users | map({(.username): .id}) | add' "$DEMO/keycloak-realm.json" | write "$STACK/people.json"
  jq -n --rawfile password "$STACK/admin-password" --arg role "$ROLE" \
    '{username: "admin", password: $password, realm: "demo", role: $role}' | write "$STACK/provider-admin.json"
}
