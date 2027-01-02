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
- Los rectángulos del modelo ahora llevan una ruta estructural por instancia. Una vista sin id solo se puede editar si todo el árbol XML y el del guest coinciden por tipo, id y orden de hijos; una ruta inválida o forma distinta se rechaza. El harness DEX real añade una segunda vista sin id y verifica clic, rebind y retirada del callback en la misma sesión.
- `prueba-event-listener-fixtures/` contiene fuentes first-party extraídas del archivo sintético autorizado (hash del ZIP `00f63c90d2326c256edad663edffb73bbdc578cf39ecd945c49188324a28ce6e`), sin APK ni clave. Sus hashes de APK solo enlazan evidencia DEX previa; no son resultados de navegador.

## Evidencia disponible

- `npm test` en esta rama: pasa. Incluye la suite pura existente, contratos de propiedades/eventos, mapa de fuente exacto, APK distinto, fuente editada, clase ambigua, prototipo no admitido y lista blanca/SW del grafo ESM.
- `node --check prueba-pestana.js`: pasa; el caso DEX real nuevo requiere el harness de pestaña con APKC WASM, SDK, JDK 17, keystore y Chromium.
- `npm test`, las comprobaciones de sintaxis de los tres módulos modificados y `git diff --check`: pasan con la guarda de ruta no-id y rechazo de forma distinta.
- `git diff --check`: limpio.
- El runtime del gitlink tiene pruebas focales previas con APK DEX real: instancias A/B con el mismo id y C sin id; callback XML +1 → rebind de recursos +10 → eliminación; ubicaciones DEX 20/27/21/22. El hash del fixture histórico no forma parte de este commit.

## Actualización del gate de navegador

- La revisión actual de Studio es `5b0f622131023270d7263d22d032bb828dd7a140`. El workflow enfocado `.github/workflows/listener-inspector-review.yml` compila la fixture Java first-party con APKC WASM, Go 1.24.0 fijado, `javac` 17 y `android.jar` oficial API 34 cuyo ZIP y JAR se verifican por SHA-256. Chromium y Firefox usan Playwright en hosted Linux con sandbox normal y el service worker normal del sitio.
- `53278231450` alcanzó en ambos navegadores el SW controlado, compiló y abrió una APK nueva de 10,788 bytes y publicó nueve callbacks desde DEX. Las filas observadas incluían el programático `MainActivity$2.onClick` en línea 20, XML `MainActivity.xmlClick` en línea 27 y `TextWatcher MainActivity$4.onTextChanged` en línea 22. Se detuvo en la navegación a una pestaña de inspector oculta; no cuenta como gate verde.
- Las ejecuciones siguientes corrigieron la entrada visible al inspector. `53279338006` alcanzó las mismas pruebas de APK/DEX y abrió la vista de callbacks, pero Firefox falló al encontrar la tarjeta mediante la etiqueta Java que el UI no muestra literalmente. El selector quedó ajustado para el descriptor DEX mostrado por Studio.
- El gate actual de `5b0f622` es `53279587684` y estaba en cola al guardar este checkpoint. No se atribuye cobertura de navegador a los archivos privados exactos; la fuente recrea una fixture first-party equivalente y compilada por la ruta real.
- Las últimas verificaciones locales de este branch fueron `node --check prueba-event-listener-browser.cjs`, `npm test` y `git diff --check`; todas pasan. El workflow navegador completo sigue rojo hasta que navegue a fuente y termine los escenarios reales en ambos navegadores.

## Pendiente

- Completar el gate Chromium/Firefox: navegación al método exacto, ruta/linea/caret y expansión de ancestros; pulsación real del listener efectivo; watcher de texto; edición visible de `android:onClick` en vista sin id, rebind en sesión viva y retirada; vistas duplicadas con el mismo id y vista dinámica sin id; rechazo de fuente cambiada.
- Mantener el test de compilación acoplado al artefacto recién producido, no a un modelo previo ni a bytes inferidos. Registrar hashes/pines y salida de las dos tareas, y dejar explícito cualquier escenario que no corra.
- El harness debe permanecer primero-party y sin APK/keystore privados. Los enlaces de fuente siguen rechazando APK importado, mapas ambiguos, fuentes incompletas o editadas; no se persiste el mapa entre recargas.
