#!/bin/sh
# punta a punta de la página: lo que apkc-studio genera tiene que compilar, firmar y verificar
# con las herramientas de build-tools, no solo pasar el test de node. Sin esto, la página se
# cree buena porque su propio test usa las mismas suposiciones que el código probado.
#
# uso: APKC=/ruta/apkc sh e2e.sh
# sale 0 con el proyecto java y, si hay kotlinc y una stdlib a mano, con el de kotlin también.

set -eu

# La cuenta de fallos y sus dos funciones van ANTES de cualquier uso: más abajo hay ramas que
# fallan ya durante la generación del keystore y del .aab, y `falla` definida más tarde daría
# «command not found» justo en el camino que quería avisar.
FALLOS=0
avisa() { printf '  %s\n' "$*"; }
falla() { FALLOS=$((FALLOS + 1)); avisa "FALLO: $*"; }
mostrar_fallos_pestana() {
  # La suite tiene cientos de líneas de evidencia: imprimir solo el final ocultaba el nombre de la
  # comprobación concreta que falló y hacía imposible distinguir una regresión de un fallo del
  # resumen. El grep conserva cada resultado rojo; el tail mantiene contexto y el total final.
  if grep -q '^  FALLA ' "$1"; then grep '^  FALLA ' "$1"; fi
  tail -12 "$1"
}

# En Termux, tcr limita CPU y memoria; en un runner Linux se ejecuta directo. TCR="" fuerza la
# ejecución directa y TCR=<ruta> elige un ejecutor concreto (es lo que pide docs/plan.md, E1).
if [ -n "${TCR:-}" ]; then
  ejecutar() { "$TCR" -j 1 -q -- "$@"; }
elif command -v tcr >/dev/null 2>&1; then
  ejecutar() { tcr -j 1 -q -- "$@"; }
else
  ejecutar() { "$@"; }
fi

# El navegador no se llama igual en todas partes: CHROME_BIN manda y, si falta, se busca.
CHROME=${CHROME_BIN:-}
if [ -z "$CHROME" ]; then
  for candidato in chromium-browser chromium google-chrome google-chrome-stable; do
    if command -v "$candidato" >/dev/null 2>&1; then CHROME=$candidato; break; fi
  done
fi
export CHROME_BIN="$CHROME"

AQUI=$(cd "$(dirname "$0")" && pwd)
# El fallback es disco: /tmp es tmpfs con cuota y falla aunque df muestre espacio libre.
if [ -n "${PREFIX:-}" ]; then TMP="$PREFIX/tmp"; else TMP="$HOME/.cache/apkc-web/e2e"; fi
mkdir -p "$TMP"
APKC=${APKC:?faltan las ganas y la variable APKC con el binario}
SDK=${ANDROID_HOME:-$HOME/Android}
BUILD_TOOLS=$(ls -d "$SDK"/build-tools/* 2>/dev/null | sort -V | tail -1)
# el android.jar sirve también para la pestaña: `apkc build --linker go --compiler go` compila Java
# contra el SDK dentro de chromium, así que la prueba puede pedir el apk entero del navegador
ANDROID_JAR=${ANDROID_JAR:-$(ls -d "$SDK"/platforms/*/android.jar 2>/dev/null | sort -V | tail -1)}
ZIPCHECK="${APKC_HARNESS:-$HOME/Develop/Go/apkc-harness}/zipcheck.py"
# El oráculo de zip vive en el repo del harness. Su ausencia NO es un «no aplica»: sin él las
# siete comprobaciones de zip se daban por buenas y el gate decía «todo en orden». Ahora se cuenta
# como fallo y `zipcheck` devuelve fallo, fail-closed (quien fije APKC_HARNESS lo tiene).
if [ ! -f "$ZIPCHECK" ]; then
  falta_el_zipcheck=$ZIPCHECK
  ZIPCHECK=""
  falla "falta zipcheck.py en $falta_el_zipcheck: el oráculo de zip no puede correr"
fi
zipcheck() {
  if [ -z "$ZIPCHECK" ]; then
    avisa "zipcheck.py no disponible: no se puede comprobar el zip"
    return 1
  fi
  python3 "$ZIPCHECK" "$@"
}

# El keystore de release de la prueba: se genera uno de usar y tirar con keytool, con contraseña
# y alias conocidos, porque una clave de verdad no se versiona ni se mete en una prueba. Es el
# que la pestaña tiene que abrir con --storepass/--keyalias y enseñar antes de firmar.
KEYTOOL=$(command -v keytool 2>/dev/null || true)
[ -n "$KEYTOOL" ] || KEYTOOL=${PREFIX:-/data/data/com.termux/files/usr}/lib/jvm/java-21-openjdk/bin/keytool
JARSIGNER=$(command -v jarsigner 2>/dev/null || true)
[ -n "$JARSIGNER" ] || JARSIGNER=${PREFIX:-/data/data/com.termux/files/usr}/lib/jvm/java-21-openjdk/bin/jarsigner
JAVA=$(command -v java 2>/dev/null || true)
[ -n "$JAVA" ] || JAVA=${PREFIX:-/data/data/com.termux/files/usr}/lib/jvm/java-21-openjdk/bin/java
KS_RELEASE="$TMP/studio-release.p12"
rm -f "$KS_RELEASE"
if [ -x "$KEYTOOL" ]; then
  "$KEYTOOL" -genkeypair -keystore "$KS_RELEASE" -storetype PKCS12 -storepass saludo \
    -keypass saludo -alias lanzable -keyalg RSA -keysize 2048 -validity 3650 \
    -dname "CN=Release de prueba, O=apkc-web, C=ES" >"$TMP/studio-release-keytool.log" 2>&1 ||
    falla "no se pudo generar el keystore de release de la prueba"
else
  falla "no hay keytool: la prueba del keystore de release no puede correr"
fi

# Un .aab mínimo para la prueba de firma de bundles: es un zip con la forma que ve el
# firmante (BundleConfig.pb y un módulo), no un bundle de bundletool. La firma no depende
# de la tabla de recursos; la construye la fase 5.33.
AAB_EJEMPLO="$TMP/studio-ejemplo.aab"
rm -rf "$TMP/studio-aab-src"
mkdir -p "$TMP/studio-aab-src/base/dex" "$TMP/studio-aab-src/base/manifest"
printf 'BundleConfig' >"$TMP/studio-aab-src/BundleConfig.pb"
printf 'manifest' >"$TMP/studio-aab-src/base/manifest/AndroidManifest.xml"
printf 'dex' >"$TMP/studio-aab-src/base/dex/classes.dex"
(cd "$TMP/studio-aab-src" && python3 -m zipfile -c "$AAB_EJEMPLO" \
  BundleConfig.pb base/dex/classes.dex base/manifest/AndroidManifest.xml) ||
  falla "no se pudo crear el .aab de la prueba"

# Un único preflight para las ramas de omisión que permitían decir «todo en orden» sin pestaña.
# Con EXIGIR_PESTANA=0 se conserva el comportamiento antiguo para corridas parciales, pero se
# dice explícitamente para que nadie confunda la corrida parcial con el gate completo.
EXIGIR_PESTANA=${EXIGIR_PESTANA:-1}
# Solo se toma aquí el valor del entorno: con PREFIX nuevo el apk aún no existe y se busca
# después de sembrar y compilar los fixtures, justo antes del preflight.
APK_FIXTURE=${APK_FIXTURE:-}
preflight_pestana() {
  if [ "$EXIGIR_PESTANA" != 1 ]; then
    avisa "EXIGIR_PESTANA=0: la pestaña NO se exige; esta corrida no verifica el navegador"
    return 0
  fi
  faltan=""
  [ -n "$APK_FIXTURE" ] || faltan="$faltan APK_FIXTURE"
  [ -f "${APKC_WASM:-}" ] || faltan="$faltan APKC_WASM"
  [ -n "$CHROME" ] || faltan="$faltan CHROME"
  [ -z "${STUDIO_NO_BROWSER:-}" ] || faltan="$faltan STUDIO_NO_BROWSER"
  [ -z "$faltan" ] || falla "pestaña omitida: falta$faltan"
}

# 0. fixtures que antes se esperaban de una sesión anterior. En un runner limpio no existen y
# la pestaña se omitía en silencio; aquí se generan con el mismo buildProject de la página.
sembrar_proyecto() { # $1 carpeta, $2 package, $3 plantilla
  rm -rf "$1"; mkdir -p "$1"
  (cd "$AQUI/.." && FIXTURE_DIR="$1" FIXTURE_PKG="$2" FIXTURE_TEMPLATE="$3" \
    node --input-type=module -e '
      import { buildProject } from "./studio/app.js";
      import fs from "node:fs"; import path from "node:path";
      const dir = process.env.FIXTURE_DIR;
      const p = buildProject({ name: "Hola apkc", package: process.env.FIXTURE_PKG,
        minsdk: "21", targetsdk: "34", hello: "Hello World!", template: process.env.FIXTURE_TEMPLATE,
        button: false, kotlin: false, libs: false, native: false, assets: false, device: false });
      for (const [ruta, texto] of Object.entries(p.files)) {
        const f = path.join(dir, ruta); fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, texto);
      }
      for (const d of p.dirs) fs.mkdirSync(path.join(dir, d), { recursive: true });
    ') || falla "no se pudo escribir el fixture $3"
}

compilar_fixture() { # $1 carpeta
  (cd "$1" && ejecutar "$APKC" build --linker go --compiler go \
    --android-jar "$ANDROID_JAR" --sdk-version 34 --codename 14 \
    --keystore "${KS_EJEMPLO:-$HOME/.android/debug.keystore}" >"$TMP/studio-fixture-$(basename "$1").log" 2>&1) ||
    falla "no se pudo compilar $1: $(tail -2 "$TMP/studio-fixture-$(basename "$1").log" | tr '\n' ' ')"
}

# Un apk de la sesión anterior no prueba el generador vigente: si app.js es más nuevo, se siembra
# y se compila otra vez. Es lo que pasó con las plantillas nuevas, cuyo apk llevaba desde el 23-nov.
fixture_fresco() { # $1 destino
  [ -f "$1/build/app.apk" ] || return 1
  [ -z "$(find "$AQUI/app.js" -newer "$1/build/app.apk" -print -quit)" ]
}

FIXTURE="$TMP/studio-e2e-java/com.hola.apkcstudio"
if ! fixture_fresco "$FIXTURE"; then
  sembrar_proyecto "$FIXTURE" com.hola.apkcstudio hola
  compilar_fixture "$FIXTURE"
fi

CONTADOR="$TMP/studio-e2e-contador/com.hola.contador"
if ! fixture_fresco "$CONTADOR"; then
  sembrar_proyecto "$CONTADOR" com.hola.contador contador
  compilar_fixture "$CONTADOR"
fi
if [ -f "$CONTADOR/build/app.apk" ] && [ -n "$BUILD_TOOLS" ]; then
  if ! "$BUILD_TOOLS/apksigner" verify --verbose --min-sdk-version 21 "$CONTADOR/build/app.apk" \
       >"$TMP/studio-contador-verify.log" 2>&1; then
    falla "la apk de la plantilla Contador no verifica"
  fi
  grep -q 'v1 scheme (JAR signing): true' "$TMP/studio-contador-verify.log" ||
    falla "la apk de la plantilla Contador no lleva v1"
  grep -q 'v2 scheme (APK Signature Scheme v2): true' "$TMP/studio-contador-verify.log" ||
    falla "la apk de la plantilla Contador no lleva v2"
  "$BUILD_TOOLS/zipalign" -c -p 4 "$CONTADOR/build/app.apk" ||
    falla "zipalign rechaza la apk de la plantilla Contador"
  "$BUILD_TOOLS/aapt2" dump badging "$CONTADOR/build/app.apk" >"$TMP/studio-contador-badging.log" 2>&1 &&
    grep -q "com.hola.contador" "$TMP/studio-contador-badging.log" ||
    falla "aapt2 no entiende la apk de la plantilla Contador"
  avisa "plantilla Contador: apk de $(wc -c <"$CONTADOR/build/app.apk" | tr -d ' ') bytes, firmada y alineada"
fi

# 0b. las plantillas nuevas (ciclo, menú y textos traducidos) no se dan por buenas porque el
# generador escriba texto: se compilan con --linker go --compiler go y se pasan por los oráculos.
for plantilla in ciclo menu traducido lienzo notas chatbt tareas cronometro; do
  case "$plantilla" in
    ciclo) paquete=com.hola.ciclo ;;
    menu) paquete=com.hola.menu ;;
    traducido) paquete=com.hola.traducido ;;
    lienzo) paquete=com.hola.lienzo ;;
    notas) paquete=com.hola.notas ;;
    chatbt) paquete=com.hola.chatbt ;;
    tareas) paquete=com.hola.tareas ;;
    cronometro) paquete=com.hola.cronometro ;;
  esac
  destino="$TMP/studio-e2e-$plantilla/$paquete"
  if ! fixture_fresco "$destino"; then
    sembrar_proyecto "$destino" "$paquete" "$plantilla"
    compilar_fixture "$destino"
  fi
  if [ -f "$destino/build/app.apk" ]; then
    if [ -n "$BUILD_TOOLS" ]; then
      "$BUILD_TOOLS/apksigner" verify --verbose --min-sdk-version 21 "$destino/build/app.apk" \
        >"$TMP/studio-$plantilla-verify.log" 2>&1 ||
        falla "la apk de la plantilla $plantilla no verifica"
      "$BUILD_TOOLS/zipalign" -c -p 4 "$destino/build/app.apk" ||
        falla "zipalign rechaza la apk de la plantilla $plantilla"
      "$BUILD_TOOLS/aapt2" dump badging "$destino/build/app.apk" \
        >"$TMP/studio-$plantilla-badging.log" 2>&1 ||
        falla "aapt2 no entiende la apk de la plantilla $plantilla"
      grep -q "$paquete" "$TMP/studio-$plantilla-badging.log" ||
        falla "la apk de la plantilla $plantilla no declara $paquete"
      if [ "$plantilla" = traducido ]; then
        "$BUILD_TOOLS/aapt2" dump resources "$destino/build/app.apk" \
          >"$TMP/studio-traducido-recursos.log" 2>&1 ||
          falla "aapt2 no lee los recursos de la plantilla traducida"
        grep -q 'string/saludo' "$TMP/studio-traducido-recursos.log" ||
          falla "la plantilla traducida no declara string/saludo"
        grep -q '(es) "Hola!"' "$TMP/studio-traducido-recursos.log" ||
          falla "la plantilla traducida no trae el saludo en values-es"
      fi
    fi
    avisa "plantilla $plantilla: apk de $(wc -c <"$destino/build/app.apk" | tr -d ' ') bytes, firmada y alineada"
  fi
done

# 0c. la vista previa sobre el apk que acaba de generar este mismo gate: `apkc preview` lee un
# paquete real y devuelve el modelo de su primera pantalla. Es el comando que la pestaña ejecuta
# dentro de wasm, aquí en nativo, así que no depende de APKC_WASM ni de chromium y corre aunque
# esas secciones se omitan. Lo que se comprueba es el contrato del JSON, no una traza de consola:
# el emulador arranca sin pulsar nada («Pulsos: 0») y `--pulsar id/pulsar` ejecuta el onClick, que
# escribe la vista, el registro y la consola de la app.
vista_previa() {
  apk=$CONTADOR/build/app.apk
  if [ ! -f "$apk" ]; then
    falla "vista previa: no hay apk del Contador que leer"
    return
  fi
  if ! ejecutar "$APKC" preview "$apk" >"$TMP/studio-preview.json" 2>"$TMP/studio-preview.log"; then
    falla "apkc preview no lee el apk del Contador: $(tail -2 "$TMP/studio-preview.log" | tr '\n' ' ')"
    return
  fi
  if ! ejecutar "$APKC" preview --pulsar id/pulsar "$apk" \
      >"$TMP/studio-preview-clic.json" 2>"$TMP/studio-preview-clic.log"; then
    falla "apkc preview --pulsar no entrega el clic de id/pulsar: $(tail -2 "$TMP/studio-preview-clic.log" | tr '\n' ' ')"
    return
  fi
  if ! node -e '
    const fs = require("node:fs");
    const leer = (ruta) => {
      try { return JSON.parse(fs.readFileSync(ruta, "utf8")); }
      catch (e) { console.error("no es JSON (" + ruta + "): " + e.message); process.exit(1); }
    };
    const reposo = leer(process.argv[1]);
    const clic = leer(process.argv[2]);
    const problemas = [];
    const totalDe = (m) => ((m.raiz && m.raiz.hijos) || []).find((h) => h.id === "id/total");
    const botonDe = (m) => ((m.raiz && m.raiz.hijos) || []).find((h) => h.id === "id/pulsar");
    const tipos = ((reposo.raiz && reposo.raiz.hijos) || []).map((h) => h.tipo);
    if (!Number.isInteger(reposo.nodos) || reposo.nodos < 1) problemas.push("nodos=" + reposo.nodos);
    if (reposo.layout !== "res/layout/main.xml") problemas.push("layout=" + reposo.layout);
    if (!reposo.raiz || reposo.raiz.tipo !== "LinearLayout") problemas.push("raiz=" + (reposo.raiz && reposo.raiz.tipo));
    if (!tipos.includes("TextView") || !tipos.includes("Button")) problemas.push("hijos=" + tipos.join(","));
    const totalReposo = totalDe(reposo);
    const boton = botonDe(reposo);
    if (!totalReposo) problemas.push("sin id/total");
    else if (totalReposo.textoDinamico) problemas.push("sin clic ya hay textoDinamico=" + totalReposo.textoDinamico);
    if (!boton) problemas.push("sin id/pulsar");
    else if (boton.oyente !== true) problemas.push("el botón no se marca como oyente");
    const ejecucionReposo = reposo.ejecucion || {};
    if ((ejecucionReposo.interacciones || 0) !== 0) problemas.push("interacciones en reposo=" + ejecucionReposo.interacciones);
    if (!(ejecucionReposo.oyentes || []).some((o) => o.id === "id/pulsar")) {
      problemas.push("oyentes=" + JSON.stringify(ejecucionReposo.oyentes));
    }
    const totalClic = totalDe(clic);
    if (!totalClic || totalClic.textoDinamico !== "Pulsos: 1") {
      problemas.push("tras el clic textoDinamico=" + (totalClic && totalClic.textoDinamico));
    }
    const ejecucionClic = clic.ejecucion || {};
    if (ejecucionClic.interacciones !== 1) problemas.push("interacciones tras el clic=" + ejecucionClic.interacciones);
    // el contrato de la consola no depende de lo que imprima la plantilla: es una separación. Cada
    // captura de `print`/`println`/`Log.*` tiene que estar en `consola`, en el mismo orden y con la
    // misma secuencia, y `consola` no puede llevar nada que no sea salida de la app.
    const esSalida = (origen) => origen === "print" || origen === "println" || /^Log\./.test(origen);
    const capturas = ejecucionClic.capturas || [];
    const esperadas = capturas.filter((c) => esSalida(c.origen));
    const consola = ejecucionClic.consola || [];
    if (consola.length !== esperadas.length) {
      problemas.push("consola=" + consola.length + " líneas y la app capturó " + esperadas.length + " de salida");
    } else {
      for (let i = 0; i < consola.length; i++) {
        if (consola[i].origen !== esperadas[i].origen || consola[i].texto !== esperadas[i].texto ||
            consola[i].secuencia !== i + 1) {
          problemas.push("consola[" + i + "]=" + JSON.stringify(consola[i]) + " y la captura es " +
            JSON.stringify(esperadas[i]));
          break;
        }
      }
    }
    if (!capturas.some((c) => c.origen === "TextView.setText")) {
      problemas.push("el clic no dejó ninguna escritura de view: " + JSON.stringify(capturas.map((c) => c.origen)));
    }
    if (problemas.length) { console.error(problemas.join("; ")); process.exit(1); }
    console.log(reposo.nodos + " nodos, " + reposo.layout + ", razon " + reposo.raiz.tipo + "[" + tipos.join(",") + "], " +
      "en reposo sin textoDinamico y oyente id/pulsar; un clic deja " +
      JSON.stringify(totalClic.textoDinamico) + " y " + consola.length + " líneas de consola");
  ' "$TMP/studio-preview.json" "$TMP/studio-preview-clic.json" >"$TMP/studio-preview-resumen.log" 2>&1; then
    falla "el modelo de apkc preview no cumple el contrato: $(tail -2 "$TMP/studio-preview-resumen.log" | tr '\n' ' ')"
    return
  fi
  avisa "vista previa: $(cat "$TMP/studio-preview-resumen.log")"
}
vista_previa

# 0d. emulación de las diez plantillas con el mismo `apkc preview` que corre en la pestaña. Las
# comprobaciones de prueba.js son estructurales o de fixture; aquí se ejecuta el intérprete sobre
# el apk que acaba de compilar este gate. Cada plantilla aporta el guion que ejerce su rasgo propio.
destino_de() {
  case "$1" in
    hola) printf '%s' "$FIXTURE" ;;
    contador) printf '%s' "$CONTADOR" ;;
    *) printf '%s' "$TMP/studio-e2e-$1/com.hola.$1" ;;
  esac
}
guion_de() {
  case "$1" in
    hola) printf '%s' '--avanzar 1000' ;;
    contador) printf '%s' '--pulsar id/pulsar' ;;
    ciclo) printf '%s' '--recrear' ;;
    menu) printf '%s' '--menu --menu-item menu/0' ;;
    traducido) printf '%s' '' ;;
    lienzo) printf '%s' '' ;;
    notas) printf '%s' '--escribir id/editor/TextoDePrueba --pulsar id/guardar' ;;
    chatbt) printf '%s' '--escribir id/entrada/hola --pulsar id/enviar' ;;
    tareas) printf '%s' '--escribir id/nueva/Comprar --pulsar id/agregar' ;;
    cronometro) printf '%s' '--pulsar id/iniciar --avanzar 1000' ;;
  esac
}
for plantilla in hola contador ciclo menu traducido lienzo notas chatbt tareas cronometro; do
  apk="$(destino_de "$plantilla")/build/app.apk"
  if [ ! -f "$apk" ]; then
    falla "emulación de $plantilla: no hay apk en $apk"
    continue
  fi
  guion=$(guion_de "$plantilla")
  # El guion se expansiona a propósito: cada plantilla decide sus propias banderas.
  # shellcheck disable=SC2086
  if ! ejecutar "$APKC" preview $guion "$apk" \
      >"$TMP/studio-emular-$plantilla.json" 2>"$TMP/studio-emular-$plantilla.log"; then
    falla "emulación de $plantilla: $(tail -2 "$TMP/studio-emular-$plantilla.log" | tr '\n' ' ')"
    continue
  fi
  if ! node -e '
    const fs = require("node:fs");
    const m = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const problemas = [];
    const p = m.pantalla || {};
    if (!(p.ancho > 0 && p.alto > 0)) problemas.push("pantalla sin dimensiones");
    if (!(m.nodos > 0)) problemas.push("sin nodos");
    if (!((m.ejecucion || {}).pasos > 0)) problemas.push("sin pasos de ejecución");
    if (m.error) problemas.push("error: " + m.error);
    if (problemas.length) { console.error(problemas.join("; ")); process.exit(1); }
    console.log(m.nodos + " nodos, " + m.ejecucion.pasos + " pasos, " +
      (m.avisos || []).length + " avisos");
  ' "$TMP/studio-emular-$plantilla.json" >"$TMP/studio-emular-$plantilla-resumen.log" 2>&1; then
    falla "emulación de $plantilla: $(tail -2 "$TMP/studio-emular-$plantilla-resumen.log" | tr '\n' ' ')"
    continue
  fi
  avisa "emulación $plantilla: $(cat "$TMP/studio-emular-$plantilla-resumen.log")"
done

# 1. el test propio de la página
if ! node "$AQUI/prueba.js" >"$TMP/studio-prueba.log" 2>&1; then
  falla "prueba.js"; cat "$TMP/studio-prueba.log"
fi

# 2. cada variante: zip -> unzip -> apkc build -> oráculos
variancia() { # $1 nombre, $2 kotlin (0/1)
  nombre=$1; kotlin=$2
  carpeta=$TMP/studio-e2e-$nombre
  rm -rf "$carpeta"; mkdir -p "$carpeta"

  STUDIO_KOTLIN=$kotlin STUDIO_OUT=studio-$nombre.zip node "$AQUI/prueba.js" >/dev/null
  unzip -q "$TMP/studio-$nombre.zip" -d "$carpeta"
  proyecto=$(ls -d "$carpeta"/*/)
  # la variante tiene que ser la que se pide: con STUDIO_KOTLIN="0" por verdad en JS, el test
  # de "java" estaba compilando Kotlin y dando verde sin mirar el camino que decia mirar
  if [ "$kotlin" = 1 ]; then
    find "$proyecto/src" -name 'MainActivity.kt' | grep -q . || falla "$nombre: no hay MainActivity.kt"
  else
    find "$proyecto/src" -name 'MainActivity.java' | grep -q . || falla "$nombre: no hay MainActivity.java"
    find "$proyecto/src" -name '*.kt' | grep -q . && falla "$nombre: tenia .kt siendo la variante java"
  fi
  cd "$proyecto"

  if [ "$kotlin" = 1 ]; then
    # el espejo que fija el gate no trae la stdlib: se busca también en el SDK real del escritorio.
    # Sin ella la variante kotlin falla fail-closed, que es lo que queremos si no aparece por ningún sitio.
    stdlib=$(find "$SDK" ~/Develop "$HOME/opt/android-sdk" -name 'kotlin-stdlib-1*.jar' -o -name 'kotlin-stdlib-2*.jar' 2>/dev/null | head -1)
    if [ -z "$stdlib" ]; then falla "$nombre: sin kotlin-stdlib por ningún sitio, la variante no puede compilar"; return; fi
    cp "$stdlib" jar/
  fi

  if ! ejecutar "$APKC" build >"$TMP/studio-$nombre-build.log" 2>&1; then
    falla "$nombre no compila"; tail -12 "$TMP/studio-$nombre-build.log"; return
  fi
  [ -f build/app.apk ] || { falla "$nombre: no hay build/app.apk"; return; }

  # los oráculos no comparten código con apkc: si ellos aceptan el apk, existió
  if ! "$BUILD_TOOLS/apksigner" verify --verbose --min-sdk-version 21 build/app.apk >"$TMP/studio-$nombre-verify.log" 2>&1; then
    falla "$nombre: apksigner no verifica"; head -6 "$TMP/studio-$nombre-verify.log"
  fi
  grep -q 'v1 scheme (JAR signing): true' "$TMP/studio-$nombre-verify.log" || falla "$nombre: sin firma v1"
  grep -q 'v2 scheme (APK Signature Scheme v2): true' "$TMP/studio-$nombre-verify.log" || falla "$nombre: sin firma v2"
  grep -q 'v3 scheme (APK Signature Scheme v3): true' "$TMP/studio-$nombre-verify.log" || falla "$nombre: sin firma v3"
  if ! zipcheck build/app.apk >/dev/null 2>&1; then
    falla "$nombre: zipcheck rechaza el paquete"; zipcheck build/app.apk | head -5
  fi
  if unzip -l build/app.apk | grep -q 'LEEME'; then
    falla "$nombre: un LEEME de la página acabó dentro del apk"
  fi
  avisa "$nombre: apk de $(wc -c <build/app.apk | tr -d ' ') bytes, verificado por apksigner y zipcheck"

  # el .aab: el mismo build con --aab lo ensambla y firma apkc en Go, sin bundletool ni
  # jarsigner. bundletool validate y jarsigner son los oráculos de fuera.
  if [ "$kotlin" = 0 ]; then
    rm -f build/app.aab
    if ejecutar "$APKC" build --aab >"$TMP/studio-$nombre-aab.log" 2>&1; then
      if [ -f build/app.aab ]; then
        bundletool_jar=${BUNDLETOOL_JAR:-}
        if [ -z "$bundletool_jar" ]; then
          for raiz in "${ANDROID_HOME:-$HOME/Android}" "$HOME/Android" "$HOME/opt/android-sdk"; do
            bundletool_jar=$(ls "$raiz"/bundletool/bundletool-*.jar 2>/dev/null | sort -V | tail -1)
            [ -n "$bundletool_jar" ] && break
          done
        fi
        if [ -n "$bundletool_jar" ]; then
          if ! "$JAVA" -jar "$bundletool_jar" validate --bundle build/app.aab >"$TMP/studio-$nombre-aab-validate.log" 2>&1; then
            falla "$nombre: bundletool no valida el .aab"; head -8 "$TMP/studio-$nombre-aab-validate.log"
          fi
        else
          avisa "$nombre: sin bundletool para validar el .aab (solo jarsigner)"
        fi
        if ! "$JARSIGNER" -verify build/app.aab >"$TMP/studio-$nombre-aab-jar.log" 2>&1; then
          falla "$nombre: jarsigner no verifica el .aab"; tail -4 "$TMP/studio-$nombre-aab-jar.log"
        fi
        grep -q "jar verified" "$TMP/studio-$nombre-aab-jar.log" || falla "$nombre: el .aab no dice jar verified"
        if "$APKC" verify build/app.aab >"$TMP/studio-$nombre-aab-propio.log" 2>&1; then
          grep -q "v1 (JAR signing): ok" "$TMP/studio-$nombre-aab-propio.log" ||
            falla "$nombre: apkc verify no aprueba la v1 del .aab"
        else
          falla "$nombre: apkc verify rechaza el .aab"; tail -3 "$TMP/studio-$nombre-aab-propio.log"
        fi
        avisa "$nombre: .aab de $(wc -c <build/app.aab | tr -d ' ') bytes, ensamblado y firmado en Go, validado por bundletool y jarsigner"
      else
        falla "$nombre: no hay build/app.aab"
      fi
    else
      falla "$nombre no arma el .aab"; tail -10 "$TMP/studio-$nombre-aab.log"
    fi
  fi
  cd "$AQUI"
}

variancia java 0
variancia kotlin 1

# Los fixtures ya están sembrados y compilados: ahora sí aparece el apk aunque el PREFIX sea
# nuevo. Si el usuario fijó APK_FIXTURE, su valor manda y no se sobrescribe.
if [ -z "$APK_FIXTURE" ]; then
  APK_FIXTURE=$(find "$TMP/studio-e2e-java" -name app.apk -path "*/build/*" 2>/dev/null | head -1)
fi
# El bloque de idioma de la pestaña necesita la plantilla «traducido»: id/saludo y values-es. Se
# pasa aparte para que la fixture general siga siendo la del proyecto «hola» en todo lo demás.
APK_FIXTURE_I18N="$TMP/studio-e2e-traducido/com.hola.traducido/build/app.apk"
[ -f "$APK_FIXTURE_I18N" ] || APK_FIXTURE_I18N=""

# La aceptación del inventario usa dos APK first-party construidas desde fuente en este run.
# Comparten etiqueta visible y tienen paquetes distintos; la primera se instala antes de su
# onCreate y consulta PackageManager de forma asíncrona mediante Handler + ListView.
APK_FIXTURE_INSTALLED_SELF="$TMP/studio-e2e-inventory-self/com.ejemplo.notas"
APK_FIXTURE_DUPLICATE_LABEL="$TMP/studio-e2e-inventory-twin/com.hola.apkcstudio"
rm -rf "$APK_FIXTURE_INSTALLED_SELF" "$APK_FIXTURE_DUPLICATE_LABEL"
mkdir -p "$APK_FIXTURE_INSTALLED_SELF" "$APK_FIXTURE_DUPLICATE_LABEL"
cp -R "$AQUI/fixtures/installed-self/." "$APK_FIXTURE_INSTALLED_SELF/" ||
  falla "no se pudo preparar la fixture instalada con PackageManager"
cp -R "$AQUI/fixtures/installed-self/." "$APK_FIXTURE_DUPLICATE_LABEL/" ||
  falla "no se pudo preparar la fixture de etiqueta duplicada"
FIXTURE_DUP_ROOT="$APK_FIXTURE_DUPLICATE_LABEL" node -e '
  const fs = require("node:fs"); const path = require("node:path");
  const root = process.env.FIXTURE_DUP_ROOT;
  for (const file of ["AndroidManifest.xml", "src/com/ejemplo/notas/MainActivity.java",
      "src/com/ejemplo/notas/Cargador.java"]) {
    const full = path.join(root, file);
    fs.writeFileSync(full, fs.readFileSync(full, "utf8").replaceAll("com.ejemplo.notas", "com.hola.apkcstudio"));
  }
' || falla "no se pudo preparar el paquete distinto con la misma etiqueta"
compilar_fixture "$APK_FIXTURE_INSTALLED_SELF"
compilar_fixture "$APK_FIXTURE_DUPLICATE_LABEL"
mkdir -p "$TMP/inventory-lifecycle-fixtures"
cp "$APK_FIXTURE_INSTALLED_SELF/build/app.apk" "$TMP/inventory-lifecycle-fixtures/self.apk" ||
  falla "no se pudo preparar la fixture self para Firefox"
cp "$APK_FIXTURE_DUPLICATE_LABEL/build/app.apk" "$TMP/inventory-lifecycle-fixtures/twin.apk" ||
  falla "no se pudo preparar la fixture twin para Firefox"

preflight_pestana

# 3. el navegador real, si esta y si no se pidio omitirlo: el DOM, el click de descarga y el
#    localStorage bajo file:// son justo lo que node no puede ejercitar
if [ -z "${STUDIO_NO_BROWSER:-}" ] && [ -n "$CHROME" ]; then
  if ! node "$AQUI/prueba-navegador.js" >"$TMP/studio-navegador.log" 2>&1; then
    falla "la pagina en chromium"
    # Keep every failed assertion in the hosted job log. The compact tail below is useful for
    # context, but it can omit the actual browser failure when later diagnostics are verbose.
    grep -nE 'FALLO:|FALLA ' "$TMP/studio-navegador.log" || true
    tail -8 "$TMP/studio-navegador.log"
  else
    avisa "$(grep -m1 '^  ui' "$TMP/studio-navegador.log")"
  fi
else
  avisa "sin chromium (o STUDIO_NO_BROWSER puesto): la parte de DOM no se probo"
fi

# 3b. el flujo nuevo de la página: crear desde el formulario (nombre, package, icono) y quedar
#     editando el manifiesto. Necesita OPFS y el wasm, así que va por http como la pestaña.
if [ -n "${APKC_WASM:-}" ] && [ -f "$APKC_WASM" ] && [ -n "$CHROME" ]; then
  if ! APKC_WASM="$APKC_WASM" node "$AQUI/prueba-crear.js" >"$TMP/studio-crear.log" 2>&1; then
    falla "crear el proyecto desde el formulario"; tail -10 "$TMP/studio-crear.log"
  else
    avisa "$(grep -m1 '^crear' "$TMP/studio-crear.log")"
  fi
elif [ "$EXIGIR_PESTANA" = 1 ]; then
  falla "sin APKC_WASM o sin chromium: prueba-crear.js no pudo correr"
else
  avisa "sin APKC_WASM o sin chromium: prueba-crear.js no se corrió (EXIGIR_PESTANA=0)"
fi

# 4. la pestaña con apkc.wasm dentro de chromium: crea, edita en OPFS, sobrevive a recargar y
#    firma. Solo se prueba si hay binario wasm; sin él esta parte queda avisada, no dada por buena.
if [ -n "${APKC_WASM:-}" ] && [ -f "$APKC_WASM" ] && [ -n "$APK_FIXTURE" ] && [ -n "$CHROME" ]; then
  if ! APKC_WASM="$APKC_WASM" APK_EJEMPLO="$APK_FIXTURE" APK_FIXTURE_I18N="$APK_FIXTURE_I18N" \
       KS_EJEMPLO="${KS_EJEMPLO:-$HOME/.android/debug.keystore}" \
       KS_RELEASE="$KS_RELEASE" AAB_EJEMPLO="$AAB_EJEMPLO" \
       ANDROID_JAR="${ANDROID_JAR:-}" node "$AQUI/prueba-pestana.js" >"$TMP/studio-pestana.log" 2>&1; then
    falla "la pestaña con apkc.wasm"; mostrar_fallos_pestana "$TMP/studio-pestana.log"
  else
    firmada="$TMP/pestana-apk/pestanera.apk"
    if ! "$BUILD_TOOLS/apksigner" verify --verbose --min-sdk-version 21 "$firmada" >"$TMP/studio-pestana-verify.log" 2>&1; then
      falla "la apk firmada en la pestaña no verifica"
    fi
    grep -q 'v1 scheme (JAR signing): true' "$TMP/studio-pestana-verify.log" || falla "apk de pestaña sin v1"
    grep -q 'v2 scheme (APK Signature Scheme v2): true' "$TMP/studio-pestana-verify.log" || falla "apk de pestaña sin v2"
    if ! zipcheck "$firmada" >/dev/null 2>&1; then falla "zipcheck rechaza la apk de la pestaña"; fi
    # grep -c devuelve 1 cuando no hay coincidencias: con `set -e` mataba el guion antes del
    # resumen. El `|| true` solo evita ese aborto; la cuenta va a la comprobación de abajo.
    n=$(grep -c '^  ok' "$TMP/studio-pestana.log" || true)
    [ "$n" -gt 0 ] || falla "pestaña: 0 comprobaciones"
    if grep -q 'sin chromium\|sin APKC_WASM' "$TMP/studio-pestana.log"; then
      falla "pestaña: aviso de omisión en el log"
    fi
    avisa "pestaña: $n comprobaciones, apk firmada dentro de chromium de $(wc -c <"$firmada" | tr -d ' ') bytes y verificada"

    # 4a-bis. el apk firmado en la pestaña con el keystore de release: apksigner tiene que leer el
    # certificado que la página enseñó antes de firmar, no el de debug.
    release="$TMP/pestana-apk/pestanera-release.apk"
    if [ -f "$release" ]; then
      if ! "$BUILD_TOOLS/apksigner" verify --verbose --print-certs --min-sdk-version 21 "$release" >"$TMP/studio-pestana-release.log" 2>&1; then
        falla "el apk firmado con el keystore de release no verifica"; head -6 "$TMP/studio-pestana-release.log"
      fi
      grep -q 'CN=Release de prueba' "$TMP/studio-pestana-release.log" ||
        falla "el apk de release no lleva el certificado elegido en la pestaña"
      grep -q 'v3 scheme (APK Signature Scheme v3): true' "$TMP/studio-pestana-release.log" ||
        falla "el apk de release no lleva v3"
      if ! zipcheck "$release" >/dev/null 2>&1; then falla "zipcheck rechaza el apk de release"; fi
      avisa "pestaña release: apk de $(wc -c <"$release" | tr -d ' ') bytes firmado con CN=Release de prueba y verificado por apksigner (v1+v2+v3)"
      idsig="$release.idsig"
      if [ -f "$idsig" ]; then
        if ! "$BUILD_TOOLS/apksigner" verify --v4-signature-file "$idsig" "$release" >"$TMP/studio-pestana-v4.log" 2>&1; then
          falla "apksigner no verifica el .idsig de la pestaña"; tail -4 "$TMP/studio-pestana-v4.log"
        fi
        if "$APKC" verify "$release" >"$TMP/studio-pestana-v4-verify.log" 2>&1; then
          grep -q "v4 (APK Signature Scheme v4): ok" "$TMP/studio-pestana-v4-verify.log" ||
            falla "apkc verify no aprobó la v4 del .idsig"
        else
          falla "apkc verify rechaza el apk con .idsig"; tail -3 "$TMP/studio-pestana-v4-verify.log"
        fi
        avisa "pestaña v4: .idsig de $(wc -c <"$idsig" | tr -d ' ') bytes, apksigner y apkc verify lo aprueban"
      else
        falla "la pestaña no escribió el .idsig de la v4"
      fi
    else
      falla "la pestaña no dejó el apk firmado con el keystore de release"
    fi

    # 4a-ter. el .aab firmado en la pestaña: solo v1, sin bloque v2/v3. El oráculo es jarsigner
    # (que lee el JAR y avisa si el manifiesto no está primero) y el verificador propio.
    aab="$TMP/pestana-apk/pestanera.aab"
    if [ -f "$aab" ]; then
      if ! "$JARSIGNER" -verify "$aab" >"$TMP/studio-pestana-aab.log" 2>&1; then
        falla "jarsigner no verifica el .aab de la pestaña"; tail -4 "$TMP/studio-pestana-aab.log"
      fi
      grep -q "jar verified" "$TMP/studio-pestana-aab.log" ||
        falla "jarsigner no dijo «jar verified» sobre el .aab"
      if "$APKC" verify "$aab" >"$TMP/studio-pestana-aab-verify.log" 2>&1; then
        grep -q "v1 (JAR signing): ok" "$TMP/studio-pestana-aab-verify.log" ||
          falla "apkc verify no aprobó la v1 del .aab"
        grep -q "el paquete es un .aab" "$TMP/studio-pestana-aab-verify.log" ||
          falla "apkc verify no reconoció el .aab como bundle"
      else
        falla "apkc verify rechaza el .aab de la pestaña"; tail -3 "$TMP/studio-pestana-aab-verify.log"
      fi
      unzip -l "$aab" | grep -q "META-INF/MANIFEST.MF" || falla "el .aab no lleva MANIFEST.MF"
      if unzip -p "$aab" | grep -aq "APK Sig Block 42"; then
        falla "el .aab lleva un bloque de firmas de apk"
      fi
      [ ! -f "$aab.idsig" ] || falla "un .aab no lleva .idsig"
      avisa "pestaña .aab: $(wc -c <"$aab" | tr -d ' ') bytes, v1 JAR verificada por jarsigner y apkc verify, sin bloque v2/v3"
    else
      falla "la pestaña no dejó el .aab firmado"
    fi

    # 4a-quater. la rotación hecha desde la página: linaje, v1/v2 vieja, v3/v3.1 nueva y v4 de dos
    # firmantes. apksigner es el oráculo de los cuatro esquemas y del sidecar.
    rotada="$TMP/pestana-apk/pestanera-rotada.apk"
    if [ -f "$rotada" ]; then
      if "$BUILD_TOOLS/apksigner" verify --verbose "$rotada" >"$TMP/studio-pestana-rotada.log" 2>&1; then
        for esquema in "v1 scheme (JAR signing)" "v2 scheme (APK Signature Scheme v2)" \
                       "v3 scheme (APK Signature Scheme v3)" "v3.1 scheme (APK Signature Scheme v3.1)"; do
          grep -q "$esquema: true" "$TMP/studio-pestana-rotada.log" || falla "pestaña rotación: falta $esquema"
        done
      else
        falla "apksigner no verifica la rotación de la pestaña"; head -6 "$TMP/studio-pestana-rotada.log"
      fi
      if "$BUILD_TOOLS/apksigner" verify --v4-signature-file "$rotada.idsig" "$rotada" >"$TMP/studio-pestana-rotada-v4.log" 2>&1; then
        avisa "pestaña rotación: v1/v2 vieja + v3/v3.1 nueva, v4 de dos firmantes, apksigner y apkc verify"
      else
        falla "apksigner no verifica el .idsig de la rotación de la pestaña"; head -6 "$TMP/studio-pestana-rotada-v4.log"
      fi
    else
      falla "la pestaña no dejó el apk de la rotación"
    fi

    # 4b. el apk que la pestaña compiló entera (recursos, Java, dex y firma sin un solo proceso):
    #     los mismos oráculos que se piden a una apk de verdad, por herramientas de fuera
    compilado="$TMP/pestana-apk/pestanera-completa.apk"
    if [ -f "$compilado" ]; then
      if ! "$BUILD_TOOLS/apksigner" verify --verbose --min-sdk-version 21 "$compilado" >"$TMP/studio-pestana-completa.log" 2>&1; then
        falla "el apk compilado en la pestaña no verifica"
      fi
      grep -q 'v1 scheme (JAR signing): true' "$TMP/studio-pestana-completa.log" || falla "apk compilado en pestaña sin v1"
      grep -q 'v2 scheme (APK Signature Scheme v2): true' "$TMP/studio-pestana-completa.log" || falla "apk compilado en pestaña sin v2"
      "$BUILD_TOOLS/zipalign" -c -p 4 "$compilado" || falla "zipalign rechaza el apk compilado en la pestaña"
      if ! zipcheck "$compilado" >/dev/null 2>&1; then falla "zipcheck rechaza el apk compilado en la pestaña"; fi
      # y aapt2, que es quien lee la tabla de recursos, tiene que entenderlo
      "$BUILD_TOOLS/aapt2" dump badging "$compilado" >"$TMP/studio-pestana-badging.log" 2>&1 || falla "aapt2 no entiende el apk de la pestaña"
      grep -q "package: name='com.myapp'" "$TMP/studio-pestana-badging.log" || falla "el apk de la pestaña no trae el package que creo"
      for pieza in classes.dex resources.arsc AndroidManifest.xml res/layout/main.xml; do
        unzip -l "$compilado" | grep -q " $pieza\$" || falla "falta $pieza en el apk compilado en la pestaña"
      done
      # y lo que el manifiesto promete con qué arrancar tiene que estar en el dex que escribió el
      # navegador: es lo más cerca del `pm install` que se puede comprobar sin dispositivo
      lanzable=$(sed -n "s/^launchable-activity: name='\([^']*\)'.*\$/\1/p" "$TMP/studio-pestana-badging.log" | head -1)
      [ -n "$lanzable" ] || falla "aapt2 no declaró un componente lanzable en el apk de la pestaña"
      interno=$(printf '%s' "$lanzable" | tr '.' '/')
      unzip -p "$compilado" classes.dex | strings | grep -q "L$interno;" ||
        falla "el dex del navegador no trae la clase que el manifiesto declara lanzable ($interno)"
      avisa "pestaña compilando: apk de $(wc -c <"$compilado" | tr -d ' ') bytes, verificado por apksigner (v1+v2), zipalign, zipcheck y aapt2"
      avisa "el apk de la pestaña declara $lanzable y esa clase está dentro de su dex"
    else
      # Con EXIGIR_PESTANA=1 (el valor por defecto) omitir la compilación entera no puede decir
      # «todo en orden»: es la rama que el preflight de arriba quiere impedir.
      if [ "$EXIGIR_PESTANA" = 1 ]; then
        falla "sin ANDROID_JAR en el entorno: la pestaña no llego a compilar el proyecto entero"
      else
        avisa "sin ANDROID_JAR en el entorno: la pestaña no llego a compilar el proyecto entero"
      fi
    fi

    # 4c. el proyecto que la página GENERA (clase anónima, `@+id` y `style` incluidos), compilado por
    #     la pestaña, frente al mismo proyecto compilado aquí fuera con el mismo camino todo-en-Go
    estudio="$TMP/pestana-apk/pestanera-estudio.apk"
    if [ -f "$estudio" ] && [ -n "${ANDROID_JAR:-}" ]; then
      base=$TMP/studio-e46; rm -rf "$base"; mkdir -p "$base"
      AQUI="$AQUI" BASE="$base/proyecto" node -e '
        const fs = require("fs"), path = require("path");
        const a = require(path.join(process.env.AQUI, "app.js"));
        const estado = { name: "Hola apkc", package: "com.hola.apkcstudio", minsdk: "21", targetsdk: "33",
          hello: "Hello World!", button: true, kotlin: false, libs: false, assets: false, native: false,
          buttonLabel: "Press me", toast: "Clicked!" };
        const p = a.buildProject(estado);
        for (const r of Object.keys(p.files)) {
          const d = path.join(process.env.BASE, r);
          fs.mkdirSync(path.dirname(d), { recursive: true }); fs.writeFileSync(d, p.files[r]);
        }'
      proyecto=$base/proyecto
      cd "$proyecto"
      if ! ejecutar "$APKC" build --linker go --compiler go --android-jar "$ANDROID_JAR" \
           --sdk-version 34 --codename 14 --keystore "${KS_EJEMPLO:-$HOME/.android/debug.keystore}" \
           >"$TMP/studio-e46-build.log" 2>&1; then
        falla "el proyecto generado no compila en nativo"; tail -8 "$TMP/studio-e46-build.log"
      else
        # d8 tiene que leer el dex que salio del navegador: es lo mas cerca de ART que hay sin telefono
        dex=$TMP/studio-e46-dex; rm -rf "$dex"; mkdir -p "$dex"
        unzip -qo "$estudio" classes.dex -d "$dex"
        # dexdump es un oráculo de ART que corre en el host: valida y desarma el dex del
        # navegador sin teléfono. Va ANTES del d8, que reescribe classes.dex en la misma carpeta.
        # En el runner de GitHub no hay dispositivo con Shizuku, así que es lo más cerca de
        # app_process que puede correr en CI (§166).
        if [ -x "$BUILD_TOOLS/dexdump" ]; then
          if ! "$BUILD_TOOLS/dexdump" -d "$dex/classes.dex" \
               >"$TMP/studio-e46-dexdump.log" 2>&1; then
            falla "dexdump no desarma el classes.dex que escribio la pestaña"
            tail -5 "$TMP/studio-e46-dexdump.log"
          fi
        fi
        if ! timeout 200 "$BUILD_TOOLS/d8" --release --lib "$ANDROID_JAR" --min-api 21 \
             --output "$dex" "$dex/classes.dex" >"$TMP/studio-e46-d8.log" 2>&1; then
          falla "d8 no lee el classes.dex que escribio la pestaña"; tail -5 "$TMP/studio-e46-d8.log"
        fi
        for pieza in AndroidManifest.xml resources.arsc res/layout/main.xml classes.dex \
                     META-INF/MANIFEST.MF META-INF/ANDROID.SF; do
          a=$(unzip -p "$estudio" "$pieza" | sha256sum | cut -c1-16)
          b=$(unzip -p build/app.apk "$pieza" | sha256sum | cut -c1-16)
          [ "$a" = "$b" ] || falla "$pieza difiere entre la pestaña ($a) y nativo ($b)"
        done
        "$BUILD_TOOLS/zipalign" -c -p 4 "$estudio" || falla "zipalign rechaza el apk del proyecto generado"
        if ! "$BUILD_TOOLS/apksigner" verify --verbose --min-sdk-version 21 "$estudio" >"$TMP/studio-e46-verify.log" 2>&1; then
          falla "el apk del proyecto generado no verifica"
        fi
        grep -q 'v1 scheme (JAR signing): true' "$TMP/studio-e46-verify.log" || falla "apk generado sin v1"
        grep -q 'v2 scheme (APK Signature Scheme v2): true' "$TMP/studio-e46-verify.log" || falla "apk generado sin v2"
        if ! zipcheck "$estudio" >/dev/null 2>&1; then falla "zipcheck rechaza el apk del proyecto generado"; fi
        "$BUILD_TOOLS/aapt2" dump badging "$estudio" >"$TMP/studio-e46-badging.log" 2>&1 || falla "aapt2 no entiende el apk del proyecto generado"
        grep -q "package: name='com.hola.apkcstudio'" "$TMP/studio-e46-badging.log" || falla "el apk generado no trae el package de la pagina"
        # en este proyecto hay clase anonima: la interfaz del framework contra la que enlaza tiene
        # que estar en el dex del navegador, y el metodo que llama a su `show()` tambien
        for nombre in 'Lcom/hola/apkcstudio/MainActivity;' 'Lcom/hola/apkcstudio/MainActivity$1;' \
                      'Landroid/view/MenuItem$OnMenuItemClickListener;'; do
          unzip -p "$estudio" classes.dex | strings | grep -q "$nombre" ||
            falla "el dex del navegador no trae $nombre"
        done
        avisa "pestaña con el proyecto generado: apk de $(wc -c <"$estudio" | tr -d ' ') bytes, igual entrada por entrada al nativo, dex releido por d8"
      fi
      cd "$AQUI"
    elif [ "$EXIGIR_PESTANA" = 1 ]; then
      falla "sin pestanera-estudio.apk o sin ANDROID_JAR: el bloque 4c no pudo cotejar el proyecto generado"
    else
      avisa "sin pestanera-estudio.apk o sin ANDROID_JAR: bloque 4c omitido (EXIGIR_PESTANA=0)"
    fi

    # 4d. el fuente ESCRITO A MANO en la pestaña (campos con modificadores, cadena de llamadas,
    #     cuentas enteras, las branquias del párrafo 52 y la concatenación del 53): los mismos
    #     oráculos que a cualquier apk
    escrita="$TMP/pestana-apk/pestanera-escrita.apk"
    if [ -f "$escrita" ]; then
      if ! "$BUILD_TOOLS/apksigner" verify --verbose --min-sdk-version 21 "$escrita" >"$TMP/studio-pestana-escrita.log" 2>&1; then
        falla "el apk del fuente escrito a mano no verifica"
      fi
      grep -q 'v1 scheme (JAR signing): true' "$TMP/studio-pestana-escrita.log" || falla "apk escrito a mano sin v1"
      grep -q 'v2 scheme (APK Signature Scheme v2): true' "$TMP/studio-pestana-escrita.log" || falla "apk escrito a mano sin v2"
      "$BUILD_TOOLS/zipalign" -c -p 4 "$escrita" || falla "zipalign rechaza el apk del fuente escrito a mano"
      zipcheck "$escrita" >/dev/null 2>&1 || falla "zipcheck rechaza el apk del fuente escrito a mano"
      "$BUILD_TOOLS/aapt2" dump badging "$escrita" >"$TMP/studio-pestana-escrita-badging.log" 2>&1 ||
        falla "aapt2 no entiende el apk del fuente escrito a mano"
      lanzable=$(sed -n "s/^launchable-activity: name='\([^']*\)'.*\$/\1/p" "$TMP/studio-pestana-escrita-badging.log" | head -1)
      [ "com.myapp.MainActivity" = "$lanzable" ] ||
        falla "el apk del fuente escrito declara $lanzable y se esperaba com.myapp.MainActivity"
      for nombre in 'Lcom/myapp/MainActivity;' pulsos total setVisibility cuenta StringBuilder; do
        unzip -p "$escrita" classes.dex | strings | grep -q "$nombre" ||
          falla "el dex del fuente escrito no trae $nombre"
      done
      # y el oráculo del párrafo 52: el dex sale de la pestaña CON branquias, y d8 lo relee y lo
      # re-dexa. Un desplazamiento mal parcheado se ve aquí, porque d8 recorre el código antes de
      # convertirlo y un destino fuera del método es un error con nombre
      mkdir -p "$TMP/escrita-dex" "$TMP/escrita-redex"
      unzip -p "$escrita" classes.dex >"$TMP/escrita-dex/classes.dex" ||
        falla "el apk escrito a mano no trae classes.dex"
      "$BUILD_TOOLS/d8" --release --min-api 21 --lib "$ANDROID_JAR" --output "$TMP/escrita-redex" \
        "$TMP/escrita-dex/classes.dex" >"$TMP/studio-escrita-d8.log" 2>&1 ||
        falla "d8 no relee el dex con branquias que salió de la pestaña"
      avisa "fuente escrito a mano: apk de $(wc -c <"$escrita" | tr -d ' ') bytes con $lanzable en su dex, verificado por apksigner, zipalign, zipcheck, aapt2 y releido por d8"
    elif [ "$EXIGIR_PESTANA" = 1 ]; then
      falla "sin pestanera-escrita.apk: el bloque 4d no pudo verificar el fuente escrito a mano"
    else
      avisa "sin pestanera-escrita.apk: bloque 4d omitido (EXIGIR_PESTANA=0)"
    fi

    # 4e. la APP DEL CONTADOR escrita en la pestaña (parrafo 54): anonima sobre una interfaz del
    #     framework, campo del exterior, `if` y concatenacion en el mismo cuerpo
    contador="$TMP/pestana-apk/pestanera-contador.apk"
    if [ -f "$contador" ]; then
      if ! "$BUILD_TOOLS/apksigner" verify --verbose --min-sdk-version 21 "$contador" >"$TMP/studio-pestana-contador.log" 2>&1; then
        falla "el apk de la app del contador no verifica"
      fi
      grep -q 'v1 scheme (JAR signing): true' "$TMP/studio-pestana-contador.log" || falla "apk del contador sin v1"
      grep -q 'v2 scheme (APK Signature Scheme v2): true' "$TMP/studio-pestana-contador.log" || falla "apk del contador sin v2"
      "$BUILD_TOOLS/zipalign" -c -p 4 "$contador" || falla "zipalign rechaza el apk del contador"
      zipcheck "$contador" >/dev/null 2>&1 || falla "zipcheck rechaza el apk del contador"
      "$BUILD_TOOLS/aapt2" dump badging "$contador" >"$TMP/studio-pestana-contador-badging.log" 2>&1 ||
        falla "aapt2 no entiende el apk del contador"
      lanzable=$(sed -n "s/^launchable-activity: name='\([^']*\)'.*\$/\1/p" "$TMP/studio-pestana-contador-badging.log" | head -1)
      [ "com.myapp.MainActivity" = "$lanzable" ] ||
        falla "el apk del contador declara $lanzable y se esperaba com.myapp.MainActivity"
      # la anonima, la interfaz del framework contra la que enlaza, el metodo que llama, el campo del
      # exterior y la cadena que arma el concatenedor tienen que estar en el dex del navegador
      for nombre in 'Lcom/myapp/MainActivity$1;' 'Landroid/view/View$OnClickListener;' setContentDescription pulsos total lleva; do
        unzip -p "$contador" classes.dex | strings | grep -qe "$nombre" ||
          falla "el dex del contador no trae $nombre"
      done
      mkdir -p "$TMP/contador-dex" "$TMP/contador-redex"
      unzip -p "$contador" classes.dex >"$TMP/contador-dex/classes.dex" ||
        falla "el apk del contador no trae classes.dex"
      "$BUILD_TOOLS/d8" --release --min-api 21 --lib "$ANDROID_JAR" --output "$TMP/contador-redex" \
        "$TMP/contador-dex/classes.dex" >"$TMP/studio-contador-d8.log" 2>&1 ||
        falla "d8 no relee el dex del contador que salió de la pestaña"
      avisa "app del contador: apk de $(wc -c <"$contador" | tr -d ' ') bytes con su anonima y su concat en el dex, verificado por apksigner, zipalign, zipcheck, aapt2 y releido por d8"
    elif [ "$EXIGIR_PESTANA" = 1 ]; then
      falla "sin pestanera-contador.apk: el bloque 4e no pudo verificar la app del contador"
    else
      avisa "sin pestanera-contador.apk: bloque 4e omitido (EXIGIR_PESTANA=0)"
    fi
  fi
else
  avisa "sin APKC_WASM, sin fixture o sin chromium: la pestaña con wasm no se probo"
fi

# 5. el verificador propio, cotejado con apksigner: el mismo veredicto sobre el mismo fichero. Sin
#    esto, `apkc verify` podría estar aprobando lo que rompe un apk y nadie se enteraría.
cotejo() { # $1 etiqueta, $2 apk, $3 veredicto esperado (si|no)
  etiqueta=$1; apk=$2; esperado=$3
  if [ ! -f "$apk" ]; then avisa "$etiqueta: no hay fichero que cotejar ($apk)"; return; fi
  # los dos `|| rc=$?` son obligatorios: con `set -e` un verify que dice "no" (que es lo que se busca
  # en dos de los tres casos) habría matado el script antes de poder comparar
  rc_apk=0; "$BUILD_TOOLS/apksigner" verify --verbose --min-sdk-version 21 "$apk" >"$TMP/studio-cotejo-$etiqueta-oraculo.log" 2>&1 || rc_apk=$?
  rc_nuestro=0; "$APKC" verify "$apk" >"$TMP/studio-cotejo-$etiqueta.log" 2>&1 || rc_nuestro=$?
  oraculo=si; [ "$rc_apk" -ne 0 ] && oraculo=no
  nuestro=si; [ "$rc_nuestro" -ne 0 ] && nuestro=no
  [ "$oraculo" = "$esperado" ] || falla "$etiqueta: apksigner dice $oraculo y se esperaba $esperado"
  [ "$nuestro" = "$esperado" ] || falla "$etiqueta: apkc verify dice $nuestro donde apksigner dice $oraculo"
  avisa "$etiqueta: apksigner $oraculo, apkc verify $nuestro"
}

apk_base=$(find "$TMP/studio-e2e-java" -name app.apk -path "*/build/*" 2>/dev/null | head -1)
if [ -n "${ANDROID_JAR:-}" ] && [ -f "$TMP/pestana-apk/pestanera-estudio.apk" ]; then
  apk_base="$TMP/pestana-apk/pestanera-estudio.apk"
fi
if [ -n "$BUILD_TOOLS" ] && [ -n "$apk_base" ]; then
  cotejo bueno "$apk_base" si

  # apk con la v3 de google encima: los pares que no se conocen se ignoran (y se dicen), no se herejan
  con_v3=$TMP/studio-cotejo-con-v3.apk
  if timeout 200 "$BUILD_TOOLS/apksigner" sign --ks "${KS_EJEMPLO:-$HOME/.android/debug.keystore}" \
       --ks-pass pass:android --v3-signing-enabled true --out "$con_v3" "$apk_base" >"$TMP/studio-cotejo-sign.log" 2>&1; then
    cotejo con-v3 "$con_v3" si
    grep -q "v3 (APK Signature Scheme v3): ok" "$TMP/studio-cotejo-con-v3.log" ||
      falla "apkc verify no comprobó la v3 del cotejo de apksigner"
  else
    avisa "con-v3: apksigner no pudo firmar el cotejo ($(tail -2 "$TMP/studio-cotejo-sign.log" | tr '\n' ' '))"
  fi

  # un byte cambiado dentro de una entrada ALMACENADA: el zip sigue siendo zip y las firmas casan mal
  alterado=$TMP/studio-cotejo-alterado.apk
  python3 - "$apk_base" "$alterado" <<'PY'
import sys, struct
src, dst = sys.argv[1], sys.argv[2]
data = bytearray(open(src, "rb").read())
eocd = data.rfind(b"PK\x05\x06")
cd = struct.unpack_from("<I", data, eocd + 16)[0]
largo = struct.unpack_from("<Q", data, cd - 24)[0]
inicio = cd - largo - 8
par = struct.unpack_from("<Q", data, inicio + 8)[0]
valor = inicio + 8 + 8 + 4
data[valor + (par - 4) // 2] ^= 0x08     # dentro del valor del par de la v2
open(dst, "wb").write(bytes(data))
PY
  cotejo bloque-alterado "$alterado" no

  # rotación de clave de punta a punta: `apkc rotate` hace el linaje, `apkc sign --lineage` pone
  # v1/v2 con la vieja y v3/v3.1 con la nueva, y apksigner tiene que ver los cuatro esquemas y
  # el .idsig de dos firmantes. Sin apksigner en la firma: solo como oráculo.
  rot_old=$TMP/studio-rot-old.p12
  rm -f "$rot_old"
  "$KEYTOOL" -genkeypair -keystore "$rot_old" -storetype PKCS12 -storepass viejito \
    -keypass viejito -alias viejo -keyalg RSA -keysize 2048 -validity 3650 \
    -dname "CN=Rotacion vieja, O=apkc-web, C=ES" >/dev/null 2>&1 ||
    falla "no se pudo generar la clave vieja de la rotación"
  rot_lineage=$TMP/studio-lineage.bin
  if "$APKC" rotate --old-keystore "$rot_old" --old-storepass viejito --old-keyalias viejo \
       --new-keystore "$KS_RELEASE" --new-storepass saludo --new-keyalias lanzable \
       --out "$rot_lineage" >"$TMP/studio-rotate.log" 2>&1; then
    rot_apk=$TMP/studio-rotado.apk
    if "$APKC" sign --keystore "$KS_RELEASE" --storepass saludo --keyalias lanzable \
         --old-keystore "$rot_old" --old-storepass viejito --old-keyalias viejo \
         --lineage "$rot_lineage" --rotation-min-sdk 33 --out "$rot_apk" "$apk_base" \
         >"$TMP/studio-rot-sign.log" 2>&1; then
      if "$BUILD_TOOLS/apksigner" verify --verbose "$rot_apk" >"$TMP/studio-rot-verify.log" 2>&1; then
        for esquema in "v1 scheme (JAR signing)" "v2 scheme (APK Signature Scheme v2)" \
                       "v3 scheme (APK Signature Scheme v3)" "v3.1 scheme (APK Signature Scheme v3.1)"; do
          grep -q "$esquema: true" "$TMP/studio-rot-verify.log" || falla "rotación: falta $esquema"
        done
      else
        falla "apksigner no verifica la rotación"; head -6 "$TMP/studio-rot-verify.log"
      fi
      if "$BUILD_TOOLS/apksigner" verify --v4-signature-file "$rot_apk.idsig" "$rot_apk" >"$TMP/studio-rot-v4.log" 2>&1; then
        "$APKC" verify "$rot_apk" >"$TMP/studio-rot-propio.log" 2>&1 ||
          falla "apkc verify rechaza la rotación"
        grep -q "v4 (APK Signature Scheme v4): ok" "$TMP/studio-rot-propio.log" ||
          falla "apkc verify no aprueba la v4 de dos firmantes"
        avisa "rotación: linaje, v1/v2 vieja + v3/v3.1 nueva, v4 de dos firmantes; apksigner y apkc verify"
      else
        falla "apksigner no verifica el .idsig de la rotación"; head -6 "$TMP/studio-rot-v4.log"
      fi
    else
      falla "apkc sign no firma la rotación"; tail -4 "$TMP/studio-rot-sign.log"
    fi
  else
    falla "apkc rotate no crea el linaje"; tail -4 "$TMP/studio-rotate.log"
  fi

  # EC: P-256 y P-384, con su PKCS#7 ECDSA en v1, 0x0201/0x0202 en v2/v3 y el .idsig. El
  # apksigner de fuera es el oráculo; apkc verify tiene que leer los mismos esquemas.
  for curva in secp256r1 secp384r1; do
    ec=$TMP/studio-ec-$curva.p12
    rm -f "$ec"
    "$KEYTOOL" -genkeypair -keystore "$ec" -storetype PKCS12 -storepass ecpass -keypass ecpass \
      -alias "ec-$curva" -keyalg EC -groupname "$curva" -validity 3650 \
      -dname "CN=EC $curva, O=apkc-web, C=ES" >/dev/null 2>&1 ||
      falla "no se pudo generar la clave EC $curva"
    ecapk=$TMP/studio-ec-$curva.apk
    if "$APKC" sign --keystore "$ec" --storepass ecpass --keyalias "ec-$curva" \
         --out "$ecapk" "$apk_base" >"$TMP/studio-ec-$curva-sign.log" 2>&1; then
      if "$BUILD_TOOLS/apksigner" verify --verbose "$ecapk" >"$TMP/studio-ec-$curva-verify.log" 2>&1; then
        for esquema in "v1 scheme (JAR signing)" "v2 scheme (APK Signature Scheme v2)" \
                       "v3 scheme (APK Signature Scheme v3)"; do
          grep -q "$esquema: true" "$TMP/studio-ec-$curva-verify.log" ||
            falla "EC $curva: falta $esquema"
        done
      else
        falla "apksigner no verifica la firma EC $curva"; head -6 "$TMP/studio-ec-$curva-verify.log"
      fi
      if "$BUILD_TOOLS/apksigner" verify --v4-signature-file "$ecapk.idsig" "$ecapk" \
           >"$TMP/studio-ec-$curva-v4.log" 2>&1; then
        "$APKC" verify "$ecapk" >"$TMP/studio-ec-$curva-propio.log" 2>&1 ||
          falla "apkc verify rechaza la firma EC $curva"
        grep -q "v4 (APK Signature Scheme v4): ok" "$TMP/studio-ec-$curva-propio.log" ||
          falla "apkc verify no aprueba la v4 de EC $curva"
        avisa "EC $curva: v1/v2/v3 y .idsig aprobados por apksigner; apkc verify lee v1/v2/v4"
      else
        falla "apksigner no verifica el .idsig de EC $curva"; head -6 "$TMP/studio-ec-$curva-v4.log"
      fi
    else
      falla "apkc sign no firma con EC $curva"; tail -4 "$TMP/studio-ec-$curva-sign.log"
    fi
  done

  # v1 con SHA-1 para minSdk < 18: atributos SHA1-*, PKCS#7 con sha1 y las mismas
  # comprobaciones de fuera.
  sha1apk=$TMP/studio-sha1.apk
  if "$APKC" sign --v1-sha1 --keystore "${KS_EJEMPLO:-$HOME/.android/debug.keystore}" \
       --storepass android --out "$sha1apk" "$apk_base" >"$TMP/studio-sha1-sign.log" 2>&1; then
    if "$BUILD_TOOLS/apksigner" verify --verbose --min-sdk-version 17 "$sha1apk" >"$TMP/studio-sha1-verify.log" 2>&1; then
      for esquema in "v1 scheme (JAR signing)" "v2 scheme (APK Signature Scheme v2)" \
                     "v3 scheme (APK Signature Scheme v3)"; do
        grep -q "$esquema: true" "$TMP/studio-sha1-verify.log" ||
          falla "SHA-1: falta $esquema"
      done
    else
      falla "apksigner no verifica la v1 SHA-1"; head -6 "$TMP/studio-sha1-verify.log"
    fi
    unzip -p "$sha1apk" META-INF/MANIFEST.MF | grep -q "^SHA1-Digest:" ||
      falla "el manifiesto SHA-1 no lleva SHA1-Digest"
    unzip -p "$sha1apk" META-INF/ANDROID.SF | grep -q "^SHA1-Digest-Manifest:" ||
      falla "el .SF SHA-1 no lleva SHA1-Digest-Manifest"
    "$APKC" verify "$sha1apk" >"$TMP/studio-sha1-propio.log" 2>&1 ||
      falla "apkc verify rechaza la v1 SHA-1"
    grep -q "v1 (JAR signing): ok" "$TMP/studio-sha1-propio.log" ||
      falla "apkc verify no aprueba la v1 SHA-1"
    avisa "SHA-1: v1 SHA1-Digest, PKCS#7 sha1, v2/v3 y apkc verify; apksigner --min-sdk-version 17 lo verifica"
  else
    falla "apkc sign no firma con SHA-1"; tail -4 "$TMP/studio-sha1-sign.log"
  fi
fi

# 5. el icono de res/drawable (5.16): el PNG viaja literal, su entrada de la tabla es un archivo y
#    aapt2, que es quien lee la tabla, lo declara. Es el requisito de cierre «un icono en res/drawable».
prueba_icono() {
  carpeta=$TMP/studio-e2e-icono
  rm -rf "$carpeta"; mkdir -p "$carpeta/res/drawable" "$carpeta/res/mipmap" "$carpeta/res/values" "$carpeta/res/values-es" "$carpeta/res/layout" "$carpeta/src/com/icono"
  cat >"$carpeta/AndroidManifest.xml" <<'XML'
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.icono">
  <uses-sdk android:minSdkVersion="21" android:targetSdkVersion="33"/>
  <application android:label="@string/app_name" android:icon="@drawable/icono" android:roundIcon="@mipmap/ic_launcher">
    <activity android:name=".MainActivity" android:exported="true">
      <intent-filter>
        <action android:name="android.intent.action.MAIN"/>
        <category android:name="android.intent.category.LAUNCHER"/>
      </intent-filter>
    </activity>
  </application>
</manifest>
XML
  cat >"$carpeta/res/values/strings.xml" <<'XML'
<resources><string name="app_name">Icono</string></resources>
XML
  cat >"$carpeta/res/values-es/strings.xml" <<'XML'
<resources><string name="app_name">Icono ES</string></resources>
XML
  cat >"$carpeta/res/layout/main.xml" <<'XML'
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android" android:layout_width="match_parent" android:layout_height="match_parent"/>
XML
  cat >"$carpeta/src/com/icono/MainActivity.java" <<'JAVA'
package com.icono;
import android.app.Activity;
import android.os.Bundle;
public class MainActivity extends Activity {
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        setContentView(R.layout.main);
    }
}
JAVA
  printf 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' |
    base64 -d >"$carpeta/res/drawable/icono.png"
  cp "$carpeta/res/drawable/icono.png" "$carpeta/res/mipmap/ic_launcher.png"
  if ! ( cd "$carpeta" && "$APKC" build --linker go --compiler go --signer go \
      --android-jar "$ANDROID_JAR" --keystore "${KS_EJEMPLO:-$HOME/.android/debug.keystore}" ) \
      >"$TMP/studio-icono-build.log" 2>&1; then
    falla "el icono no compila"; tail -8 "$TMP/studio-icono-build.log"; return
  fi
  apk=$carpeta/build/app.apk
  "$BUILD_TOOLS/aapt2" dump resources "$apk" >"$TMP/studio-icono-dump.log" 2>&1 ||
    falla "aapt2 no lee la tabla del icono"
  grep -q 'drawable/icono' "$TMP/studio-icono-dump.log" || falla "la tabla no declara drawable/icono"
  grep -q 'res/drawable/icono.png type=PNG' "$TMP/studio-icono-dump.log" || falla "aapt2 no ve el PNG como archivo"
  grep -q 'mipmap/ic_launcher' "$TMP/studio-icono-dump.log" || falla "la tabla no declara mipmap/ic_launcher"
  grep -q 'res/mipmap/ic_launcher.png type=PNG' "$TMP/studio-icono-dump.log" || falla "aapt2 no ve el mipmap como archivo"
  grep -q '(es) "Icono ES"' "$TMP/studio-icono-dump.log" || falla "aapt2 no ve la cadena de values-es"
  unzip -p "$apk" res/drawable/icono.png | cmp - "$carpeta/res/drawable/icono.png" ||
    falla "el PNG del apk no es el del proyecto"
  "$BUILD_TOOLS/apksigner" verify --verbose --min-sdk-version 21 "$apk" >"$TMP/studio-icono-verify.log" 2>&1 ||
    falla "apksigner no verifica el apk con icono"
  grep -q 'v3 scheme (APK Signature Scheme v3): true' "$TMP/studio-icono-verify.log" ||
    falla "el apk con icono no lleva v3"
  "$BUILD_TOOLS/zipalign" -c -p 4 "$apk" >/dev/null 2>&1 || falla "zipalign rechaza el apk con icono"
  avisa "icono: apk de $(wc -c <"$apk" | tr -d ' ') bytes, aapt2 declara drawable/icono y el PNG viaja literal"
}
prueba_icono

if [ "$FALLOS" -gt 0 ]; then echo "e2e: $FALLOS problemas"; exit 1; fi
echo "e2e: todo en orden"
