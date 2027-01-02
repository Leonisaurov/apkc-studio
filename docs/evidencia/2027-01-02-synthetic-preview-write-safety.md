# Synthetic preview write safety

Review branch `work/synthetic-enter-session-safety-20270102`, based on Studio `565a1383684df0d38167b262f11411fc6e0a689a`. This is isolated from the multi-device/LAN review branch. Emulator submodule pin: `ceeab1732662a20d45aa96b437e203edbac8e62a` (61 preview files). Web compiler/materializer pin in the review workflow: `82e3113044801f9902b1e70ca4c5b4e192ea00bc`, whose 61-file gate matches this Emulator pin.

## Finding and change

The old browser test painted a hand-authored preview model over an active interpreter session, then typed into the synthetic field. The shared input handler appended `--escribir` to the still-live session. The failure reproduced on the unmodified base and was not introduced by the LAN work. The guest could receive a resource ID and text from a model that the guest never produced, so this was a real stale-view dispatch hazard.

`previa-panel.js` now tracks the exact model object returned by the active interpreter and its session ID. Before sending text, it requires the visible model to be that exact session-produced object. A direct synthetic/stale repaint is rejected with a status message and no guest command. All real interpreter response paths update the binding before repainting.

The synthetic regression now uses Chromium `Input.insertText` plus Enter key events instead of assigning `.value` and dispatching an invented input event. The existing real-APK two-EditText gate now sends a real Enter key after text entry, retaining its whitespace, model, and command assertions.

## Evidence

- PASS — `node --check previa-panel.js`, `node --check prueba-navegador.js`, and `node --check prueba-pestana.js`.
- PASS — `node prueba.js` (`prueba: todo en orden`), including identity checks for the same-object repaint, a copied/synthetic model, a session transition, and the new session’s real model.
- PASS — workflow YAML parses; the review browser job uses the normal Chromium sandbox (no `--no-sandbox` or `--disable-setuid-sandbox`).
- NOT RUN locally — Chromium launch with default sandbox failed because this worker’s `/usr/lib/chromium/chrome-sandbox` is not setuid/root-owned. The test was not retried with sandbox disabled. A hosted Chromium review workflow was added to run the real WASM path and normal service worker.
- NOT RUN — the real-APK positive `prueba-pestana.js` path was updated to send Enter, but no compatible APK plus translation fixture pair was available in this isolated checkout to execute that full suite. Existing tests cover two real EditText values and distinct IDs; hosted proof of that positive path remains outstanding.
- Firefox was not run in this slice. The existing `prueba-firefox.js` suite needs its own driver/fixture setup; no substitute browser or sandbox bypass was used.

No APK, signing key, or generated build output is included.
