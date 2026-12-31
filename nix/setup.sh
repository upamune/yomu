set -euo pipefail
if [[ ! -f engine/workspace.blood || ! -f apps/web/bun.lock ]]; then
  echo 'Run nix develop at the root of the yomu checkout.' >&2
  exit 1
fi
bun install --frozen-lockfile
(cd apps/web && bun install --frozen-lockfile)
python3 -I services/host/youtube.py --install
./engine/build.sh
./engine/build-pulse.sh
if [[ -z "${YOMU_CHROMIUM:-}" ]]; then
  node node_modules/playwright/cli.js install chromium --only-shell
fi
