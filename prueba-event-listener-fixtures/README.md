# First-party listener fixtures

These source-only fixtures were extracted from the authorized private Library archive
`APKC-runtime-listener-synthetic-fixtures.zip` (archive SHA-256
`00f63c90d2326c256edad663edffb73bbdc578cf39ecd945c49188324a28ce6e`). No APK, signing key,
or DEX binary is included here.

The `xml-baseline` project corresponds to the independently executed baseline APK
`d6a265579e6c837627486eff43e490a38b45a644a0ccc24c08f1b7c5a3f11d65`. It contains two
programmatic click registrations (the second is effective), XML-only callbacks, and two
TextWatchers. `duplicate-view` corresponds to APK
`3a3077fcd639801c81cfedc3767b2e81339b021951f417c9624cf05afd9caad6` and has two distinct
views sharing one resource ID plus a third view with no ID.

The browser test builds its own equivalent fixture from source through the real APKC compiler;
these archived sources are retained for reproducible native/APK investigation. The archived APK
hashes above identify the prior root-run DEX evidence only and do not describe a browser run.
