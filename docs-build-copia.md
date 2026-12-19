# Compilación de copias editables (A3.2)

El servicio `compilarCopiaDebug(id, descriptorId)` aún no está conectado al editor.
Recibe el UUID de un proyecto editable listo y un SDK canónico instalado para
la API de compilación de ese proyecto. Rechaza un SDK cuyos bytes no coincidan
con el catálogo. No prueba ni importa JAR de otras API por su cuenta.

Copia las fuentes guardadas, no el borrador sin guardar. La solicitud queda
ligada a la huella del árbol copiado y a los niveles del manifiesto copiado. Omite el directorio
`build/` y lanza un trabajador independiente con acceso únicamente a los
archivos de trabajo de esta ejecución. Hasta que termine, el candado de la
copia impide guardar desde otra pestaña cooperante. Dos copias distintas pueden
compilar en paralelo. La primera compilación exitosa conserva la clave debug
propia de la copia para que las posteriores puedan actualizar su APK. Las
claves release o del proyecto original no se leen ni se usan.

La compilación y el comando de verificación deben terminar correctamente antes
de reemplazar `ultimo.apk` para ese UUID. Se retira el espacio de trabajo al
terminar normalmente o por un error manejado; cerrar el navegador durante una
compilación puede dejar un directorio temporal, que no se vuelve a usar.
No se escribe sobre el proyecto original, su copia archivada ni el SDK común.
No se han conectado aún la selección de SDK, la descarga o la vista de
emulador para esta página.

La prueba de Chromium registra dos copias a través del flujo normal; compila
simultáneamente con un solo SDK canónico y verifica paquete, minSdk, targetSdk
y firma de ambos APK con aapt2 y apksigner (en local, puede contrastar la firma
con APKC nativo). También prueba fuente inválida, un JAR corrupto del mismo
tamaño y recompilaciones simultáneas de la misma copia, y ausencia de clave antes y
después de la primera compilación exitosa. La página del editor conserva su CSP
actual; al conectar el botón habrá que probar el trabajador con la CSP real.
