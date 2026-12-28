#!/usr/bin/env bash
# Tests of scripts/release-version.sh.
# Run: bash scripts/release-version.test.sh
#
# Works with bash 3.2 (macOS) and later.
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

pass=0
failed=0

ok() { pass=$((pass + 1)); }
bad() {
  failed=$((failed + 1))
  printf 'FAIL: %s\n' "$1" >&2
}

# run <argument>... leaves STATUS, what was printed in OUT, and the reason in ERR.
run() {
  STATUS=0
  OUT=$(bash "$HERE/release-version.sh" "$@" 2>/dev/null) || STATUS=$?
  ERR=$(bash "$HERE/release-version.sh" "$@" 2>&1 >/dev/null) || true
}

# accepts <tag> <prefix> <version>
accepts() {
  run "$1" "$2"
  if [ "$STATUS" -eq 0 ] && [ "$OUT" = "$3" ]; then ok; else
    bad "\"$1\" with \"$2\": status $STATUS and \"$OUT\", wanted \"$3\". $ERR"
  fi
}

# refuses <tag> <prefix>: with status 1, a reason that names the tag, and no version.
refuses() {
  run "$1" "$2"
  if [ "$STATUS" -ne 1 ]; then
    bad "\"$1\" with \"$2\": status $STATUS and \"$OUT\", wanted 1. $ERR"
  elif [ -n "$OUT" ]; then
    bad "\"$1\" with \"$2\" is refused, but prints \"$OUT\""
  else
    case "$ERR" in
      *"\"$1\""*) ok ;;
      *) bad "\"$1\" with \"$2\": the reason does not name the tag: $ERR" ;;
    esac
  fi
}

accepts v0.1.0 v 0.1.0
accepts v10.20.30 v 10.20.30
accepts v0.2.0-rc.1 v 0.2.0-rc.1
accepts v1.0.0-0 v 1.0.0-0
accepts v1.0.0-0a.b-c v 1.0.0-0a.b-c
accepts cyoda-env-dashboard-0.1.0 cyoda-env-dashboard- 0.1.0
accepts cyoda-env-dashboard-0.2.0-rc.1 cyoda-env-dashboard- 0.2.0-rc.1

refuses "" v
refuses v v
refuses v1 v
refuses v1.0 v
refuses v1.0.0.0 v
refuses v01.0.0 v
refuses v1.00.0 v
refuses v1.0.0+build v
refuses v1.0.0-rc.1+build v
refuses 0.1.0 v
refuses vv0.1.0 v
refuses v1.0.0- v
refuses v1.0.0-rc..1 v
refuses v1.0.0-rc.01 v
refuses v1.0.0-rc_1 v
refuses 'v1.0.0 ' v
refuses $'v1.0.0\nx' v
refuses cyoda-env-dashboard-0.1.0 v
refuses v0.1.0 cyoda-env-dashboard-

run v0.1.0
if [ "$STATUS" -eq 2 ]; then ok; else bad "one argument: status $STATUS, wanted 2"; fi

printf '%s passed, %s failed\n' "$pass" "$failed"
[ "$failed" -eq 0 ]
