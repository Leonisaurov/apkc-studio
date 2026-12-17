#!/usr/bin/env bash
# The Android declarations below are test-only ABI shapes, not a platform SDK.
# All Java bodies here are unused; the browser executes only the synthetic app.
set -euo pipefail
scripts=$(dirname "$(realpath "$0")")
web=$(realpath "${1:?materialized disposable APKC Web checkout}")
out=$(realpath -m "${2:?private fixture output directory}")
test ! -e "$out"
mkdir -p "$out"
scratch=$(mktemp -d)
fixture="$web/apkc/studio_pages_callback_fixture_test.go"
test ! -e "$fixture"
trap 'rm -rf -- "$scratch"; rm -f -- "$fixture"' EXIT
mkdir -p "$scratch"/{classes,src/android/{app,content,os,view,widget}}
cat > "$scratch/src/android/os/Bundle.java" <<'JAVA'
package android.os;
public class Bundle {}
JAVA
cat > "$scratch/src/android/content/Context.java" <<'JAVA'
package android.content;
public class Context {}
JAVA
cat > "$scratch/src/android/content/Intent.java" <<'JAVA'
package android.content;
public class Intent {
    public Intent(Context owner, Class<?> destination) {}
}
JAVA
cat > "$scratch/src/android/view/View.java" <<'JAVA'
package android.view;
public class View {
    public interface OnClickListener { void onClick(View view); }
    public void setOnClickListener(OnClickListener callback) {}
}
JAVA
cat > "$scratch/src/android/widget/TextView.java" <<'JAVA'
package android.widget;
public class TextView extends android.view.View {
    public void setText(CharSequence text) {}
}
JAVA
cat > "$scratch/src/android/app/Activity.java" <<'JAVA'
package android.app;
public class Activity extends android.content.Context {
    protected void onCreate(android.os.Bundle bundle) {}
    public void setContentView(int id) {}
    public <T extends android.view.View> T findViewById(int id) { return null; }
    public void startActivity(android.content.Intent intent) {}
    public void finish() {}
    public void onBackPressed() {}
}
JAVA
jdk=$(dirname "$(dirname "$(realpath "$(command -v javac)")")")
"$jdk/bin/javac" --release 8 -d "$scratch/classes" "$scratch/src/android/"*/*.java
# The emitter also resolves java/lang against its supplied classpath. Reuse the
# runner's OpenJDK base signatures in the temporary JAR; do not package either
# library into the emitted fixture.
"$jdk/bin/jmod" extract --dir "$scratch/jdk-base" "$jdk/jmods/java.base.jmod"
"$jdk/bin/jar" --create --file "$scratch/android-abi.jar" -C "$scratch/classes" . \
  -C "$scratch/jdk-base/classes" java/lang
cp "$scripts/pages-back-fixture.go.txt" "$fixture"
(cd "$web/apkc"; GOTOOLCHAIN=local GOWORK=off APKC_ANDROID_JAR="$scratch/android-abi.jar" \
  STUDIO_BACK_APK="$out/callback.apk" go test -mod=readonly -count=1 -run '^TestStudioPagesBackFixture$' .)
test -s "$out/callback.apk"
