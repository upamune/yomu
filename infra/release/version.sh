#!/usr/bin/env bash
# This ordering also gives Android a strictly increasing versionCode.
set -euo pipefail
version=$(cat VERSION)
[[ $version =~ ^(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})$ ]] || exit 1
build=$((BASH_REMATCH[1]*1000000+BASH_REMATCH[2]*1000+BASH_REMATCH[3]))
(( build > 0 && build <= 2100000000 )) || exit 1
if [[ -n ${TAG:-} && "$TAG" != "v$version" ]]; then echo 'VERSION and tag do not match' >&2; exit 1; fi
