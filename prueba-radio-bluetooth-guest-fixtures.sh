#!/bin/sh
# Build the public synthetic fixtures with a disposable test-only key.
set -eu
: "${APKC_NATIVE:?native apkc executable}" "${APKC_ANDROID_JAR:?API 34 android.jar}"
AQUI=$(cd "$(dirname "$0")" && pwd)
DESTINO=${1:?new disposable directory}
mkdir "$DESTINO"
DESTINO=$(cd "$DESTINO" && pwd)
for role in server client scanner; do
  cp -R "$AQUI/prueba-radio-bluetooth-guest-fixtures/$role" "$DESTINO/$role"
done
cp -R "$DESTINO/server" "$DESTINO/denied"
sed -i.bak 's|<uses-permission android:name="android.permission.BLUETOOTH_CONNECT"/>||' "$DESTINO/denied/AndroidManifest.xml"
rm "$DESTINO/denied/AndroidManifest.xml.bak"
cp -R "$DESTINO/scanner" "$DESTINO/scan-denied"
sed -i.bak 's|<uses-permission android:name="android.permission.BLUETOOTH_SCAN"/>||' "$DESTINO/scan-denied/AndroidManifest.xml"
rm "$DESTINO/scan-denied/AndroidManifest.xml.bak"
keytool -genkeypair -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 30 -dname "CN=Radio Test Only" -storepass android -keypass android -keystore "$DESTINO/debug.keystore" -storetype PKCS12
for role in server client denied scanner scan-denied; do
  (cd "$DESTINO/$role"
   "$APKC_NATIVE" build --compiler go --linker go --signer go --android-jar "$APKC_ANDROID_JAR" --sdk-version 34 --codename 14 --keystore "$DESTINO/debug.keystore"
   "$APKC_NATIVE" verify build/app.apk)
done
