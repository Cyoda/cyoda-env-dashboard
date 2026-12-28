#!/usr/bin/env bash
# Prints the version that a release tag stands for, or fails with a reason.
#
#   scripts/release-version.sh <tag> <prefix>
#
#   scripts/release-version.sh v0.1.0 v    prints 0.1.0
#
# The version must be exact SemVer without build metadata: a "+" is not allowed
# in the tag of an image.
#
# Works with bash 3.2 (macOS) and later.
set -euo pipefail

[ $# -eq 2 ] || {
  printf 'usage: scripts/release-version.sh <tag> <prefix>\n' >&2
  exit 2
}
TAG=$1
PREFIX=$2

refuse() {
  printf 'The tag "%s" cannot be released: %s\n' "$TAG" "$1" >&2
  exit 1
}

case "$TAG" in
  "$PREFIX"*) VERSION=${TAG#"$PREFIX"} ;;
  *) refuse "it does not start with \"$PREFIX\"" ;;
esac

# In other locales, a-z can hold more letters than these.
export LC_ALL=C
number='(0|[1-9][0-9]*)'
# A part of the suffix is a number without leading zeros, or holds a letter or "-".
part="($number|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*)"
semver="^$number\.$number\.$number(-$part(\.$part)*)?\$"

[[ $VERSION =~ $semver ]] ||
  refuse "\"$VERSION\" is not a version such as 0.1.0 or 0.2.0-rc.1"

printf '%s\n' "$VERSION"
