# Candidate integration: multi-device and isolated LAN

This is an **unpublished local review candidate**: Studio branch `work/multidevice-lan-integration-review-20270102`, commit `c78b039b2b35e9964b920c2f606d33c494b4b274`. It starts from Studio `8eee3024eb83812071afd13b3a18198befb04602` (the gitlink pinned by Web `82e3113044801f9902b1e70ca4c5b4e192ea00bc`) and integrates the qualified LAN source from Studio `2a370fe448775ca45cd0e98c9a2a5f7cb0b0d215`, with Emulator `d493e3b377bbf8d9f5546d0021de9db620c71431`.

The candidate was built as a new branch from the current Studio snapshot. It does not merge the older feature branch wholesale. Three-way application of only the multi-device, Bluetooth topology, LAN bridge, worker, service-worker, and test paths kept current Studio's HotSwap console and result handling, WISP controls, chooser and lamp sources, and current `pestana.js`/`red-general.js` untouched. `index.html` and `style.css` add the manager within the current Emulator view. The current compiler and Web runtime source are pinned from the Web snapshot above; no Web or Pages deployment was performed.

The branch also carries the focused test fix from `51d39ac95d35181c9c4a5c71569924b39d850c32`: `wasm_exec.js` is verified as the pinned Go 1.24.0 GOROOT file through its dedicated server route and is not added to the generic file allowlist. The normal Studio workflow provides that exact file to `prueba.js` when CI runs.

## Candidate source behavior

- The ordinary Emulator view supports up to four named instances, each with its own Worker, APK directory, controls, and application output. Shared Bluetooth is opt-in; the advanced Bluetooth laboratory remains separate.
- Each device joins one selected virtual LAN when it is created. No selection means no LAN bridge. The LAN path has no host socket, internet, WISP, or DNS fallback. A guest must also declare `INTERNET` before connection or bind operations; an unconnected `Socket()` remains constructible.
- Bluetooth proximity is pairwise and separate from pairing consent. LAN membership is independent of Bluetooth and WISP.
- The test fixture/source mismatch was reconciled: the cooperative server fixture now contains the reconnect behavior its browser gate exercises. The browser gate no longer expects a `SENT` status that the client APK never publishes; it proves the send at the server's actual DEX byte receipt.

## Local evidence

Toolchain/materialization: Go `go1.24.0`; API 34 `android.jar` SHA-256 `6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad`; `wasm_exec.js` SHA-256 `0c949f4996f9a89698e4b5c586de32249c3b69b7baadb64d220073cc04acba14`. The current Web `82e3113044801f9902b1e70ca4c5b4e192ea00bc` `apkc` sources were materialized with the Emulator `d493e3b` runtime and built locally. The resulting WASM SHA-256 is `9e5e48b955381248fe4c8e65458643e799e6e6d1489739b37fd4db98daf0a344`.

- PASS — `APKC_ANDROID_JAR=/tmp/apkc-sdk34/platforms/android-34/android.jar /tmp/go124/bin/go test -buildvcs=false -run 'TestLAN(SocketRequiresInternetAndExplicitAttachment|ConnectExceptionIsCaughtByJavaException)|TestUnconnectedSocketLifecycleDoesNotRequireInternetOrLAN' .` in the Web `apkc` module; 3 focused runtime tests passed.
- PASS — native and `GOOS=js GOARCH=wasm CGO_ENABLED=0` APKC builds from that same Web source and Emulator pin.
- PASS — `node --test prueba-laboratorio-entornos.mjs prueba-red-local-virtual.mjs prueba-radio-bluetooth-virtual.mjs`; 28/28 passed, including LAN address/segment churn, bounds, cleanup, ordered close/EOF, and Bluetooth edge isolation.
- PASS — `APKC_WASM_EXEC=/tmp/go124/lib/wasm/wasm_exec.js node prueba.js`; `prueba: todo en orden` and the graph reports 73/73 modules precached.
- PASS — normal-service-worker Chromium guest LAN gate, `node prueba-red-local-guest-browser.cjs`: four API 34 signed DEX guests, two explicit LANs with identical listening ports, byte exchange in both directions, cross-LAN denial, no-LAN `ConnectException`, missing-`INTERNET` `SecurityException`, queued-bytes-before-EOF, forced-removal abort, blocked-accept cleanup, zero OPFS orphans, and no outside requests. Fixture APK SHA-256: server `46bf16c7482de71c3adff406a80ed50100c26fa9a4a94004c6203cd300559cfd`; client `69296bb4985008d91c822ad3783a72a6e8d258d24766bf25a9308482a682c0dd`; no-INTERNET client `a8536073ef07afc43527a42d6fb445d7669a65893bc548cb0770a5b69098cff8`.
- PASS — Chromium normal multi-device browser gate using freshly built first-party API 34 DEX fixtures: direct-only A–B–C discovery; bonded A–C connection denied before proximity; live connection abort after edge removal and reconnect after restoration; ordered payload receipt; shared RFCOMM, independent device state, four-device/reservation races, failed-write and reload cleanup. Temporary build outputs were left outside source control. APK SHA-256: server `8e9bda4c858722a8c5a165d84e71d184153ff0b1f76ee85117cfb28bdc9a85fb`; client `30532c3a7b7b634efe86776ab6430b2f922f708fb748220955a909bd7e4048e7`; scanner `8f915cf15d6729bf6e4c5e315038246fff5ab61d847bd0b524f791c082c5d188`.
- PASS — syntax checks for new runtime/browser test modules and `git diff --check`.
- FAIL — the broader existing `node prueba-navegador.js` gate ends at one pre-existing assertion, `se inventó una escritura sobre un modelo sintético`. I reran the same gate with the same current Web WASM/toolchain against the unmodified Studio base `8eee3024eb83812071afd13b3a18198befb04602`; it fails at the same assertion with the same observed write. Toast, HotSwap, WISP consent, and the other printed checks complete. This candidate did not introduce that failure.

## Not qualified

- Firefox is **not qualified on this local worker**. Playwright Firefox 153.0 downloaded successfully, but launch hung and timed out. Logs include sandbox `writing /proc/self/uid_map: EROFS`, SWGL framebuffer mapping failure, and child-process crashes. The run used the disposable Playwright profile and default sandbox. No sandbox/security bypass was tried. Prior green Firefox evidence applies to the older LAN branch snapshot, not this integration candidate.
- The full Web `go test ./...` was attempted before the focused gate and failed because this temporary Web worktree had no SDK `APKC_ANDROID_JAR` and its Studio submodule was not materialized at the expected `studio/cas-wisp.js` path. Only the named focused Go tests and builds above are claimed here.
- No hosted CI run was started: this candidate is local and has not been pushed. The earlier hosted LAN run `53233788203` was against the older LAN branch, not this candidate.

The build outputs and temporary signing keys are outside the committed source set; no APK binary or key is included in the candidate.
