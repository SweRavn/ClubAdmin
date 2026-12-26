#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Cold start to Home with cached data on a running Android device or
# emulator (docs/performance.md, "Mobile"). The app must be installed and
# logged in once (its query cache filled). Each run force-stops the app,
# starts it and waits for the "home ready (cache)" line the app logs (not in
# production builds); the time is from the activity start to that line, from
# logcat's own timestamps.
# Usage: scripts/measure-cold-start.sh <applicationId> [runs] [budgetMs]
set -euo pipefail

app="${1:?applicationId}"
runs="${2:-5}"
budget="${3:-2000}"
times=()

for i in $(seq 1 "$runs"); do
  adb shell am force-stop "$app"
  sleep 2
  adb logcat -c
  adb shell am start -n "$app/.MainActivity" > /dev/null
  found=""
  for _ in $(seq 1 60); do
    if adb logcat -d -v epoch -s ReactNativeJS:I | grep -q "Laganda: home ready (cache)"; then
      found=1
      break
    fi
    sleep 0.5
  done
  if [ -z "$found" ]; then
    echo "run $i: Home did not render from the cache within 30 s" >&2
    # What the app was doing: its log, crashes, and the texts on the screen
    # (the demo's people only).
    adb logcat -d -s ReactNativeJS:* AndroidRuntime:E DEBUG:F ExpoSecureStore:* ActivityManager:W | tail -60 >&2
    adb shell pidof "$app" >&2 || echo "the app is not running" >&2
    adb shell uiautomator dump /sdcard/cold-start.xml > /dev/null 2>&1 || true
    adb shell cat /sdcard/cold-start.xml 2> /dev/null |
      grep -oE '(text|content-desc)="[^"]+"' | sort -u | head -40 >&2 || true
    exit 1
  fi
  start=$(adb logcat -d -v epoch | grep -m1 -E "START u0 .*$app" | awk '{print $1}')
  ready=$(adb logcat -d -v epoch -s ReactNativeJS:I | grep -m1 "home ready (cache)" | awk '{print $1}')
  ms=$(awk -v s="$start" -v r="$ready" 'BEGIN { printf "%d", (r - s) * 1000 }')
  echo "run $i: ${ms} ms"
  times+=("$ms")
done

median=$(printf '%s\n' "${times[@]}" | sort -n | awk '{ a[NR] = $1 } END { print a[int((NR + 1) / 2)] }')
# How fast this machine is: Android's own Settings, started cold. CI's runners
# differ more than twofold, and the app's time follows (docs/performance.md,
# "Mobile"). The budget is for a machine that starts Settings in 450 ms; a
# slower one gets as much more time as it is slower, a faster one nothing less.
reference_budget=450
reference=()
for _ in 1 2 3; do
  adb shell am force-stop com.android.settings
  sleep 1
  reference+=("$(adb shell am start -W -n com.android.settings/.Settings | awk '/^TotalTime:/ { print $2 + 0 }' || true)")
done
adb shell am force-stop com.android.settings
machine=$(printf '%s\n' "${reference[@]}" | grep -E '^[1-9][0-9]*$' | sort -n | awk '{ a[NR] = $1 } END { print a[int((NR + 1) / 2)] + 0 }' || true)
allowed=$(awk -v b="$budget" -v m="${machine:-0}" -v r="$reference_budget" 'BEGIN { printf "%d", (m > r) ? b * m / r : b }')
echo "for comparison, Android's Settings: ${reference[*]} ms"
echo "cold start to cached Home: median ${median} ms over ${runs} runs (budget ${budget} ms, ${allowed} ms on this machine)"
if [ "$median" -gt "$allowed" ]; then
  echo "over budget" >&2
  exit 1
fi
