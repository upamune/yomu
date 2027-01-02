#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
root="$PWD/.local"
mkdir -p "$root"
if [ -n "${YOMU_BLOOD_ROOT:-}" ]; then
  tool=$YOMU_BLOOD_ROOT
  xml="$tool/pkg/xml"
else
  version=0.0.30
  rev=c28f09053cb2fdabfd3bd6ee6aa8222ad3614309
  tool="$root/blood"
  if [ ! -f "$tool/.version" ] || [ "$(cat "$tool/.version")" != "$version" ]; then
    rm -rf "$tool"
  fi
  mkdir -p "$tool"
  chmod go-w "$tool"
  case "$(uname -sm)" in
    "Darwin arm64") target=macos-arm64; sha=302e8fa1c7cdf15822870f8c4577eb7fd1f4796f06beedba6f545f2ac55007ed ;;
    "Linux x86_64") target=linux-x86_64; sha=634709a5df3dcea0b6922ad6d48c426cfe92987f1457c4a13e678ab4915cf1ab ;;
    "Linux aarch64") target=linux-arm64; sha=db755c912a1de54152ba1cb7bebcc0cf7266356416df4f29e650df3bae96a387 ;;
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
