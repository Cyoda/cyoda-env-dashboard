# shellcheck shell=bash
# shellcheck disable=SC2034 # TOKEN is read by call in setup.sh
# cyoda-go: access for the dashboard, and test data. Sourced by setup.sh. The
# requests are those of section 2 of docs/connecting-an-environment.md.

KEY_ID=dashboard-demo

# new_client <id> <onBehalfOf> prints {"clientId","clientSecret"}. TOKEN must be an admin's.
new_client() {
  call POST "$CYODA_URL/api/clients?clientId=$1&onBehalfOf=$2" |
    jq '{clientId: (.client_id // error("no client id")), clientSecret: (.client_secret // error("no client secret"))}'
}

# cyoda_access makes the two clients and the trusted key, and writes cyoda-credentials.json.
cyoda_access() {
  local key="$STACK/dashboard-key.pem" n valid_to trusted
  # The first admin token is signed inside the container, which holds the key.
  TOKEN=$(compose '*' exec -T cyoda /cyoda token --tenant "$TENANT" 2>/dev/null) ||
    die "cyoda-go gave no admin token"

  new_client dashboard true | write "$STACK/dashboard-client.json"
  new_client demo-seed false | write "$STACK/seed-client.json"

  openssl genrsa -out "$key" 2048 2>/dev/null
  # The public key in DER ends with the modulus (256 bytes) and the exponent (5 bytes).
  n=$(openssl rsa -in "$key" -pubout -outform DER 2>/dev/null | tail -c 261 | head -c 256 | base64url)
  valid_to=$(jq -nr 'now + 365 * 86400 | todate')
  # No "issuers": the dashboard's assertions carry no "iss".
  trusted=$(jq -nc --arg id "$KEY_ID" --arg n "$n" --arg to "$valid_to" \
    '{keyId: $id, jwk: {kty: "RSA", n: $n, e: "AQAB"}, validTo: $to}')
  call POST "$CYODA_URL/api/oauth/keys/trusted" "$trusted" >/dev/null

  jq --arg keyId "$KEY_ID" --rawfile privateKey "$key" --arg validTo "$valid_to" \
    '. + {keyId: $keyId, privateKey: $privateKey, validTo: $validTo}' \
    "$STACK/dashboard-client.json" | write "$HANDOVER/cyoda-credentials.json"
  rm -f "$key" "$STACK/dashboard-client.json"
}

# token_request <client file> sets TOKEN to the answer of the token endpoint.
# The form comes on standard input, as curl config lines.
token_request() {
  local form answer user
  form=$(cat)
  user=$(jq -ej '.clientId + ":" + .clientSecret' "$1" | config_value) || return 1
  answer=$(
    {
      printf 'user = "%s"\n' "$user"
      printf '%s\n' "$form"
    } | curl -fsS --max-time 30 -K - "$CYODA_URL/api/tenants/$TENANT/oauth/token" 2>/dev/null
  ) || return 1
  TOKEN=$(jq -er .access_token <<<"$answer")
}

# cyoda_seed adds the model DemoOrder 1, whose workflow has one manual
# transition, and one entity.
cyoda_seed() {
  local order='{"orderNumber":"D-1001","customer":"Example Ltd","quantity":3,"note":"Deliver in the morning"}'
  local model="$CYODA_URL/api/model/DemoOrder/1" workflow
  token_request "$STACK/seed-client.json" <<<'data = "grant_type=client_credentials"' ||
    die "cyoda-go gave the client demo-seed no token"

  call POST "$CYODA_URL/api/model/import/JSON/SAMPLE_DATA/DemoOrder/1" "$order" >/dev/null
  workflow=$(jq -nc '{
    importMode: "REPLACE",
    workflows: [{
      version: "1.5", name: "demo-order", desc: "An order that is shipped by hand",
      initialState: "Open", active: true,
      states: {
        Open: {transitions: [{name: "Ship", next: "Shipped", manual: true}]},
        Shipped: {transitions: []}
      }
    }]
  }')
  call POST "$model/workflow/import" "$workflow" >/dev/null
  call PUT "$model/lock" >/dev/null
  call POST "$CYODA_URL/api/entity/JSON/DemoOrder/1" "$order" |
    jq -ej '.[0].entityIds[0]' | write "$STACK/entity-id"
}

# cyoda_samples adds the models of samples.jq with their workflows and entities, with the token of cyoda_seed.
cyoda_samples() {
  local models model url ids plan id transition body level
  models=$(jq -nc -f "$DEMO/samples.jq") || die "samples.jq cannot be read"
  while IFS= read -r model; do
    url="$CYODA_URL/api/$(jq -r '"model/\(.name)/\(.version)"' <<<"$model")"
    # The saves of each entity after the first, in order: its place, the transition or "-", and the whole data.
    plan=$(jq -c '
      [.entities | to_entries[] | .key as $index
        | foreach .value.steps[] as $step ({data: .value.data};
            if ($step | type) == "string" then .transition = $step else .transition = "-" | .data += $step end;
            {index: $index, transition, data})]' <<<"$model")
    # The model gets its fields from all the data that will be saved.
    call POST "${url/model/model/import/JSON/SAMPLE_DATA}" \
      "$(jq -c --argjson plan "$plan" '[.entities[].data] + [$plan[].data] | unique' <<<"$model")" >/dev/null
    level=$(jq -r '.changeLevel // empty' <<<"$model")
    [ -z "$level" ] || call POST "$url/changeLevel/$level" >/dev/null
    body=$(jq -c 'select(.uniqueKeys) | {uniqueKeys}' <<<"$model")
    [ -z "$body" ] || call PUT "$url/unique-keys" "$body" >/dev/null
    body=$(jq -c 'select(.workflows) | {importMode: "REPLACE", workflows}' <<<"$model")
    [ -z "$body" ] || call POST "$url/workflow/import" "$body" >/dev/null
    call PUT "$url/lock" >/dev/null

    ids=$(call POST "${url/model/entity/JSON}" "$(jq -c '[.entities[].data]' <<<"$model")" | jq -c '[.[].entityIds[]]')
    while IFS=$'\t' read -r id transition body; do
      [ -n "$id" ] || continue
      transition="/$transition"
      [ "$transition" != /- ] || transition=""
      call PUT "$CYODA_URL/api/entity/JSON/$id$transition" "$body" >/dev/null
    done <<<"$(jq -r --argjson ids "$ids" '.[] | "\($ids[.index])\t\(.transition)\t\(.data | tojson)"' <<<"$plan")"
  done <<<"$models"
}

# cyoda_check acts for ada with the credentials of the dashboard.
cyoda_check() {
  local credentials="$HANDOVER/cyoda-credentials.json" ada unsigned assertion entity
  ada=$(jq -er .users.ada.id "$HANDOVER/fixture.json") || die "check failed: the fixture does not name ada"
  unsigned="$(jq -jc '{alg: "RS256", typ: "JWT", kid: .keyId}' "$credentials" | base64url)"
  unsigned="$unsigned.$(jq -njc --arg sub "$ada" --arg tenant "$TENANT" \
    '(now | floor) as $now | {sub: $sub, caas_org_id: $tenant, aud: "cyoda", iat: $now, exp: ($now + 60)}' | base64url)"
  assertion="$unsigned.$(printf '%s' "$unsigned" |
    openssl dgst -sha256 -sign <(jq -r .privateKey "$credentials") | base64url)"

  token_request "$credentials" <<<"data = \"grant_type=urn:ietf:params:oauth:grant-type:token-exchange\"
data = \"subject_token_type=urn:ietf:params:oauth:token-type:jwt\"
data = \"subject_token=$assertion\"" ||
    die "check failed: cyoda-go does not exchange an assertion for ada"
  call GET "$CYODA_URL/api/model/" |
    jq -e 'any(.[]; .modelName == "DemoOrder" and .modelVersion == 1)' >/dev/null ||
    die "check failed: the list of models lacks DemoOrder"
  entity=$(jq -r .entityId "$HANDOVER/fixture.json")
  call GET "$CYODA_URL/api/entity/$entity" >/dev/null ||
    die "check failed: the entity of DemoOrder is not there"
}
