# Sonda CDP de regresión de layout

`sonda-layout.js` es la línea base compartida por los tres frentes de reparación (texto, selección y
móvil). No es el gate: no corre `e2e.sh` ni `tools/entorno.sh gate`, no construye wasm, no firma y no
toca red fuera del origen. Es la única pieza nueva de este frente.

## Uso

```sh
node --check sonda-layout.js
node sonda-layout.js --directorio=.              # los cinco casos
node sonda-layout.js --directorio=. --caso=vistas
```

`--directorio` apunta a cualquier worktree que tenga `index.html` en la raíz (por defecto `.`); la
sonda copia ese árbol a su propia caché y sirve la copia, así que puede reutilizarse desde cualquier
frente sin pisar el trabajo de otro. `--caso` admite `texto`, `seleccion`, `ocultos`, `superficies` y
`vistas`. Imprime `PASS`/`FAIL` con motivo y medidas por caso y devuelve 0 solo si todos los casos
ejecutados están en `PASS`; en la línea base algunos `FAIL` son la evidencia, no un error de la
sonda. Perfil, copia del sitio y capturas van siempre a
`~/.cache/apkc-web/sonda/` (`PREFIX`/`TMPDIR` no se usan; nunca `/tmp`).

## Decisión de servidor

Se usa un **servidor estático mínimo propio dentro de `sonda-layout.js`**, no `servidor.js`: este
último termina con código 2 sin `APKC_WASM` (`servidor.js:207-210`) y la sonda no necesita ningún
binario. El servidor propio fija COOP/COEP (`same-origin`/`require-corp`), sirve solo el árbol
copiado y sustituye dos rutas por respuestas de prueba:

- `/wasm_exec.js`: un esqueleto que define `globalThis.Go`. El worker `hospedador.js:124-136` lo
  importa al arrancar; los casos no ejecutan comandos de Go, pero así cualquier lectura de OPFS que
  la página haga al cargar termina en vez de colgar 20 s (`pestana.js:51`).
- `/sw.js`: un service worker inerte, para que no cachee ficheros entre casos.

Los casos siembran el layout con `EDITOR.poner()` y `estadoPestana.ruta` (la compatibilidad de las
pruebas está documentada en `pestana.js:2061-2065`), y sustituyen `hospedador.arbol`, `.texto` y
`.bytes` por lecturas vacías. `previa-panel.js:4184-4194` lee el buffer del editor cuando la ruta
abierta es el layout, así que `refrescarVivo()` construye el modelo sin OPFS y sin wasm.

El chromium de este escritorio necesita `libsimdutf.so.36`, que no está en `ldconfig`; la sonda
añade sola `~/.cache/apkc-web-gate-final/shimlib` a `LD_LIBRARY_PATH` del navegador, igual que
`tools/entorno.sh:95-105`. Se puede sustituir con `SHIMLIB` o `CHROME_BIN`.

## Qué falsifica cada caso

| Caso | Falsación |
| --- | --- |
| `texto` | Modelo con un `TextView` de 20sp en caja 30dp sobre un lienzo forzado a 960x640 CSS px. `escalaPara` da escala 2,667 y `escalaY` 1: si la fuente usa el primero y la caja el segundo, salen 53 px de texto en 30 px de caja. Se exige el mismo factor y que el glifo quepa; guarda `texto-960x640.png`. |
| `seleccion` | `Input.dispatchMouseEvent` real en el centro del rect de `id/titulo`, conocido por `canvas.dataset.nodos` y `rectsEscalados`. Exige el id exacto en `#previa-propiedades-titulo` y en `[data-propiedad="android:id"]`, y compara `#codigo`, `#ultimo-codigo` y `localStorage` byte a byte antes y después. Guarda `seleccion-960x640.png`. |
| `ocultos` | Un `Button` `visible:false` solapa a `id/visible`. Se inyecta el flag en el modelo en vivo con la forma que publica `apkc preview`, porque `vista-xml.js` no traduce `android:visibility`; `rectsEscalados` lo excluye del dibujo y el clic debe elegir el visible aunque `golpeEn` recorra todos los nodos. Guarda `ocultos-960x640.png`. |
| `superficies` | No compara `#previa-vivo-canvas` con `#vista-previa` para decidir: dibuja un canvas con `pintarModelo` (crudo, como `pintarVivo`) y compara sus `data-nodos` y su geometría con los de `pintarVistaPrevia` (con mínimos) sobre el MISMO modelo. Guarda `superficies-960x640.png`. |
| `vistas` | A 360x640 y 390x844 recorre las cinco vistas y exige `scrollWidth === innerWidth`, sin desbordamiento vertical, `#vistas > .vista` intacto con los cinco ids canónicos, una sola sección activa coherente con `body.dataset.vista` y ningún control visible fuera del viewport horizontal. Guarda `vistas-360x640.png` y `vistas-390x844.png`. |

## Correcciones a los documentos de entrada

- `canvas.dataset.nodos` **no es JSON**: es una cadena de `Tipo · id` separada por comas
  (`vista-previa.js:1501-1504`). El arnés (`arnes-pruebas-regresion.md:49-50`) proponía
  `JSON.parse(...)`; la sonda lee la cadena y obtiene las coordenadas de `rectsEscalados`.
- La cadena **no lleva geometría**, así que comparar solo `data-nodos` entre superficies daría un
  falso PASS aunque un botón pase de 20dp a 88dp. El caso `superficies` compara además los rects
  devueltos por `rectsEscalados` sobre el modelo crudo y sobre `modeloConMinimos`.
- `pintarVivo` pinta `#previa-vivo-canvas` y `#vista-layout-canvas` (`previa-panel.js:831-852,3913`);
  `#vista-previa` es la superficie de render. Por eso la comparación autoritativa es entre
  `pintarModelo` y `pintarVistaPrevia`, no entre las dos superficies del panel.

## Línea base (sin reparar)

Comando ejecutado en esta rama (rama `reparar-sonda-cdp`, `2a6a872`):

```sh
node sonda-layout.js --directorio=.
```

Salida resumida; los cinco casos están en `FAIL`, que es lo esperado antes de los tres frentes de
reparación. No se ha fingido ningún `PASS`.

| Caso | Veredicto | Medida que lo derriba |
| --- | --- | --- |
| `texto` | `FAIL` | escala 2,667 frente a escalaY 1; el TextView de 20sp quiere 53,3 px dentro de una caja de 30,0 px. El pintor lo reduce a 38,9 px (`metricas.maxPx` 36,96), que sigue sin caber. |
| `seleccion` | `FAIL` | clic en el centro del rect de `id/titulo` (x 301,3, y 128) → ficha «Propiedades del layout raíz (FrameLayout)» y selección `[]` en vez de `[0]`. `#codigo` (633 bytes) y `localStorage` (114 bytes) quedan byte a byte iguales: la mutación por mirar no aparece, pero el hit-test sí. |
| `ocultos` | `FAIL` | `data-nodos` solo contiene `Button · id/visible` (el oculto no se pintó) y el clic selecciona `@+id/oculto`, ruta `[1]`, en vez de `id/visible`, ruta `[0]`. El fixture va a y=0 y mide 18dp para aislar H4 de H1: con el botón más abajo, el error de Y de `puntoModelo` caería en la raíz y no probaría el filtrado de ocultos. |
| `superficies` | `FAIL` | con el mismo modelo, `pintarModelo` dibuja 53,3x20,0 px y `pintarVistaPrevia` 234,7x40,0 px; `data-nodos` es idéntico en los dos (`FrameLayout, Button · id/chico`), confirmando que esa cadena no puede falsificar la geometría. |
| `vistas` | `FAIL` | a 360x640 `scrollWidth` 360 = `innerWidth`, pero `scrollHeight` 657 > 640 y seis controles fuera del viewport (por ejemplo `#tema-ui` de -70 a 138 px); a 390x844 `scrollHeight` 861 > 844 con los mismos seis. Las cinco secciones de `#vistas > .vista` siguen intactas y la navegación conmuta bien. |

Complemento de la salida: `[origen] PASS — ninguna petición fuera del propio origen` y
`[sonda] 0/5 casos en PASS`; código de salida 1, como corresponde a una línea base con fallos.

Capturas guardadas (revisadas con `read`, no solo medidas):

- `/home/leonisauro/.cache/apkc-web/sonda/texto-960x640.png`
- `/home/leonisauro/.cache/apkc-web/sonda/seleccion-960x640.png`
- `/home/leonisauro/.cache/apkc-web/sonda/ocultos-960x640.png`
- `/home/leonisauro/.cache/apkc-web/sonda/superficies-960x640.png`
- `/home/leonisauro/.cache/apkc-web/sonda/vistas-360x640.png`
- `/home/leonisauro/.cache/apkc-web/sonda/vistas-390x844.png`

Las dos de `vistas` muestran, además de las medidas, el panel flotante tapando el lienzo a 360x640 y
la pestaña de Dependencias recortada a 390x844: el desbordamiento no es solo un número.
