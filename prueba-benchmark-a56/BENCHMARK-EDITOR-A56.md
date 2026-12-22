# A5.6 — Medición del editor por UUID

Banco sintético determinista, sin código ajeno ni aplicaciones del usuario. Genera
archivos Java, layouts XML, manifiesto y recursos de strings. Incluye BOM,
CRLF, Unicode/UTF-16, métodos/elementos repetidos y una coincidencia única al
final del último Java. No crea APK ni descarga SDK. Las tres escalas son:

| Perfil | Archivos | Java/XML | Bytes UTF-8 | Líneas |
|---|---:|---:|---:|---:|
| pequeño | 22 | 12/10 | 77 734 | 2 047 |
| medio | 98 | 64/34 | 1 372 204 | 36 643 |
| cota | 258 | 192/66 | 5 801 724 | 160 899 |

El perfil cota excede los límites **ya presentes** en la búsqueda (256 archivos
o 4 MiB). El informe distingue resultado limitado de una búsqueda completa sin
coincidencias. No presupone que todo el proyecto se haya buscado. El esquema
se mide por documento, no es un parser semántico. Se comprueban sus conteos y
estado limitado.

## Reproducción

Desde la raíz de Studio, con Node moderno (Web Crypto y DecompressionStream):

```sh
node prueba-benchmark-a56/benchmark-editor-node.mjs /ruta/al/android.jar > node-a56.json
```

El JAR debe ser **exactamente** el Google API 34 del catálogo seleccionado:
26 361 808 bytes, SHA-256
`6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad`.
El benchmark lo lee localmente y valida la huella, no lo incorpora al repo.

Para el editor real, preparar una página empaquetada con el procedimiento
`.github/scripts/pages-build.sh` sobre clones privados de Web y Emulator ya
fijados por Studio. El banco usa un servidor loopback propio y las dependencias
de Playwright disponibles; bloquea solicitudes externas, prepara una copia
editable UUID sintética en OPFS y pasa el contexto completo a offline antes de
medir. Ejecutar ambos perfiles **por separado**, evitando medirlos a la vez:

```sh
CHROME=/ruta/chromium node prueba-benchmark-a56/benchmark-editor-browser.cjs /ruta/dist /ruta/android.jar medio > desktop-a56.json
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-benchmark-a56/benchmark-editor-browser.cjs /ruta/dist /ruta/android.jar medio > touch-a56.json
```

`APKC_BENCH_REPETICIONES` permite variar N (20 por defecto), registrándolo
en la salida; el perfil táctil simula viewport 390 × 720, no teléfono físico.
El paquete debe contener los activos reales de la implementación, no mocks.
La preparación de archivos, SDK y proyecto se excluye del tiempo.

## Interpretación

- Los cuantiles se calculan por rango más cercano, sin interpolación:
  ordenar N observaciones y tomar ceil(N×p)−1. Se preservan las muestras
  completas, min, p50, p95 y max. Se descartan calentamientos indicados en el
  script. La primera observación UI se presenta como individual y no como
  p95. No hay umbral inventado ni clasificación aprobado/reprobado de latencia.
- Node mide módulos puros con datos en memoria. Búsqueda fría usa índice nuevo
  por muestra; caliente reutiliza índice del UUID y verifica bytes idénticos.
  Autocompletado frío crea servicio nuevo y valida JAR; caliente reutiliza
  servicio. La latencia de Store no incluye abrir OPFS.
- Chromium mide el evento DOM capturado hasta observar estado DOM correcto.
  También entrega tiempo de automatización Playwright/CDP. No mide paint,
  latencia física de teclado ni CPU aislada. Los ensayos de navegación abren
  archivo de disco en UI, alternando Java/XML. Edición introduce contenido
  y exige estado de borrador visible; deshacer entre muestras.
- El completado caliente de UI aún relee y verifica la huella del JAR en cada
  solicitud; no equivale al tiempo del índice puro. Las sugerencias XML usan
  inventario local sin SDK. Se contrastan opciones esperadas, no solo apertura
  de diálogo. Finaliza verificando integridad de fuentes guardadas y SDK.
- El reporte registra máquina, versión del navegador/Node, tamaño, hashes,
  perfil y muestras. Una ejecución en nube compartida no establece
  comparación causal entre escritorio y táctil ni una regresión respecto de
  versiones anteriores. Los números son una línea base, no un SLA.

## Evidencia de la ejecución inicial

Los resultados completos y cuantiles de la ejecución con la revisión A5.5
se guardan en `prueba-benchmark-a56/resultados/`. No se distribuye el JAR. El directorio sigue el patrón `prueba-*` excluido por el empaquetador existente,
sin publicar resultados ni harness en Pages. No hay cambios de
editor, flujo de despliegue, SW ni workflow.

Paquete medido: activos A5.5 de Studio `636f6ab53d5efc08fe9dc62ad4fb592ed9b1fcd1`,
Web `3d78bc079036f0fbedfcfca7956e24d0dfc506d7` y Emulator
`bde8bffcbc565559411b6d6b3fc5cc33e094a2a1`, empaquetado mediante `pages-build.sh`.
Chromium 159.0.8154.112, Node v24.24.0, AMD EPYC 9V74 80-Core Processor.

### Node, p50/p95 (ms)

| Operación | pequeño | medio | cota |
|---|---:|---:|---:|
| Búsqueda fría sin coincidencia | 0.39/3.18 | 3.11/7.41 | 9.92/22.44 |
| Búsqueda caliente sin coincidencia | 0.08/1.37 | 1.39/1.79 | 4.85/6.92 |
| Búsqueda única (cota limitada) | 0.08/1.13 | 1.42/1.79 | 4.93/5.57 |
| Esquema Java | 0.47/1.32 | 0.87/3.96 | 0.86/1.22 |
| Esquema XML | 0.0182/0.2075 | 0.1259/0.2632 | 0.0653/0.2169 |
| Navegación Store | 0.0033/0.0213 | 0.0027/0.0049 | 0.0016/0.0021 |
| Edición Store | 0.06/0.13 | 0.14/0.20 | 0.11/0.32 |

| Autocompletado SDK API 34 en memoria | p50/p95 ms |
|---|---:|
| Clase fría | 38.71/59.12 |
| Clase caliente | 0.38/0.64 |
| Método frío | 44.43/118.45 |
| Método caliente | 0.29/0.44 |
| XML (1 000 nombres locales) | 0.33/0.59 |

### Chromium, 98 archivos (tiempo evento a DOM, ms)

| Operación | Escritorio | Táctil emulado |
|---|---:|---:|
| Primera navegación | 25.48 (1 muestra) | 64.27 (1 muestra) |
| Navegación repetida | 8.74/16.44 | 15.85/29.54 |
| Primera búsqueda | 266.61 (1 muestra) | 741.81 (1 muestra) |
| Búsqueda repetida | 312.61/489.45 | 359.11/620.11 |
| Esquema Java | 4.61/7.30 | 4.58/8.92 |
| Esquema XML | 3.64/6.83 | 3.86/7.89 |
| Edición | 1.75/2.64 | 1.91/3.05 |
| Primera sugerencia de método | 191.90 (1 muestra) | 218.10 (1 muestra) |
| Método repetido | 68.93/139.30 | 79.88/124.65 |
| Clase repetida | 71.38/104.21 | 124.52/233.00 |
| Primera sugerencia XML | 24.46 (1 muestra) | 34.88 (1 muestra) |
| Sugerencia XML repetida | 2.48/6.28 | 2.56/5.87 |

Las dos ejecuciones confirmaron una coincidencia única de búsqueda, sugerencias
esperadas de clases/métodos/recursos XML, hashes sin cambios de las dos fuentes
editadas y JAR. El tiempo más alto repetido fue la búsqueda real por proyecto;
no basta optimizar el índice en memoria, porque el editor relee inventario,
bytes OPFS y pide candados por archivo. El banco no separa esos componentes, de
modo que no atribuye el costo a uno concreto sin una medición adicional.
