# First-party guest LAN fixtures

These tiny synthetic apps are test code, not a third-party APK. All target API 34. `server` and `client` declare `INTERNET`; `client-no-internet` is the separate negative and omits it. The test keeps WISP off and observes no request outside the local Studio origin. `Server` binds TCP port 4100 through Java `ServerSocket`, accepts a client, records the three bytes it read, and replies with `21 22 23`. `Client` sends `11 12 13` (or marker `99` for the live-read removal case) to one of two explicit LAN addresses.

The browser gate uses the built APKs from `server/build/app.apk`, `client/build/app.apk` and `client-no-internet/build/app.apk`. It exercises independent guest Workers, identical TCP ports on distinct LANs, allowed bidirectional exchange, cross-LAN refusal, no-network-membership failure, missing-INTERNET failure, orderly close (queued bytes are read before EOF), forced removal during a blocked socket read, blocked `accept`, and OPFS cleanup. Fixture source, not signed APK binaries or signing keys, is kept here.

The unconnected `Socket()` behavior follows Android 14's `java.net.Socket`: the no-argument constructor creates an unconnected object; connectivity/binding state stays true after a successful connection and close; closing an unconnected or detached socket is idempotent. Reference: [AOSP libcore Socket.java](https://android.googlesource.com/platform/libcore/+/refs/heads/android14-release/ojluni/src/main/java/java/net/Socket.java).

To build with the qualified local APKC compiler and API 34 platform jar:

```sh
export APKC_BIN=/path/to/apkc
export APKC_ANDROID_JAR=/path/to/android-sdk/platforms/android-34/android.jar
export APKC_TEST_KEYSTORE=/path/to/private/test-only.keystore
./build.sh
```

The platform jar must match SHA-256 `6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad`. `build.sh` checks the hash and uses APKC's Go compiler, resource linker, and signer. Create a local test keystore if needed; do not commit or upload it. The browser test is invoked from the Studio root with `APKC_LAN_FIXTURES="$PWD/prueba-red-local-guest-fixtures"`, plus the normal local `APKC_WASM` and `GOROOT` variables.

The exact local qualification APKs built from this source were server SHA-256 `46bf16c7482de71c3adff406a80ed50100c26fa9a4a94004c6203cd300559cfd`, client `69296bb4985008d91c822ad3783a72a6e8d258d24766bf25a9308482a682c0dd`, and no-INTERNET client `a8536073ef07afc43527a42d6fb445d7669a65893bc548cb0770a5b69098cff8`. They were signed using a temporary test-only key, which is intentionally not included. Rebuilding with a separately generated key will produce different APK hashes.
