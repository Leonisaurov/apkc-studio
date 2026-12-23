# Compilación de copias editables (A3.2)

En el editor de una copia registrada, abre **Compilar APK de prueba**.
Guarda tus cambios, elige un SDK instalado y pulsa **Compilar**.
Después de verificar, **Descargar APK** descarga exactamente ese resultado.
El servicio recibe el UUID de un proyecto editable listo y un SDK canónico instalado para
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
de confirmar el nuevo APK. IndexedDB sustituye en una sola transacción el Blob
verificado y su procedencia (UUID, paquete, SDK, huella y revisión del proyecto).
Una escritura abortada no reemplaza el registro anterior. La clave debug se
conserva en OPFS antes de publicar. Se retira el espacio de trabajo al
terminar normalmente o por un error manejado; cerrar el navegador durante una
compilación puede dejar un directorio temporal, que no se vuelve a usar.
No se escribe sobre el proyecto original, su copia archivada ni el SDK común.
Si abres el enlace antes de que el Service Worker controle Studio, puedes editar
igual; para compilar,
abre APKC Studio y vuelve a abrir tu copia. Al reabrir **Compilar APK de prueba**,
**Descargar APK anterior** recupera el último APK verificado sin recompilar, incluso
sin red si el editor está disponible. Se comprueba su huella y no se admite un APK
de otra copia. Un archivo OPFS escrito antes de este cambio no incluye esa
procedencia: permanece intacto pero se requiere un build nuevo para registrar
la descarga. El registro local admite APK de hasta 64 MiB.

La prueba de Chromium registra dos copias a través del flujo normal; compila
simultáneamente con un solo SDK canónico y verifica paquete, minSdk, targetSdk
y firma de ambos APK con aapt2 y apksigner (en local, puede contrastar la firma
con APKC nativo). También prueba fuente inválida, un JAR corrupto del mismo
tamaño y recompilaciones simultáneas de la misma copia, y ausencia de clave antes y
después de la primera compilación exitosa. El navegador prueba también la ruta
real del editor con la CSP del Service Worker, y que se descarga el mismo APK
cuyos bytes quedaron verificados. También recarga sin red, aborta la transacción
que iba a sustituir un APK y comprueba que tanto sus bytes como el registro anterior
siguen accesibles. No se habilita una política TrustedHTML ni se modifica la firma.

## Ejecutar la revisión actual de un proyecto UUID

**Ejecutar** abre el panel de SDK local si es necesario y usa exactamente la
selección canónica instalada. No inicia descargas. Guarda o descarta primero
los borradores y termina la composición del teclado. La revisión guardada se
captura bajo candado compartido y el compilador vuelve a comprobarla bajo su
candado exclusivo. Si cambió antes de compilar, se rechaza. El recibo nuevo
incluye el UUID, SDK, revisión y SHA-256. No se recurre a una publicación vieja.

El Blob exacto se verifica junto con las fuentes actuales en el mismo candado
compartido hasta que Android abre una sesión. Esta apertura reutiliza el mismo
componente canónico que **Probar APK**, sin otro renderer. Si se cancela, cierra
la ventana o cambia la revisión, no se conserva esta sesión. **Compilar** y
**Descargar APK** siguen siendo acciones independientes; una compilación que
llegó a publicar un resultado válido puede seguir disponible tras cancelar.

## Probar el APK guardado en Android

Junto a la descarga, **Probar APK** abre el panel del emulador de esa copia.
**Abrir APK** inicia la sesión; no recompila, aunque haya cambios más recientes.
Se comprueban de nuevo la identidad de la publicación y su huella. Si otra
pestaña publicó un APK distinto, cierra el panel de compilación y vuelve a
abrirlo para recuperar el nuevo.

Se monta el mismo componente de Emulator, con el pintor y la geometría
compartidos. El hospedador recibe un directorio temporal que solo contiene
`app.apk`. Al cerrar se termina su trabajador y se retira el montaje; no
comparte sesión ni estado con el emulador del proyecto original. Un cierre
forzoso del navegador puede dejar un montaje temporal que no se reutiliza. Es la
ejecución de prueba del componente, no una instalación en un dispositivo.
No da acceso al SDK, a las fuentes, a las claves ni al puente de compartir.
