# Copias UUID: evidencia de OPFS y UI

Candidato de revisión: `clayton/uuid-project-copies-ui-20270101`, basado en `45d3838394280c8a9b9dacd6a85be963eb2507ee` y con el ajuste de oráculos `f514e13c503bf8cbbe3302a7e094d54f5881ce86`. No se publica ni se integra a `main`.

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

## Límites de esta calificación

El editor abre el panel de compilación y ejecuta su módulo de catálogo, pero el navegador no tiene instalado un JAR cuya huella coincida con el catálogo API 34 de este pin; la UI muestra `No hay un SDK instalado para API 34`. No se presentó un build de copia como exitoso ni se cambió el catálogo para aceptar otro binario. El workflow de compilación `prueba-build-copia.cjs` requiere el `android.jar` oficial de Google de 26,361,808 bytes y apksigner/aapt2; no se ejecutó en este entorno.

También se intentó la puerta WASM completa con artefactos locales antiguos `apkc.wasm` SHA-256 `e5455d281836f9af042c5761219da1c5b5c4a72637328775e91bbd28b5af89c3` y JAR API 34 SHA-256 `747c4824e9205e64347ba7fc137e7c9b9661adc220ec03b008eb802af85d4674`. Esa combinación reportó siete fallos: el verificador de SDK rechazó el reemplazo por revisión, no hubo APK para las pruebas de Toast/HotSwap, y un control del modelo sintético registró una escritura. No representa una puerta verde para este candidato y esos artefactos no son la build exacta del Web pin integrado.

No se ejecutó Firefox ni WebKit desde este workspace. No se cambió GitHub Pages, `main`, la rama de preview ni Surge.
