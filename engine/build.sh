#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
root="$PWD/.local"
mkdir -p "$root"
if [ -n "${YOMU_BLOOD_ROOT:-}" ]; then
  tool=$YOMU_BLOOD_ROOT
  xml="$tool/pkg/xml"
else
  version=0.0.28
  rev=c3b7430d145ebedb7248e0b92a86780d14c8c211
  tool="$root/blood"
  if [ ! -f "$tool/.version" ] || [ "$(cat "$tool/.version")" != "$version" ]; then
    rm -rf "$tool"
  fi
  mkdir -p "$tool"
  chmod go-w "$tool"
  case "$(uname -sm)" in
    "Darwin arm64") target=macos-arm64; sha=67037f4b13d6e8eacfd9f320dac2a02f9f6fe393263bed06d02ba281db2d9ee1 ;;
    "Linux x86_64") target=linux-x86_64; sha=6722f48ec0407017595c0539682077132385607710f1657e3766884a6483365b ;;
    "Linux aarch64") target=linux-arm64; sha=657610f36a2c0b04148a651f2f1308f58ef304e11f2991a4b7e0ad2207db1bce ;;
    *) exit 1 ;;
  esac
  if [ ! -x "$tool/blood" ]; then
    curl --fail --retry 3 -L "https://github.com/anomalyco/blood/releases/download/v$version/blood-$version-$target.tar.gz" -o "$tool/compiler.tgz"
    (cd "$tool"; echo "$sha  compiler.tgz" | shasum -a 256 -c - && tar xzf compiler.tgz)
  fi
  if [ ! -d "$tool/blood-src" ]; then
    git clone --filter=blob:none --sparse --depth=1 -b "v$version" https://github.com/anomalyco/blood "$tool/blood-src"
    git -C "$tool/blood-src" sparse-checkout set pkg/xml
  fi
  test "$(git -C "$tool/blood-src" rev-parse HEAD)" = "$rev"
  printf '%s\n' "$version" > "$tool/.version"
  xml="$tool/blood-src/pkg/xml"
fi

# Build out of tree so the read-only Nix inputs and concurrent shells stay separate.
work=$(mktemp -d "$root/work.XXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/pkg"
cp -R "$xml" "$work/pkg/"
cp -R engine/runner "$work/"
cp engine/workspace.blood "$work/"
chmod -R u+w "$work"
cd "$work"
"$tool/blood" build runner.main -o "$work/yomu-engine"
mv "$work/yomu-engine" "$root/yomu-engine"
