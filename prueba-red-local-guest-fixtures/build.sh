#!/bin/sh
set -eu
: "${APKC_BIN:?set APKC_BIN to the local APKC compiler}"
: "${APKC_ANDROID_JAR:?set APKC_ANDROID_JAR to API 34 android.jar}"
: "${APKC_TEST_KEYSTORE:?set APKC_TEST_KEYSTORE to a private test-only keystore}"
expected=6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad
actual=$(sha256sum "$APKC_ANDROID_JAR" | cut -d ' ' -f 1)
test "$actual" = "$expected" || { echo "unexpected API 34 android.jar SHA-256: $actual" >&2; exit 1; }
root=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
for app in server client client-no-internet; do
  (cd "$root/$app" && "$APKC_BIN" build --compiler go --linker go --signer go \
    --android-jar "$APKC_ANDROID_JAR" --sdk-version 34 --codename 14 \
    --keystore "$APKC_TEST_KEYSTORE" --keyalias "${APKC_KEY_ALIAS:-androiddebugkey}")
done
sha256sum "$root/server/build/app.apk" "$root/client/build/app.apk"
