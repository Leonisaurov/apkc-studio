# Copias UUID: evidencia de OPFS y UI

Candidato de revisión: `clayton/uuid-project-copies-ui-20270101`, con base `9ea5ad3dd3664b25660760cd4a57a7341c8cf35f`, oráculos `f514e13c503bf8cbbe3302a7e094d54f5881ce86` y el protocolo del emulador de copias en `db7ca39aa6dfe0fa1b3b98023bd6cdcc6d957adc`. No se publica ni se integra a `main`.

## Intercalación y reserva pública

Se sirve una copia temporal del árbol actual con el runtime de Go/WASM local verificado y se ejecuta el módulo en el mismo realm JavaScript de Chromium. El test altera `getFileHandle({create:true})` para confirmar una escritura same-origin de bytes centinela en el hueco entre la comprobación de ausencia y la apertura del stream. Comprueba bytes intactos, rechazo `EDITABLE_CONFLICTO` y ausencia de estado `listo`.

```bash
rm -rf /tmp/apkc-uuid-site
mkdir -p /tmp/apkc-uuid-site
cp -a . /tmp/apkc-uuid-site/
cp /workspace/apkc-release-bundle-work/final/public/wasm_exec.js \
  /workspace/apkc-release-bundle-work/final/public/apkc.wasm /tmp/apkc-uuid-site/
CHROME=/usr/bin/chromium node prueba-proyecto-editable-opfs.cjs /tmp/apkc-uuid-site
```

Resultado real:

```text
PASS: una misma copia solo crea un proyecto editable; la edición no cambia la instantánea ni /proyecto
PASS: fallo real de confirmación sigue pendiente, se retoma tras recargar; aislamiento de raíces, llaves y APK
PASS: una preparación pendiente con cambios externos no se monta ni se sobrescribe
PASS: una escritura OPFS abortada se recupera solo con autorización explícita y en un destino nuevo
PASS: un archivo no cooperativo creado entre stat y create se conserva sin sobrescritura
PASS: duplicación pública conserva el destino concurrente; la reserva fallida no se lista ni altera el original
```

El último caso llama `duplicarProyectoEditable` desde el navegador; inyecta datos en el directorio entre reserva y materialización, recarga y confirma que los datos siguen intactos, la reserva pendiente sigue oculta y el proyecto de origen no cambió. OPFS no tiene create-if-absent/CAS atómico frente a escritores que no cooperan con Web Locks. Por eso el código ya no borra recursivamente destinos ambiguos.

## Flujo visible en dos pestañas

Servidor de desarrollo y paquete wasm usados:

```bash
APKC_WASM=/workspace/apkc-release-bundle-work/final/public/apkc.wasm \
GOROOT=/tmp/apkc-go-1.24.0 node servidor.js 8871
CHROME=/usr/bin/chromium STUDIO_URL=http://127.0.0.1:8871/ \
  node prueba-copias-uuid-ui.cjs
```

Salida:

```text
apkc-studio en http://127.0.0.1:8871/ (wasm: /workspace/apkc-release-bundle-work/final/public/apkc.wasm)
sin android.jar local: usa el selector de fichero o tools/entorno.sh jar
PASS: explicit snapshot, saved-copy list, separate editor, reload and isolated OPFS write
PASS: two-tab stale draft conflict, durable-write failure preserves bytes, explicit retry succeeds
```

La prueba crea la copia por la UI normal, abre el editor independiente, exporta un ZIP de fuentes, recarga, crea un conflicto real en un recurso y demuestra que el borrador obsoleto queda bloqueado. También inyecta un fallo `QuotaExceededError` real en `createWritable`, compara bytes antes/después y guarda con éxito al quitar la falla.

## Suite de Studio

```bash
node prueba.js
```

Resultado: `prueba: todo en orden`; la comprobación informó `grafo ESM servible: 58 módulos` y `grafo ESM precacheado: 58/58 módulos`. Las omisiones declaradas del suite corresponden a fuentes/artefactos de APKC no presentes en este workspace.

La puerta de Chromium DOM-only del workflow también terminó en verde con Go 1.24.0 y directorio temporal explícitos:

```bash
GOROOT=/tmp/apkc-go-1.24.0 CHROME_BIN=/usr/bin/chromium \
STUDIO_TEST_TMP=/tmp/apkc-studio-navegador node prueba-navegador.js
```

Resultado: `navegador: todo en orden`. Esa puerta no construyó ni ejecutó un APK.

## Calificación con WASM, SDK y emulador de copias

El candidato se probó sin sustituir el catálogo SDK. Se usó el `android.jar` oficial
extraído de Google `platform-34-ext7_r03.zip`; su tamaño de 26,361,808 bytes y SHA-256
`6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad` coinciden con el
registro `google-34` del candidato. El WASM se construyó con Go 1.24.0 desde Web
`10250bad7e3553b191314b86fed62e380081d0be`, más el recurso local requerido por su
`go:embed`, `apkc/assets/android-default-app-icon-api34.png` (SHA-256
`a399738300083452e72249db2cc716702618196711037199b6b3b7f9d1de3fa9`, sin seguimiento
Git en ese árbol). Por eso el SHA de WASM identifica esta combinación explícita de
entradas, no una reconstrucción posible solo desde el commit Web. WASM SHA-256
`eabde62a4fed76c6ba5aff781542a2949be86129fd816808abd6032d95ecb904`, 28,149,383 bytes.
`wasm_exec.js` proviene del mismo GOROOT; SHA-256
`0c949f4996f9a89698e4b5c586de32249c3b69b7baadb64d220073cc04acba14`.

La prueba del flujo de copias ejecutó dos proyectos reales en workers separados y OPFS,
con compilación WASM, firma de depuración, `aapt2 dump badging` y verificador APKC nativo.
También probó compilación fallida, JAR alterado, preservación de APK/clave, Service Worker
en la subruta, descarga/reload offline, procedencia, conflicto entre pestañas y apertura de
las dos APK en el emulador compartido. Comando ejecutado:

```bash
GOOGLE_JAR_34=/tmp/apkc-uuid-qualification/google-android-34.jar \
CHROME=/usr/bin/chromium \
AAPT2=/tmp/apkc-reconcile-sdk/build-tools/34.0.0/aapt2 \
APKC_VERIFICADOR_LOCAL=/tmp/apkc-uuid-qualification/apkc-native \
node prueba-build-copia.cjs /tmp/apkc-uuid-qualification/site
```

Salida final: todos los controles `PASS`, incluido
`el editor abre ambas APK de copia en el componente compartido; 0 → 1 por clic real,
cancelación durante apertura y limpieza`. El comando terminó con código 0.

La puerta Chromium completa `prueba-pestana.js` se ejecutó con ese WASM, el JAR Google
verificado, una llave de depuración desechable y la fixture Compose fijada:

```bash
HOME=/tmp/apkc-uuid-qualification/home2 PREFIX=/tmp/apkc-uuid-qualification \
GOROOT=/tmp/apkc-go-1.24.0 APKC_WASM=/tmp/apkc-uuid-qualification/apkc.wasm \
APK_EJEMPLO=/tmp/apkc-uuid-qualification/project-main/build/app.apk \
APK_FIXTURE_I18N=/tmp/apkc-uuid-qualification/project-i18n/build/app.apk \
APKC_COMPOSE_REPRO_APK=/workspace/apkc-release-bundle-work/fixtures/compose-navigation-repro-bb31c50b.apk \
KS_EJEMPLO=/tmp/apkc-uuid-qualification/debug.jks \
ANDROID_JAR=/tmp/apkc-uuid-qualification/google-android-34.jar \
CHROME_BIN=/usr/bin/chromium STUDIO_SERVIDOR_PORT=8878 STUDIO_PORT=9445 \
node prueba-pestana.js
```

Resultado:
`278 comprobaciones bien, 0 mal`, código 0. Entre los controles que pasaron están la carga
del WASM por el Service Worker desde el mismo origen con manifiesto SHA válido, build,
firma y verificación, navegación real Compose `Pulsos: 0 → 1 → Detalle 7 → Volver` en la
misma sesión, idiomas es/es-MX y conservación del APK/resolver tras recarga desde OPFS.
El oráculo de Compose usó SHA-256
`bb31c50b762aea3587a719abfd6aed28f4a7cb86951ce20712e04d9e51a00bb2`.

`node --check hospedador.js && node prueba.js` terminó con `prueba: todo en orden`; la
prueba rápida señaló 13 omisiones declaradas por fixtures/repos externos ausentes. Esto no
se presenta como una calificación de esos casos omitidos.

## Límites restantes

No se pudo completar la misma calificación en Firefox ni WebKit en este workspace. El
runner de copias en Firefox 153 terminó con `Target page, context or browser has been
closed`; el log muestra procesos de contenido terminados con señal 11 después de
`Sandbox: writing /proc/self/uid_map: EROFS`. WebKit no arrancó porque faltan
`libgtk-4.so.1`, `libgraphene-1.0.so.0`,
`libharfbuzz-icu.so.0`, `libmanette-0.2.so.0`, `libhyphen.so.0` y `libGLESv2.so.2`.
Por tanto, solo Chromium está calificado aquí. Tampoco se corrió el gate hosted con estos
cambios locales. No se cambió GitHub Pages, `main`, la rama de preview ni Surge.
