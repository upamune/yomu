#!/bin/sh
# Build the Blood server separately. The feed parser stays network-isolated.
set -eu
cd "$(dirname "$0")/.."
root=$PWD/.local
compiler=${YOMU_BLOOD_ROOT:-$root/blood}/blood
rev=9b0e128f1519820b07682ce48eecb1b7051bbe71
sha=d32d1b4262ef42c511a196076bf2a40bbb2d4d0db59a1789984b3377d62aac02
test -x "$compiler" || { echo 'Run ./engine/build.sh first' >&2; exit 1; }
cache="$root/chibitempo-$rev"
if ! test -x "$cache"; then
  work=$(mktemp -d "$root/tempo.XXXXXXXX")
  trap 'rm -rf "$work"' EXIT
  (
    cd "$work"
    curl -fsSL --retry 3 "https://codeload.github.com/upamune/chibitempo/tar.gz/$rev" -o src.tgz
    echo "$sha  src.tgz" | shasum -a 256 -c -
    tar xzf src.tgz --strip-components=1
    "$compiler" pkg fetch
    BLOOD_CPU=generic "$compiler" build -o "$work/server"
    ./server --version | grep -F 'chibitempo 0.1.1'
    mv "$work/server" "$cache"
  )
fi
cp "$cache" "$root/chibitempo"
