# Journal de respaldo para renombre de un archivo UUID — contrato preparatorio

En esta fase **no hay renombrado de archivos disponible en la interfaz**.
El módulo `journal-renombre-copia.mjs` contiene el contrato puro,
asíncrono con adaptador inyectado. Se añade `journal-renombre-opfs.mjs`,
un adaptador experimental real: lee únicamente el árbol OPFS del proyecto,
y guarda el journal y respaldo privado en dos almacenes IndexedDB.
No se importa desde ninguna pantalla. No hay acceso a funciones que escriban,
sobrescriban, muevan o borren archivos del proyecto. El término
«respaldo verificado» no significa renombre ejecutado.

## Por qué no se habilita todavía

El adaptador editable de `editor-copia-opfs.mjs` lee y escribe archivos
existentes, no ofrece movimiento exclusivo ni un journal duradero de ruta.
`documentos-proyecto.mjs` aplica lotes de texto sobre rutas existentes y
deshace sus borradores: no transfiere identidades de documentos. El
`remapear` de `documentos-pestana.mjs` cierra cachés del editor clásico;
no es una transferencia de historial, selección, revisiones o conflictos
entre ventanas del proyecto UUID. El `renombrar` de `fs-fragmento.js`
no satisface la exclusividad atómica que exige `migracion-proyectos.mjs`.
Un eventual `move` individual de OPFS tampoco confirma una transacción del
árbol junto con el estado del editor y las revisiones. El contrato previo no
debe convertirse en un copiar/borrar que pierda la fuente en un reinicio.

## Alcance de la revisión

- Proyecto UUID válido, registrado y fuera de papelera (la validación
  efectiva corresponde al adaptador). Un solo archivo regular existente
  y nuevo nombre en el mismo directorio; no se resuelve código ni se
  modifican referencias. Se excluyen manifiesto, lock de dependencias,
  rutas reservadas de build, dependencias, SDK y claves.
- Máximo 8 MiB, incluyendo bytes binarios o un archivo vacío. Huella SHA-256
  de la fuente exacta, longitud y ruta relativa. La revisión no abre ni
  modifica el archivo.
- Destino inequívocamente ausente: archivo con bytes idénticos también
  colisiona, igual que una carpeta. Fuente y destino deben tener documentos
  conocidos, cerrados, limpios, sin conflicto ni guardado en vuelo en
  las ventanas bajo control. Un estado desconocido veta la operación.
- El plan de revisión de solo lectura está ligado al adaptador que lo
  produjo. La preparación repite las comprobaciones bajo el mismo candado
  exclusivo UUID; un cambio de igual tamaño invalida el plan.

## Estados duraderos y recuperación

| Estado del registro | Significado comprobable | Continuación |
| --- | --- | --- |
| preparado | Existe intención registrada; aún no se afirma que haya respaldo. | Si está ausente, crear exclusivamente el staging propio; si existe y coincide marca + bytes, verificar de nuevo. |
| respaldo-verificado | La copia privada y su marca se han comprobado por contenido; el origen ha sido revalidado y destino ausente. | Inspeccionar o cancelar. No hay transición que publique el destino. |
| cancelando | Intención duradera de retirar exclusivamente el respaldo privado; no toca origen ni destino. | Repetir la comprobación y confirmar ausencia; cancelación idempotente si se interrumpió la retirada. |
| cancelado | Se confirmó ausencia del respaldo propio; el registro se conserva. | Sin más mutaciones. |

La inspección nunca muta. Si la copia apareció antes de registrar
«respaldo-verificado», se informa que es confirmable; si falta al reabrir
un registro verificado, se informa que se perdió el respaldo, no que el
archivo fue renombrado. Un staging sin journal no se limpia por su nombre.
El hash idéntico **no prueba propiedad**: se exige una marca duradera que
vincula versión, UUID de proyecto, UUID de operación, origen, destino,
longitud y hash. Un marcador ajeno, bytes alterados, registro corrupto,
destino ocupado, cambio/ausencia de origen o documento ocupado conserva
el journal y la copia. La cancelación no borra un respaldo si el origen
ya no coincide, porque podría ser su única recuperación.

## Contrato del anfitrión y adaptación experimental

El consumidor debe proporcionar `conCandadoProyecto` con el mismo
candado exclusivo que los guardados y mutaciones UUID, no una cola en
memoria; validar la raíz actual con `validarProyecto`; leer entradas
distinguiendo archivo, carpeta y ausencia; y obtener guardas de documentos
en todas las ventanas pertinentes. No se asume que un documento no
registrado en una pestaña esté libre en las demás.

El adaptador real obtiene el mismo Web Lock exclusivo UUID utilizado por
Studio y vuelve a comprobar su registro y raíz. No crea entradas OPFS:
usa solo handles existentes y distingue ausencia, archivo y directorio.
**La presencia cooperativa se integra en el editor UUID** mediante
`presencia-editor-renombre.mjs`. Cada ventana nueva adquiere antes de
abrir el DocumentStore un Web Lock compartido estable
`apkc-studio:presencia-editor-proyecto:<UUID>` y lo retiene mientras vive
el documento. No se libera al cambiar de archivo ni al ocultar la pestaña.
Un error de apertura antes del DocumentStore libera la presencia; el
navegador libera el lock al destruir la página. El nombre estable no debe
cambiar al versionar el protocolo.

`presencia-journal-opfs.mjs` es un anfitrión interno, no una pantalla: toma
presencia **exclusiva** con `ifAvailable:true` antes del candado ordinario
UUID y mantiene ambos durante la operación. Todo editor cooperativo abierto,
incluso limpio, impide preparar/cancelar; uno que intenta abrir durante la
operación espera presencia compartida antes de construir su DocumentStore.
El orden único (presencia, luego candado UUID) no invierte el de apertura
del editor. La ausencia observada por `navigator.locks.query()` nunca da
permiso: únicamente la adquisición exclusiva concede exclusión cooperativa.

**Sigue faltando una certificación global de ventanas antiguas/no
cooperantes**. El lock no puede descubrir una versión antigua del editor,
una pestaña que no siga el protocolo ni una herramienta del mismo origen.
El anfitrión nuevo exige una atestación explícita de alcance, comprobada antes
de la adquisición y durante las guardas de documentos; si falta, falla,
se revoca o es desconocida, se deniega por defecto. No se ofrece un atajo
de interfaz para marcarla como válida. La prueba declara alcance conocido
solo en su contexto de fixture controlado y usa un DocumentStore no
cooperante para demostrar por qué la ausencia de presencia no certifica
globalidad. Un renombre dentro de un editor requerirá guardas/freeze más
granulares por documento con coordinación de las ventanas y preservación
del historial, no relajar este candado conservador.

La base local `apkc-studio-renombre-privado-v1` contiene los almacenes
`journals` y `respaldos` por clave compuesta (UUID proyecto, UUID operación).
`crearRegistroExclusivo`/ `crearStagingExclusivo` usan `add` en una única
transacción que comprueba ausencia; no interpretan un `create:true` en OPFS
como exclusividad. El respaldo contiene la marca y los bytes exactos
(`Uint8Array`) juntos, no un archivo de proyecto. Los bytes tipados permiten
comparar todo el contenido en el callback síncrono de la transacción;
un hash calculado fuera de la transacción y la relectura exacta evitan
confundir una versión de igual longitud. El CAS compara todos los campos
del registro y, en las transiciones relevantes, relee la marca y bytes
del respaldo dentro de la misma transacción antes de confirmar el estado.

Todas las mutaciones de estos dos almacenes requieren
`IDBDatabase.transaction(..., {durability:"strict"})`, comprueban la
propiedad `durability` de la transacción devuelta y esperan `oncomplete`.
Si el navegador no reconoce el modo estricto, se aborta el journal; no se
anuncia persistencia mediante un mero `onsuccess`. Esta comprobación de
la API del navegador no certifica almacenamiento físico frente a pérdida
de energía. No es una frontera frente a código malicioso del mismo origen.

Además del límite por archivo, se impone un máximo de 128 registros y 8
respaldos privados, 32 MiB de bytes de respaldo en todo el origen. La cota
se verifica en la misma transacción que añade la copia; ante cuota llena,
error o datos ambiguos no hay limpieza automática. La preparación puede
quedar registrada como pendiente y se inspecciona/reintenta explícitamente.

`retirarStagingPropio` acepta solo el identificador de esa copia privada
y exige el estado cancelando, fuente todavía exacta, destino ausente,
guardas de documentos, marca, SHA-256 y longitud actuales. Verifica que el
registro y los bytes de respaldo no cambiaron antes de borrarlo en su
propio almacén IDB. No recibe una ruta del árbol editable que pueda borrar.

Un adaptador futuro necesitará un protocolo de commit de nombre exclusivo
y recuperable, una estrategia de no sobrescribir, guardas de apertura y
guardado de todas las ventanas, remapeo de DocumentStore e inventario
por identidad/revisión, y deshacer probado tras la publicación. El journal
aquí solo prepara y verifica un respaldo y permite cancelar su preparación.
Los fallos ambiguos se conservan, no se repiten mutaciones a ciegas.

## Validación reproducible

Desde la raíz de Studio:

```sh
node --test prueba-journal-renombre-copia.mjs
```

Los dobles inertes rechazan mutaciones sin candado y no exponen
operaciones de escritura/borrado/movimiento de archivos del proyecto.
Se prueban fallos antes/después de journal, copia, confirmación de fase y
retirada de copia; confirmación ambigua, repetición concurrente, archivo
binario y vacío, origen alterado de igual tamaño, colisión incluso con
bytes idénticos, propiedad incorrecta, datos corruptos, journal perdido,
veto de documentos desconocidos/ocupados/conflicto, y ausencia de cambios
en la fuente y el destino durante el protocolo.

La prueba real usa Chromium y un paquete Studio construido (las únicas
superposiciones locales opcionales son los dos módulos de journal):

```sh
CHROME=/ruta/chromium node prueba-journal-renombre-opfs.cjs /ruta/paquete-studio
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-journal-renombre-opfs.cjs /ruta/paquete-studio
```

Con `APKC_JOURNAL_EXACTO=1`, exige que ambos módulos coincidan byte por
byte con el paquete y no superpone fuentes. Las ventanas de fixture cargan
los módulos antes de desconectarse. Se cierran tres pestañas reales de forma
controlada después de confirmarse (1) el journal, (2) el respaldo, y
(3) su retirada durante cancelación. Otras ventanas esperan el candado UUID,
recuperan los estados y revalidan. Se comprueban colisión, CAS obsoleto,
registro privado alterado o ajeno, pérdida del modo estricto inyectada,
origen cambiado de igual tamaño, cotas y dos árboles de proyectos intactos
excepto una colisión sembrada deliberadamente por la propia prueba.

La guarda cooperativa añade otra prueba del editor real:

```sh
CHROME=/ruta/chromium node prueba-presencia-renombre-opfs.cjs /ruta/paquete-studio
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-presencia-renombre-opfs.cjs /ruta/paquete-studio
```

Con `APKC_PRESENCIA_EXACTA=1`, exige los módulos exactos del nuevo paquete;
sin ella, el servidor de prueba superpone virtualmente los módulos de
presencia/editor a un paquete base y añade el módulo al shell offline.
La prueba abre dos editores del mismo UUID (uno con borrador, otro limpio),
cierra el primero de manera abrupta, comprueba que el segundo sigue
bloqueando y que el vecino de otro UUID no interfiere. Un nuevo editor
espera mientras la guarda exclusiva y el candado UUID están activos:
no abre su DocumentStore antes de terminar la preparación. Cancelar
también espera a que no quede un editor cooperativo. Las fuentes/destino
permanecen exactos; la prueba no promete recuperar un borrador de una
pestaña cerrada deliberadamente sin guardarlo.

No se simula un fallo físico ni se afirma que cerrar una pestaña represente
cualquier caída del navegador/dispositivo. El perfil táctil es emulado.
No se prueba todavía un commit de nombre real ni el remapeo/undo de la
sesión UUID; esos gates, y la certificación del alcance frente a versiones
que no participan, faltan para habilitar una interfaz de renombrado.

### Capacidad de movimiento OPFS (gate todavía cerrado)

La prueba independiente `prueba-capacidad-move-opfs.cjs` utiliza únicamente
archivos sintéticos en un contexto nuevo del navegador y un servidor local;
no abre proyectos ni carga el código de Studio.

```sh
CHROME=/ruta/chromium node prueba-capacidad-move-opfs.cjs
APKC_PRUEBA_TACTIL=1 CHROME=/ruta/chromium node prueba-capacidad-move-opfs.cjs
```

Resultado observado en Chromium 159.0.8154.112, escritorio y perfil táctil
emulado, en ambos casos:

| Caso | Resultado |
|---|---|
| Mover a un destino ausente | Éxito; se observa origen ausente y destino con bytes correctos |
| Destino existente de contenido diferente | Éxito; reemplaza el destino |
| Destino existente de contenido idéntico | Éxito; reemplaza el destino |
| Handle previo del destino frente al handle obtenido después del movimiento | `isSameEntry` devuelve true |
| Cierre de la ventana que movió, lectura desde otra ventana | Se observan los nombres resultantes, pero no se obtiene prueba de propiedad |

La exclusión cooperativa no convierte el movimiento en una operación
condicional/exclusiva de OPFS. El candado del proyecto sirve entre clientes
que respetan el protocolo; no certifica a todos los clientes del origen.
Tampoco el resultado de `isSameEntry`, el contenido idéntico ni un registro
de respaldo demuestran la propiedad histórica de un destino después de
cerrar la ventana. La prueba no intenta establecer la atomicidad ante una
caída física. Si otro navegador rechaza las colisiones, se registra esa
diferencia, pero no se interpreta como garantía universal.

**Decisión:** conservar la preparación y recuperación no destructiva. No
se proporciona un commit experimental ni se modifica el estado del
journal para marcar uno realizado. No crear un destino provisional con
`create:true`, ni implementar copia seguida de borrado, como sustituto
de una publicación exclusiva. Para reconsiderar un movimiento real se
necesita una publicación condicional que no reemplace destinos existentes,
o un ámbito realmente cerrado y verificable para todos los escritores,
además de recuperación del estado y prueba de identidad/propiedad.
El gate sigue cerrado aunque la API `move` esté presente o un movimiento
sin colisión funcione.

### Presencia en proveedor UUID y operaciones de fuentes

El consumidor canónico del proveedor adquiere una presencia compartida por
UUID durante la vida del documento, incluso al abrirlo sin la pantalla del
editor. La pantalla existente pasa su lease real y no duplica candados. Una
referencia fabricada, ajena o caducada no autoriza abrir un DocumentStore.
El acceso de escritura del proveedor exige además la operación bajo su
candado de documento/proyecto; una llamada directa sin ese candado falla.
Las capturas de fuentes guardadas, incluida la creación, actualización y
activación de dependencias, adquieren primero presencia compartida y después
el candado ordinario UUID. No se considera que esto certifique el alcance
de herramientas, fechas anteriores, consumidores directos de primitivas
OPFS o páginas del mismo origen desconocidas. Se mantiene el gate de
renombre real cerrado.

`prueba-presencia-proveedor-uuid.cjs` verifica proveedores y escritores de
producto en dos ventanas, con OPFS y locks reales. Un vecino sigue siendo
independiente; ningún escritor adquiere el candado de proyecto antes de la
presencia bajo exclusión experimental. La prueba de capacidad nativa sigue
siendo decisiva: `move(nombre)` no dispone de no-reemplazar atómico.

La propia guarda exclusiva experimental entrega a su callback una capacidad
opaca y válida sólo durante esa adquisición y para ese proyecto. El selector
fixture que ya posee esa guarda usa la capacidad al capturar fuentes para
no solicitar recursivamente una presencia compartida. El candado ordinario
UUID sigue siendo obligatorio. Una capacidad fabricada, compartida, ajena o
vencida no autoriza capturar; las operaciones registradas deben finalizar
antes de soltar la presencia aunque el callback no espere su promesa. Esto
no certifica alcance de otros clientes ni habilita el renombrado real.
