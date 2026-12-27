#!/bin/sh
set -eu
mkdir -p .local
if [ -z "${YOMU_BLOOD_ROOT:-}" ] && [ -x .local/lean-4.14.0-darwin_aarch64/bin/lean ]; then PATH="$PWD/.local/lean-4.14.0-darwin_aarch64/bin:$PATH"; fi
YOMU_VECTORS=.local/marks.json lean --run spec/Interest.lean
lean --run spec/Windows.lean
q=node_modules/.bin/quint
for name in delivery editions; do
 "$q" typecheck "spec/$name.qnt"
 "$q" test "spec/$name.qnt" --backend typescript
 "$q" run "spec/$name.qnt" --backend typescript --invariant safe --seed 0x20261227 --max-samples "${QUINT_RUNS:-1000}" --max-steps 40 --verbosity 1 --out-itf ".local/$name.itf.json"
done
node --test verification/editions.test.ts
