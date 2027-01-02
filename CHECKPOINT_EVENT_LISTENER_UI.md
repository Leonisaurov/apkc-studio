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

- La cabeza de revisión es `0625746fe5a12fcb43ad24970b89cc177895ccc1` en `work/event-listener-inspector-ui-20270103`; el gitlink sigue en Emulator `d211e280360f691265580ca24f8303d0c915c3a2`. El workflow `.github/workflows/listener-inspector-review.yml` usa APKC Web `9656216604e617766a9079a48e917d8b30e4c8c0`, Go `1.24.0`, Java 17 y Android API 34 con ZIP/JAR verificados por SHA-256. Corre Chromium y Firefox con service worker normal y sandbox normal.
- Runs `53281272030`, `53281665324`, `53282025275`, `53282253026`, `53282594571` y `53282834329` compilaron la fixture Java first-party, produjeron una APK nueva de ≈10.7 KiB y publicaron nueve callbacks DEX. En Firefox y Chromium se verificó navegación exacta de los callbacks programático `MainActivity$2.onClick` línea 20, `MainActivity$4.onTextChanged` línea 22 y XML `MainActivity.xmlClick` línea 27, con ruta, selección de fuente y carpetas ancestro expandidas.
- `53282834329` falló después de la navegación y al intentar el clic físico. Los logs de ambos navegadores muestran el modelo nativo de 7 nodos antes de escalar el canvas: raíz `LinearLayout` 360×640; los hijos `target`, `remove` y `xmlonly` comparten la misma coordenada Y y caja (Chromium: Y≈329.41, alto 40; Firefox: Y≈352.94, alto 40). El `TextView status` ocupa desde Y=0 hasta esa caja; el `EditText` y el botón sin id aparecen después. El hit-test real selecciona `xmlonly` al tocar el centro calculado de `target`, así que el estado `SECOND` no cambia. La caja en colisión ya está en el JSON del modelo antes de la escala del canvas; no se aisló a una transformación CSS.
- `03e13316252933f4755bc1fb2f8d62592ac7c672` alinea los centros de las pruebas con los desplazamientos publicados del canvas, pero la evidencia muestra desplazamiento cero y que la corrección no resuelve la colisión. `0625746` guarda el árbol y rectángulos nativos completos para diagnosticarla. Los intentos de servidor local no son calificación: este entorno tiene un `/usr/bin/go` que no admite `go env` y el servidor indicó que no encontraba `wasm_exec.js`; el workflow hospedado sí pasó el paso de Go/API/compilación.
- Los controles locales `node --check prueba-event-listener-browser.cjs`, `npm test` y `git diff --check` pasan. Los gates alojados de source navigation y compilación son evidencia parcial; ambos browsers siguen rojos en la geometría, antes de correr los escenarios siguientes de clic, rebind, watcher, eliminación y cambio de fuente.

## Pendiente

- Reproducir el modelo de 7 nodos contra el fixture anterior de 6 nodos en el mismo pin de APKC/Emulator y rastrear por qué un `LinearLayout` vertical coloca `target`, `remove` y `xmlonly` en el mismo Y al añadir el hijo sin id. Comparar rectángulos nativos antes/después de la inserción y tras navegar a fuente; corregir una causa genérica y agregar una regresión nativa de no solapamiento.
- Solo después de que el APK real publique rectángulos distintos y no solapados, repetir el clic por coordenada de usuario y continuar Chromium/Firefox: watcher, editar y retirar `android:onClick` sin id en sesión viva, listener programático/null, IDs duplicados, vista dinámica sin id y rechazo de fuente cambiada.
- Mantener la prueba acoplada a la APK recién compilada y registrar salida, pines y hashes. No declarar el gate completo por navegación de fuente o por pruebas nativas previas.
- El harness debe permanecer primero-party y sin APK/keystore privados. Los enlaces de fuente siguen rechazando APK importado, mapas ambiguos, fuentes incompletas o editadas; no se persiste el mapa entre recargas.

## Actualización 2027-01-02: reflow de texto y despacho pendiente

- Cabeza preservada: `07776cf`; commits relevantes desde el checkpoint anterior: `4f7328b` captura por separado el árbol de `modeloActual()` (JSON parseado de `apkc preview`) y el árbol del canvas ya transformado; `b547709` corrige el desplazamiento de hermanos al crecer un texto `wrap_content`; `07776cf` añade sondeo del worker tras el toque. Rama dedicada: `work/event-listener-inspector-ui-20270103`; gitlink sin cambios `d211e280360f691265580ca24f8303d0c915c3a2`.
- Run `53284843843` y su comprobación siguiente `53285694119` confirmaron la causa de geometría. En el árbol parseado, `status` ocupa `y=0,h=24`; los botones están en `y=24,72,120`, todos `h=48`. Tras el crecimiento medido del status, el código anterior alineaba cada hermano con el final del status, colapsándolos. La corrección desplaza cada banda inferior por el mismo aumento de altura medido, conservando sus huecos originales. La nueva aserción de navegador comprueba tres rectángulos sin solape y pasa en ambos navegadores.
- Tras la corrección, Chromium y Firefox muestran filas separadas (`target` y≈70.85/75.85, `remove` +10.2, `xmlonly` +20.4 canvas dp) y el toque físico al centro resuelve `id/target`. La navegación a los tres métodos y la carga real de DEX siguen pasando.
- El gate todavía queda rojo: después del hit real correcto, el estado del guest permanece `FIRST 0 SECOND 0 XML 0 WATCHA 0 WATCHB 0` y la línea se queda en `Ejecutando el clic 1…`. El sondeo del worker en `53285694119` devolvió `haySistema=true`, `instanciasWasm=4`, `instanciasSesion=0`, `sesionActiva=false`; no se observó todavía una respuesta de la orden ni un callback DEX completado. Esto es el siguiente bloqueo concreto, separado de la colisión geométrica; no se cambió ni se falsificó el resultado.
- `npm test`, `node --check prueba-event-listener-browser.cjs`, `git diff --check` pasaron antes del último push. No se ejecutó un Go local sustituto: el wrapper local sigue sin ser la versión de Go usada por la CI. No se califica el rebind vivo, retirada, watcher en acción ni suite total hasta que el comando de clic devuelva y actualice el estado.
