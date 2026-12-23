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

## Integración real por exportar/importar (sin activar el mapa)

`prueba-importar-mapa-fixture.cjs` ejecuta el paquete Studio construido,
superponiendo únicamente los dos módulos de fixture (mapa y lector);
el importador, compilador, escritor/lector ZIP y verificador se cargan
del paquete existente. En un contexto descartable crea una plantilla
Java con `buildProject`, añade `res/raw/a.txt`, y la proyecta por el
mapa lógico. El fixture omite el `.gitignore` generado y los directorios
vacíos porque el mapa v1 no los representa. Esta limitación deberá
resolverse antes de migrar un proyecto real.

Exporta las revisiones antes y después de renombrar por separado,
verifica la huella con `leerCopiaVerificada`, y crea dos copias UUID
distintas mediante `importarProyectoEditableZip` real. Reexporta
ambas por `exportarCopiaGuardada` y comprueba las seis entradas de
archivo y todos sus bytes contra los ZIP correspondientes. Comprueba
también que ninguna revisión del fixture ni copia anterior cambia
durante el proceso.

Si se ofrece un JAR original de API34 local exacto por
`GOOGLE_JAR_34`, se comprueba tamaño y SHA-256 contra el descriptor
canónico y se escribe únicamente en el espacio descartable del
navegador. Ejecuta **`compilarCopiaDebug` real** para la copia nueva,
que verifica el APK antes de publicarlo en su registro privado local.
Recupera sus bytes con `leerApkCompiladoDeCopia` y verifica SHA del
APK, `compararFuentesConApkDeCopia`, y que el APK contiene
`res/raw/c.txt` con bytes exactos y no contiene `res/raw/a.txt`.
No hay red externa, ninguna descarga de SDK, ni cambio del compilador.

```sh
CHROME=/ruta/chromium node prueba-importar-mapa-fixture.cjs /ruta/paquete-studio
CHROME=/ruta/chromium GOOGLE_JAR_34=/ruta/android.jar node prueba-importar-mapa-fixture.cjs /ruta/paquete-studio
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium GOOGLE_JAR_34=/ruta/android.jar node prueba-importar-mapa-fixture.cjs /ruta/paquete-studio
```

Resultado observado en Chromium escritorio y perfil táctil emulado:
ambos builds Debug reales pasan. ZIP anterior SHA-256
`79fe02527828089346e642a738383e0779ed5cf02172b792541f6485b0b08c72`,
nuevo
`5b7727ff57837f06354ee55125972796426e93aa190faacdcecfca10b8818b3d`,
coinciden entre perfiles. APK previo no se compila; APK nuevo pasa
verificación canónica y cotejo de fuentes, SHA-256 de escritorio
`100598615ddb6986bb423d74bb560f67895ac7381296b838bcf5320b33998b0f`,
táctil
`6241f9b44d8215d71d8231579ad2cfc789b24ee947d323822ae39001fef71650`.
No se espera igualdad binaria entre APKs firmados con claves debug
nuevas de contextos distintos. No se ejecutó el APK en un dispositivo.

Esto demuestra una vía de migración **por nueva copia explícita**:
no es un renombre dentro de un proyecto existente. Sigue pendiente
unificar los consumidores y preservar identidad UUID, borradores,
directorios vacíos, nombres admitidos y metadata privada de la
copia original antes de habilitar una operación en el editor.

## Referencias físicas separadas, mismo UUID de fixture, reapertura

`referencias-mapa-fixture.mjs` pasa del registro con datos serializados
a un registro **sólo de referencias**: versión, UUID, revisión y filas
(ruta lógica, clave física, longitud y SHA-256). Las referencias
identifican objetos OPFS presembrados por la prueba, exclusivamente en
`apkc-mapa-referencias-fixture/<uuid>/objetos/<uuid>`. El adaptador
no crea, mueve, escribe, elimina ni reemplaza un objeto OPFS. No accede
a `/proyectos/<uuid>`. Su instalación verifica todas las referencias
preexistentes y añade un registro IDB inicial exclusivo; no sobrescribe
una instalación anterior. Las mutaciones únicamente hacen CAS del
registro completo bajo una transacción IndexedDB estricta y esperan
confirmación `oncomplete`. Dos peticiones de igual revisión no pueden
progresar ambas. Un renombre conserva la identidad de proyecto y de
cada objeto, y sólo cambia el nombre lógico y la revisión. No hay
recolección de objetos ni escritura de contenido en esta fase.

El lector compatible exige versión explícita (v1) y atestación de
ámbito fixture (denegación por defecto). No se considera una consulta
de locks ni la presencia del registro como autorización. Una respuesta
vieja o incompleta no abre el adaptador. Cada lectura materializa una
foto acotada, verifica tamaño y SHA de cada objeto, y reutiliza
`capturarLecturaMapaFixture` y el verificador migración/ZIP. No
existe fallback al nombre antiguo. Inmutabilidad aquí es un contrato
cooperativo, no una restricción del sistema operativo: si los bytes
cambian sin cooperación el lector lo detecta y se niega a ofrecer una
captura vigente; no intenta repararlos. No se puede garantizar que
un cliente no cooperativo del mismo origen no lea o escriba OPFS
directamente; un lector anterior ni siquiera conoce este namespace.
La negociación de versión solamente veta clientes que usan el nuevo
contrato. No se afirma una barrera global.

```sh
CHROME=/ruta/chromium node prueba-referencias-mapa-fixture.cjs
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-referencias-mapa-fixture.cjs
```

Chromium escritorio y táctil emulado: se presembraron dos archivos,
se instaló revisión 0 y se cerró la ventana instaladora tras confirmar.
Dos ventanas de lectura/renombre compitieron por revisión 0; una sola
confirmó revisión 1. Una captura anterior produjo exactamente su ZIP
anterior y se detectó obsoleta. Se cerraron ambas ventanas y una nueva
leyó el registro confirmado del **mismo UUID**, con el nombre lógico
nuevo y las mismas claves físicas/longitudes/huellas. El inventario OPFS,
bytes y timestamps de ambos objetos es exacto antes y después del
renombre. La inspección IDB verifica las dos referencias sin datos
duplicados. Después la prueba cambia deliberadamente un objeto de
fixture por bytes diferentes de igual longitud y verifica rechazo
sin reparación. No se creó ninguna raíz de proyecto real. Se cerraron
ventanas tras confirmaciones observables; no se simula una caída
física, ni se certifica durabilidad cruzada OPFS+IDB ante pérdida de
energía.

### Gate de adopción dentro de un UUID real

La tabla previa de consumidores continúa vigente. El paso imprescindible
antes de una migración real será introducir una frontera única de
almacenamiento versionada en el registro editable (no en parámetros de
URL), con modo físico histórico o modo lógico explícito, **sin fallback
entre ambos**. Inicialmente se necesita una migración no destructiva
preparada/verificada que conserve el árbol anterior y compare su
inventario/bytes, metadata y directorios vacíos con el catálogo; sólo
confirmar la versión nueva cuando todos los consumidores de esa
versión estén disponibles. Un formato nuevo debe quedar aislado de
clientes previos hasta certificar que no existen escritores antiguos.
El prototipo no resuelve esa certificación, ni la transacción de
escritura de datos de un objeto (preparar contenido inmutable y CAS de
la referencia con copia antigua conservada), ni garbage collection.

En particular, las revisiones y eventos del DocumentStore usarían
identidad estable, ruta lógica y revisión de catálogo; el explorador y
búsqueda usarían su misma enumeración; la captura ZIP/build materializaría
la revisión exacta en staging privado y la publicación compararía CAS
contra revisión/huellas actuales. Dependencias, salidas, firmas y
respaldos privados permanecerían en espacios separados. Ninguna de
estas rutas puede leer o escribir por el nombre OPFS antiguo una vez
adoptado el modo lógico. La migración debe conservar el UUID
registrado y no tratar la copia nueva del ensayo anterior como
equivalente. **No hay activación de producción ni UI en este bloque**.

## Compartir procesador de fuentes de BuildService, mismo UUID fixture

`fuente-snapshot-build.mjs` es una frontera de lectura versionada y
explícita. Requiere versión 1, revisión, identidad UUID/raíz canónica,
captura fijada y huella aprobada. Usa las entradas devueltas por el
verificador de copias existente, rechaza rutas fuera de ámbito,
duplicados, colisiones archivo/directorio, cotas inválidas y ausencia
de manifiesto. Construye una vista de directorio de sólo memoria con
buffers copiados, y **llama a `procesarFuentes` existente**, sin duplicar
su cálculo de revisión de compilación, mapa de diagnóstico Java/XML ni
escritura al staging. El único cambio en `build-copia-opfs.mjs` es
exportar esa función; su cuerpo, consumidores y proveedor físico por
defecto permanecen sin cambios. El módulo nuevo no se importa en UI,
no abre OPFS ni publica. El llamador debe aportar su staging vacío
privado y realizar la validación semántica del manifiesto habitual.
La observación de vigencia no constituye CAS de publicación de APK.

```sh
node --test prueba-fuente-snapshot-build.mjs prueba-servicio-build.mjs prueba-lectura-mapa-fixture.mjs prueba-mapa-rutas-fixture.mjs
CHROME=/ruta/chromium GOOGLE_JAR_34=/ruta/android.jar node prueba-fuente-snapshot-build.cjs /ruta/paquete-studio
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium GOOGLE_JAR_34=/ruta/android.jar node prueba-fuente-snapshot-build.cjs /ruta/paquete-studio
```

La prueba usa el paquete preconstruido (el test exige que el módulo
del procesador coincida byte a byte, o que difiera exclusivamente
por la exportación de esa función), superpone los módulos del
fixture, y genera plantilla real con `buildProject`. Después del CAS
de renombrado lógico conserva el **mismo UUID**, obtiene la fuente
verificada y calcula la revisión BuildService. En su staging
descartable materializa los nombres lógicos; vuelve a procesar el
árbol físico del staging con el proveedor canónico anterior y exige
misma revisión y mapa de archivos Java/XML.

Con el SDK API34 local exacto (verificado contra descriptor, no
descargado), la prueba ejecuta el hospedador real,
`crearSolicitudBuild`, `argvDeSolicitud`, creación de clave debug,
compilación, `verify` y `crearArtefactoBuild` existentes. No registra
proyecto editable ni publica un APK; el worker ve la ruta
`/proyectos/<mismo-uuid>` **dentro de su staging privado**, no
la raíz real. Se comprueba que el OPFS de origen sólo contiene
el namespace de referencias y el staging descartable, sin
`/proyectos` real, y que las referencias físicas preservan bytes,
longitud y timestamps. No se modifica el compilador ni se ejecuta el
APK en un dispositivo.

Resultado observado en escritorio y táctil emulado:
30/30 pruebas Node incluyendo regresiones BuildService; ambos
builds reales pasan, contienen exactamente el recurso `res/raw/c.txt`
y no `res/raw/a.txt`; la revisión antigua del snapshot aún puede
procesarse y se detecta obsoleta. Hash BuildService anterior
`b7a9eb260d09438ad4b93b37dc0ce0967289133ffa38a3549fd6c60bf0ecb1b7`,
nuevo
`dc6d71b09d88f8f77cf7bb25aa38b0c0d7f897427a4f16a3f7fd05ed0b424140`,
idéntico con proveedor virtual y físico en ambos perfiles. APK
escritorio SHA-256
`689d79e20e0d3055c52361247a4da66c3845db846716f439c5fea902358dc6c5`,
táctil
`c27054aae9504eefd7f72fbeeba0b10061440120d080ad23e1041f3131ff083a`
(clave debug nueva por contexto, no se espera igualdad binaria).

Aún falta conectar esta frontera a la selección real de almacenamiento
por versión, integrar validación semántica/exactitud de captura y CAS
de publicación bajo el candado del proyecto real, y adaptar el resto de
consumidores. El gate de activación permanece cerrado.

## Lectura compartida de editor/explorador y CAS de edición en fixture

La fuente de compilación explícita expone ahora inventario ordenado
`listarRutas()` y `abrirArchivo(rutaRelativa)` de **la misma captura
verificada** que procesa BuildService. No se lee un segundo árbol,
ni se reconsulta OPFS cuando el editor abre un documento.
`lectura-editor-snapshot.mjs` ofrece una vista versionada (v1) de
sólo lectura con `listar/ruta/fs.refrescar/fs.leer`, forma que usan
editor/explorador. Comparte la función `bytesTexto` del adaptador de
editor actual (sólo export adicional, cuerpo intacto) para límite de
512 KiB, UTF-8 fatal, rechazo de binarios y conservación del BOM; usa
`formatoTexto` existente para conservar CRLF y detectar finales
mixtos. No monta un DocumentStore ni le entrega una interfaz
de escritura ficticia. No cambia el proveedor físico por defecto.

`confirmarEdicionPresembrada` añade a la referencia fixture un CAS
explícito de edición: exige revisión del catálogo, ruta lógica,
referencia física anterior y bytes anteriores exactos, valida la
longitud/huella de una referencia externa ya preparada, y modifica
sólo el registro IDB bajo CAS estricto. Mantiene los objetos antiguos;
no reutiliza una referencia física existente en el catálogo ni
intenta escribir OPFS por el nombre lógico. Esta fase no implementa
el escritor de objetos ni gestión de huérfanos. Los candidatos son
presembrados por el test para aislar el protocolo. La identidad
estable de documento más allá de un cambio de objeto todavía debe
ser independiente de la clave física (no se confunde UUID de proyecto,
ruta lógica y blob). Tampoco se aplica automáticamente validación
semántica de cambios al manifiesto ni metadata reservada: no se
habilita guardar en producción.

```sh
node --test prueba-lectura-editor-snapshot.mjs prueba-fuente-snapshot-build.mjs prueba-documentos-editor.mjs
CHROME=/ruta/chromium node prueba-lectura-editor-snapshot.cjs
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-lectura-editor-snapshot.cjs
```

Resultado observado: 13/13 Node incluidas regresiones de la fachada
DocumentStore; dos ventanas Chromium en escritorio y táctil emulado
pasan. El lector desconocido es rechazado. La revisión 0 del mismo
UUID enumera `a.txt`, tras CAS revisión 1 enumera `c.txt`; las
capturas anteriores conservan nombres/bytes pero quedan obsoletas.
El editor verifica BOM y CRLF exactos. Rechaza edición con bytes
previos diferentes del mismo tamaño o digest incorrecto. Dos
ventanas ofrecen dos objetos preparados distintos sobre la revisión
1: una sola confirma revisión 2; se cierran ambas y al abrir otra
ventana, catálogo, editor y huella BuildService coinciden con aquella
edición. Los cuatro objetos presembrados conservan exactamente sus
identidades, bytes, longitudes y timestamps. No se creó
`/proyectos` real; sólo el namespace fixture. La huella tras edición
puede variar según cuál CAS ganó. La regresión adicional de frontera
BuildService sigue encontrando idéntica revisión por proveedor lógico
y físico (sin repetir compilación real en este bloque).

### Transición mínima que falta para un editor real

- Introducir selección versionada en el registro del proyecto, no en
  parámetros de URL; no entregar un DocumentStore a un proveedor
  desconocido. Mantener cliente físico antiguo aislado y no usar
  fallback físico en un proyecto lógico.
- Generalizar la preparación de nuevos objetos inmutables y conservar
  identidad estable de documento; publicar cambio con CAS de
  catálogo/referencia+revisión compartida. Validar contenidos de
  manifiesto/metadata con las reglas canónicas existentes. Coordinar
  exclusión y recuperación de reserva; no eliminar huérfanos hasta
  demostrar propiedad y ausencia de lectores.
- Adaptar `crearDocumentosEditor`/`documentos-adaptador` al token
  de revisión y lectura fresca por versión, preservar conflictos,
  borradores, autoguardado y guardado explícito. El canal existente
  debe revalidar catálogo antes de actualizar pestaña, y renombrar
  exige remapear ruta sin perder identidad, selección ni scroll.
  La vista estática de este ensayo no pretende ser esa fachada.
- Inventario de explorador/búsqueda, vista previa, recursos, ZIP,
  firma y BuildService deben obtener la misma captura y revisar
  vigencia/CAS antes de publicación. Pruebas reales de dos pestañas,
  IME/borrador y versión antigua siguen siendo gates; aún no se
  certifica un cliente no cooperativo.

**No activar ni anunciar renombre real por este avance.**

## Escritor transaccional experimental v2 (mismo UUID, bytes reales)

`escritor-snapshot-fixture.mjs` ensaya una alternativa deliberadamente
distinta del proveedor OPFS v1. El catálogo, objetos y journal son tres
tablas IndexedDB en un namespace **nuevo de fixture**. No abre OPFS
ni proyectos reales. Requiere versión 2 y certificación explícita de
ámbito. Cada fila del catálogo tiene UUID de documento independiente
del UUID de blob: el renombre lógico conserva ambos, la edición
conserva documento y ruta pero crea un blob nuevo, y la identidad del
proyecto se mantiene. La lectura proyecta el contrato de captura
existente; el catálogo v2 es la fuente separada de identidad de
documento. No se monta DocumentStore real ni se cambia su identidad
actual.

El flujo de edición comprueba revisión, ruta, documento, referencia
de blob y bytes anteriores exactos. Crea datos nuevos reales y
calcula SHA-256. En una transacción estricta exclusiva de IDB,
revalida catálogo y objeto anterior; guarda mediante `add` un
objeto nuevo con marcador propietario de la operación y el journal
`preparado`. La transacción espera `oncomplete` y vuelve a verificar
bytes/huella/propiedad. No se finge que OPFS `create:true` sea
exclusivo. Un fallo previo a la confirmación deja la transacción
abortada por IDB o un journal preparado descubrible por
`listarOperaciones`, sin modificar el catálogo.

Para confirmar se releen y verifican ambos objetos, journal y
revisión base, y en otra transacción estricta CAS del registro
completo se comprueban bytes exactos, propiedad y estado. **La
publicación del catálogo nuevo y estado `confirmado` están en la
misma transacción IDB.** `recuperar` distingue preparado aplicable,
preparado obsoleto y confirmado; no confirma automáticamente.
Repetir confirmación de un journal confirmado no incrementa la
revisión ni repite la escritura. El staging de un CAS perdedor se
conserva. Los objetos se añaden exclusivamente y nunca se retiran,
ni siquiera si quedaron huérfanos. Cotas del laboratorio: 64
archivos/1 MiB por catálogo, 128 objetos/8 MiB y 64 operaciones
globales en este namespace; cuando se alcanza la cota se rechaza,
no se inventa recolección o borrado de objetos.

```sh
node --test prueba-escritor-snapshot-fixture.mjs prueba-lectura-editor-snapshot.mjs prueba-fuente-snapshot-build.mjs prueba-documentos-editor.mjs
CHROME=/ruta/chromium node prueba-escritor-snapshot-fixture.cjs
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-escritor-snapshot-fixture.cjs
```

Resultado: 15/15 Node incluidas regresiones. Chromium escritorio y
táctil emulado: se instala catálogo revisión 0; renombrar a `c.txt`
conserva documento/blob (rev1). El escritor genera el objeto de
edición desde bytes nuevos reales, no una referencia presembrada;
se cierra la pestaña después de confirmar la fase preparada, antes
del CAS. Otra ventana descubre el journal y comprueba que el
catálogo y lectura anterior no cambiaron. Una segunda edición
compite por la misma revisión; sólo una confirma rev2. Se cierran
ambas pestañas y se reabre otra: journal ganador confirmado,
perdedor preparado no aplicable; repetir confirmación ganadora
no incrementa la revisión. El editor/explorador y procesador
BuildService leen la revisión nueva del mismo UUID, con BOM/CRLF
exactos y digest diferente. Los cuatro objetos (manifiesto, fuente
original y dos ediciones reales) siguen presentes; el UUID del
documento se conserva. No se creó ninguna entrada OPFS. No
se ejecutó un nuevo compilador en este bloque.

Los cierres son observados después de transacciones confirmadas,
no una certificación ante pérdida de energía ni un intento de
simular un fallo físico. La exclusión es de IDB, no protege frente
a código externo que altere directamente la base; el verificador
de huella/identidad detecta inconsistencias observables. El
certificado v2 se refiere al contexto aislado del fixture. **No
reemplaza el proveedor OPFS v1**, ni demuestra atomicidad entre
OPFS e IDB en datos reales. Para ese proveedor futuro se necesita
un staging cooperativo verificable con propiedad durable y
referencias inmutables, recuperación y CAS de publicación, sin
afirmar exclusividad nativa de OPFS; los consumidores reales deben
negociar versión de almacenamiento y el DocumentStore necesitará
token de identidad/revisión y manejo de conflicto coherentes.
No se activa el escritor ni renombre en producción.

## DocumentStore real conectado al escritor v2 mediante contrato explícito

`documentos-snapshot-fixture.mjs` monta la fachada existente
`crearDocumentosEditor` con un adaptador de almacenamiento fixture
v2. Se usa el mismo UUID de proyecto; el escritor conserva un UUID de
documento distinto del blob. Se inyectan locks exclusivos y canal
BroadcastChannel en namespace fixture, no los del editor real.
Se abre una ruta lógica existente, se lee su referencia y bytes
coherentes, se usa `bytesTexto` canónico y se conserva BOM/CRLF.
No crea archivos ausentes, no guarda manifiesto, y `escribir`
físico rechaza; sólo el guardado versionado está habilitado.

El contrato antiguo divide `fs.escribir(ruta,bytes)` y registro de
revisiones `leer/guardar`; dos pasos independientes no son una
publicación CAS de revisión. Para resolverlo se añade el gancho
opt-in `fs.escribirVersionado(ruta,bytes,meta)` al adaptador
canónico y exporta `revisionConHuella` (mismo cuerpo). El
proveedor físico anterior no implementa el gancho y conserva su
comportamiento. Para el proveedor v2 la base de revisión generada
es el UUID del nuevo blob que se guarda con `add` exclusivo. El
CAS publica ese UUID junto con los bytes del nuevo objeto y
journal confirmado; la revisión de DocumentStore se deriva de ese
blob y la huella canónica del texto fresco. El registro
`revisiones.leer` no consulta otra tabla: usa exactamente la foto
de lectura bajo candado; `guardar` sólo coteja lo ya confirmado.
Tras readback, el gancho versionado exige revisión canónica
exacta además de bytes coincidentes, antes de que DocumentStore
marque guardado o envíe aviso. Una discrepancia deja el borrador
sucio y falla cerrado (prueba Node). La generación de UUID no
reemplaza una clave existente: `add` aborta la transacción ante
colisión.

```sh
node --test prueba-documentos-snapshot-fixture.mjs prueba-documentos-adaptador.mjs prueba-documentos-editor.mjs prueba-documentos-proyecto.mjs prueba-escritor-snapshot-fixture.mjs prueba-lectura-editor-snapshot.mjs prueba-fuente-snapshot-build.mjs
CHROME=/ruta/chromium node prueba-documentos-snapshot-fixture.cjs
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-documentos-snapshot-fixture.cjs
```

Resultado: 65/65 Node incluidas regresiones y los dos casos
versionados (éxito sin escritura física; rechazo de revisión
incorrecta con bytes correctos). En ambos perfiles Chromium,
dos fachadas reales abren el mismo documento tras renombrarlo
antes de abrir pestañas. Ambas editan, A guarda, B recibe un
aviso real y detecta conflicto sin perder texto local. B no
puede guardar mientras el conflicto esté pendiente. Se cotejan
guardado y lectura fresca de A, y la captura compartida de
BuildService sobre revisión 2. A realiza otra edición y su
CAS confirma durablemente; se cierra la pestaña justo después
de que el backend confirma y antes de que DocumentStore reciba
la respuesta. B conserva su borrador conflictivo, puede releer
la versión final y el journal indica confirmado. Una tercera
ventana abre la misma ruta, UUID de proyecto y documento,
reconstruye la revisión desde el nuevo blob confirmado sin
marca localStorage ni aviso de A, y ve bytes exactos. El lector
y procesador BuildService coinciden con revisión 3 (hash
previo `d7e776727bf53b41a2872963ec4ade71502642239c4b584b269443d8850c97d5`,
actual `c238dd20c118fdf17a05aa0555e0cf25d6245faeb05b43bdfdb5a7e0b242ccff`
en ambos perfiles). No se ejecuta compilación en este bloque; no
se crea entrada OPFS, no se monta UI real.

La fachada indexa documentos por ruta, no UUID de documento. El
ensayo **no** renombra durante una sesión con pestañas abiertas:
faltan remapeo de cursor/scroll/selección por identidad estable,
IME/autoguardado en la mutación de catálogo y protección de
borradores ante un renombre externo. Tampoco implementa
descubrimiento automático de journal ni aviso persistente tras
cierre (la nueva lectura reconstruye la revisión y el usuario
conserva su decisión de conflicto). Los locks y el catálogo
fixture son cooperativos, no una certificación del resto de
clientes. No hay cambio del proveedor OPFS por defecto, ni
registro editable real, ni transición automática a v2.

## Selección de proveedor y transición de una copia importada (fixture)

`seleccion-proveedor-fixture.mjs` ensaya la transición sobre un UUID
sintético **registrado por el importador oficial**. Exige versión de
selector 1, certificación explícita de ámbito y exclusión de editores
cooperativos con `crearGuardaPresenciaRenombre` real. Debajo adquiere
el candado UUID existente mediante `conCapturaGuardada`. No escribe
en OPFS, no mueve, elimina ni sustituye el árbol previo. La captura
de fuentes guardadas del importador se valida contra los límites de
v2; cualquier directorio vacío o nombre no representable aborta
(no se descarta silenciosamente). Las fuentes capturadas excluyen
según las reglas canónicas salidas/metadata privada: este ensayo
no migra esos espacios, ni pretende que la copia v2 sea un
sustituto completo de un proyecto real.

El registro selector se guarda en otra base **exclusiva del fixture**,
con una operación UUID, huella de inventario (ruta, longitud, SHA),
fase y proveedor. Sus cambios CAS exigen transacción IDB estricta
y confirmación `oncomplete`. Estado inicial/puntero no confirmado
se lee como físico *solamente* a través de la API versionada y
certificada. La transición ocurre así:

1. Confirma journal `intencion` antes de instalar candidato.
2. Instala el catálogo/objetos v2 del **mismo UUID** con marcador
   de instalación de la operación (nuevo campo opcional del
   almacén fixture v2, no modifica sus instalaciones previas).
   Los registros de objeto inicial poseídos por esa operación se
   verifican junto con sus digests. Si ya existe un candidato sin
   journal o incompatible, no se adopta ni sobrescribe.
3. Relee catálogo/objetos y coteja exactamente todas las entradas
   y bytes con la captura OPFS; persiste catálogo esperado y
   `preparado` bajo CAS. Aún selecciona físico.
4. Revalida origen y candidato bajo la misma exclusión, cambia el
   puntero a v2, fase `confirmado` mediante CAS, y espera commit
   IDB. Seleccionar explícitamente v2 devuelve el host v2
   certificado y verifica su instalación; si falta no vuelve al
   nombre físico. Nunca activa ningún selector de Studio.

Hay recuperación explícita: repetir preparación con el mismo
journal de intención revalida origen e instalación (no vuelve a
crear UUID/objetos); un candidato ya preparado vuelve a verificar
y espera confirmación explícita. El cambio del origen invalida
la confirmación, conserva tanto el puntero original como el
candidato. Seleccionar después de un commit durable no requiere
que la ventana que inició la operación siga viva.

Las bases del selector y escritor **no son una transacción
atómica entre sí**. En este ensayo se serializan con ámbitos
certificados, presencia exclusiva y candado UUID. No se puede
afirmar que un cliente antiguo o código no cooperativo no acceda
directamente a OPFS o IDB. El puntero no está conectado al
registro real, y la comprobación de la copia histórica sigue
funcionando después de confirmar. Para una transición de
producción es necesario versionar ese registro real y dar a todos
los consumidores la única selección sin fallback, impedir clientes
antiguos/no cooperantes de escribir cuando se activa la versión
nueva, y coordinar una publicación de catálogo/selector transaccional
o recuperación inequívoca bajo exclusión real. También faltan
metadata privada, nombres especiales y directorios vacíos del
modo general, remapeo/IME y avisos tras cambios de proveedor.
No se afirma durabilidad física de dispositivo ni se habilita UI.

```sh
node --test prueba-seleccion-proveedor-fixture.mjs prueba-escritor-snapshot-fixture.mjs prueba-documentos-snapshot-fixture.mjs prueba-documentos-adaptador.mjs prueba-documentos-editor.mjs prueba-documentos-proyecto.mjs prueba-lectura-editor-snapshot.mjs prueba-fuente-snapshot-build.mjs
CHROME=/ruta/chromium node prueba-seleccion-proveedor-fixture.cjs /ruta/paquete-studio
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-seleccion-proveedor-fixture.cjs /ruta/paquete-studio
```

Resultado observado: 66/66 Node; Chromium escritorio/táctil
emulado ambos pasan. Paquete preconstruido con importador y
editor UUID reales: la plantilla sintética importa 14 entradas
(6 archivos); un editor con borrador sucio bloquea la preparación
y conserva el borrador y bytes guardados. Se cierra el editor;
durante preparación se cierra la ventana justo después de
instalar candidato y antes de preparar el puntero. Otra ventana
recupera intención, valida mismos IDs y bytes, confirma preparado
y verifica que el selector sigue físico. Después se cierra
justo tras confirmar CAS del puntero v2, antes de entregar
respuesta; una nueva ventana selecciona v2, conserva UUID,
marcador/identidades documentales y blobs únicos, y verifica
todas las entradas exactas. Se comparó árbol OPFS completo
antes/después (incluidos bytes y timestamps), intacto. Una
segunda copia sintética cambia una fuente del mismo tamaño
después de preparar: confirmar se rechaza y puntero permanece
físico; los datos alterados deliberadamente no se reparan ni
sobrescriben. Un lector desconocido y la certificación ausente
se rechazan. El lector histórico aún accede al árbol antiguo
intacto: no se disfraza como frontera global. Regresión
adicional del DocumentStore real de fixture pasa en escritorio.
Ningún proyecto del usuario ni servicio externo se abrió.

## Sesión nueva de editor por proveedor v2 (frontera de componentes)

`sesion-editor-proveedor-fixture.mjs` ensaya un proyecto **nuevo**
del escritor v2, con UUID del fixture, sin importación/migración de
una copia OPFS. Requiere versión explícita 2, certificado de ámbito
y un lease exclusivo de sesión por UUID; otra sesión de interfaz
queda vetada. No se afirma exclusión de clientes ajenos. Usa la
fachada DocumentStore del bloque anterior, inventario real
`crearInventarioCopia` y la misma captura/huella de exportación
ZIP y BuildService. Durante una operación asíncrona la sesión
no admite otra edición, composición ni navegación; mantiene
operaciones de guardado manual, no simula autoguardado.

Para renombrar, antes del CAS exige que no haya composición activa
ni documentos sucios/conflictos/pendientes/guardando/error. Identifica
la entrada del catálogo por UUID de documento. Después de que el
proveedor confirma, exige que UUID de documento, blob y huella
permanezcan, y remapea la pestaña abierta sólo después de releer
origen ausente y nuevo destino con misma revisión y texto. El
método `remapearRutaLimpia` del almacén puro conserva el mismo
estado interno de documento, ruta del historial en memoria, orden
de pestañas, activa, selección y scroll; falla cerrado si hay un
documento ocupado, ruta destino abierta o texto/revisión diferentes.
La fachada adaptadora requiere `fs.remapeoVersionado:true`
(se añade sólo al proveedor fixture). El adaptador OPFS antiguo
no lo ofrece. El método no modifica archivos ni historiales
persistidos. Si falla el remapeo tras CAS, la sesión queda
bloqueada y requiere reapertura; no intenta revertir el catálogo
ni borrar nada. El inventario se reconstruye desde catálogo,
no se añade el nuevo nombre dejando el antiguo visible.

### Prueba de componentes, no página alternativa

No se monta el editor completo `editor-copia.mjs` para un
proyecto lógico: esa página todavía abre `abrirArchivosEditables`
directamente, registra la apertura OPFS, enlaza dependencias/firma,
usa importación PNG/lectura de imagen/diseño, SDK/última APK/build,
exporta por `exportarCopiaGuardada` físico y tiene vigilancia del
inventario centrada en añadir PNG. Fingir esos métodos sería
degradar funcionalidad. En su lugar, la prueba monta el **componente
real `montarArbolArchivos`**, con el inventario canónico, la fachada
DocumentStore real y las funciones existentes
`posicionCampoEditor/restaurarCampoEditor`. Los botones/textarea
mínimos del harness son controles de prueba; no constituyen otra
UI de producto. El modelo de pestañas es el real de DocumentStore;
no se monta el renderizador completo de pestañas/diseño.

```sh
node --test prueba-sesion-editor-proveedor-fixture.mjs prueba-documentos-adaptador.mjs prueba-documentos-editor.mjs prueba-documentos-proyecto.mjs prueba-documentos-snapshot-fixture.mjs prueba-seleccion-proveedor-fixture.mjs
CHROME=/ruta/chromium node prueba-sesion-editor-proveedor-fixture.cjs
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-sesion-editor-proveedor-fixture.cjs
```

Resultado: 61/61 Node incluidas regresiones. Chromium escritorio y
táctil emulado: click/tap reales del explorador abren dos archivos;
se edita y se verifica veto de renombre con borrador intacto,
se guarda, se simula el evento de inicio de composición y se
verifica el veto (no prueba de IME físico). Luego concluye composición,
se confirma el CAS de nombre, conserva identidad documental/blob,
orden de pestañas, activa y selección [1,5], historial disponible
para deshacer, el explorador ya no muestra nombre viejo y marca
activo el nuevo. Prueba Node adicional comprueba scroll y deshacer
del historial preservados y rechazo de proveedor legacy. La
captura ZIP y huella BuildService corresponden a la misma revisión
2, recurso con nombre y bytes nuevos, sin nombre anterior.
Hash de fuentes BuildService
`41db47c6587a23e43803cc23f57bb1abbb8045c7835a7aef10ecce9267590826`
en ambos perfiles. No se ejecutó un compilador ni se creó OPFS.
Otra sesión fixture simultánea se rechaza.

Queda pendiente un punto de entrada real con proveedor versionado que
pueda cubrir **todos** los servicios de editor-copia, incluido
inventario/explorador con eliminación por identidad sin recreación
de controles, persistencia de vista/divisiones con remapeo, y
coordinación de borradores/IME en varias sesiones sin exigir lease
único. La selección no la puede determinar un parámetro de URL
ni una clase de CSS; debe provenir de un registro de proyecto
versionado y verificado. No hay producción ni UI pública nueva,
ni renombre real habilitado.

## Frontera en la página real editor-copia

`proveedor-editor-copia.mjs` extrae la selección de proveedor,
apertura e instancia de DocumentStore, y registro de apertura. La
implementación de producto es estática: llama al mismo
`abrirArchivosEditables`, `crearDocumentosEditor` y
`registrarAperturaProyectoEditable` del proveedor OPFS registrado.
No interpreta parámetros, flags de URL ni datos de almacenamiento
para elegir otro proveedor. Se añade el módulo al servidor y
precache offline. La página real usa la frontera; las llamadas y
capacidad del proveedor físico se conservan.

La prueba sirve la página **editor-copia.html real**, sustituyendo
solamente desde el servidor local del test el módulo estático de
selección por `proveedor-editor-copia-fixture.mjs`. Ese módulo
acepta exclusivamente el UUID sintético instalado de v2, toma
lease de una única página y no toca OPFS ni registro de proyectos.
No se publica en el shell real ni se agrega al precache. No
consulta un parámetro de UI para activarse. La fachada real
DocumentStore abre, lee, edita, guarda, observa revisiones y
remapea, con el escritor v2 de fixture. La página conserva sus
controles reales, pestañas, árbol, editor, guardado, selección
y avisos; no se duplicó la interfaz.

En modo **sólo fixture** el editor muestra un aviso explícito y
deshabilita búsqueda de texto/recurso, división, SDK, diseño/PNG,
dependencias, ZIP de la página y compilación. Esas funciones aún
tienen accesos directos a OPFS o servicios reales, no se simulan
ni se declaran migradas. La descarga textual guardada puede leer
el archivo fixture exacto. El botón de renombrar de laboratorio
sólo existe en este modo (el proveedor real lo omite): exige
ruta limpia sin IME/borradores, verifica el token de revisión y
blob y, tras el CAS del catálogo, remapea la pestaña existente
con DocumentStore y recompone el inventario/explorador, conservando
la selección activa. Si tras CAS falla el remapeo o reconstrucción,
se bloquea la vista fixture hasta recargar. No se intenta deshacer
un CAS por copia/move destructivos.

```sh
CHROME=/ruta/chromium node prueba-editor-proveedor-fixture.cjs /ruta/paquete-studio
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-editor-proveedor-fixture.cjs /ruta/paquete-studio
```

Ambos perfiles Chromium pasan sobre el HTML de editor real:
abrir dos rutas, teclear un borrador, veto de renombre hasta
guardar, guardado real, evento de composición simulado y veto,
renombre limpio conserva UUID de documento/blob, pestaña activa
y selección [1,5], sustituye ruta en el explorador y lista real.
Una edición externa de fixture sin aviso deja la vista obsoleta
y el renombre se rechaza (sin cambiar el catálogo); un segundo
DocumentStore de fixture envía aviso real, el editor marca
conflicto y retiene el borrador sin permitir guardarlo. No se
crearon entradas OPFS. Los cierres/IME no son pruebas físicas.

Falta conectar las operaciones que aún se deshabilitan en el
fixture, integración completa de divisiones/vistas persistidas
por identidad y negociación de varias páginas con borradores
ante renombre, y un selector real certificado de proveedor.
**No hay activación en el producto ni publicación de proyecto
real**. La prueba integral legacy del editor se ejecuta por
separado sobre un paquete previo con los módulos modificados
y precache actualizado; su gate de paquete oficial sigue siendo
responsabilidad de integración, no de este fixture.

Los proveedores de laboratorio `*-fixture.mjs` y este documento se
excluyen además de `git archive` mediante `.gitattributes`, porque el
script de paquete Web archiva todos los archivos rastreados antes de
podar las pruebas por nombre. Los checkouts de CI conservan los
módulos para sus pruebas y superposiciones locales. Sólo el selector
estático OPFS de producto entra al grafo público/precache.

## Servicios ZIP y compilación Debug en la página fixture real

La frontera de proveedor añade `exportar()` y `cargarBuild()`.
El proveedor OPFS predeterminado llama a los mismos módulos
`exportar-copia-opfs.mjs` y `build-copia-opfs.mjs` existentes:
sin cambios al registro/publicación legacy. La página conserva
sus botones, detalles, feedback y descarga; en el proveedor v2
de fixture se conectan únicamente ZIP y debug de sesión verificados.
No se habilitan gestor SDK, firma release, dependencias, diseño/PNG,
emulador, división ni búsqueda en todo el proyecto.

`servicios-editor-proveedor-fixture.mjs` usa el escritor v2,
`capturarLecturaMapaFixture`, la inspección de huella canónica
`inspeccionarCopiaGuardada` (envoltura de la misma función interna de
migración, no duplica su algoritmo), `leerCopiaVerificada` y
`abrirFuenteSnapshotBuild`. Antes y después de la operación
comprueba vigencia de la captura, identidad de proyecto y referencias
exactas de cada documento abierto, revisión derivada del blob y
bytes de texto guardados. Borradores/conflictos/guardado pendiente
vetan; una pestaña limpia que no recibió un aviso y quedó obsoleta
también veta antes de generar o entregar el archivo. No basta un
hash de contenido ni se interpreta la ausencia de un aviso como
actualidad.

El ZIP se entrega con el escritor/nombre canónico y nombres
lógicos; no incluye objetos privados. Para compilar se requiere
exclusivamente un JAR API34 local presembrado por el test, con
tamaño y SHA-256 cotejados con el descriptor canónico. Sigue la
validación de manifiesto/SDK y materializa la fuente compartida
en staging descartable propio, dentro del namespace fixture y
con **mismo UUID** en la raíz del trabajador. Usa el hospedador,
`crearSolicitudBuild`, argumentos BuildService, creación de
clave debug temporal, compilación, `verify` y
`crearArtefactoBuild` existentes. Sólo tras verificación y
vigencia conserva el Blob en memoria de la sesión; descarta el
staging y no altera el árbol virtual real, ni publica APK ni crea
registro durable o historial de APK. La descarga vuelve a verificar
SHA exacta y revisión actual. La comparación de fuentes usa la
misma función de revisión BuildService. Una APK de otra sesión,
o revisión obsoleta, no se entrega. Si no hay SDK presembrado se
ofrece ZIP pero no compilación, sin descarga automática ni enlace
al gestor de SDK de producción. La exclusión de distribución
`*-fixture.mjs export-ignore` también cubre este módulo.

```sh
node --test prueba-inspeccion-copia-guardada.mjs prueba-migracion-proyectos.mjs prueba-servicio-build.mjs prueba-fuente-snapshot-build.mjs prueba-lectura-mapa-fixture.mjs
CHROME=/ruta/chromium GOOGLE_JAR_34=/ruta/android.jar node prueba-editor-proveedor-fixture.cjs /ruta/paquete-studio
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium GOOGLE_JAR_34=/ruta/android.jar node prueba-editor-proveedor-fixture.cjs /ruta/paquete-studio
CHROME=/ruta/chromium node prueba-editor-proveedor-fixture.cjs /ruta/paquete-studio
```

Resultados observados: 39/39 Node; Chromium escritorio/táctil
emulado con API34 exacto ambos **compilan y verifican un APK real**
mediante los botones de la página existente. Después de guardar
y renombrar `a.txt` a `c.txt`, el ZIP descargado coincide en ambos
perfiles SHA-256
`15ee01e0c5ad83d5ce66f8d6ee20e8720ad65d26837f6c83edec04cf7a4466d9`.
El APK descargado contiene el recurso `res/raw/c.txt` con los
bytes editados exactos y no `a.txt`. La UI muestra la SHA real y
la comparación de fuentes guardadas coincide. APK escritorio
`3c406469a12bfa2c54f52de038ca8b2f3a47824567f1da40e4066481198bad2d`,
táctil
`4183f419c9139e977f95666e30cc8720cea972433585a24451602923f63964a7`
(claves temporales distintas). Se verifica veto de ZIP/build
con borrador/conflicto y también con pestaña limpia obsoleta
tras commit externo no anunciado; staging final vacío y no hay
raíz OPFS real de proyectos. Caso sin SDK pasa: ZIP exacto,
build no disponible.

La ficha APK reveló un problema móvil al desplegar hashes largos:
en pruebas anteriores el toque del botón de comparación quedaba
interceptado por otros elementos. Se acotó el texto sin espacios
de `dd` y el botón a la anchura de la ficha, con altura mínima
44px en la hoja de la página independiente. En el gate táctil
final el ancho de scroll de raíz coincide con su ancho visible,
`elementFromPoint` en el botón coincide y el tap real funciona.
No se usa clic forzado ni se ocultan datos. No se ejecutó el APK
en dispositivo real; el emulador sigue deshabilitado en fixture.
No hay publicación ni transición a proveedor real de usuario.

## Registro persistente para proyectos nuevos v2, sin migración

Se elimina el UUID fijo de la prueba de página real. El módulo
`registro-proyectos-v2-fixture.mjs` define un registro de proyectos
nuevos explícito y separado, con versión de registro 1 y versión de
lector v2. Sólo el servidor de prueba que sustituye estáticamente
`proveedor-editor-copia.mjs` usa este registro. El hash de URL
identifica una entrada existente, **no** elige proveedor, crea
registro ni convierte una raíz legacy. El módulo predeterminado
OPFS permanece byte a byte sin cambios. Los nuevos módulos fixture
siguen excluidos de `git archive` por atributo.

- El método `crearDesdeZip` usa el importador de fuentes canónico
  `leerProyectoZip`: manifiesto/API y filtros de entradas privados
  habituales. Valida que el inventario sea representable en v2,
  incluyendo directorios derivados, rechaza directorios vacíos,
  nombres fuera de ámbito y cotas excesivas (64 archivos, 1 MiB).
  Genera el UUID y la identidad con el constructor canónico,
  sin aceptar UUID ni proveedor de los datos importados. Conserva
  fecha, nombre, paquete, ajustes y raíz canónicos en el registro.
- Confirma una reserva `pendiente` en IDB estricta con operación
  UUID, huella exacta de inventario y bytes de preparación acotados
  (máximo 8 registros de laboratorio). Instala catálogo y objetos
  v2 mediante el marcador durable de la operación, verificando
  propiedad, identidades y bytes de todas las entradas. Bajo un
  candado exclusivo de creación por UUID, el CAS pasa a `listo`
  solo si candidato y reserva coinciden; sustituye los bytes
  temporales del registro por metadata del catálogo inicial.
  Ninguna operación abre/toca el árbol OPFS ni registro legacy.
- `listar` permite descubrir la reserva sin tener el UUID en una
  respuesta perdida. `reanudar` recupera la misma reserva o
  verifica un registro listo; no crea otro UUID ni adopta un
  candidato ajeno. `seleccionar(id,2)` requiere registro listo,
  versión y certificado explícitos, valida instalación/proveedor
  del catálogo y su propiedad; en revisión 0 coteja el catálogo
  inicial exacto, y para revisiones posteriores revalida los
  objetos actuales con el escritor. Si no existe registro listo
  o candidato verificable no hay fallback a legacy.
- La reserva y el escritor son dos bases IDB coordinadas por
  protocolo de laboratorio. No se afirma transacción global entre
  las dos ni protección de código ajeno al protocolo certificado.
  El backend real de nuevos proyectos de Studio todavía registra
  OPFS; no se expone aquí selector nuevo a la persona.

```sh
node --test prueba-registro-proyectos-v2-fixture.mjs prueba-inspeccion-copia-guardada.mjs prueba-escritor-snapshot-fixture.mjs prueba-migracion-proyectos.mjs prueba-documentos-snapshot-fixture.mjs prueba-servicio-build.mjs
CHROME=/ruta/chromium GOOGLE_JAR_34=/ruta/android.jar node prueba-editor-proveedor-fixture.cjs /ruta/paquete-studio
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium GOOGLE_JAR_34=/ruta/android.jar node prueba-editor-proveedor-fixture.cjs /ruta/paquete-studio
CHROME=/ruta/chromium node prueba-editor-proveedor-fixture.cjs /ruta/paquete-studio
```

Resultados locales: 41/41 Node. Chromium escritorio y táctil
emulado con SDK34 exacto, y escritorio sin SDK, pasan. Se crea
un proyecto sintético por ZIP canónico; durante la creación se
cierra la ventana después de instalar candidato pero antes de
confirmar registro. La página real con UUID pendiente rechaza
abrirlo. Otra ventana descubre reserva, reanuda y se cierra
después de confirmar listo antes de entregar respuesta. La
siguiente selecciona la identidad exacta y el mismo UUID.
Un catálogo v2 preexistente no registrado (creado sólo por el
test) no abre en la página; un lector de versión anterior también
queda vetado. Se prueban abrir/editar/guardar, renombrar, ZIP,
build real Debug con SDK exacto, conflicto y cierre/reapertura
de la página real con identidad persistida (fecha incluida),
documento estable y revisión 4. El borrador conflictivo del
test se abandona explícitamente al cerrar para verificar la
reapertura de los datos durables, no se simula recuperación de
ese borrador. ZIP SHA-256 exacto en ambos perfiles
`15ee01e0c5ad83d5ce66f8d6ee20e8720ad65d26837f6c83edec04cf7a4466d9`,
APK de escritorio
`17eaf5ecbbad527555920f144d2805a4573606671cbf89cf4f76cb943990476a`,
táctil
`e524e69b2d538773187a40384a29556bde612f572e59c04f2c8366b71dbeee07`.
Son APK locales verificadas de sesión con claves distintas, no
publicadas. El test verifica recurso renombrado exacto, sin nombre
antiguo, protección dirty/conflict/stale, staging vacío y ausencia
de raíz OPFS de proyectos reales. Caso sin SDK exporta ZIP y
mantiene compilación no disponible. No hay migración ni activación
del proveedor experimental en distribución.

## Frontera de selección y prerrequisitos de un nuevo proveedor de producto

La selección de un backend no es un parámetro de URL. El UUID identifica un
reclamo persistente; dos reclamos para el mismo UUID, una reserva pendiente,
papelera, versión de lector desconocida, error de lectura o identidad distinta
al abrir son motivos de rechazo, nunca de fallback. El contrato neutro
`selector-proveedor-proyecto.mjs` consulta ambos registros inyectados y
`registro-proveedor-proyecto.mjs` aporta persistencia IDB con exclusión de
clave, cota y CAS estricto. No interpreta los datos ni abre el almacenamiento
de archivos; el validador, namespace, permiso de acceso y transiciones son
dependencias explícitas del código que lo construye. Las capacidades se
evalúan como un prerrequisito declarado, **no constituyen una certificación**
de compatibilidad. Sólo el servidor aislado de pruebas conecta el selector
al registro v2, en modo laboratorio; el archivo público
`proveedor-editor-copia.mjs` permanece idéntico. Los módulos neutros todavía
se excluyen del archivo distribuido hasta que se conecten los servicios reales.

Se añadió el lector no destructivo `leerReclamoProveedorLegacy` al registro
canónico de OPFS. Una fila pendiente o en papelera sigue reclamando su UUID;
el reclamo tampoco desaparece si falta la carpeta OPFS. La apertura real
tiene que verificar el estado y la raíz de nuevo. Esto resuelve la diferencia
entre ausencia de proyecto y fallo de apertura que
`leerContextoProyectoEditable` (por diseño existente) no puede expresar.
No cambia ninguna función legacy ni escribe sus filas.

Bloqueantes concretos antes de publicar siquiera un proveedor opcional para
proyectos nuevos:

| Contrato | Ubicación actual | Evidencia v2 y pendiente |
|---|---|---|
| Identidad, creación ZIP/plantilla, listado, apertura, renombrar proyecto, papelera | `proyecto-editable-opfs.mjs`, `proyectos-inicio.mjs` | El registro fixture persiste identidad ZIP; la plantilla real genera OPFS. Falta reserva UUID común a ambos tipos, listado/estado durables, duplicación, modificación de metadatos y papelera v2. No confundir selección con migración. |
| Lectura/edición, árbol, ruta y renombre de archivo | `proveedor-editor-copia.mjs`, `documentos-editor.mjs`, `editor-copia.mjs` | Página real de laboratorio prueba estas acciones, CAS y docID. Falta promover backend con cota de producto y recuperación de borradores/sesiones, evitar modo fixture y exponer capacidades granulares; alta/baja de archivos y directorios vacíos aún no representables. |
| Búsqueda, lote, renombre XML | `busqueda-texto-copia.mjs`, `reemplazo-lote-copia.mjs`, `renombre-recurso-copia.mjs` | El índice y las reglas puras existen; conectar captura versionada, revalidación y aplicación íntegra de un lote, no aceptar escrituras parciales. |
| Diseño, imágenes | `diseno-copia.mjs`, `recursos-diseno-copia.mjs`, `visor-png-copia.mjs` | Los componentes comparten DOM, pero el proveedor real lee OPFS. Falta lectura binaria y snapshot de recursos en v2, comprobar diseño y sus cambios sobre la misma revisión. |
| SDK, dependencias y lock | `catalogo-sdk.mjs`, `dependencias-copia.mjs`, `proyecto-editable-opfs.mjs` | SDK34 fixture sembrado exacto, no administrador real; falta selector y verificación de SDK canónicos, dependencias/lock por transacción de revisión, procedencia, aviso a DocumentStore y cotas. |
| ZIP, Debug, Release/AAB | `exportar-copia-opfs.mjs`, `build-copia-opfs.mjs`, `firma-release-copia.mjs`, `archivo-release-copia.mjs` | ZIP y APK Debug reales de sesión; no publicación durable, falta pipeline canónico de firma/release y verificación de propiedad/revisión. |
| APK persistente y emulación | `apk-copia-registro.mjs`, `biblioteca-apks-copia.mjs`, `emulador-copia.mjs` | No habilitado en el proveedor fixture; falta registrar artefacto exacto del proyecto y conectar emulador común. |
| Estado, presencia y cuota | `sesion-vista-editor.mjs`, `presencia-editor-renombre.mjs`, `cuota-almacenamiento.mjs` | Cierre/reapertura de catálogo y CAS comprobados; falta recuperación de borradores, compatibilidad con sesiones antiguas, GC de objetos inmutables y cuotas soportadas en producción. |

La lectura de dos registros no es una transacción distribuida. El bloqueo del
selector no certifica exclusión de creador legacy o cliente antiguo. Antes
de activar un proveedor para proyectos nuevos hacen falta un único contrato
durable de identidad/claim en el flujo de creación y revalidación al abrir,
más verificación de los servicios anteriores. Para migración se necesitaría
otro protocolo y no forma parte de esta habilitación. El producto sigue
seleccionando exclusivamente OPFS. No se habilita un modo mediante hash,
localStorage ni valor incluido en ZIP.

Pruebas:

```sh
node --test prueba-selector-proveedor-proyecto.mjs prueba-registro-proyectos-v2-fixture.mjs
CHROME=/ruta/chromium node prueba-selector-proveedor-proyecto.cjs
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-selector-proveedor-proyecto.cjs
```

46 pruebas Node del conjunto selector/registro/escritor/documentos/build,
incluidas las nuevas condiciones de ausencia, registro doble, versión,
capacidades y conflicto. Chromium escritorio y táctil emulado verifican
creación real de un UUID legacy sintético en OPFS, reclamo en papelera,
ausencia de raíz con reclamo retenido, selección consultando ambos registros y
CAS IDB de dos ventanas, reabriendo una tercera. La página real del editor
fixture también pasa en escritorio sin SDK y táctil con API34 exacta, ZIP
`15ee01e0c5ad83d5ce66f8d6ee20e8720ad65d26837f6c83edec04cf7a4466d9`
y APK de sesión táctil
`31fe3b9f05b504b2bccf07849777095824af8baae8ce7a8b210c1525a11ad0ea`.
No se modificó proyecto de usuario, no se publicó artefacto, no se ejecutó
una migración ni se habilitó el proveedor de producto.

## A3: dominio de lectura binaria PNG compartido

Se conectó el visor real existente (no se agregó otro) al proveedor v2
de laboratorio. `crearLecturaPngGuardado` en `visor-png-copia.mjs` es
una frontera neutral: el proveedor resuelve la ruta relativa, valida su
ámbito y abre los bytes; el lector exige extensión PNG, existencia,
captura acotada a 8 MiB y copia binaria inmutable. La validación de firma,
IHDR, dimensiones y decodificación sigue perteneciendo al visor original.
OPFS usa el mismo lector sobre un File físico; se materializa una copia
acotada para que la descarga corresponda a los píxeles vistos aunque otra
ventana cambie el archivo. El proveedor v2 obtiene bytes verificados de una
revisión del catálogo mediante su escritor, no pasa por UTF-8 ni consulta
otra raíz. La fuente explícita de BuildService aporta también
`leerImagen` desde la captura verificada, que conserva su revisión previa
si la versión actual cambia. Una captura anterior no autoriza publicación.

La página de producto conserva OPFS de forma predeterminada. Sólo el
servidor del test reemplaza el módulo proveedor por el fixture. Se declara
`leerPng:true` como capacidad parcial de laboratorio, no
`imagenes:true` ni `diseno:true`: importar/crear recursos PNG, cambiar
inventario y diseño aún necesitan transacción coordinada con el editor.
No cambia `editor-copia.mjs`, los límites del backend de laboratorio ni
la política de selección/publicación.

El test detectó un fallo independiente de selección en la página OPFS
anterior (commit 647053c, mismo control, sin modificar siquiera la imagen):
la posición era [2,7] antes del cierre y [0,0] al volver del visor después
de descargar. Se reprodujo con código legacy intacto. El foco nativo
colapsaba la selección al cerrar. Capturar al abrir no bastaba (la
restauración asíncrona del buscador podía devolver la selección después
de ese instante). La corrección está exclusivamente en el visor:
captura la posición **antes** de cerrar por botón o cancelación, y la
restaura en el mismo textarea si conserva el mismo texto, está conectado
y ningún otro diálogo/control ha reclamado el foco. No mueve el foco de
otras pantallas ni restaura un documento cambiado.

```sh
node --test prueba-lectura-png-guardado.mjs prueba-lectura-editor-snapshot.mjs
CHROME=/ruta/chromium node prueba-visor-png-proveedores.cjs /ruta/paquete-studio
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-visor-png-proveedores.cjs /ruta/paquete-studio
```

21/21 pruebas Node del conjunto focal con regresiones de fuente Build,
selector, documentos y escritor. En Chromium real de escritorio y
perfil táctil emulado, ambos proveedores abren la misma página de editor
(4 combinaciones). Se comprueba aislamiento de UUID con PNG homónimos de
colores y tamaños distintos, píxeles exactos, cambio remoto en A, descarga
de los bytes originales todavía visibles y nueva apertura de bytes
actuales; rechaza SVG con extensión PNG y cabecera de dimensiones
excesivas. El borrador y selección se conservan al cerrar con botón
(desde el buscador) y Escape, incluida dirección inversa. Las pruebas usan
dos proyectos sintéticos por proveedor, no proyectos de usuario. Sin
red externa, migración, activación productiva de v2 ni publicación.

## A3: SDK canónico compartido por identidad de proyecto

Se agregó a `gestor-sdk.mjs` una frontera de lectura
`crearLectorSdkProyecto` para los JAR **ya instalados por el Gestor SDK
existente**. UUID/raíz/API proceden de la identidad verificada del proveedor;
el descriptor se resuelve únicamente contra el catálogo de esa API. Las
rutas provienen del catálogo, no de preferencias o URLs. Inventario y
lectura verifican longitud y SHA-256 exactos; el estado canónico se evalúa
con `crearGestorSdk`, y la selección de build conserva el contrato
`crearSeleccionSdk` existente. No consulta alias, no migra ni importa
archivos en este camino; ante ausencia o daño no se sustituye el proveedor.
El build siempre relee y valida el JAR aunque estuviera en el inventario.
Se mejora también el inventario legado: un archivo de mismo tamaño pero
distinta huella no aparece aunque no fuera la preferencia guardada.

La compilación Debug OPFS y el servicio de compilación de la página v2
fixture consumen ahora esta misma frontera. Se eliminó de los servicios
fixture la dependencia de una carpeta/JAR API34 presembrados: leen las
rutas canónicas del SDK Manager (cualquier descriptor de la API exacta).
No se cambia el proveedor predeterminado ni la escritura/instalación del
Gestor SDK. La UI existente continúa guardando el descriptor por UUID;
la preferencia desconocida/ausente no habilita otro descriptor de manera
implícita. No se declara soporte de todas las APIs ni se añade
`sdk:true` al gate de producto: los artefactos v2 aún son de sesión y la
selección productiva sigue deshabilitada.

El test `prueba-sdk-proveedores.cjs` ejecuta el Gestor SDK real desde el
shell de Studio, importa por su selector de archivo explícito dos JAR
locales de catálogo (Google API34 26.361.808 bytes SHA-256
`6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad`;
APKC API34 3.003.638 bytes SHA-256
`930a1615110a8472d092b2a3bc71b0729c31dc47555fde3c9afa0d9f187ec204`).
Se usa el mismo namespace SDK canónico en ambas páginas reales, la
predeterminada OPFS y la aislada v2 (seleccionada por el servidor de test),
con UUID independientes. No se siembra SDK como parte del producto;
la regresión anterior de editor fixture sólo adapta su setup local a la
ruta canónica para conservar la cobertura preexistente.

```sh
node --test prueba-lector-sdk-proyecto.mjs prueba-gestor-sdk.mjs prueba-catalogo-sdk.mjs prueba-inventario-sdk.mjs prueba-captura-sdk-build.mjs
CHROME=/ruta/chromium GOOGLE_JAR_34=/ruta/google.jar APKC_JAR_34=/ruta/apkc.jar node prueba-sdk-proveedores.cjs /ruta/paquete-studio
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium GOOGLE_JAR_34=/ruta/google.jar APKC_JAR_34=/ruta/apkc.jar node prueba-sdk-proveedores.cjs /ruta/paquete-studio
```

64/64 pruebas Node focales y de regresión, página real de escritorio y
táctil emulado. Sin SDK ambas páginas bloquean la compilación; tras
importar por el Gestor SDK real, las dos fichas válidas aparecen y se
recuerdan elecciones distintas al recargar. Se compilan y verifican APK
Debug reales con Google/OPFS y APKC/v2, se descargan y cotejan huellas.
Un cambio de un byte en el JAR APKC, después de listarlo, bloquea el build
v2 y elimina esa opción al recargar ambas páginas; Google permanece pero
no sustituye la preferencia APKC guardada. El manifiesto del proyecto del
gestor, las preferencias y el otro SDK permanecen intactos. Revisión
adicional de editor fixture sin SDK: ZIP/guardado/renombre/conflicto pasan,
ningún SDK instalado de forma implícita.

APK Debug locales verificadas (escritorio Google:
`6558eb6e7e061ac0019aa09812672ef32e8502d8941cd9d66b07af99af727914`,
APKC: `db6053e8e2e9da8f3de3759f49fb6fd55ef5293ab30cb7b5fe9c22c9bc29b2c0`;
táctil Google:
`d322567ceaca46e13880db6b67e8e334b483efde13d9ba1123bc4a8e7c9431c8`,
APKC: `89dd599ac1c2c1b8e00de65bc1c1d112bba3f7facbdc4f22436bfdc69a982c73`).
Son proyectos sintéticos y artefactos de prueba, sin red externa,
sin redistribuir ningún JAR, sin migración/publicación externa ni activación
del proveedor v2 de producto.

## A3: inventario de dependencias y lock desde el proveedor versionado

Se mantiene una sola página `dependencias-copia.html`, con su modelo
canónico `inventariarDependencias` y la misma interpretación de SHA-256,
procedencia y transitivas declaradas. La nueva frontera
`leerInventarioDependenciasProyecto` exige UUID y raíz de identidad
registrada; acepta captura legacy obtenida bajo candado (sin inventar
contador) o captura versionada con número de revisión y comprobación
de vigencia antes/después de leer las huellas. El proveedor v2 fixture
usa el selector de registro ya existente, captura de mapa lógico y
`inspeccionarCopiaGuardada` / `fuentesVerificadas` canónicas, sin
leer otra raíz OPFS ni usar red.

`proveedor-dependencias-copia.mjs` conserva OPFS de forma explícita;
delegan al mismo código las operaciones de guardar/actualizar lock y
activar dependencias. Sólo el servidor de laboratorio sustituye ese
módulo por `proveedor-dependencias-copia-fixture.mjs`, que ofrece
inventario, filtro y exportación de propuesta, **no escritura**.
La página explica la restricción y deshabilita guardar/actualizar
lock, activación y catálogo. El módulo fixture también rechaza
las operaciones de escritura aunque se le llamara directamente.
No se interpreta el hash de URL como autoridad para cambiar proveedor
ni se activa una opción del producto; el enlace en editor sigue su
comportamiento previo.

La exportación vuelve a capturar, compara UUID, revisión (cuando
existe), hash del lock previo y los bytes de la propuesta. Esto
rechaza un cambio en el lock incluso cuando dos locks corruptos
producen la misma propuesta descriptiva. Un lock corrupto no aporta
coordenadas ni reemplaza nada automáticamente. Un archivo ZIP/JAR
homónimo de otro proyecto no se mezcla. No se afirma que las
transitivas declaradas estén verificadas.

El módulo público se añadió a allowlist de servidor y ambos precaches.
La comprobación del grafo de dependencia encontró una carencia previa
del SW de desarrollo (`android-diseno/vista-xml.mjs`, ya existía
en el precache publicado); se incluyó en desarrollo para que toda la
ruta sea accesible offline. El grafo 23/23 módulos desde la página está
cubierto; no afirma igualdad de toda la lista global de SW. El fixture
no pertenece al grafo público ni se incluye en `git archive`.

```sh
node --test prueba-inventario-dependencias-proveedor.mjs prueba-inventario-dependencias-copia.mjs prueba-plan-activacion-dependencias.mjs prueba-procedencia-lock-copia.mjs
CHROME=/ruta/chromium node prueba-dependencias-proveedores.cjs /ruta/paquete-studio
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-dependencias-proveedores.cjs /ruta/paquete-studio
```

30/30 Node focales y de regresión; Chromium escritorio y táctil
emulado, ambas páginas reales con UUID propios (cuatro combinaciones).
Se cargan JAR sintéticos ZIP válidos de mismo tamaño pero diferente
contenido, recurso y lock exacto. Se prueban filtro, otra identidad,
lock corrupto, descarga exacta offline, cambio de JAR de igual tamaño
rechaza la propuesta anterior, nueva exportación coteja hash, y el
lock y demás UUID permanecen intactos. Se usa modo offline real del
contexto después de cargar la página fixture; no se afirma que el SW
público distribuya el fixture. La prueba legacy existente crea
una única vez el lock y verifica ZIP exacto al navegar offline en
ambos perfiles, con módulo nuevo precacheado; la regresión de
procedencia/lock en escritorio pasa cancelación, stale de dos ventanas,
DocumentStore limpio/conflictivo y corrupción no reemplazada.
No se modifican proyectos de usuario, no hay escritura v2 desde UI,
ni red externa, migración ni publicación.

### Extensión aislada: APK Debug durable de laboratorio

El paso de sesión a registro local de laboratorio usa el registro por UUID
`apk-copia-registro.mjs` y clave nueva add-only `apkc-fixture-debug-v2/claves`.
No importa ninguna clave OPFS del producto. El File de staging se materializa
en un Blob independiente para poder reabrir la clave cuando el staging ya no
existe. La lectura valida tamaño, identidad y digest; si la fila es corrupta
o falta después de publicar, no se genera sustituto.

Todo write del escritor v2 toma `fixture-v2:catalogo:<uuid>`. La publicación
la retiene de forma exclusiva desde la validación de la revisión y la
identidad registrada hasta que termina el commit de IndexedDB de APK; las
lecturas no anidan esa exclusión. El lease de compilación separado impide
generar dos claves en paralelo. No se adquiere el lease de documentos
dentro del de catálogo. La operación de publicación fallida no sustituye
la fila de APK anterior; la clave emitida permanece retenida para reintentar.

Sigue siendo un fixture cargado solamente por el servidor de pruebas, no
seleccionable por URL en el producto; continúa sin ofrecer emulador, biblioteca
del producto ni firma Release. No hay operación externa de publicación.
## A3: activación y lock de dependencias como lote atómico v2 (laboratorio)

El lector v2 anterior era sólo de lectura; el mismo módulo **fixture**
ahora acepta activación local y creación/actualización explícita de lock.
No se habilita el catálogo de red ni se cambia el módulo predeterminado
de OPFS. El enlace de la página de dependencias dentro del editor fixture
sigue restringido y el árbol de editor no cambia aún por altas no PNG
hasta reabrirlo; las nuevas fuentes están en el catálogo versionado,
no en el árbol físico de legacy. No se altera la firma, publicación,
BuildService ni gestión del emulador.

Se mantiene el plan opaco canónico (`planificarActivacionDependencias` /
`revalidarActivacionDependencias`); en v2 incorpora el número de revisión
además de UUID y huella íntegra. Incluso volver a la misma secuencia de
bytes desde otra revisión invalida la aprobación previa. El proceso
adquiere la misma exclusión de documentos por UUID que usa DocumentStore,
obtiene captura verificada, revalida plan y convierte sus salidas a un solo
lote de nuevas rutas y bytes esperados para el descriptor declarado.
**No crea ni sustituye el lock al activar**, ni usa rollback de archivos
físicos. Una transacción IDB estricta revalida catálogo y todos objetos
referenciados, añade blobs propios inmutables, publica la nueva revisión CAS
y añade un recibo con clave de operación exclusiva. Cualquier fallo de
una petición aborta el conjunto entero; no se elimina ningún objeto anterior.
La sustitución preserva docID y cambia sólo blob/revisión. Recibos de lote
separados del journal de edición anterior, con lista y recuperación que
verifica propiedad/huella de objetos. Esto prueba atomicidad del protocolo
cooperativo IDB de laboratorio, no una transacción física OPFS ni
resistencia a caída eléctrica; siguen vigentes 64 archivos/1 MiB de mapa,
128 objetos/8 MiB y 64 journals.

La validación neutral `planificarEscrituraLock` se reutiliza también en las
operaciones OPFS existentes, cuyos mecanismos de escritura y lectura de
confirmación no se cambian. Crear requiere ausencia, actualizar requiere
hash anterior y lock válido más propuesta actual exacta. V2 exige también
la revisión aprobada. Una revisión ajena, bytes distintos o descriptor
corrupto rechaza; no se repara a ciegas. La actualización explícita genera un
lote separado; tras confirmarlo se envía la notificación canónica al
DocumentStore fixture, que relee bajo su lock. Un borrador conflictivo no
se sustituye por el mensaje. Los archivos de usuario y proveedor legacy no
son destinos de las pruebas.

```sh
node --test prueba-lote-dependencias-puro.mjs prueba-plan-activacion-dependencias.mjs prueba-escritor-snapshot-fixture.mjs prueba-inventario-dependencias-copia.mjs
CHROME=/ruta/chromium node prueba-lote-dependencias-fixture.cjs /ruta/paquete-studio
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-lote-dependencias-fixture.cjs /ruta/paquete-studio
```

29/29 Node focales y de regresión. Página real fixture en escritorio y
táctil emulado, funcionamiento sin red después de cargarse:
- Cancelación del plan no cambia catálogo ni contadores IDB.
- Una edición de los mismos bytes en otro archivo cambia revisión y veta
  activación previa; idéntica protección para una revisión de lock aprobada.
- Inyección controlada de `transaction.abort()` al éxito de la petición
  de recibo, después de encolar objetos y catálogo: contador de objetos y
  journal, catálogo y rutas ausentes quedan idénticos. No se simula un
  fallo físico.
- Activación JAR+AAR real de bytes sintéticos ZIP, registro de procedencia
  y todos los recursos aparecen en una única revisión; lock permanece
  byte-idéntico, recuperación del recibo tras cerrar y reabrir observador
  confirma los mismos objetos.
- Actualización explícita de lock conserva docID, cambia blob, se
  refleja de forma automática en editor limpio; en editor dirty genera
  conflicto conservando el borrador y veta guardar. Segunda activación
  tampoco reescribe el lock. Un UUID B crea su propio lock sin rutas del A.
- Regresión de página legacy/fixture de lectura sin red y lock corrupto
  pasa en escritorio. Regresión OPFS de procedencia, cancelación,
  stale de dos ventanas, clean/dirty y ZIP exacto pasa en escritorio.

Sin red externa, migración de proyectos, activación productiva ni
publicación. El segundo candado de catálogo que añade la publicación
fixture se coordina en orden documentos → catálogo; la publicación no
adquiere documentos bajo el candado de catálogo.

### Ciclo de vida y metadatos v2 de laboratorio

El registro del fixture conserva la identidad canónica y un contador
`revisionMetadatos` independiente de la revisión de los archivos. Las filas
v1 anteriores (sin ambos campos nuevos) se leen como activas, revisión cero;
las filas parciales o corruptas se rechazan. No se migra ni se activa ningún
registro real del producto.

`consultarMetadatos(id)` y `listarMetadatos({papelera})` devuelven la identidad,
el estado, la revisión y la clasificación de papelera. Las operaciones
`renombrar(id,{nombre,revision,nombreEsperado})` y
`cambiarPapelera(id,{mover,revision,nombre})` requieren selección vigente
y hacen CAS bajo el lease de catálogo del UUID. El nombre visible se cambia
con el contrato canónico de identidad; no cambia el UUID, package, raíz,
ajustes de SDK ni objetos de documentos. La papelera sólo marca/restaura,
no borra rutas, claves ni APK almacenados. Un no-op de nombre no incrementa
la revisión; toda transición efectiva la incrementa, incluso si el nombre
vuelve al anterior.

El selector no ofrece un proyecto en papelera (registro bloqueado, sin
fallback). Los handles seleccionados están ligados a la revisión que los
creó: se invalida un handle antiguo al renombrar/mover/restaurar. Su
dependencia de locks revalida esa revisión dentro del lease de catálogo:
un escritor que esperaba mientras el proyecto pasó a papelera no puede
confirmar tarde. La prueba Chromium `prueba-metadatos-proyecto-fixture.cjs`
demuestra este caso con tres ventanas, además de CAS concurrente, recarga y
restauración del catálogo y contenido, sin emulador, red ni proveedor real.

## A3: diseño de layouts sobre una captura versionada (laboratorio)

Se habilita la superficie de diseño existente en la página real de editor
fixture. No se agrega un renderer, parser ni almacén de código paralelo.
`capturarDiseno` del proveedor usa la misma captura de mapa, verificador de
huella, fuente BuildService y lector de editor que las otras operaciones
versionadas. La captura ofrece texto, manifest/values e imágenes PNG
fijados a UUID y número de revisión. El borrador abierto de un recurso
puede prevalecer sólo si el DocumentStore conserva la misma base
persistida (blob, revisión con huella y texto guardado verificados);
un recurso conflictivo no se reemplaza por datos de disco. El lector
canónico de recursos mantiene su caché, invalidada al abrir/reabrir,
guardar, cambios remotos y renombre fixture. La página legacy sigue
usando sus lecturas previas y el mismo inspector.

En el renderer existente, antes de mostrar un snapshot fixture se
coteja el documento de layout y la vigencia; los PNG del render se
leen de **ese mismo snapshot**, no del catálogo vivo. Si una mutación
posterior impide verificar la revisión durante la decodificación,
no se publica una mezcla. Si la mutación sucede tras dibujar, queda
un frame anterior coherente: antes de aplicar una propiedad se revalida
explícitamente el snapshot y la revisión del borrador, se rechaza la
operación obsoleta y se solicita reabrir el diseño. Una notificación
de conflicto del DocumentStore limpia la vista y bloquea edición.

La edición de propiedades reutiliza `escribirPropiedad` y
`documentos.cambiarTexto`, con el mismo historial/undo/redo y guardado
manual. No se escribe XML en la captura ni en un segundo estado.
La confirmación de modificación del borrador permanece visible tras el
repintado asíncrono (limitada a misma ruta, texto, revisión, nodo y
propiedad). No se habilitan aún cambios estructurales, arrastre/reorden,
importación de PNG ni escrituras de manifest; permanecen los límites
del proveedor de laboratorio. Sólo se declaran capacidades parciales
`disenoLectura` y `disenoPropiedades`, no la habilitación general de
producto. Los módulos canónicos de diseño/renderer no se modifican.

```sh
node --test prueba-recursos-diseno-versionado.mjs prueba-lectura-editor-snapshot.mjs prueba-lectura-png-guardado.mjs prueba-documentos-snapshot-fixture.mjs
node prueba-manifiesto-diseno-copia.mjs
CHROME=/ruta/chromium node prueba-diseno-proveedor-fixture.cjs /ruta/paquete-studio
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-diseno-proveedor-fixture.cjs /ruta/paquete-studio
```

21/21 pruebas Node focales y de regresión; prueba de manifest legacy
existente PASS. Chromium escritorio y táctil emulado con la página
real, sin red después de la apertura del editor: snapshot real de
manifest exacto de B y rechazo de ruta A, dos proyectos fixture con
recursos/PNG homónimos y colores distintos, un proyecto legacy sin
regresión de render. A usa un borrador values con color y texto
diferentes al guardado; los píxeles de ambos UUID y PNG son exactos.
Aplicar ancho cambia sólo borrador; deshacer/rehacer y guardado
manual verifican bytes del layout; values guardados se conservan.
Cambio remoto PNG sin aviso conserva frame anterior y veta propiedad,
reabrir pinta el PNG nuevo; conflicto real de layout por otro
DocumentStore conserva borrador y oculta canvas. No se afirma
compatibilidad RTL adicional ni se activa proveedor en producción.

### Revalidación de composición con SDK, firma, lotes y ciclo de vida

Integración sobre `c060f3f` (módulo de diseño RTL/inspector de evolución
fijado en revisión Emulator `e97ce676d2b772ce691f5796a0bbabaa33a72946`;
sus seis módulos de diseño y las superficies compartidas se cotejaron
byte a byte con el checkpoint local equivalente). Se generó un sitio
local nuevo con el empaquetador Web fijado `3d78bc079036f0fbedfcfca7956e24d0dfc506d7`
y el artefacto de compilador ya construido `f30ee40f274fd17abe804c23794ea573f889998b`,
27.906.593 bytes SHA-256
`0da1cecb5ed1aadabc1df274ead87c3aa9f4f64443053b8983ffaf94e3810492`;
wasm_exec.js Go 1.24 verificado. No cambia el pin del compilador ni
es la compilación oficial de publicación, no se instala ningún JAR
en el paquete. El árbol público incluye sus módulos de diseño exactos
y excluye los módulos de laboratorio.

32/32 Node y el test de manifest legado pasan en este estado compuesto.
Ambos perfiles Chromium pasan el test de diseño real y ciclo de vida
separado (CAS multiventana, revisión anti-ABA, papelera/restauración,
escritor esperando bloqueo). Se añadió al propio test de diseño el
caso de renombrar por CAS los metadatos del UUID B mientras su diseño
está abierto: el certificado anterior deja de ser válido, la propiedad
no se aplica ni siquiera al borrador, nueva identidad y ruta del mismo
UUID son seleccionables y bytes del layout/revisión 0 intactos.
Esto pasa en escritorio y táctil emulado. El test de lotes de
dependencias también verifica la compatibilidad con la exclusión de
catálogo añadida por el ciclo de vida.

La regresión de editor fixture con SDK Google API34 exacto y el mismo
WASM f30 pasó también en escritorio y táctil: ZIP
`15ee01e0c5ad83d5ce66f8d6ee20e8720ad65d26837f6c83edec04cf7a4466d9`,
APK verificada de escritorio
`43ad8630303d8c882a73eed280f4f9720584f7630f95ba5d99511b5375b338f8`,
táctil
`b935ad58617e49ce5fbc59190db4f0665373401eb3fe82c649a6a7d0082dbdd2`.
Verificación independiente de firma con apksigner, mismo certificado
al volver a abrir, y vetos de publicación/clave dañada/clave faltante/
escritor concurrente mantienen el APK local anterior íntegro. No se
publicó ni se cambió el pin.

### Panel de metadatos del selector de laboratorio

`montarPanelMetadatosFixture(root,{registro})` representa las dos listas
del registro existente (activas y papelera), con enlaces al mismo editor
fixture por UUID. No crea ni abre ninguna base propia, no modifica Inicio
del producto y no decide el proveedor. El módulo y su CSS no pertenecen
al shell ni manifiesto offline del producto; se cargan sólo en el servidor
de prueba. Usa controles nativos, diálogos cancelables con foco restaurado,
estado anunciado y confirmación inequívoca de movimiento reversible.

Cada diálogo conserva la revisión que la persona vio al abrirlo. Si otra
pestaña cambia el registro, las listas se sincronizan, pero el diálogo no
reemplaza su foto CAS ni reintenta automáticamente una acción obsoleta.
Se cierra y abre de nuevo para aceptar el estado nuevo. Mover/Restaurar no
borra archivos, claves ni APK, y los enlaces activos desaparecen al mover.
No ofrece una acción de borrado definitivo.

Pruebas:
`node --test prueba-panel-metadatos-fixture.mjs` (inyección explícita y no
exposición) y `CHROME=… node prueba-panel-metadatos-fixture.cjs <sitio-empaquetado>`
con `APKC_PRUEBA_TACTIL=1` también. El navegador sigue el enlace real desde
el panel al editor-copia del fixture, verifica texto guardado, rechazo CAS,
cancelación, recarga de papelera/restauración, foco y ancho.

### Búsqueda de texto y reemplazo múltiple sobre la captura v2 (laboratorio)

La página de editor real habilita el diálogo de búsqueda existente en el
proveedor seleccionado exclusivamente por el servidor de pruebas. Reutiliza
la fuente verificada de BuildService y el lector de snapshot, con bytes
guardados, lista acotada por UUID, posiciones UTF-16/CRLF/BOM del buscador
canónico y comprobación final de vigencia. El callback de lectura caduca al
salir; las consultas canceladas no muestran resultados tardíos. Si la
captura contiene rutas nuevas todavía no representadas en el explorador,
se pide reabrir en vez de silenciarlas. Un resultado viejo no autoriza
navegación sobre una revisión distinta.

El reemplazo múltiple reutiliza la propuesta y la operación de borradores
del DocumentStore; bajo el orden de candados documentos → catálogo verifica
la revisión capturada, cada archivo seleccionado y su revisión de blob
antes de preparar/aplicar. No sobreescribe el disco ni agenda guardado
automático. El manifiesto sigue siendo de sólo lectura en este proveedor.
El guardado explícito posterior de cada archivo mantiene su propio CAS;
no se afirma un commit único de todo el lote ni se habilita renombre
semántico XML. El proveedor OPFS mantiene su ruta habitual.

Pruebas locales sobre el paquete 86236b8 con módulos del candidato servidos
por el harness local (sin distribución/Pages):

```sh
node --test prueba-busqueda-texto-copia.mjs prueba-reemplazo-lote-copia.mjs prueba-lectura-editor-snapshot.mjs prueba-documentos-adaptador.mjs
CHROME=/ruta/chromium node prueba-busqueda-proveedor-fixture.cjs /ruta/paquete
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-busqueda-proveedor-fixture.cjs /ruta/paquete
```

33/33 Node y Chromium escritorio/táctil emulado: búsqueda de texto guardado
offline (no borrador ni otro UUID), rango UTF-16 de emoji, BOM/CRLF intactos,
vista previa y aplicación a dos borradores sin mutar archivos, deshacer
múltiple, CAS de bytes idénticos a blob nuevo invalida vista y resultado,
borrador propio protegido, manifiesto denegado, captura caducada,
cancelación y ruta ajena. Se comprobó también el diálogo/operación OPFS
en ambos perfiles. No se probó aquí la revisión de un proyecto de usuario
ni se promovió el proveedor.

Revalidación de composición sobre 3bc3164 (pin de estilos 3897a919):
paquete local recién generado versión `3adb7c3c0c07`, Web F30 exacto
(WASM SHA-256
`0da1cecb5ed1aadabc1df274ead87c3aa9f4f64443053b8983ffaf94e3810492`).
El directorio `android-diseno`, WASM y wasm_exec son idénticos byte a byte
al paquete del pin; sólo cambia el editor del host y las marcas generadas
de versión del sitio. El conjunto anterior más recursos versionados pasa
35/35 Node. Ambos perfiles Chromium pasan nuevamente búsqueda/lote
fixture y OPFS, Diseño real de geometría de estilos, propiedades,
recursos PNG, borrador/undo/redo/guardar y veto de revisión/identidad
mientras el diálogo está abierto. Ambas pruebas de metadatos pasan CAS
multi-ventana, anti-ABA, papelera restaurable, escritor pendiente y
preservación UUID/archivos. Las pruebas usan el servidor con módulos
fixture explícitos; el paquete no selecciona el proveedor v2. No es una
publicación de Pages.
### Recuperación de una selección de editor obsoleta

El registro fixture anuncia los cambios de metadatos **después** del CAS;
el anuncio sólo provoca una nueva lectura, nunca autoriza otra selección.
El editor fixture liga un monitor a su UUID, identidad y revisión de
metadatos original. El monitor también consulta al enfocar/mostrar la
página. Si la copia pasa a papelera, cambia de revisión, desaparece o no
puede verificarse, marca esa selección como irrevocablemente obsoleta:
el writer de la generación anterior ya falla cerrado, el editor queda
en lectura y se libera únicamente su lease de página. No se recarga ni se
eliminan borradores; el texto continúa seleccionable para copiar.

Al restaurar, sólo una nueva selección explícita de esa misma UUID y
catálogo verificable ofrece abrir otra pestaña. No adopta automáticamente
la selección, no transfiere borradores, no usa otro proveedor, y no
ofrece reabrir una fila ausente, parcial, corrupta o incompatible con la
identidad original. Esto pertenece al proveedor de pruebas, no se agrega
al editor ni selector de producto.

`prueba-recuperacion-seleccion-fixture.cjs <paquete-studio>` sigue este caso
en el editor real (también con `APKC_PRUEBA_TACTIL=1`): papelera y restaurar
desde otra ventana, conservar borrador no guardado en modo lectura, abrir
explícitamente una nueva pestaña de la misma copia, guardar allí, comprobar
el borrador previo y negar fila corrupta/ausente. Sólo se alteran filas
sintéticas aisladas en esta regresión.

### Renombre de recursos XML en borradores del proveedor v2

El diálogo canónico permite los cinco tipos ya implementados de renombre
sintáctico local: string, color, dimen, array y plurals, incluyendo las
configuraciones de recursos. No modifica rutas ni resuelve símbolos
Java/Kotlin, estilos con herencia o dependencias binarias. Además de los
vetos canónicos, un cambio que afectaría al manifiesto se rechaza antes
de mostrar la propuesta porque este proveedor todavía no lo puede guardar.

La previsualización conserva el inventario XML/código completo y su revisión
de snapshot. Para aplicar se vuelve a capturar y comparar todo el inventario
y la misma revisión; el callback de lectura no crea borradores. Sólo al
salir del lector se entra al lease documentos → catálogo, ya usado para
búsqueda/lotes, y se cotejan revisión, blob y texto de los archivos que se
editarán. Un CAS a otro blob de igual contenido en un archivo no editado
invalida el plan. Se vuelve a cotejar también el estado de la UI y el
cancelador dentro del lease. El único efecto es el lote de borradores
DocumentStore existente, con deshacer conjunto; no se agrega transacción
de guardado múltiple. Cada guardado explícito posterior usa el CAS común
del documento. La ruta OPFS conserva el candado compartido de su lectura.

Validación local desde b2730c3, harness de página real con superposición
de módulos candidatos sobre ese paquete, sin publicación ni nuevo WASM:

```sh
node --test prueba-renombre-recurso-copia.mjs prueba-reemplazo-lote-copia.mjs prueba-documentos-adaptador.mjs
CHROME=/ruta/chromium node prueba-renombre-proveedor-fixture.cjs /ruta/paquete
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-renombre-proveedor-fixture.cjs /ruta/paquete
```

36/36 Node. Chromium de escritorio y móvil emulado comprueba los cinco
tipos, archivos con BOM y CRLF, variante de idioma, nombres similares,
propuesta/undo/cancelación sin escritura, colisión, CAS de igual contenido
en recurso ajeno al lote, cancelación mientras el lease está pendiente,
manifiesto y mención Java vetados, guardados explícitos por documento
con bytes exactos, otro UUID intacto y ruta OPFS. La regresión completa
de renombre OPFS existente pasa en ambos perfiles usando una superposición
local del editor candidato en el paquete; verifica además conflicto real
entre ventanas y referencias de estilos. No se afirma atomicidad de
guardados sucesivos ni se habilita el proveedor de producto.

### A3: estructura del layout y guardado por DocumentStore (laboratorio)

La misma página real de Diseño habilita agregar los componentes que ya
admite la paleta canónica, quitar un elemento o un subárbol con confirmación,
reordenar hermanos y cambiar el contenedor raíz en el proveedor v2
explícito de pruebas. Se reutilizan los mutadores de `android-diseno`, el
historial/selección de DocumentStore, el inspector y su render; no hay otro
motor ni escritura nueva. Propiedades y estructura comparten la barrera:
en v2 se verifica el documento y la captura dentro del lease documentos →
catálogo, y se revalida la ficha del render, la selección/valor y la fuente
visible exacta antes del efecto síncrono sobre el borrador. Cerrar Diseño
mientras se espera el lease cancela el efecto. La ruta OPFS sigue
ejecutando los mismos mutadores de forma síncrona. La importación PNG
continúa no disponible en v2.

Prueba local en la página real, módulos superpuestos al paquete d7b3e7f,
sin distribuirlos:

```sh
node --test prueba-estilo-diseno-host.mjs prueba-manifiesto-diseno-copia.mjs prueba-recursos-diseno-versionado.mjs prueba-documentos-adaptador.mjs
CHROME=/ruta/chromium node prueba-estructura-proveedor-fixture.cjs /ruta/paquete
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-estructura-proveedor-fixture.cjs /ruta/paquete
```

26/26 Node. Chromium escritorio/táctil emulado pasa inserción, orden por
botones, borrar subárbol/cancelar, cambio raíz, undo/redo y guardado explícito
con BOM/CRLF y bytes exactos, otro UUID intacto, cancelación de un lease
pendiente, veto de revisión por un recurso remoto incluso con mismos bytes
y conflicto real de dos inserciones en la misma frontera XML. En escritorio
también pasa arrastre entre hermanos y rechazo de drop sin origen local;
en táctil hay botones. El mismo mutador funciona en la ruta OPFS. No se
publica ni se habilita el proveedor v2 por defecto.

#### Corrección acotada de fusión remota en Diseño modal v2

Durante la prueba de conflicto se observó una fusión válida de cambios
disjuntos: una ventana añadía un hijo al borrador y otra cambiaba una
línea anterior. DocumentStore fusionaba sin conflicto, pero la condición
existente de refresco (sólo limpio) dejaba el textarea con el texto previo
mientras el inspector consultaba el documento nuevo. La corrección
actualiza el código visible y su posición cuando hay fusión remota
no conflictiva dentro del diálogo modal de Diseño v2 y no hay IME activo.
No se modifica el algoritmo de fusión ni la ruta legacy. Las superficies
de código directo y composición quedan fuera de esta corrección acotada.

Prueba adicional de ambos perfiles: en el mismo UUID, escritura remota
por DocumentStore en una línea disjunta, se conserva en pantalla la
inserción local y el texto remoto, el siguiente mutador estructural
conserva ambos y no modifica el archivo guardado. La prueba de conflicto
usa dos inserciones distintas en la misma frontera, conserva el borrador
y descarta el lienzo; no confunde una fusión exitosa con un conflicto.
La regresión previa de propiedades/Diseño/estilos/ciclo de vida también
sigue pasando en escritorio y táctil emulado.

### A3: importar un PNG nuevo desde Diseño (laboratorio)

El inspector de ImageView habilita el selector de archivo existente para
el proveedor v2 certificado. La selección de UUID, nodo, XML y revisión se
captura antes de abrir el selector; el PNG se materializa una sola vez y
se decodifica por la misma función que usa el visor. Se conservan las cotas
del decodificador y del catálogo fixture (64 ficheros, 1 MiB agregado),
además de las del journal/objetos. No se añade almacenamiento binario
paralelo.

La regla de ruta nueva es compartida con OPFS: nombre Android válido, mismo
árbol de recursos y no colisión con archivos de ninguna variante drawable
(incluido el nombre base de .9.png). En v2 se comprueban además las
declaraciones drawable de values/variantes por el lector XML estricto de la
captura; la lectura no verificable veta el import. No se reemplaza ni se
elimina ningún recurso. El efecto es un solo lote con anterior ausente,
blob inmutable nuevo, revisión CAS y recibo durable, bajo el orden de
candados documentos → catálogo. El escritor admite una guarda síncrona
optativa de vigencia en sus comprobaciones antes de confirmar; se verifica
también al recibir la petición final del journal. Sus llamadas anteriores
no necesitan cambiar. El cierre de Diseño o un cambio de selección antes
de confirmación veta el lote; después de un commit confirmado no se
revierte/elimina automáticamente el archivo.

La vista invalida los recursos y repinta desde la nueva captura. Si la
ficha sigue siendo la misma, prepara la referencia @drawable en el campo
del inspector; no modifica el XML. La persona debe pulsar Aplicar y
guardar explícitamente como antes. El flujo legacy usa la misma función
de cálculo de ruta y el resto de su comportamiento anterior.

Prueba local desde 1e93ac3, página real con módulos candidatos y artefacto
del sitio base, sin Go ni distribución:

```sh
node --test prueba-escritor-snapshot-fixture.mjs prueba-lote-dependencias-puro.mjs prueba-lectura-png-guardado.mjs prueba-recursos-diseno-versionado.mjs
CHROME=/ruta/chromium node prueba-importar-png-proveedor-fixture.cjs /ruta/paquete
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-importar-png-proveedor-fixture.cjs /ruta/paquete
```

8/8 Node. Chromium escritorio/táctil emulado comprueba selector real
cancelado, PNG ilegible/truncado/fuera de cota, colisiones base/variante y
alias de values, otro UUID denegado, bytes originales intactos, nuevo
PNG con recibo durable, ninguna edición XML implícita, color anterior hasta
aplicar y nuevo color tras aplicar, guardado explícito, ZIP con ambos PNG
y XML exactos y reapertura del mismo UUID. Cerrar Diseño mientras el lease
espera y una revisión guardada obsoleta vetan la creación. La prueba inyecta
cancelación en la última devolución del journal después de pedir las
adiciones IDB y verifica las cuentas de catálogo, objetos y journal
idénticas, revisión sin cambio, sin ruta ni recibo. Regresiones de lote
de dependencias y el flujo anterior de PNG OPFS pasan en ambos perfiles.
No hay migración ni nuevo proveedor de producto.

### A3: inventario informativo de cuota inmutable (laboratorio)

El escritor fixture permite consultar una imagen coherente de catálogo, objetos
y journal mediante una única transacción IndexedDB de sólo lectura. Comprueba
las huellas de todos los objetos propios y las referencias de catálogo y
recibos. Informa bytes/objetos activos, retenidos exclusivamente en journal y
sin referencia actual; este último grupo no se declara eliminable, porque
pueden existir lectores de snapshots anteriores. Devuelve límites globales
del laboratorio como agregados, sin rutas ni objetos de otros UUID. No
modifica el registro, no toca OPFS, no implementa GC ni habilita el proveedor
en producto. El recorrido real de escritor prueba diferencias de cuota
tras edición concurrente, otro UUID, ausencia de mutación y rechazo de
una huella deliberadamente dañada en datos sintéticos.

### A3: duplicación de fuentes guardadas (laboratorio)

El registro v2 vuelve a validar nombre, revisión de metadatos y revisión del
snapshot dentro del lease de catálogo del origen. Reutiliza el validador ZIP y
el instalador recuperable del registro; si el inventario exportable difiere de
la captura, rechaza la solicitud antes de reservar destino. El nuevo UUID tiene
su propio catálogo y objetos; no copia journal, borradores, APKs ni claves, ni
cambia la identidad o los bytes del origen. Una reserva pendiente verificada
puede reanudarse aunque el origen haya cambiado. No está conectado a la interfaz
de producto ni a OPFS. La prueba en Chromium (escritorio y táctil) cubre la
concurrencia y los rechazos de selección obsoleta; no afirma durabilidad ante
una pérdida física de disco.

#### Inventario visible del fixture

El proveedor de laboratorio monta un panel informativo plegado, sólo para
la selección certificada. No consulta hasta abrirlo, no muestra cifras
obsoletas durante una nueva lectura ni conserva datos tras invalidarse la
selección. No ofrece eliminar datos; distingue fuentes activas, objetos
retenidos por historial y objetos sin referencia actual, además de límites
compartidos de laboratorio. La prueba abre el proveedor fixture real en
Chromium con IndexedDB, verifica la revisión tras una edición confirmada,
que consultar no modifica los datos, y que cerrar el panel o invalidar la
selección descarta una respuesta tardía. Escritorio y táctil emulado pasan.

### A8: explorador profundo con texto ampliado

El árbol de archivos conserva la semántica y la acción de apertura, pero
acota la sangría según el ancho disponible después del séptimo nivel y
permite envolver nombres largos. En la superficie HTML/CSS real (sin el
arranque del proveedor), Chromium verificó 1440px escritorio y 320px táctil
con texto base y con fuente al 200% más espaciado .12em; sin desplazamiento
horizontal, controles recortados ni doble apertura por Enter/toque. El
caso ampliado pasó de scrollWidth 1010px a 254px disponibles. El gate
repite la misma prueba sobre el paquete; no asevera zoom nativo ni lector
de pantalla.

### A5: atajos de edición y composición IME

El editor de copias conserva sus atajos normales, pero no consume eventos
de composición interna, isComposing o keyCode 229, combinaciones AltGr,
Shift/doble modificador, eventos ya cancelados ni la apertura de
completado deshabilitada. En Chromium, DOM/OPFS fixture reales, el
completado XML escribe sólo el borrador, deshacer restaura su texto y
Ctrl+S explícito confirma exactamente una revisión. Escritorio y móvil
emulado verifican la ruta; no se afirma prueba con teclado IME físico.
