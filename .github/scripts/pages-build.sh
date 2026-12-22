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
  printf '%s  %s\n' 420a924075077b0ec1a6d1ec60d868ae9b6e5cc5e93c358b5295016ed1ad1aee "$module" | sha256sum -c -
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
    90f1fbc42bc03762295170b812b94a4dabdf07f6cced89cea3a353e9b101ecd2 "$shared_dir/android-superficie.mjs" | sha256sum -c -
  # The local-server copies must stay byte-for-byte the pinned upstream source.
  # Both default renderers use the same bounded RGBA decoder.
  printf '%s  %s\n' c017a7aa0c177e929b99adccfc1899b25f770ed4f870a4638e5eef917c81d60f "$shared_dir/vendor/lienzo.js" | sha256sum -c -
  printf '%s  %s\n' ff50ba8e4aa31916d905b2632cb20cfb33f174025d183b803f4ce0b4cab4f8a5 "$shared_dir/vendor/vista-previa.js" | sha256sum -c -
  cmp "$shared_dir/vendor/vista-previa.js" "$studio/vista-previa.js"
  cp "$shared_dir/vendor/vista-previa.js" "$scratch/dist/"
  cmp "$shared_dir/vendor/lienzo.js" "$studio/lienzo.js"
  cp "$shared_dir/vendor/lienzo.js" "$scratch/dist/"
  printf '%s  %s\n' b6099f61d66bfd36937162e01e7e819370b1cbd3dfc392f8b562dffbf101bc3d "$shared_dir/menu-app.js" | sha256sum -c -
  cmp "$shared_dir/menu-app.js" "$studio/menu-app.js"
  cp "$shared_dir/menu-app.js" "$scratch/dist/"
  printf '%s  %s\n' d9214f5bb613ac08152d02bda9f54d9845aea62c06de5210ba9846d0c2e2fbe6 "$shared_dir/locale-app.js" | sha256sum -c -
  cmp "$shared_dir/locale-app.js" "$studio/locale-app.js"
  cp "$shared_dir/locale-app.js" "$scratch/dist/"
  printf '%s  %s\n' 43cbdbef664de4955b4b1814b9ddab8bf0104fd2b778f0e43581c6147457dfb5 "$shared_dir/metodos-dex.mjs" | sha256sum -c -
  cmp "$shared_dir/metodos-dex.mjs" "$studio/metodos-dex.mjs"
  cp "$shared_dir/metodos-dex.mjs" "$scratch/dist/"
  printf '%s  %s\n' b0ff478f893b39fb7a3494731e56a1e4900cba61e92818f8733c6a669c112d04 "$shared_dir/android-reproductor.mjs" | sha256sum -c -
  cmp "$shared_dir/android-reproductor.mjs" "$studio/android-reproductor.mjs"
  cmp "$shared_dir/android-reproductor.mjs" "$scratch/dist/android-reproductor.mjs"
  printf '%s  %s\n' 447707ef94e3b540a97110ec306cee4b01fd5af0eff71d7e51a681bb5bb07c37 "$shared_dir/campo-editable.js" | sha256sum -c -
  cmp "$shared_dir/campo-editable.js" "$studio/campo-editable.js"
  cmp "$shared_dir/campo-editable.js" "$scratch/dist/campo-editable.js"
  cmp "$module" "$studio/shared-emulator.mjs"
  cmp "$shared_dir/android-session.mjs" "$studio/android-session.mjs"
  cmp "$shared_dir/android-superficie.mjs" "$studio/android-superficie.mjs"
  printf '%s  %s\n' 3ef54155491ed1b3e7873597ed166341c34a68bc23ccad94e543305d7c41060c "$shared_dir/desplazamiento-guardado.mjs" | sha256sum -c -
  cmp "$shared_dir/desplazamiento-guardado.mjs" "$studio/desplazamiento-guardado.mjs"
  printf '%s  %s\n' c39168705e5c2f95fbb8e3051b19e40bea1a652b093492d809bc0124479d4651 "$shared_dir/pantalla-marco.js" | sha256sum -c -
  cmp "$shared_dir/pantalla-marco.js" "$studio/pantalla-marco.js"
  printf '%s  %s\n' 6748a9fce9e9bc53751c52507f6f31be8ed5d9483a998d9a157317d7cb2c24a2 "$shared_dir/marco-guardado.mjs" | sha256sum -c -
  cmp "$shared_dir/marco-guardado.mjs" "$studio/marco-guardado.mjs"
  printf '%s  %s\n' faba5f6f8381b1fe36c853cdcf4aae542f6329c7f2159078a2253d061152e087 "$shared_dir/permisos-simulados.mjs" | sha256sum -c -
  cmp "$shared_dir/permisos-simulados.mjs" "$studio/permisos-simulados.mjs"
  cp "$module" "$shared_dir/"{android-session.mjs,android-superficie.mjs,desplazamiento-guardado.mjs,marco-guardado.mjs,pantalla-marco.js,permisos-simulados.mjs} "$scratch/dist/"
  cmp "$shared_dir/permisos-simulados.mjs" "$scratch/dist/permisos-simulados.mjs"
  cp "$studio/"{android-transporte-studio.mjs,previa-compartida.mjs} "$scratch/dist/"
  printf '%s  %s\n' \
    352c722460f69e99ee6285a8e4211b877d7bbc8c84e255d341c7e7f3d7019493 "$shared_dir/archivo-compartido.mjs" \
    0a2d55b9a49b0aecc56d29d87a110b02006cf43951ec716ae11be699ec618e8c "$shared_dir/panel-archivo-compartido.mjs" | sha256sum -c -
  for artefacto in archivo-compartido.mjs panel-archivo-compartido.mjs; do
    cmp "$shared_dir/$artefacto" "$studio/$artefacto"
    cmp "$shared_dir/$artefacto" "$scratch/dist/$artefacto"
  done
  for componente in index vista-xml layout-editor xml-editor autocompletado-datos geometria; do
    ruta="android-diseno/$componente.mjs"
    cmp "$shared_dir/$ruta" "$studio/$ruta"
    cmp "$shared_dir/$ruta" "$scratch/dist/$ruta"
  done
fi
touch "$scratch/dist/.nojekyll"
sed -i 's|href="/"|href="/apkc-studio/"|' "$scratch/dist/404.html"
mkdir "$scratch/dist/avisos-compilador"
cp "$web/LICENSE" "$scratch/dist/avisos-compilador/apkc-web.txt"
cp "$emu/laboratorio/vendor/NOTICE-AOSP-ICONO.txt" "$scratch/dist/avisos-compilador/icono-ajuste-AOSP.txt"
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
