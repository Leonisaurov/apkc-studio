# A5.6 — Lectura compartida de búsqueda OPFS

## Cambio

Una búsqueda antes pedía un candado compartido para inventario y otro por cada
archivo, resolviendo de nuevo la raíz y sus directorios. Ahora obtiene **un
candado compartido para la operación completa** y valida el proyecto UUID
dentro de él. Enumera rutas actuales, obtiene la raíz actual y conserva los
handles de directorio sólo dentro de esa lectura. Cada lectura verifica la ruta,
abre un handle de archivo nuevo, obtiene sus bytes y valida límite/UTF-8/binario
igual que antes. El índice aún compara **cada byte** con la ficha anterior:
no confía en tamaño, mtime, aviso remoto ni handle previo.

Se conservan las cotas de 256 archivos, 4 MiB, 100 resultados, 512 KiB por
archivo y la cota de inventario. La señal aborta en cola del Web Lock y se
comprueba entre operaciones e iteraciones de OPFS; si un API de archivo
ya está en vuelo, su resultado no se usa al terminar abortado. El lector
no se puede usar después de liberar el candado.

**Consecuencia:** una escritura coordinada espera hasta que termina o se
cancela la lectura compartida, en lugar de intercalarse entre dos archivos
del mismo escaneo. Eso elimina la mezcla de versiones para escritores que
respetan el candado del proyecto; no supone atomicidad frente a código que
deliberadamente escribe OPFS ignorando el protocolo. No se modifica la
revalidación de coincidencia al navegar o aplicar reemplazo.

## Reproducción de la prueba pareada

Paquete formal por `pages-build.sh` sobre la misma rama/pins de Web y
Emulator que A5.5. La prueba prepara el perfil medio de **98 archivos,
1 372 204 bytes** (fuentes sintéticas, no JAR en el caso pareado). Usa los
dos lectores reales en la **misma** página/OPFS y ejecuta 20 pares alternando
el orden anterior/nuevo, con calentamiento de tres pares. Comprueba todos
los resultados de cada par, no sólo el número de coincidencias. Tiempo del
lector/índice/locks, no DOM ni automatización. Ejecutar una configuración a
la vez:

```sh
APKC_BENCH_LECTURA=1 CHROME=/ruta/chromium node prueba-lectura-busqueda-copia.cjs /ruta/dist
APKC_BENCH_LECTURA=1 APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-lectura-busqueda-copia.cjs /ruta/dist
node --test prueba-lectura-busqueda-copia.mjs prueba-busqueda-texto-copia.mjs
```

## Resultados pareados, ms

| Perfil | p50 anterior | p50 nuevo | p95 anterior | p95 nuevo |
|---|---:|---:|---:|---:|
| Chromium desktop | 414.72 | 164.59 | 1060.61 | 255.84 |
| Chromium táctil emulado | 549.86 | 182.95 | 1095.62 | 298.77 |

Las muestras completas están en `resultados/lectura-pareada-desktop.json`
y `resultados/lectura-pareada-tactil.json`. Los dos perfiles compararon
también 5 consultas (única, ausente, límite de resultados, Unicode y Java)
con igualdad exacta de ruta/posición/extracto/originales/límites. Web Locks
reales: escritor exclusivo queda pendiente mientras se leen dos rutas con
el lector activo; posterior actualización de mismo tamaño se detecta;
cancelación de lectura en cola no ejecuta callback y la siguiente búsqueda
funciona. La prueba no mide latencia de pintura ni teléfono físico. No hay
umbral ni SLA inferido de estas medidas.

## Corroboración UI completa, antes y después

Mismo perfil medio/SDK exacto de A5.6, paquete formal antes y después, 20
muestras repetidas por operación (perfiles ejecutados secuencialmente).
Tiempo capturado desde evento DOM hasta estado DOM correcto, no paint ni
CDP. No es un experimento pareado en la misma página: hay variación de
carga de la máquina entre ejecuciones. Los JSON de la UI original están en
`resultados/{desktop,tactil}.json` y los posteriores en
`resultados/lectura-ui-{desktop,tactil}.json`. Ambas ejecuciones posteriores
verificaron las huellas de dos fuentes guardadas y SDK sin cambios.

| Perfil | Primera anterior | Primera nueva | p50 anterior | p50 nuevo | p95 anterior | p95 nuevo |
|---|---:|---:|---:|---:|---:|---:|
| Escritorio | 266.61 | 199.07 | 312.61 | 171.36 | 489.45 | 518.11 |
| Táctil emulado | 741.81 | 169.02 | 359.11 | 141.54 | 620.11 | 391.99 |

Las primeras son **una observación** de cada corrida. El p50 repetido mejora
45% escritorio y 61% táctil. El p95 UI de escritorio fue **5,9% mayor**
en esta corrida (resultado negativo que conservamos), aunque el experimento
pareado aislando lectura/locks sí mejoró p95 en ambos perfiles. No se afirma
una mejora uniforme de todas las colas de latencia ni se confunde la variación
de simulación táctil con tiempo en un teléfono físico.
