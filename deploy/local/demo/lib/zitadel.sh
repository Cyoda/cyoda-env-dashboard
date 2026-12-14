# shellcheck shell=bash
# shellcheck disable=SC2034 # TOKEN is read by call in setup.sh
# Zitadel: start-up files, the dashboard's client, and two people. Sourced by setup.sh.

zitadel_files() {
  openssl rand -hex 16 | tr -d '\n' | write "$STACK/zitadel-masterkey" # exactly 32 characters
  openssl rand -hex 16 | tr -d '\n' | write "$STACK/zitadel-db-password"
  password | write "$STACK/admin-password"
  # One file for Zitadel's settings and for its first start: each reads its own part.
  # The machine user is the administrator whose token this set-up uses.
  jq -n --rawfile db "$STACK/zitadel-db-password" --rawfile admin "$STACK/admin-password" \
    '{Database: {postgres: {User: {Password: $db}, Admin: {Password: $db}}},
      FirstInstance: {Org: {
        Human: {Password: $admin, PasswordChangeRequired: false},
        Machine: {
          Machine: {Username: "demo-setup", Name: "Demo set-up"},
          Pat: {ExpirationDate: (now + 365 * 86400 | todate)}
        }
      }}}' | write "$STACK/zitadel-config.json"
}

zitadel_setup() {
  local api="$PROVIDER_URL/management/v1" project ada bob app answer client_id
  # It serves the discovery document seconds before its API answers.
  wait_for "the API of Zitadel" "$api/healthz" dashboard-demo-zitadel
  chmod 600 "$STACK/out/admin-token"
  TOKEN=$(tr -d '\n' <"$STACK/out/admin-token")

  project=$(call POST "$api/projects" '{"name":"Cyoda dashboard","projectRoleAssertion":true}' | jq -er .id)
  call POST "$api/projects/$project/roles" \
    "{\"roleKey\":\"$ROLE\",\"displayName\":\"May use the dashboard\"}" >/dev/null

  # devMode allows the http addresses of a local run. With the two assertions,
  # the ID token holds the person's roles and name.
  app=$(jq -nc --arg url "$PUBLIC_URL" '{
    name: "dashboard",
    redirectUris: [$url + "/auth/callback"],
    postLogoutRedirectUris: [$url + "/login"],
    responseTypes: ["OIDC_RESPONSE_TYPE_CODE"],
    grantTypes: ["OIDC_GRANT_TYPE_AUTHORIZATION_CODE", "OIDC_GRANT_TYPE_REFRESH_TOKEN"],
    appType: "OIDC_APP_TYPE_WEB",
    authMethodType: "OIDC_AUTH_METHOD_TYPE_BASIC",
    version: "OIDC_VERSION_1_0",
    devMode: true,
    idTokenRoleAssertion: true,
    idTokenUserinfoAssertion: true
  }')
  answer=$(call POST "$api/projects/$project/apps/oidc" "$app")
  client_id=$(jq -er .clientId <<<"$answer")
  jq -ej .clientSecret <<<"$answer" | write "$HANDOVER/oidc-client-secret"
  write "$HANDOVER/dashboard.env" <<ENV
DASHBOARD_OIDC_CLIENT_ID=$client_id
DASHBOARD_OIDC_SCOPES=openid profile email offline_access urn:zitadel:iam:org:project:roles
DASHBOARD_ACCESS_CLAIM=/urn:zitadel:iam:org:project:roles
DASHBOARD_ACCESS_VALUE=$ROLE
ENV

  ada=$(zitadel_person ada Ada)
  bob=$(zitadel_person bob Bob)
  call POST "$api/users/$ada/grants" "{\"projectId\":\"$project\",\"roleKeys\":[\"$ROLE\"]}" >/dev/null

  jq -n --arg ada "$ada" --arg bob "$bob" '{ada: $ada, bob: $bob}' | write "$STACK/people.json"
  jq -n --rawfile token "$STACK/out/admin-token" --arg project "$project" --arg role "$ROLE" \
    '{token: ($token | rtrimstr("\n")), projectId: $project, role: $role}' | write "$STACK/provider-admin.json"
}

# zitadel_person <user name> <first name> prints the id of the new person.
zitadel_person() {
  local person
  person=$(jq -nc --arg name "$1" --arg first "$2" --rawfile password "$STACK/$1-password" '{
      userName: $name,
      profile: {firstName: $first, lastName: "Example", preferredLanguage: "en"},
      email: {email: ($name + "@example.com"), isEmailVerified: true},
      password: $password, passwordChangeRequired: false
    }') || die "the person $1 cannot be described"
  call POST "$PROVIDER_URL/management/v1/users/human/_import" "$person" | jq -er .userId
}

# zitadel_roles <person's id> prints the roles that count now, as a JSON array.
zitadel_roles() {
  local project query
  TOKEN=$(jq -er .providerAdmin.token "$HANDOVER/fixture.json") || return 1
  project=$(jq -er .providerAdmin.projectId "$HANDOVER/fixture.json") || return 1
  query=$(jq -nc --arg id "$1" '{queries: [{userIdQuery: {userId: $id}}]}') || return 1
  call POST "$PROVIDER_URL/management/v1/users/grants/_search" "$query" |
    jq -ec --arg project "$project" \
      '[.result[]? | select(.projectId == $project and .state == "USER_GRANT_STATE_ACTIVE") | .roleKeys[]?]'
}
