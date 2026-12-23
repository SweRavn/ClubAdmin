#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# What Google Play would refuse, or ask about, before the bundle is uploaded:
# it is signed, not with the debug key everyone has; it is not debuggable; it
# targets the Android version Play asks for; and it asks for no permission
# the app does not use.
#   apps/mobile/scripts/check-store-bundle.sh <bundle.aab> <app/build/intermediates>
set -euo pipefail

# https://developer.android.com/google/play/requirements/target-sdk
MIN_TARGET_SDK=36
FORBIDDEN=(READ_MEDIA_IMAGES READ_MEDIA_VIDEO SYSTEM_ALERT_WINDOW ACCESS_FINE_LOCATION
  ACCESS_COARSE_LOCATION READ_CONTACTS QUERY_ALL_PACKAGES com.google.android.gms.permission.AD_ID)

bundle="${1:?the bundle}" intermediates="${2:?the intermediates directory}"
die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

signature="$(jarsigner -verify "$bundle" 2>&1)" || true
grep -q '^jar verified' <<<"$signature" || die "the bundle is not signed"
certificate="$(keytool -printcert -jarfile "$bundle" 2>/dev/null)"
grep -q 'Android Debug' <<<"$certificate" && die "the bundle is signed with the debug key"

manifest="$(find "$intermediates" -path '*bundle_manifest*/release/*' -name AndroidManifest.xml -print -quit)"
[ -n "$manifest" ] ||
  manifest="$(find "$intermediates" -path '*merged_manifest*/release/*' -name AndroidManifest.xml -print -quit)"
[ -n "$manifest" ] || die "no merged manifest under $intermediates"
target="$(sed -n 's/.*android:targetSdkVersion="\([0-9]*\)".*/\1/p' "$manifest" | head -n 1)"
[ "${target:-0}" -ge "$MIN_TARGET_SDK" ] || die "targets Android API ${target:-unknown}, Play needs $MIN_TARGET_SDK"
grep -q 'android:debuggable="true"' "$manifest" && die "the bundle is debuggable"
for permission in "${FORBIDDEN[@]}"; do
  grep -Eq "uses-permission[^>]*android:name=\"([a-z.]*\.)?${permission//./\\.}\"" "$manifest" &&
    die "the bundle asks for $permission"
done

printf 'Bundle checked: target API %s, permissions:\n' "$target"
grep -Eo '<uses-permission[^>]*' "$manifest" | sed -E 's/.*android:name="([^"]*)".*/  \1/' | sort -u
printf 'Upload key '
grep -m1 'SHA256:' <<<"$certificate" | sed 's/^[[:space:]]*//'
