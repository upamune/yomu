#!/bin/bash
# Run from the checkout via nix develop -c mise run mac:install
set -euo pipefail
umask 077
[ "$(uname -s)" = Darwin ] || exit 1
root="$HOME/Library/Application Support/yomu-local"
app="$HOME/Applications/yomu.app"
label=app.upamune.yomu.local
domain="gui/$(id -u)"
plist="$HOME/Library/LaunchAgents/$label.plist"
db="$root/library.sqlite"
origin=http://127.0.0.1:43189
fail() { echo "$*" >&2; exit 1; }
running() { /bin/launchctl print "$domain/$label" >/dev/null 2>&1; }
unload() {
  if ! running; then return 0; fi
  /bin/launchctl bootout "$domain/$label"
  # bootout can return while the old job is still registered. Do not let
  # start() mistake a terminating instance for the replacement job.
  local attempt
  for ((attempt=0; attempt<200; attempt++)); do
    if ! running; then return 0; fi
    sleep .1
  done
  fail "以前のサービスの終了を確認できません。"
}
healthy() {
  local pid
  pid=$(/bin/launchctl print "$domain/$label" 2>/dev/null | awk '/^[[:space:]]*pid = / {print $3}') || return 1
  [ -n "$pid" ] && /usr/sbin/lsof -nP -a -p "$pid" -iTCP:43189 -sTCP:LISTEN 2>/dev/null | grep -q '127.0.0.1:43189' &&
    /usr/bin/curl --noproxy '*' -fsS --max-time 3 "$origin/health" 2>/dev/null | grep -q '"ok":true'
}
start() {
  if ! running; then /bin/launchctl bootstrap "$domain" "$plist" || return 1; fi
  for ((i=0; i<120; i++)); do
    if healthy; then return 0; fi
    sleep .25
  done
  return 1
}
issue() {
  local dir
  dir=$(/usr/libexec/PlistBuddy -c 'Print :WorkingDirectory' "$plist")
  [ -f "$db" ] && healthy || fail "先に mac:start を実行してください。"
  (cd "$dir" && /usr/bin/env -i PATH=/usr/bin:/bin YOMU_DB="$db" node/bin/node services/host/admin.ts pair)
}
case "${1:-}" in
  status) healthy || fail "停止中"; echo "稼働中 $origin"; exit ;;
  stop) unload; if [ -f "$plist" ]; then mv "$plist" "$root/disabled.plist"; fi; exit ;;
  start)
    if [ ! -f "$plist" ]; then mv "$root/disabled.plist" "$plist"; fi
    start || fail "起動できませんでした。$root/host.log を確認してください。"
    exit ;;
  pair) issue > /dev/tty; exit ;;
  install) ;;
  *) fail 'install | status | stop | start | pair' ;;
esac

mkdir -p "$root" "$HOME/Applications" "$HOME/Library/LaunchAgents"
chmod 700 "$root"
previous=""
if [ -f "$plist" ]; then
  previous=$(/usr/libexec/PlistBuddy -c 'Print :WorkingDirectory' "$plist")
  [[ "$previous" = "$root"/runtime.* ]] || fail "既存のジョブの配置先が異なります。"
fi
if [ -e "$app" ]; then
  [ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist")" = app.upamune.yomu.mac ] ||
    fail "同名の別アプリが存在します。"
fi
if /usr/bin/pgrep -x -u "$(id -u)" YomuMac >/dev/null; then fail "更新の前に yomu を終了してください。"; fi
if ! running && /usr/sbin/lsof -nP -iTCP:43189 -sTCP:LISTEN >/dev/null 2>&1; then fail "43189 番ポートは使用中です。"; fi
model=${YOMU_LOCAL_OLLAMA_MODEL-qwen2.5:1.5b}
if [ -n "$model" ]; then
  case "$model" in *[!a-zA-Z0-9.:_/-]*|*cloud*|-*) fail "ローカルモデルを指定してください。";; esac
  if ! /usr/bin/curl --noproxy '*' -fsS http://127.0.0.1:11434/api/version >/dev/null 2>&1; then
    /usr/bin/open -g -a Ollama || fail "Ollama を起動してください。"
    for ((i=0; i<20; i++)); do
      if /usr/bin/curl --noproxy '*' -fsS http://127.0.0.1:11434/api/version >/dev/null 2>&1; then break; fi
      sleep 1
    done
  fi
  export OLLAMA_HOST=http://127.0.0.1:11434
  ollama show "$model" >/dev/null 2>&1 || ollama pull "$model"
  node --input-type=module -e 'import {verifyLocalModel} from "./services/ai/ollama.ts"; await verifyLocalModel(process.argv[1])' "$model"
fi
identity=$(/usr/bin/security find-identity -v -p codesigning | awk '/"Apple Development:/ {print $2; exit}')
team=$(/usr/bin/security find-identity -v -p codesigning | sed -nE 's/^.*"Apple Development:.*\(([A-Z0-9]{10})\)".*$/\1/p' | head -1)
[ -n "$identity" ] && [ -n "$team" ] || fail "Xcode の Apple Development 署名が必要です。"
(
  source infra/release/version.sh
  unset SDKROOT DEVELOPER_DIR MACOSX_DEPLOYMENT_TARGET CC CXX LD AR
  /usr/bin/xcodebuild -quiet -project apps/apple/Yomu.xcodeproj -scheme YomuMac -configuration Release \
    -destination platform=macOS -derivedDataPath "$PWD/.local/mac-build" \
    "MARKETING_VERSION=$version" "CURRENT_PROJECT_VERSION=$build" \
    CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY="$identity" DEVELOPMENT_TEAM="$team" build
)
(cd apps/web && YOMU_LOCAL_WEB=1 bun run build)
stage=$(mktemp -d "$root/runtime.XXXXXXXX")
mkdir -p "$stage"/{.local,delivery,packages/contracts,packages/design}
cp -R services db package.json bun.lock "$stage/"
cp packages/contracts/*.ts "$stage/packages/contracts/"
cp packages/design/syntax.json "$stage/packages/design/"
cp delivery/worker.py "$stage/delivery/"
python3 -I services/host/youtube.py --install
cp .local/yt-dlp.whl .local/yomu-engine .local/chibitempo "$stage/.local/"
cp -R apps/web/.output "$stage/web"
(cd "$stage" && bun install --production --frozen-lockfile --ignore-scripts)
nodePath=$(node -p process.execPath)
[[ $nodePath = /nix/store/*/bin/node ]] || fail "nix develop 内で実行してください。"
nix-store --realise "${nodePath%/bin/node}" --add-root "$stage/node" >/dev/null
nix-store --realise "${YOMU_WHISPER_CLI%/bin/whisper-cli}" --add-root "$stage/whisper" >/dev/null
nix-store --realise "${YOMU_FFMPEG%/bin/ffmpeg}" --add-root "$stage/ffmpeg" >/dev/null
nix-store --realise "$YOMU_WHISPER_MODEL" --add-root "$stage/speech-model" >/dev/null
pyPath=$(python3 -c 'import sys;print(sys.prefix)')
[[ $pyPath = /nix/store/* ]] || fail "Nix の Python を使ってください。"
nix-store --realise "$pyPath" --add-root "$stage/python" >/dev/null
/usr/bin/ditto .local/mac-build/Build/Products/Release/YomuMac.app "$stage/yomu.app"
/usr/bin/codesign --verify --strict --deep "$stage/yomu.app"
python3 infra/macos/agent.py "$stage" "$stage/$label.plist" "$model"
if [ -f "$plist" ]; then cp "$plist" "$stage/previous.plist"; fi
unload
cp "$stage/$label.plist" "$plist"
if ! start; then
  unload
  mv "$plist" "$stage/failed.plist"
  if [ -f "$stage/previous.plist" ]; then cp "$stage/previous.plist" "$plist"; start; fi
  fail "起動できませんでした。$root/host.log を確認してください。"
fi
if [ -e "$app" ]; then mv "$app" "$stage/previous.app"; fi
if ! mv "$stage/yomu.app" "$app"; then
  if [ -d "$stage/previous.app" ]; then mv "$stage/previous.app" "$app"; fi
  fail "アプリを配置できませんでした。"
fi
# Move only this installer's former runtime and app to the Trash. Library files live outside it.
if [ -d "$stage/previous.app" ]; then /usr/bin/trash "$stage/previous.app"; fi
if [[ -n "$previous" && "$previous" != "$stage" && "${previous%/*}" = "$root" && -f "$previous/$label.plist" ]]; then
  /usr/bin/trash "$previous"
fi
echo "yomu  $app  $origin"
# Register a first device only. Reinstalls leave existing sessions and codes alone.
registered() {
  [ "$(/usr/bin/sqlite3 -readonly "$db" "select count(*) from devices where kind='device'")" -gt 0 ]
}
if registered || /usr/bin/security find-generic-password -s app.upamune.yomu -a reader >/dev/null 2>&1; then
  /usr/bin/open "$app"
else
  pin=$(mktemp "$root/code.XXXXXXXX")
  trap 'unlink "$pin"' EXIT
  issue > "$pin"
  /usr/bin/open --stdin "$pin" "$app" --args --connect-local
  for ((i=0; i<120; i++)); do
    if registered; then echo "この Mac を登録しました。"; exit; fi
    sleep .25
  done
  fail "端末登録を確認できません。mac:pair でコードを再発行してください。"
fi
