#!/bin/sh
# Build the Blood server separately. The feed parser stays network-isolated.
# Run engine/build.sh first: Pulse pins the same Blood release and shares its compiler.
set -eu
cd "$(dirname "$0")/.."
root=$PWD/.local
mkdir -p "$root"
# v0.1.3
rev=a5e1a3643804da772f3290c612f68d16d98b0d4e
sha=1ddf7587d664291ecd47d6ea80b6277a64f157821524d370f472af2c9a937bd5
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
    ./server --version | grep -Fx 'pulse 0.1.3'
    mv "$work/server" "$cache"
  )
fi
cp "$cache" "$root/pulse"
