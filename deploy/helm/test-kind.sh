#!/usr/bin/env bash
# Installs the chart on a cluster, with throwaway secrets, and checks that it
# works: two pods in a namespace with the "restricted" Pod Security Standard, a
# credentials file that is replaced while they run, and a Postgres whose
# certificate comes from a private authority.
#
#   deploy/helm/test-kind.sh <image>
#
# The image must be on this machine already. The addresses of the sign-in
# provider and of cyoda-go are invented: the dashboard starts without them.
#
# It uses the kind cluster "dashboard-chart-test". If there is none, it creates
# it and removes it at the end; otherwise it removes only what it put there, except
# the public images that the cluster fetched. It never reads or changes your own
# kubeconfig.
#
# Works with bash 3.2 (macOS) and later. Needs Docker, kind, kubectl, helm, curl
# and openssl, and access to Docker Hub.
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
CHART="$HERE/cyoda-env-dashboard"
GUIDE="$HERE/../../docs/installing.md"

[ $# -eq 1 ] || {
  printf 'usage: deploy/helm/test-kind.sh <image>\n' >&2
  exit 2
}
IMAGE=$1

for tool in docker kind kubectl helm curl openssl; do
  command -v "$tool" >/dev/null || {
    printf '%s is needed\n' "$tool" >&2
    exit 2
  }
done

# Settings in the caller's shell could name another cluster or namespace.
for name in $(compgen -e | grep '^HELM_' || true); do unset "$name"; done

WORK=$(mktemp -d)
# For kind, kubectl and helm. It never holds more than the one cluster.
export KUBECONFIG="$WORK/kubeconfig"

CLUSTER=dashboard-chart-test
# The oldest Kubernetes that the chart allows, as built for kind 0.30.
NODE_IMAGE=kindest/node:v1.31.12@sha256:0f5cc49c5e73c0c2bb6e2df56e7df189240d83cf94edfa30946482eb08ec57d2
POSTGRES_IMAGE=postgres:17.12-alpine@sha256:69bacad2d537e24ac7f3e54cf875c3f0c2e8a985a40db3f63d27ab777748cd67
VERSION="0.0.0-chart-test.$$"
TAG="ghcr.io/cyoda/cyoda-env-dashboard:$VERSION"
SECRET=acme-dashboard
DEPLOYMENT=dashboard-cyoda-env-dashboard

namespaces="" # those that we made
loaded=""     # set when the image may be on the nodes
forward=""    # the process of the port-forward

in_dashboard() { kubectl --namespace dashboard "$@"; }

stop_forward() {
  if [ -n "$forward" ]; then
    kill "$forward" 2>/dev/null || true
    wait "$forward" 2>/dev/null || true
  fi
  forward=""
}

# The cluster is ours if kind began to make it. It says so only after it has seen
# that the name is free, so a cluster of somebody else is never taken for ours.
is_ours() { grep -q '^Creating cluster ' "$WORK/create.log" 2>/dev/null; }

# remove_image takes the image off the nodes. If a node had the same image before,
# under another name, only our name goes.
remove_image() {
  local node id
  for node in $(kind get nodes --name "$CLUSTER" 2>/dev/null); do
    id=$(docker exec "$node" crictl inspecti --output go-template --template '{{.status.id}}' "$TAG" 2>/dev/null) || continue
    docker exec "$node" ctr --namespace k8s.io images rm "$TAG" >/dev/null
    if ! grep -qx "$id" "$WORK/images-$node"; then docker exec "$node" crictl rmi "$id" >/dev/null 2>&1; fi
    if docker exec "$node" crictl inspecti "$TAG" >/dev/null 2>&1; then
      printf 'warning: the image %s was not removed from %s\n' "$TAG" "$node" >&2
    fi
  done
}

# show_state prints what helps to understand a failure.
show_state() {
  local pod
  kubectl get pods --all-namespaces -o wide
  in_dashboard get events --sort-by=.lastTimestamp
  for pod in $(in_dashboard get pods -o name); do
    printf -- '--- log of %s\n' "$pod"
    in_dashboard logs "$pod" --tail 40
    in_dashboard logs "$pod" --tail 40 --previous 2>/dev/null
  done
  printf -- '--- log of Postgres\n'
  kubectl --namespace postgres logs deployment/postgres --tail 40
}

cleanup() {
  local status=$?
  trap - EXIT
  set +e
  stop_forward
  if [ "$status" -ne 0 ] && [ -n "$namespaces" ]; then show_state >&2; fi
  if is_ours; then
    kind delete cluster --name "$CLUSTER" --kubeconfig "$KUBECONFIG" >/dev/null 2>&1 ||
      printf 'warning: the cluster %s was not removed\n' "$CLUSTER" >&2
  else
    if [ -n "$namespaces" ]; then
      # shellcheck disable=SC2086 # one word for each namespace
      kubectl delete namespace $namespaces --timeout 120s >/dev/null ||
        printf 'warning: not all of these namespaces were removed: %s\n' "$namespaces" >&2
    fi
    if [ -n "$loaded" ]; then remove_image; fi
  fi
  docker rmi "$TAG" >/dev/null 2>&1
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

# openssl writes its progress to standard error, so that is shown only on failure.
run_openssl() {
  openssl "$@" 2>"$WORK/openssl.log" || {
    cat "$WORK/openssl.log" >&2
    fail "openssl $1"
  }
}

make_namespace() {
  kubectl create namespace "$1" >/dev/null
  namespaces="$namespaces $1"
}

# credentials <key id> prints a file as the environment hands it over.
credentials() {
  local key
  key=$(run_openssl genrsa 2048 | awk '{printf "%s\\n", $0}')
  printf '{"clientId":"dashboard-obo","clientSecret":"acme","keyId":"%s","privateKey":"%s","validTo":"2099-01-01T00:00:00Z"}\n' \
    "$1" "$key"
}

# database_url <sslmode>
database_url() {
  printf 'postgres://dashboard:%s@postgres.postgres.svc:5432/dashboard?sslmode=%s\n' "$(cat postgres/password)" "$1"
}

# replace_file <name in the Secret>=<file>, as in the chart's README.
replace_file() {
  kubectl create secret generic "$SECRET" --from-file="$1" --dry-run=client -o json |
    in_dashboard patch secret "$SECRET" --patch-file /dev/stdin >/dev/null
}

# expect_two_ready <name>
expect_two_ready() {
  local ready
  # Helm 3 does not wait until the pods of the old version are gone.
  in_dashboard rollout status "deployment/$DEPLOYMENT" --timeout 60s >/dev/null || fail "$1: the rollout does not end"
  ready=$(in_dashboard get deployment "$DEPLOYMENT" -o jsonpath='{.status.readyReplicas} of {.status.replicas}')
  [ "$ready" = "2 of 2" ] || fail "$1: ready pods: $ready"
}

# seen_in_pod <node> <uid> prints the credentials file as the program in that pod
# sees it. The image has no shell, so the node looks into the container.
seen_in_pod() {
  # shellcheck disable=SC2016 # expanded on the node
  docker exec "$1" sh -c '
    id=$(crictl ps --quiet --name dashboard --label "io.kubernetes.pod.uid=$1") &&
      pid=$(crictl inspect --output go-template --template "{{.info.pid}}" "$id") &&
      cat "/proc/$pid/root/etc/dashboard/cyoda-credentials/cyoda-credentials.json"' sh "$2" </dev/null
}

# expect_in_pods <file> <seconds to wait> checks that each pod has this
# credentials file.
expect_in_pods() {
  local deadline=$((SECONDS + $2)) pods node uid seen
  pods=$(in_dashboard get pods -l app.kubernetes.io/name=cyoda-env-dashboard \
    -o jsonpath='{range .items[*]}{.spec.nodeName} {.metadata.uid}{"\n"}{end}')
  [ "$(printf '%s\n' "$pods" | grep -c .)" -eq 2 ] || fail "expected two pods" "$pods"
  while read -r node uid; do
    while :; do
      seen=$(seen_in_pod "$node" "$uid") || fail "the files of the pod $uid cannot be read"
      if [ "$seen" = "$(cat "$1")" ]; then break; fi
      [ "$SECONDS" -lt "$deadline" ] || fail "the pod $uid does not have $1 after $2 seconds"
      sleep 2
    done
  done <<<"$pods"
}

cd "$WORK"

# --- the cluster -----------------------------------------------------------

clusters=$(kind get clusters 2>kind.log) || fail "the clusters cannot be listed" "$(cat kind.log)"
if printf '%s\n' "$clusters" | grep -qx "$CLUSTER"; then
  kind get kubeconfig --name "$CLUSTER" >"$KUBECONFIG"
else
  kind create cluster --name "$CLUSTER" --image "$NODE_IMAGE" --kubeconfig "$KUBECONFIG" --wait 120s \
    >create.log 2>&1 || fail "the cluster cannot be made" "$(cat create.log)"
fi
chmod 600 "$KUBECONFIG"
docker tag "$IMAGE" "$TAG"
nodes=$(kind get nodes --name "$CLUSTER")
for node in $nodes; do docker exec "$node" crictl images --quiet --no-trunc >"images-$node"; done
loaded=yes
kind load docker-image "$TAG" --name "$CLUSTER"

# --- a Postgres with a certificate from an authority of its own ------------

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
[postgres]
subjectAltName = DNS:postgres.postgres.svc
CNF
mkdir postgres
run_openssl req -x509 -config openssl.cnf -newkey rsa:2048 -nodes -days 2 -keyout ca.key -out acme-ca.crt
run_openssl req -new -config openssl.cnf -subj /CN=postgres.postgres.svc -newkey rsa:2048 -nodes \
  -keyout postgres/tls.key -out postgres.csr
run_openssl x509 -req -in postgres.csr -CA acme-ca.crt -CAkey ca.key -set_serial 1 \
  -extfile openssl.cnf -extensions postgres -days 2 -out postgres/tls.crt
openssl rand -hex 24 >postgres/password

make_namespace postgres
kubectl --namespace postgres create secret generic postgres --from-file=postgres >/dev/null
# 70 is the group of Postgres in this image. It refuses a key that others can read.
kubectl --namespace postgres apply -f - >/dev/null <<YAML
apiVersion: v1
kind: Service
metadata:
  name: postgres
spec:
  selector: {app: postgres}
  ports: [{port: 5432}]
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: postgres
spec:
  selector: {matchLabels: {app: postgres}}
  template:
    metadata:
      labels: {app: postgres}
    spec:
      securityContext: {fsGroup: 70}
      containers:
        - name: postgres
          image: $POSTGRES_IMAGE
          args: [-c, ssl=on, -c, ssl_cert_file=/acme/tls.crt, -c, ssl_key_file=/acme/tls.key]
          env:
            - {name: POSTGRES_USER, value: dashboard}
            - {name: POSTGRES_PASSWORD_FILE, value: /acme/password}
          # Over TCP: while it sets itself up, it listens on a socket only.
          readinessProbe:
            exec: {command: [pg_isready, -h, 127.0.0.1, -U, dashboard]}
            periodSeconds: 2
          volumeMounts: [{name: acme, mountPath: /acme}]
      volumes: [{name: acme, secret: {secretName: postgres, defaultMode: 0440}}]
YAML
kubectl --namespace postgres rollout status deployment/postgres --timeout 180s

# --- install, as in the chart's README -------------------------------------

make_namespace dashboard
kubectl label namespace dashboard pod-security.kubernetes.io/enforce=restricted >/dev/null

# Each file ends in a line end, as files usually do.
mkdir -m 700 secrets
(
  umask 077
  printf 'acme-client-secret\n' >secrets/oidc-client-secret
  credentials acme-key-1 >secrets/cyoda-credentials.json
  openssl rand -base64 32 >secrets/session-key
  database_url require >secrets/database-url
)
in_dashboard create secret generic "$SECRET" \
  --from-file=secrets/cyoda-credentials.json \
  --from-file=secrets/oidc-client-secret \
  --from-file=secrets/session-key \
  --from-file=secrets/database-url >/dev/null

PORT=$(free_port)
cat >values.yaml <<YAML
replicas: 2
image:
  tag: $VERSION
  pullPolicy: Never
publicUrl: http://localhost:$PORT
environmentName: Acme test
cyoda:
  url: https://cyoda.acme.example
  tenant: acme
  credentials:
    existingSecret: $SECRET
oidc:
  issuer: https://idp.acme.example
  clientId: dashboard-acme
  clientSecret:
    existingSecret: $SECRET
access:
  claim: /roles
  value: dashboard-admin
session:
  key:
    existingSecret: $SECRET
postgres:
  existingSecret: $SECRET
gateway:
  enabled: false
YAML
helm install dashboard "$CHART" --namespace dashboard --values values.yaml --wait --timeout 3m
expect_two_ready "after the installation"
ok "two pods are ready, under the restricted standard"

helm test dashboard --namespace dashboard --timeout 2m >helm-test.log 2>&1 || fail "helm test" "$(cat helm-test.log)"
expect_has "helm test" Succeeded "$(cat helm-test.log)"
ok "helm test passes"

# Not with in_dashboard: "$!" would be a shell around kubectl, and not kubectl.
kubectl --namespace dashboard port-forward "service/$DEPLOYMENT" "$PORT:80" >port-forward.log 2>&1 &
forward=$!
status=$(curl -s --max-time 10 --retry 15 --retry-connrefused --retry-delay 1 \
  -o login.html -w '%{http_code} %{content_type}' "http://localhost:$PORT/login") ||
  fail "GET /login" "$(cat port-forward.log)"
expect_has "GET /login" "200 text/html" "$status"
expect_has "GET /login" "<html" "$(cat login.html)"
session=$(curl -sS --max-time 10 "http://localhost:$PORT/auth/session")
expect_has "GET /auth/session" '"environmentName":"Acme test"' "$session"
stop_forward
ok "it serves the login page and the name of the environment"

# --- a new credentials file ------------------------------------------------

expect_in_pods secrets/cyoda-credentials.json 0
mkdir new
(umask 077 && credentials acme-key-2 >new/cyoda-credentials.json)
replace_file cyoda-credentials.json=new/cyoda-credentials.json
expect_in_pods new/cyoda-credentials.json 120
ok "new credentials reach the running pods"

# --- a private certificate authority ---------------------------------------

# from_guide <language> prints the first block in this language of the guide's
# section "With Helm".
from_guide() {
  awk -v start="\`\`\`$1" '
    /^### / { helm = ($0 == "### With Helm") }
    inside && /^```$/ { exit }
    inside { print }
    helm && $0 == start { inside = 1 }' "$GUIDE"
}

# Now the certificate of Postgres is checked, so the new pods become ready only
# if they accept the authority. Command and values are those of the guide.
from_guide bash >ca.sh
expect_has "the command in docs/installing.md" "create configmap" "$(cat ca.sh)"
bash -e ca.sh >/dev/null
from_guide yaml >ca-values.yaml
expect_has "the values in docs/installing.md" SSL_CERT_DIR "$(cat ca-values.yaml)"
(umask 077 && database_url verify-full >new/database-url)
replace_file database-url=new/database-url
helm upgrade dashboard "$CHART" --namespace dashboard --values values.yaml --values ca-values.yaml --wait --timeout 3m >/dev/null
expect_two_ready "with a private certificate authority"
ok "a private certificate authority works, with the values of the guide"

printf 'The chart works on a cluster with %s\n' "$IMAGE"
