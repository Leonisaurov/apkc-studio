#!/usr/bin/env bash
set -euo pipefail
studio=$(cd "$(dirname "$0")/../.." && pwd)
web=$(realpath "${1:?APKC Web checkout}")
emu=$(realpath "${2:?APKC Emulator checkout}")
dest="${3:?new output directory}"
shared="${4:-}"
test ! -e "$dest"
if [ -n "$shared" ]; then
  module="$(realpath "$shared")/laboratorio/shared-emulator.mjs"
  printf '%s  %s\n' 9f1cef5a03831ee97f38d2278a65b274cac9125e731d7f03c9a008c29a334f18 "$module" | sha256sum -c -
fi
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
mkdir -p "$scratch/tools"
cp "$web"/tools/{sitio.sh,wasm-exec-hash.sh} "$scratch/tools/"
ln -s "$studio" "$scratch/studio"
sh "$emu/laboratorio/materializar-preview.sh" "$emu" "$web"

# Do not redistribute captured app icons with undetermined rights. Work only
# on the ephemeral materialized copy: refuse if the pinned block changes.
python3 - "$web/apkc/preview.go" <<'PY'
import re
import sys
from pathlib import Path
p = Path(sys.argv[1])
text = p.read_text()
pattern = r"(?m)^var recortesCelComprimidos = map\[string\]string\{\n((?:[^\n]+\n)+?)^\}"
match = re.search(pattern, text)
if match is None or len(match[1].splitlines()) != 13:
    raise SystemExit("Unexpected captured icon inventory; refusing to build the public site")
p.write_text(text[:match.start()] + "var recortesCelComprimidos = map[string]string{}" + text[match.end():])
PY

export GOTOOLCHAIN=local GOWORK=off
export APKC_GOROOT
APKC_GOROOT=$(go env GOROOT)
(cd "$web/apkc"; GOOS=js GOARCH=wasm CGO_ENABLED=0 go build -mod=readonly -trimpath -buildvcs=false -o "$scratch/apkc.wasm" .)
env -u DEPS_DIR -u ANDROID_STUB_JAR APKC_WASM="$scratch/apkc.wasm" \
  sh "$scratch/tools/sitio.sh" "$scratch/dist"
rm -rf "$scratch/dist/arnes-widgets-fieles" "$scratch/dist/diagnostico-imagen"
test ! -e "$scratch/dist/CNAME"
if [ -n "$shared" ]; then
  shared_dir="$(dirname "$module")"
  printf '%s  %s\n' \
    6ea26777100eb7ac47c5c75d5cca27520eff31a53b6735fc6254dbadba095ce6 "$shared_dir/android-session.mjs" \
    d876bda055a80fdd97e29a0fff351c32a9f7b1fa8827ba68bb7a7994b5660ee4 "$shared_dir/android-superficie.mjs" | sha256sum -c -
  # The local-server copies must stay byte-for-byte the pinned upstream source.
  cmp "$module" "$studio/shared-emulator.mjs"
  cmp "$shared_dir/android-session.mjs" "$studio/android-session.mjs"
  cmp "$shared_dir/android-superficie.mjs" "$studio/android-superficie.mjs"
  cp "$module" "$shared_dir/"{android-session.mjs,android-superficie.mjs} "$scratch/dist/"
  cp "$studio/"{android-transporte-studio.mjs,previa-compartida.mjs} "$scratch/dist/"
fi
touch "$scratch/dist/.nojekyll"
sed -i 's|href="/"|href="/apkc-studio/"|' "$scratch/dist/404.html"
mkdir "$scratch/dist/avisos-compilador"
cp "$web/LICENSE" "$scratch/dist/avisos-compilador/apkc-web.txt"
cp "$web/apkc/LICENSE" "$scratch/dist/avisos-compilador/apkc.txt"
cp "$web/apkc/internal/arm64asm/LICENSE" "$scratch/dist/avisos-compilador/arm64asm.txt"
cp "$APKC_GOROOT/LICENSE" "$scratch/dist/avisos-compilador/go.txt"
(cd "$web/apkc"; GOOS=js GOARCH=wasm CGO_ENABLED=0 go list -mod=readonly -buildvcs=false -deps \
  -f '{{with .Module}}{{if not .Main}}{{.Path}} {{.Version}} {{.Dir}}{{end}}{{end}}' .) \
  | sort -u > "$scratch/modulos"
while read -r modulo version fuente; do
  [ -n "$modulo" ] || continue
  nombre="${modulo//\//_}"
  cp "$fuente/LICENSE" "$scratch/dist/avisos-compilador/$nombre.txt"
  printf '%s %s — código fuente: https://pkg.go.dev/%s@%s\n' "$modulo" "$version" "$modulo" "$version"
done < "$scratch/modulos" > "$scratch/dist/avisos-compilador/fuentes.txt"
if [ -f "$APKC_GOROOT/PATENTS" ]; then
  cp "$APKC_GOROOT/PATENTS" "$scratch/dist/avisos-compilador/go-patents.txt"
fi
# Check the shipped tree; SDKs, app bundles, keys and fixture outputs may
# never become Pages artifacts (the browser takes the SDK JAR from the user).
test -z "$(find "$scratch/dist" \( -type l -o -type f \( -iname '*.jar' -o -iname '*.apk' -o -iname '*.aab' -o -iname '*.jks' -o -iname '*.keystore' -o -iname '*.rom' \) \) -print)"
mv "$scratch/dist" "$dest"
