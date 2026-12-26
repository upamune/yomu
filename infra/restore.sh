#!/bin/sh
# Offline recovery. Only a new volume is accepted. No changes to live containers.
set -eu
: "${1:?encrypted snapshot}" "${2:?new volume name}" "${AGE_IDENTITY:?age private key path}"
test -r "$AGE_IDENTITY" && test -r "$1"
case "$2" in yomu-recovery-*) ;; *) echo 'Expected yomu-recovery-...'; exit 2;; esac
if docker volume inspect "$2" >/dev/null 2>&1; then echo 'Volume exists'; exit 2; fi
docker volume create "$2" >/dev/null
image=$(docker compose images -q host | head -n1)
docker run --rm -i --network=none --cap-drop ALL --read-only --tmpfs /tmp:size=4m \
 --env-file .env -v "$2:/data" -v "$(cd "$(dirname "$1")" && pwd)/$(basename "$1"):/snapshot:ro" "$image" \
 sh -eu -c '
   umask 077
   test ! -e "$YOMU_DB"
   cat > /tmp/identity
   age -d -i /tmp/identity -o "$YOMU_DB" /snapshot
   node services/host/admin.ts restore-check
 ' < "$AGE_IDENTITY"
