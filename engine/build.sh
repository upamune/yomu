#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
root="$PWD/.local"
mkdir -p "$root"
if [ -n "${YOMU_BLOOD_ROOT:-}" ]; then
  tool=$YOMU_BLOOD_ROOT
  xml="$tool/pkg/xml"
else
  tool="$root/blood"
  mkdir -p "$tool"
  case "$(uname -sm)" in
    "Darwin arm64") target=macos-arm64; sha=f211878a859e2c230a952092a10b07979783afc18d68ab321f4ea927c3e34355 ;;
    "Linux x86_64") target=linux-x86_64; sha=22bc7b4896607dfc0d69dab91db54416b94367b81646e77d12054f682866ec9a ;;
    "Linux aarch64") target=linux-arm64; sha=d91624e00ac7560d213b17b6e0e44bd147710971a15a4fbd6985bf6efb506d7e ;;
    *) exit 1 ;;
  esac
  if [ ! -x "$tool/blood" ]; then
    curl --fail --retry 3 -L "https://github.com/anomalyco/blood/releases/download/v0.0.23/blood-0.0.23-$target.tar.gz" -o "$tool/compiler.tgz"
    (cd "$tool"; echo "$sha  compiler.tgz" | shasum -a 256 -c - && tar xzf compiler.tgz)
  fi
  if [ ! -d "$tool/blood-src" ]; then
    git clone --filter=blob:none --sparse --depth=1 -b v0.0.23 https://github.com/anomalyco/blood "$tool/blood-src"
    git -C "$tool/blood-src" sparse-checkout set pkg/xml
  fi
  test "$(git -C "$tool/blood-src" rev-parse HEAD)" = f3fc22cb0beab5bef698feaf274a7d472deb61af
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
