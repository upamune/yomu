#!/bin/bash
set -euo pipefail
source infra/release/version.sh
case "$(uname -sm)" in
  "Darwin arm64") target=macos-arm64 ;;
  "Linux x86_64") target=linux-x86_64 ;;
  "Linux aarch64") target=linux-arm64 ;;
  *) exit 1 ;;
esac
./engine/build.sh
mkdir -p .local/release-assets
export COPYFILE_DISABLE=1
tar -czf ".local/release-assets/yomu-engine-$version-$target.tar.gz" -C .local yomu-engine
