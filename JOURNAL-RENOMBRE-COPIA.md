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
**El proveedor de guardas de documentos de todas las ventanas todavía no
está integrado**: el valor por defecto devuelve estado desconocido y veta
preparación/cancelación. La prueba emplea ventanas de fixture sin editor
UUID abierto y un proveedor explícito de guardas cerradas; eso no certifica
la coordinación real de borradores de una sesión de edición.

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

No se simula un fallo físico ni se afirma que cerrar una pestaña represente
cualquier caída del navegador/dispositivo. El perfil táctil es emulado.
No se prueba todavía un commit de nombre real ni el remapeo/undo de la
sesión UUID; esos gates, y la coordinación de guardas de todas las ventanas
de edición, faltan para habilitar una interfaz de renombrado.
