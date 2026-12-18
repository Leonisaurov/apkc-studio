#!/usr/bin/env bash
# Puerta explícita para el SDK real. No descarga, publica ni modifica el árbol.
set -euo pipefail
if [[ $# != 4 ]]; then
  echo 'Uso: sdk-canonica-gate.sh <fuentes Studio> <sitio empaquetado> <ZIP oficial API34> <JAR oficial API35>' >&2
  exit 2
fi
studio=$1
sitio=$2
zip34=$3
jar35=$(realpath "$4")
scripts=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
temporal=$(mktemp -d)
trap 'rm -rf -- "$temporal"' EXIT
python3 "$scripts/sdk34-fixture.py" "$zip34" "$temporal/android.jar"
sha35=$(node --input-type=module -e '
  import { pathToFileURL } from "node:url";
  import { resolve } from "node:path";
  const { CATALOGO_SDK }=await import(pathToFileURL(resolve(process.argv[1],"catalogo-sdk.mjs")));
  const desc=CATALOGO_SDK.porId("google-35");
  if(!/^[0-9a-f]{64}$/.test(desc?.sha256)) process.exit(2);
  console.log(desc.sha256);
' "$studio")
[[ $(sha256sum "$jar35" | cut -d ' ' -f 1) == "$sha35" ]] || {
  echo 'El JAR alterno no corresponde a Google API 35.' >&2; exit 1;
}
export GOOGLE_JAR_34="$temporal/android.jar" GOOGLE_JAR_35="$jar35"
export SDK_CANONICA_OUT="$temporal/apk"
node "$studio/prueba-sdk-canonica-build.cjs" "$sitio" | tee "$temporal/build.log"
node "$studio/prueba-gestor-sdk-ui.cjs" "$sitio" | tee "$temporal/ui.log"
if grep -Eq '^SDK_CANONICA_BUILD_SKIP|^GESTOR_SDK_UI_IMPORT_SKIP' "$temporal/"{build,ui}.log; then
  echo 'Una prueba requerida se omitió; esta puerta no cuenta como aprobada.' >&2
  exit 1
fi
grep -Eq '^SDK_CANONICA_BUILD_OK.+Google 35 real' "$temporal/build.log"
grep -q '^GESTOR_SDK_UI_ESCRITORIO_OK' "$temporal/ui.log"
grep -q '^GESTOR_SDK_UI_MOVIL_OK' "$temporal/ui.log"
test -s "$SDK_CANONICA_OUT/canonica-debug.apk"
echo 'SDK_REAL_GATE_OK'
