#!/bin/sh
set -eu
# Only mutate scratch copies, even while the local server is running.
scratch=$(mktemp -d "$PWD/.local/mutation.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
cp -R services verification db packages package.json "$scratch"
cp services/delivery/jobs.ts "$scratch/original"
for check in generation lease; do
 case "$check" in
 generation) sed 's/AND generation=? AND lease>?/AND ?>=0 AND lease>?/' "$scratch/original" > "$scratch/services/delivery/jobs.ts";;
 lease) sed 's/AND generation=? AND lease>?/AND generation=? AND ?>=0/' "$scratch/original" > "$scratch/services/delivery/jobs.ts";;
 esac
 if node --test --test-name-pattern='generation fence' "$scratch/verification/editions.test.ts" > "$scratch/result" 2>&1; then
  echo "missed mutation: $check"; exit 1
 fi
 grep -q ERR_ASSERTION "$scratch/result" || { cat "$scratch/result"; exit 1; }
 echo "detected: $check"
done
node --test --test-name-pattern='generation fence' verification/editions.test.ts
