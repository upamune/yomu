#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
root="$PWD/.local"
mkdir -p "$root"
if [ -n "${YOMU_BLOOD_ROOT:-}" ]; then
  tool=$YOMU_BLOOD_ROOT
  xml="$tool/pkg/xml"
else
  version=0.0.26
  rev=5e39bf1df33b6f948a10ad29dc8060682bf0233d
  tool="$root/blood"
  if [ ! -f "$tool/.version" ] || [ "$(cat "$tool/.version")" != "$version" ]; then
    rm -rf "$tool"
  fi
  mkdir -p "$tool"
  chmod go-w "$tool"
  case "$(uname -sm)" in
    "Darwin arm64") target=macos-arm64; sha=d057a989731a975d68da322a5cee546b72dff5a0553ae9a7df0bf3cdbe2bf028 ;;
    "Linux x86_64") target=linux-x86_64; sha=48d8559540831112ae35d5699db990eec5176566eee8e3ac29505fd34e62c1e6 ;;
    "Linux aarch64") target=linux-arm64; sha=5dfb7513c951b806aa32caf6c2bfedefd07e509571634624f5f27062ad219870 ;;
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
