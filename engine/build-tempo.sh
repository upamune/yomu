#!/bin/sh
# Build the Blood server separately. The feed parser stays network-isolated.
set -eu
cd "$(dirname "$0")/.."
root=$PWD/.local
compiler=${YOMU_BLOOD_ROOT:-$root/blood}/blood
rev=5209a1d51425cb51c59021ace56a3ff331e2ead5
sha=fa216698f9861980fd396cf80e08939c919638e66adc25a58862e7e5217127f7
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
    ./server --version | grep -Fx 'chibitempo 0.1.2'
    mv "$work/server" "$cache"
  )
fi
cp "$cache" "$root/chibitempo"
