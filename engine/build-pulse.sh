#!/bin/sh
# Build the Blood server separately. The feed parser stays network-isolated.
set -eu
cd "$(dirname "$0")/.."
root=$PWD/.local
mkdir -p "$root"
# v0.1.3
rev=a5e1a3643804da772f3290c612f68d16d98b0d4e
sha=1ddf7587d664291ecd47d6ea80b6277a64f157821524d370f472af2c9a937bd5
cache="$root/pulse-$rev"
if ! test -x "$cache"; then
  # Pulse v0.1.3 pins Blood 0.0.26; share engine/build.sh again once Pulse upgrades.
  if [ -n "${YOMU_PULSE_BLOOD_ROOT:-}" ]; then
    compiler="$YOMU_PULSE_BLOOD_ROOT/blood"
  else
    tool="$root/blood-0.0.26"
    mkdir -p "$tool"
    chmod go-w "$tool"
    case "$(uname -sm)" in
      "Darwin arm64") target=macos-arm64; bsha=d057a989731a975d68da322a5cee546b72dff5a0553ae9a7df0bf3cdbe2bf028 ;;
      "Linux x86_64") target=linux-x86_64; bsha=48d8559540831112ae35d5699db990eec5176566eee8e3ac29505fd34e62c1e6 ;;
      "Linux aarch64") target=linux-arm64; bsha=5dfb7513c951b806aa32caf6c2bfedefd07e509571634624f5f27062ad219870 ;;
      *) exit 1 ;;
    esac
    if [ ! -x "$tool/blood" ]; then
      curl --fail --retry 3 -L "https://github.com/anomalyco/blood/releases/download/v0.0.26/blood-0.0.26-$target.tar.gz" -o "$tool/compiler.tgz"
      (cd "$tool"; echo "$bsha  compiler.tgz" | shasum -a 256 -c - && tar xzf compiler.tgz)
    fi
    compiler="$tool/blood"
  fi
  work=$(mktemp -d "$root/pulse.XXXXXXXX")
  trap 'rm -rf "$work"' EXIT
  (
    cd "$work"
    curl -fsSL --retry 3 "https://codeload.github.com/upamune/pulse/tar.gz/$rev" -o src.tgz
    echo "$sha  src.tgz" | shasum -a 256 -c -
    tar xzf src.tgz --strip-components=1
    "$compiler" pkg fetch
    BLOOD_CPU=generic "$compiler" build -o "$work/server"
    ./server --version | grep -Fx 'pulse 0.1.3'
    mv "$work/server" "$cache"
  )
fi
cp "$cache" "$root/pulse"
