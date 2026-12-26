#!/bin/sh
# Run from repo root. Set YOMU_BACKUPS to an off-host mount.
set -eu
umask 077
: "${YOMU_BACKUPS:?backup directory required}" "${AGE_RECIPIENT:?age public key required}"
test -d "$YOMU_BACKUPS"
file="$YOMU_BACKUPS/yomu-$(date -u +%Y%m%dT%H%M%SZ).sqlite.age"
tmp=$(mktemp "$YOMU_BACKUPS/.yomu.XXXXXX")
trap 'rm -f "$tmp"' EXIT
docker compose exec -T -e AGE_RECIPIENT="$AGE_RECIPIENT" host sh -eu -c '
 snapshot=$(mktemp /data/.backup.XXXXXX)
 trap "rm -f $snapshot" EXIT
 node services/host/admin.ts backup "$snapshot"
 age -r "$AGE_RECIPIENT" "$snapshot"
' > "$tmp"
test -s "$tmp"
mv "$tmp" "$file"
# Only rotate files matching our exact UTC backup naming scheme.
find "$YOMU_BACKUPS" -maxdepth 1 -type f -name 'yomu-????????T??????Z.sqlite.age' -print | sort -r | tail -n +8 | while IFS= read -r old; do
 case "$(basename "$old")" in *[!0-9a-z.A-Z-]*) continue;; esac
 if basename "$old" | grep -Eq '^yomu-[0-9]{8}T[0-9]{6}Z\.sqlite\.age$'; then rm -f "$old"; fi
done
printf '%s\n' "$file"
