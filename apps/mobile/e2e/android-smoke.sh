#!/usr/bin/env bash
set -euo pipefail

repo="$(cd "$(dirname "$0")/../../.." && pwd)"
output="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"
export DISPATCH_DEMO=1
export DATABASE_URL="sqlite:///$output/dispatch-android-smoke-$$.db"
cd "$repo/apps/api"

python -m alembic upgrade head
python -m uvicorn dispatch.main:app --host 127.0.0.1 --port 8000 --no-access-log &
api_pid=$!
trap 'kill "$api_pid" 2>/dev/null || true' EXIT

curl --fail --silent --retry 10 --retry-connrefused --retry-delay 1 http://localhost:8000/health
adb install "$repo/apps/mobile/android/app/build/outputs/apk/release/app-release.apk"
adb shell am start -W -n com.tavysmikael.lastmiledispatch/.MainActivity

for _ in {1..12}; do
  if adb shell uiautomator dump /sdcard/dispatch-ui.xml >/dev/null &&
    adb shell cat /sdcard/dispatch-ui.xml | grep 'Rota salva' >/dev/null; then
    adb exec-out screencap -p > "$output/android-rota.png"
    exit 0
  fi
  sleep 2
done

adb exec-out screencap -p > "$output/android-rota.png"
printf 'O APK abriu, mas não exibiu a rota salva da operação de teste.\n' >&2
exit 1
