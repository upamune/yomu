#!/bin/sh
# Build the Blood server separately. The feed parser stays network-isolated.
# Run engine/build.sh first: Pulse pins the same Blood release and shares its compiler.
set -eu
cd "$(dirname "$0")/.."
root=$PWD/.local
mkdir -p "$root"
# v0.1.2 plus the Blood 0.0.26 upgrade and the rename to Pulse.
rev=f27e050c58a96ec7da813ba7a15f2ffbaeb85532
sha=05d4a9c976a7f110ea914a6159f86181ea5aef958416bc5f6cc82c4d3bd6ad73
cache="$root/pulse-$rev"
if ! test -x "$cache"; then
  compiler="${YOMU_BLOOD_ROOT:-$root/blood}/blood"
  work=$(mktemp -d "$root/pulse.XXXXXXXX")
  trap 'rm -rf "$work"' EXIT
  (
    cd "$work"
    curl -fsSL --retry 3 "https://codeload.github.com/upamune/pulse/tar.gz/$rev" -o src.tgz
    echo "$sha  src.tgz" | shasum -a 256 -c -
    tar xzf src.tgz --strip-components=1
    "$compiler" pkg fetch
    BLOOD_CPU=generic "$compiler" build -o "$work/server"
    ./server --version | grep -Fx 'pulse 0.1.2'
    mv "$work/server" "$cache"
  )
fi
cp "$cache" "$root/pulse"
