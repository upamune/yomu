#!/bin/bash
# The job builds before this step. Gradle never receives either secret.
set -euo pipefail
umask 077
private=$(mktemp -d "${RUNNER_TEMP:-/tmp}/yomu-sign.XXXXXXXX")
export YOMU_ANDROID_KEYSTORE="$private/release.p12" YOMU_ANDROID_PASSWORD_FILE="$private/password"
trap 'rm -f "$YOMU_ANDROID_KEYSTORE" "$YOMU_ANDROID_PASSWORD_FILE"; rmdir "$private"' EXIT
printf '%s' "${YOMU_ANDROID_KEYSTORE_BASE64:?}" | base64 --decode > "$YOMU_ANDROID_KEYSTORE"
printf '%s\n' "${YOMU_ANDROID_PASSWORD:?}" > "$YOMU_ANDROID_PASSWORD_FILE"
unset YOMU_ANDROID_KEYSTORE_BASE64 YOMU_ANDROID_PASSWORD
node apps/android/release.mjs --sign
