# A3: renombrado lógico (prototipo, no integrado)

La prueba de capacidad OPFS descartó `move` como publicación exclusiva.
Aquí se ensaya otra representación, sin mover ni borrar archivos del
proyecto. **No es un adaptador para un proyecto real**: no se publica,
no se importa desde el editor, no se añade al service worker ni abre OPFS.

`mapa-rutas-fixture.mjs` guarda un documento sintético por UUID en el
IndexedDB independiente `apkc-fixture-mapa-rutas-v1`. Cada fila contiene
una ruta lógica, una dirección estable virtual `objetos/<uuid>` y bytes.
La dirección representa la clave que tendría el almacén de objetos, no
una ruta OPFS existente. Separar físicamente objetos y metadatos es una
fase posterior; en este fixture acotado (64 archivos, 1 MiB total) todos
se serializan juntos. No se mide rendimiento de proyectos grandes.
La transacción IDB de escritura exige durabilidad estricta y espera
`oncomplete`. El CAS del mapa y la resolución de los bytes son parte del
mismo registro transaccional, por lo que no se finge atomicidad entre
dos sistemas de almacenamiento.

- El nombre lógico puede cambiar en el mismo directorio; el identificador
  físico y bytes permanecen iguales. Una entrada ocupada, incluso con
  datos idénticos, se rechaza. Tampoco permite colisiones archivo/carpeta.
- La revisión aumenta en cada cambio (incluido deshacer). Dos peticiones
  de la misma revisión no pueden confirmarse ambas. Una escritura
  necesita revisión, identidad física y bytes anteriores exactos.
- Deshacer sólo revierte el último renombre, sin mutar bytes, y no
  vuelve a una revisión antigua. Una edición posterior invalida ese
  deshacer sencillo. No hay historial ilimitado ni borrado de objetos.
- La resolución y enumeración salen del mapa; las entradas ZIP incluyen
  nombres lógicos, directorios derivados y manifiesto. El ensayo realiza
  el round-trip con `zipDelArbol` y `leerZip` reales de Studio; no modifica
  BuildService ni afirma que el proyecto sintético compila.

## Consumidores pendientes antes de integrar

| Vista/servicio | Lectura o mutación directa actual | Condición para integrar |
|---|---|---|
| `editor-copia-opfs.mjs` `abrirArchivosEditables` | Enumera carpeta, resuelve handle por ruta, escribe OPFS, importa PNG, lee imagen, descarga, revisiones localStorage; búsqueda `conLecturaTextoBusqueda` | Proveedor único con revisión del mapa y del contenido; DocumentStore y BroadcastChannel invalidan rutas/identidad y conservan borrador/conflicto; no duplicar caché |
| `editor-copia.mjs`, índice/autocompletado/diagnóstico/renombre de recursos | Rutas de los documentos y lecturas del adaptador | Remapear pestañas, divisiones, historial, selección, diagnósticos y búsqueda; abortar trabajos obsoletos, preservar borradores |
| `proyecto-editable-opfs.mjs` `conCapturaGuardada`, `capturarFuentesGuardadas`, `exportar-copia-opfs.mjs` | Recorren árbol real y producen ZIP | Captura lógica coherente bajo candado UUID, directorios vacíos y filtros privados conservados; ZIP de revisión única con manifiesto |
| `build-copia-opfs.mjs` `procesarFuentes`, `compilarCopiaDebug`, verificación de revisión publicada | Copian, enumeran y hashean las rutas físicas; preparan staging de compilación | Materializar rutas lógicas verificadas en staging, hash lógico reproducible, preservar huellas por archivo, comparar revisión exacta antes de publicar |
| `firma-release-opfs.mjs` | `conCapturaGuardada`, después crea staging firma desde entradas | Misma captura lógica y digests; no incluir objetos/metadata privados en APK/AAB/ZIP |
| Activación/lock de dependencias en `proyecto-editable-opfs.mjs` | Recibe `dir` del árbol, crea archivos y hace CAS de lock en OPFS; notifica guardado | Exponer namespace reservado separado o resolver a través del proveedor único; no incluir dos copias ni perder metadata/procedencia |
| `crearProyectoEditablePlantilla`, importar ZIP, duplicar, papelera y migración legacy | Crean/registran árbol OPFS, identidad UUID y estado durable | No destructivo: preparar catálogo/journal separado, cotejar inventario y bytes, verificar rollback y reintento; no activar mapa mientras existan clientes antiguos sin certificar |
| `journal-renombre-opfs.mjs`, publicación APK `apk-copia-registro.mjs` | Rutas físicas bajo UUID, respaldo privado y salida build | Mantener namespace de respaldo/salida separado y no reutilizarlo como objetos lógicos |

Un mapa lógico parcial con fallback al nombre físico **no es válido**:
el archivo con nombre antiguo reaparecería en el editor o ZIP y otro
cliente podría escribirlo. Antes de migrar datos reales hay que definir
una unidad de publicación durable (catálogo y objetos verificados),
versión de almacenamiento que todos los consumidores comprendan y una
política frente a pestañas antiguas/no cooperantes. Hasta entonces no
se cambia el árbol OPFS ni se habilita el renombre. Este fixture tampoco
certifica caída física, durabilidad de OPFS ni rollback de guardado
real.

## Pruebas

```sh
node --test prueba-mapa-rutas-fixture.mjs
CHROME=/ruta/chromium node prueba-mapa-rutas-fixture.cjs
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-mapa-rutas-fixture.cjs
```

Chromium en dos páginas locales verifica una sola confirmación CAS entre
peticiones de igual revisión, veto del destino idéntico, resolución y
ZIP real, reversión monotónica, relectura desde otra página tras cerrar
la que confirmó, rechazo de identidad/bytes incorrectos y escritura
con identidad estable. No hay red externa. El perfil táctil es emulado.

## Captura de lectura verificable

`lectura-mapa-fixture.mjs` fija una sola lectura de un registro IDB y
valida identidad UUID, raíz canónica y todo el mapa. Su contrato
`refrescar/arbol/leer` coincide en forma con el lector de copia;
semánticamente `refrescar` **no** lee la revisión más reciente, sino la
captura ya fijada. Para otra revisión se pide otro objeto de captura.
El árbol y bytes entregados son copias; no se devuelve dirección física.
Los límites del mapa se conservan (hasta 64 archivos y 1 MiB de datos),
y el lector tiene la cota acumulada de 32 MiB del lector de copias.

`fuentesVerificadas(huella)` usa directamente `leerCopiaVerificada`
canónico: una huella esperada de la revisión revisada debe acompañar a
la captura. El fixture no calcula ni registra una huella de aprobación
automática. En las pruebas el oráculo de huella se calcula por separado
sobre las entradas sintéticas conocidas. Las fuentes obtenidas sirven
para el empaquetador real ZIP y representan los bytes/rutas que podría
recibir un staging futuro. No se ha cambiado ni ejecutado BuildService:
su huella/revisión de compilación tiene otro formato y no se la confunde
con la huella de migración.

`sigueVigente()` relee el registro y compara revisión, nombres,
identidades estables y bytes exactos. Una reversión que devuelve el
mismo conjunto de fuentes no devuelve la revisión previa (ABA).
Si la lectura cambia o falla, retorna falso. Es una observación puntual,
**no** una autorización de publicación: para producción necesitaríamos
revalidación CAS frente a la revisión y el artefacto bajo el mismo
protocolo de publicación, además de resolver los consumidores pendientes.

```sh
node --test prueba-lectura-mapa-fixture.mjs prueba-mapa-rutas-fixture.mjs prueba-migracion-proyectos.mjs
CHROME=/ruta/chromium node prueba-lectura-mapa-fixture.cjs
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-lectura-mapa-fixture.cjs
```

Resultados locales: 19/19 pruebas Node (incluidas anteriores);
Chromium escritorio/táctil emulado, dos ventanas, pasan ambas. Se
pausó la lectura de una captura durante la verificación canónica
(después del primer archivo), se cambió el mapa desde la otra ventana,
y se terminó de verificar el conjunto antiguo íntegro sin mezclar
nombres. La captura nueva verifica y exporta los nuevos nombres; los
bytes de archivo y manifiesto se mantienen. Las dos versiones producen
ZIP deterministas en ambos perfiles (SHA-256 antiguo
`2d051616f4afadeb0bf37d5cfd121634106e35cf0933157048b9d234eedf52b5`,
nuevo
`22020a76a0a44a8a432992c2574e0e4cf0558c1b6b940d9a52b5d4ee565637f9`).
Deshacer restaura exactamente el ZIP antiguo, pero la captura antigua
sigue obsoleta. Sin red externa ni proyectos reales.
