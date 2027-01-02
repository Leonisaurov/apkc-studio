# Checkpoint: inspector de callbacks Studio

## Ref y alcance

- Rama de revisión aislada: `work/event-listener-inspector-ui-20270103`.
- Base Studio: `433a95eba724fbdab6113746412ba0ac6ad3557a`.
- Gitlink exacto de `apkc-emulador`: `d211e280360f691265580ca24f8303d0c915c3a2` (rama de API `work/event-listener-inspector-api-20270103`).
- El cambio de Studio muestra solo las filas `ejecucion.oyentes_evento` que el runtime publica. No infiere callbacks desde el árbol ni los invoca.

## Cambios

- El panel lista la instancia real de View, su id de recurso si existe, destino de selección o razón no seleccionable, clase/método/prototipo, origen y ubicación DEX publicada.
- `android:onClick` se puede editar desde propiedades XML incluso en una vista sin id. La identidad del objeto View corresponde al runtime; la selección por recurso y la navegación de fuente son acciones separadas.
- Los enlaces de fuente requieren un APK compilado en esta pestaña y un mapa inequívoco de clase/archivo. Antes de navegar se comprueban el SHA-256 del APK, el conjunto y hashes de todas las fuentes Java, la fuente abierta y los cambios sucios. No se resuelve por basename si hay más de una clase candidata.
- El nuevo módulo está en la lista blanca del servidor local y en su shell de service worker.
- Los scripts de browser Chromium relevantes conservan el sandbox normal; no usan `--no-sandbox` ni deshabilitan el helper.
- `prueba-pestana.js` ahora incluye una aceptación con fixture Java/D8 first-party, inspecta el callback real, navega a la línea Java, y cambia/quita `android:onClick` mediante los controles visibles del editor XML en ejecución y el botón de recursos vivos; comprueba rebind +2→+12 en la misma sesión y que al quitarlo el clic deja el estado en 12. La fixture equivalente se genera con APKC real; no es el APK histórico.

## Evidencia disponible

- `npm test` en esta rama: pasa. Incluye la suite pura existente, contratos de propiedades/eventos, mapa de fuente exacto, APK distinto, fuente editada, clase ambigua, prototipo no admitido y lista blanca/SW del grafo ESM.
- `node --check prueba-pestana.js`: pasa; el caso DEX real nuevo requiere el harness de pestaña con APKC WASM, SDK, JDK 17, keystore y Chromium.
- `git diff --check`: limpio.
- El runtime del gitlink tiene pruebas focales previas con APK DEX real: instancias A/B con el mismo id y C sin id; callback XML +1 → rebind de recursos +10 → eliminación; ubicaciones DEX 20/27/21/22. El hash del fixture histórico no forma parte de este commit.

## Pendiente de calificación

- Falta aceptar el UI en Chromium y Firefox con APK DEX real, editando XML por la ruta visible y comprobando navegación a fuente. No se declara esa calificación aquí.
- Este entorno no permite arrancar Chromium con sandbox: su helper `/usr/lib/chromium/chrome-sandbox` está en modo setuid pero pertenece a `nobody`, no a `root`; el navegador abortó con el requisito de propietario root. No se desactivó el sandbox.
- El APK de listener exacto de la prueba privada no está en este workspace. El entorno tampoco tiene `javac`; no se reconstruyó ni sustituyó ese APK.
- El navegador nuevo generará una fixture equivalente con el compilador APKC real al ejecutarse en un host con esas dependencias fijadas.
- Los enlaces de fuente permanecen cerrados para artefactos importados, mapas ambiguos, fuentes incompletas o editadas. No se persiste un mapa entre recargas.
