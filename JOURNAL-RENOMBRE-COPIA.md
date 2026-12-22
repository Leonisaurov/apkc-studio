# Journal de respaldo para renombre de un archivo UUID — contrato preparatorio

En esta fase **no hay renombrado de archivos disponible en la interfaz**.
El módulo `journal-renombre-copia.mjs` solo contiene el contrato puro,
asíncrono con adaptador inyectado; se prueba con almacenamiento en memoria, sin
OPFS, IndexedDB, navegador ni disco real. No hay acceso a funciones que
escriban, sobrescriban, muevan o borren archivos del proyecto. El término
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

## Contrato del anfitrión, todavía no implementado en OPFS

El consumidor debe proporcionar `conCandadoProyecto` con el mismo
candado exclusivo que los guardados y mutaciones UUID, no una cola en
memoria; validar la raíz actual con `validarProyecto`; leer entradas
distinguiendo archivo, carpeta y ausencia; y obtener guardas de documentos
en todas las ventanas pertinentes. No se asume que un documento no
registrado en una pestaña esté libre en las demás.

`crearRegistroExclusivo` y `actualizarRegistroCAS` deben ser operaciones
duraderas, coordinadas y exclusivas/no sobrescribibles (CAS compara la
revisión completa del registro). Sus confirmaciones se releen. El staging
se mantiene fuera del árbol editable, por UUID de proyecto y operación;
`crearStagingExclusivo` no interpreta un `create:true` reutilizable como
creación exclusiva, y debe dejar una marca duradera verificable.
`retirarStagingPropio` acepta solo el identificador de esa copia privada
y exige la marca, SHA-256 y longitud actuales; no se proporciona ninguna
ruta de fichero del proyecto para su eliminación.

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
en la fuente y el destino durante el protocolo. Estas pruebas no sustituyen
un test de pérdida de proceso real, Web Locks entre navegadores, persistencia
OPFS ni recuperación con DocumentStore real; esos gates faltan para habilitar
una UI de renombrado.
