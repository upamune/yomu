#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
root="$PWD/.local"
mkdir -p "$root"
if [ -n "${YOMU_BLOOD_ROOT:-}" ]; then
  tool=$YOMU_BLOOD_ROOT
  xml="$tool/pkg/xml"
else
  version=0.0.29
  rev=e81cbcb1b714fe58b5f7105029795fb684385674
  tool="$root/blood"
  if [ ! -f "$tool/.version" ] || [ "$(cat "$tool/.version")" != "$version" ]; then
    rm -rf "$tool"
  fi
  mkdir -p "$tool"
  chmod go-w "$tool"
  case "$(uname -sm)" in
    "Darwin arm64") target=macos-arm64; sha=f9d08c66232ecf20ac9b57653e9556fd1f21e956e72cae2ba7cf829e303e7e86 ;;
    "Linux x86_64") target=linux-x86_64; sha=9b79537d6096747979ea1d63d92a14aacd4a041ab8e1b4c6e8e74329ab421083 ;;
    "Linux aarch64") target=linux-arm64; sha=7d89c373b932ae318c022644e7101fa9a2cd792ff293e76012c19abcc5b51025 ;;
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
