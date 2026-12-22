# Publicación Debug local por identidad

El servicio de publicación no recibe el proveedor de archivos, rutas físicas o
handles. `crearRegistroApkDebug(identidad,{confirmar})` deriva el nombre lógico
de APK del UUID registrado (`/estado-proyectos/<uuid>/ultimo.apk`) y usa la
tabla existente de IndexedDB. No cambia el esquema ni traslada archivos. Las
referencias conservan UUID de publicación, solicitud, SHA-256, revisión de
fuentes, SDK y tamaño. Recuperar con una referencia antigua no recupera otro
APK por accidente. Un APK aún almacenado puede ser anterior a la edición; el
consumidor compara revisión antes de ofrecerlo como actual.

El llamador debe mantener **su lease exclusivo** para esa identidad a lo largo
de la verificación y hasta la resolución de la escritura. Sólo se llama
después del veredicto de firma de APKC. La revisión capturada se proporciona
separada de la solicitud, y el confirmador del proveedor debe certificar
identidad, vigencia de esa revisión y persistencia de la misma clave Debug.
No es una API para validar la autenticidad de APK arbitrarios. El adaptador
OPFS existente conserva su candado, apertura y rutas y consulta de nuevo
las fuentes y la huella de la clave de firma antes de publicar. El fixture v2 de laboratorio usa su propio registro local de prueba, con
clave add-only por UUID y lease de catálogo; no se activa como proveedor de
producto, no consulta claves legacy ni publica fuera del navegador.

La antigua función de registro conserva el registro y formato para llamadas
existentes; el adaptador nuevo añade confirmación explícita. Ambos verifican
el digest del Blob inmutable que se va a guardar, no una vista binaria mutable
posterior. Un fallo o rechazo anterior al commit deja la fila previa intacta.

`prueba-registro-apk-debug.cjs <repositorio/sitio> <apk-sintética>` usa Chromium
e IndexedDB reales, sin servidor remoto; ejecutar también con
`APKC_PRUEBA_TACTIL=1`. Prueba dos UUID con un mismo package, rechazo de revisión
y solicitud ajena, corrupción, tipo release, vigencia denegada, reemplazo,
compatibilidad de API previa y recuperación exacta tras recarga. No afirma
compatibilidad de firma ni compilación sólo por passing de ese test.
