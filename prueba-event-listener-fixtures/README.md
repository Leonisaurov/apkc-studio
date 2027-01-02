# First-party listener fixtures

These source-only fixtures were extracted from the authorized private Library archive
`APKC-runtime-listener-synthetic-fixtures.zip` (archive SHA-256
`00f63c90d2326c256edad663edffb73bbdc578cf39ecd945c49188324a28ce6e`). No APK, signing key,
or DEX binary is included here.

The separate project APK is
`d6a265579e6c837627486eff43e490a38b45a644a0ccc24c08f1b7c5a3f11d65`. The `xml-baseline`
project corresponds to baseline APK
`1c842283902dae0c9583fb7655aa525ae77a0f0b7304906a192a9247032ce53b`. It contains two
programmatic click registrations (the second is effective), XML-only callbacks, and two
TextWatchers. `duplicate-view` corresponds to APK
`3a3077fcd639801c81cfedc3767b2e81339b021951f417c9624cf05afd9caad6` and has two distinct
views sharing one resource ID plus a third view with no ID.

The archived live resource variants are `205652ee05b3fd7b35105a144d39b3649b7124371ef94108f7b75f1dc0c51121`
for callback rebind and `f929fe5fe04d8d92b6c665afe346212f53dcde2afa864c60e7391b350cdeebfc`
for callback removal.

The browser test builds its own equivalent fixture from source through the real APKC compiler;
these archived sources are retained for reproducible native/APK investigation. The archived APK
hashes above identify the prior root-run DEX evidence only and do not describe a browser run.
