# Ajuste de compileSdk por UUID (contrato para el panel de Studio)

No sustituye al Gestor SDK, no altera el catálogo, no instala JAR, no descarga
archivos ni modifica el manifiesto. Se usa el registro real de proyectos
editables OPFS/IndexedDB, no el proveedor experimental fixture.

- `leerAjustesCompileSdkProyecto(id, {signal})` devuelve el ajuste inmutable
  del UUID activo: nivel de compilación, revisión monotónica `revisionSdk`,
  época de papelera, SHA-256 del manifiesto guardado y niveles mínimo/objetivo
  declarados en él. Si no hay uses-sdk, min predeterminado 1 y target min.
  Expone además compileSdkVersion explícita si existe.
- `cambiarCompileSdkProyecto(id, {esperado,descriptorId,signal})` exige
  ese recibo exacto, que el SDK del catálogo seleccionado esté instalado
  en ruta canónica y corresponda por tamaño y SHA-256. Si otra pestaña
  cambió el SDK (incluso A→B→A), movió/restauró proyecto o escribió el
  manifiesto desde la consulta, se rechaza; hay que volver a consultar y
  confirmar. Se verifica que compileSdk cubra min/target; si el manifiesto
  declara compileSdkVersion distinta, el usuario debe editarla por separado.
- Se persiste en la misma fila de identidad, con transacción IDB estricta y
  candado exclusivo de dicho UUID, sin sobreescribir ningún archivo fuente.
  Se sincroniza la metadata min/target con el manifiesto leído; no se cambian
  runtimeSdk/v4/incremental ni nombre/paquete/root. La revisión antigua (sin
  campo) equivale a 0. Un cambio confirmado incrementa; no-op no incrementa.
  La notificación de lista de proyectos es posterior a la confirmación.
  Una cancelación que gana antes del commit aborta; si gana el commit,
  se devuelve su recibo confirmado.
- `descriptorId` identifica la prueba de SDK instalado para ese cambio, no
  una preferencia de proveedor persistente. El build sigue capturando un
  descriptor explícito de la API correspondiente y comprobando bytes exactos
  en cada compilación. Cambiar nivel no cambia ni publica un APK existente.
  Un APK anterior es histórico, no un build válido del nuevo SDK.
- El panel debe conservar su contrato guardado/borradores y señales; este
  módulo sólo ve manifiesto guardado. No se debe aceptar la confirmación de
  un panel obsoleto al fallar CAS. No activa el panel ni cambia la UI.

Prueba pura:

```sh
node --test prueba-compile-sdk-proyecto.mjs prueba-lector-sdk-proyecto.mjs
```

Prueba Chromium real sin empaquetado, sin red externa y sin Go: usar JAR
APKC 33 (SHA-256 4ec4068e5018acc9dd56530c34054422f2da68f70bdd9f594028f0946a83c5f0)
y Google34 oficial previamente instalado (SHA-256
6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad).
Los archivos no se distribuyen con la prueba.

```sh
CHROME=/path/chromium APKC_JAR_33=/path/android-stub-33.jar GOOGLE_JAR_34=/path/android.jar node prueba-compile-sdk-proyecto.cjs
TOUCH=1 CHROME=/path/chromium APKC_JAR_33=/path/android-stub-33.jar GOOGLE_JAR_34=/path/android.jar node prueba-compile-sdk-proyecto.cjs
```

El test ejecuta casos de almacenamiento real y una compilación encolada con
el descriptor antiguo que debe rechazarse antes de iniciar el compilador.
No sustituye la validación de un build exitoso con el compilador empaquetado,
permisos de dispositivo, ni mide la paridad de declaraciones de cada SDK.

## Recibos del build y Run (integración)
El contexto del UUID expone `revisionSdk` (0 para filas antiguas).
`compilarCopiaDebug(..., {revisionSdkEsperada})` acepta opcionalmente la
revisión del SDK capturada por el diálogo; rechaza si cambió, y siempre
revalida la revisión al tomar el candado y al publicar. La nueva publicación
del build lleva la revisión SDK exacta. Run exige API y revisión iguales a
la identidad actual, además de bytes y fuentes recientes, por lo que también
rechaza un recibo tras cambio A→B→A. Una publicación anterior sin revisión
permanece consultable y descargable como histórico; no se ofrece como Run
reciente. El test adicional de recibos usa un blob sintético y un callback
centinela; no afirma haber ejecutado el APK ni sustituye una build WASM real.


### Opciones del diálogo (lectura, no instalación)
`listarOpcionesCompileSdkProyecto(id,{signal})` devuelve `{ajuste,opciones}`
con el mismo recibo CAS y lista congelada. Cada descriptor existente tiene
`descriptorId, api, proveedor, revision, cobertura, estado, motivo,
seleccionable`. Estados: `verificado` (único seleccionable),
`faltante`, `incompatible` (manifiesto, no se consulta el JAR),
`invalido` (tamaño/huella/ruta), `error` (lectura no disponible).
No se presupone una API de APKC si el catálogo no ofrece ese descriptor.
No prepara aliases, no descarga ni modifica fuentes. La confirmación
siempre vuelve a validar bytes y token; esta lista no autoriza build por sí
sola. Test con las mismas variables de entorno del ejemplo anterior:
`node prueba-opciones-compile-sdk.cjs`.
