#!/bin/sh
# Build the Blood server separately. The feed parser stays network-isolated.
set -eu
cd "$(dirname "$0")/.."
root=$PWD/.local
mkdir -p "$root"
rev=5209a1d51425cb51c59021ace56a3ff331e2ead5
sha=fa216698f9861980fd396cf80e08939c919638e66adc25a58862e7e5217127f7
cache="$root/chibitempo-$rev"
if ! test -x "$cache"; then
  # chibitempo v0.1.2 pins Blood 0.0.23; share engine/build.sh again once chibitempo upgrades.
  if [ -n "${YOMU_TEMPO_BLOOD_ROOT:-}" ]; then
    compiler="$YOMU_TEMPO_BLOOD_ROOT/blood"
  else
    tool="$root/blood-0.0.23"
    mkdir -p "$tool"
    chmod go-w "$tool"
    case "$(uname -sm)" in
      "Darwin arm64") target=macos-arm64; bsha=f211878a859e2c230a952092a10b07979783afc18d68ab321f4ea927c3e34355 ;;
      "Linux x86_64") target=linux-x86_64; bsha=22bc7b4896607dfc0d69dab91db54416b94367b81646e77d12054f682866ec9a ;;
      "Linux aarch64") target=linux-arm64; bsha=d91624e00ac7560d213b17b6e0e44bd147710971a15a4fbd6985bf6efb506d7e ;;
      *) exit 1 ;;
    esac
    if [ ! -x "$tool/blood" ]; then
      curl --fail --retry 3 -L "https://github.com/anomalyco/blood/releases/download/v0.0.23/blood-0.0.23-$target.tar.gz" -o "$tool/compiler.tgz"
      (cd "$tool"; echo "$bsha  compiler.tgz" | shasum -a 256 -c - && tar xzf compiler.tgz)
    fi
    compiler="$tool/blood"
  fi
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
