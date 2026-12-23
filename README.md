# apkc studio

> Repositorio independiente del editor web. El compilador, el gate pesado y la documentación
> medida viven en [apkc-web](https://github.com/Leonisaurov/apkc-web), que lo monta como
> submódulo en `studio/`. Aquí se prueban las vistas y el editor; `e2e.sh` necesita el binario
> `APKC` de apkc-web.

Una página para crear proyectos de [apkc](https://github.com/Leonisaurov/apkc-web) en el navegador
y medir dónde se atasca quien los usa. Sin dependencias ni build: se sirve por `http(s)` con `servidor.js` o un host
estático con COOP/COEP. Los ES modules no cargan por `file://`; allí solo se muestra un aviso.

Qué hace, en el orden en que duele:

1. **Genera el proyecto** (manifest, `MainActivity.java` o `.kt`, layout, styles, carpetas) y lo
   escribe en OPFS. Las plantillas son copia literal de `apkc/template/*`; `prueba.js` compara
   los atributos que apkc escribe con los del repo, porque una tilde dentro de
   `android:versionCode` rompe el XML y `aapt2` lo rechaza en el teléfono.
2. **Traduce la salida real de apkc** en el panel de diagnóstico: 24 reglas, cada una con `lit:`
   (la cadena que la motivó) y `de:` (quién la imprime). Las de apkc se verifican contra el
   fuente en la propia prueba; una regla inventada explicaría un error que nadie imprime, que es
   peor que no tenerla.
3. **Lista las líneas que no conoce** y lleva contadores de dónde se rompió cada intento. Eso es
   la medida de fricción; el informe en markdown es para traerlo a quien mantiene la herramienta.
   Los logs pegados no salen del navegador: los contadores se quedan en `localStorage`.
4. **Compila, firma y verifica** en la pestaña con `apkc.wasm`; el resto de este README lo
   detalla.

## Guía de la evolución (rama de integración)

**Estado de distribución:** esta guía describe el código candidato de integración, no
una publicación de producción. La [página pública de Studio](https://leonisaurov.github.io/apkc-studio/)
usa su último despliegue de Pages; puede no mostrar todavía estos controles. El workflow
[de integración](.github/workflows/studio-evolution-checks.yml) construye y prueba sin
desplegar. No confundas su resultado con la actualización de la página pública.

### 1. Abrir una copia independiente y trabajar

1. Guarda los cambios del proyecto del editor clásico. En su menú de archivo, abre
   **Copias guardadas…**, escribe un nombre si quieres, pulsa **Revisar copia** y confirma
   **Guardar copia**. Se copia una versión guardada, no un borrador ni el SDK.
2. En la lista, **Ver en otra pestaña** permite consultar la copia archivada y descargar
   su ZIP. En esa consulta, **Abrir copia editable** crea/abre un proyecto independiente
   identificado por UUID. La copia archivada y el proyecto clásico no se modifican al
   editar el nuevo. Si la preparación falla, sigue el aviso de recuperación; no
   sobrescribas el original para intentar repararla.
3. Usa el árbol, **Abrir archivo rápido** (Ctrl+P) o las pestañas para navegar.
   **Dividir editor** abre dos documentos distintos con selección y desplazamiento propios;
   pulsa el documento en que quieras escribir. Las flechas navegan por las pestañas y
   Supr cierra una pestaña limpia; guarda o descarta primero un borrador.
   **Nuevo archivo** crea una clase Java en el paquete del proyecto o un layout
   XML en su raíz de recursos inequívoca. Confirma la ruta y se guarda una
   plantilla nueva, sin reemplazar archivos ni guardar otros borradores. Requiere
   movimiento de archivos OPFS; si no está disponible, no se crea la fuente.
   No habilita renombrado o borrado de rutas en el editor UUID.
   **Dependencias** y **Publicar · Firma release** permiten continuar en la
   misma pestaña y volver al editor del mismo UUID, conservando las pestañas
   y selección guardadas. Si hay borradores, conflictos o una operación en
   curso, primero resuélvelos o usa la opción explícita **↗** para abrir otra
   pestaña sin abandonar la actual. No se guarda ni descarta contenido por
   navegar. **Inicio** abre el editor UUID en la misma pestaña y permite volver
   al listado, con el mismo UUID, pestañas y selección al regresar. **↗**
   conserva la opción de otra pestaña, sin abandonar el documento actual. Las
   composiciones de teclado, cambios pendientes y operaciones en curso bloquean
   la salida local. Volver a Inicio no activa automáticamente el editor clásico.
   **Ejecutar** usa la revisión guardada de ese UUID y abre Android directamente
   con la APK nueva verificada. Sigue sin unificar la firma release real.
4. El editor UUID guarda mediante **Guardar** (Ctrl+S/Cmd+S), no automáticamente.
   **Deshacer**, **Rehacer**, **Ir a línea**, **Completar**, **Estructura** y
   **Plegar bloque** trabajan con el documento activo. El diagnóstico Java/XML y las
   sugerencias son locales, acotados y no un compilador ni un servidor LSP.
   **Renombrar recurso XML** propone cambios literales de valores locales
   `string`, `color`, `dimen`, `array` (incluye string-array e integer-array) y `plurals`.
   Revisa también referencias XML exactas en variantes, estilos y elementos de colecciones.
   No renombra estilos como símbolos, Java/Kotlin, referencias dinámicas ni archivos
   layout/drawable. El formato XML y los reemplazos permiten revisar antes/después; aplicarlos
   cambia borradores, no el disco. La búsqueda de todo el proyecto usa solo texto guardado.
   En un renombre, una colisión o un cambio posterior de cualquier fuente observada
   invalida la propuesta. Puedes deshacer el lote antes de editar/guardar sus miembros.
   No hay un cambio de ruta transaccional en este flujo: los nombres de archivos
   se conservan y se revisa explícitamente cada guardado.
5. **Diseño de layouts** abre un inspector para operaciones XML acotadas; **Dividida**
   muestra código y diseño juntos (distinto de dividir dos documentos). No promete
   todos los atributos ni la semántica de Android. En táctil usa los botones de cada
   operación; no dependas de atajos de teclado.
6. Resuelve un conflicto entre pestañas antes de guardar, exportar o compilar.
   **Descartar mi borrador** vuelve a leer el archivo guardado; no es una fusión manual.
   **Exportar proyecto guardado (.zip)** incluye fuentes, dependencias y recursos
   guardados, no APK, SDK ni claves. Guarda un ZIP fuera del navegador: el almacenamiento
   local se puede borrar, agotar o perder.

### 2. SDK: elegir por API y proveedor

Abre **Gestor SDK por API** en Compilar del editor clásico. Revisa la API, proveedor,
revisión, licencia y cobertura. Importa el JAR reconocido o el ZIP de Google de la
API exacta tras aceptar los términos en el sitio oficial. El gestor verifica sus
bytes y SHA-256; una revisión diferente no sustituye a la seleccionada.

El catálogo admite API 27–35: para 27–33 hay perfiles propios AOSP y de Google;
para 34 existe un stub AOSP parcial y el JAR oficial; para 35, solo Google en esta
revisión. Los JAR se aportan de forma privada/local: ni 34 ni 35 (ni los demás)
se distribuyen con Pages. La disponibilidad de un descriptor no demuestra cobertura
completa de las declaraciones ni compatibilidad de ejecución. No se descarga
automáticamente ningún SDK. El JAR instalado se puede reutilizar sin red.
La selección de compilación de la copia no cambia por sí sola minSdk/targetSdk
del manifiesto ni equivale a la API de ejecución emulada.

### 3. Dependencias de la copia

En **Dependencias** consulta en la misma pestaña el inventario (JAR, AAR ya expandido, bibliotecas
nativas y recursos admitidos). Para incorporar un archivo local, selecciona,
**Revisar selección** y **Confirmar activación**. Si hay una colisión, revisa las
rutas; nunca se activa un archivo por el mero hecho de seleccionarlo.

**Consultar catálogo** solicita el índice publicado en el mismo origen, únicamente tras
el clic. Filtra por coordenadas o metadatos, abre la ficha, y pulsa **Obtener y verificar
archivo** para revisar su tamaño y SHA-256. Descargar un artefacto verificado no lo
instala en el proyecto. **Revisar activación en este proyecto** prepara los cambios
y exige confirmarlos. El archivo del catálogo puede proceder de la caché canónica
verificada ya existente; la vista usa la copia de bytes verificada y no crea otra
caché persistente. Sin índice cargado y sin red, usa importación local. No se
resuelve un grafo Maven ni se añaden transitivas implícitamente.

**Guardar lock en este proyecto** crea el primer lock; **Revisar actualización del
lock** permite comparar el existente con la propuesta antes de confirmar.
**Exportar propuesta de lock** no escribe en el proyecto. Los cambios simultáneos
o un lock corrupto se rechazan: vuelve a abrir el inventario, no lo sobrescribas
a ciegas. La procedencia declarada incluye coordenada, licencia y huella del
artefacto original verificado; un componente extraído del AAR conserva aparte
su propia huella. WISP permanece deshabilitado en esta vista.

### 4. Compilar y probar o abrir APK locales

En **Compilar APK de prueba**, selecciona un SDK instalado, guarda todos los borradores
y pulsa **Compilar**. El compilador de APKC Web corre en un Worker local; comprueba
la revisión guardada y el SDK. Si falla una compilación, consulta **Problemas de la
compilación**; la última APK verificada anterior no se reemplaza por el fallo.
**Origen de la APK** y **Comparar con las fuentes guardadas** ayudan a distinguir una
APK antigua de la última revisión. Descargar/probar una APK anterior no recompila.

**Ejecutar** (junto a Dependencias) consulta el SDK local sin descargarlo, recompila
la revisión guardada y abre Android con la nueva APK verificada en una sola acción.
Si no hay SDK seleccionado, el panel permite elegir uno. Los borradores y la
composición del editor bloquean Run. Puedes cancelar antes del arranque; un fallo
no abre ninguna APK anterior.

**Probar APK** abre el componente compartido de APKC Emulator; sigue **Abrir APK**
para iniciar la sesión. Es el mismo renderer Android canónico que usa Emulator;
Studio no implementa un segundo renderer. Menú, Atrás, reinicio, pantalla completa
y EditText son operaciones del componente en los casos comprobados, no evidencia
de todas las APIs, todos los diálogos o fidelidad completa de desplazamiento.
La prueba es una sesión local, no instala en un dispositivo físico.

Desde Inicio, **Biblioteca de APKs ↗** abre **APK locales**: importa un APK de hasta
64 MiB, selecciona/abre la aplicación y cambia entre **Biblioteca** y **Android**.
La importación comprueba estructura y huella, no certifica firma ni instala.
Los APK importados se pueden quitar con confirmación; no son el archivo release
de un proyecto. La compilación de una copia, la biblioteca y el archivo release
tienen identidades independientes.

**Interacción Android en la biblioteca (candidato de integración):**

- Abre la APK importada mediante **Abrir**. Cuando la app muestra un campo de texto
  compatible (EditText), pulsa el propio campo para escribir. En los casos comprobados,
  el teclado, el cursor, Enter, la composición IME y Escape mantienen la edición
  vinculada a la sesión actual; Escape no equivale a guardar un documento de Studio.
- Si la app muestra un diálogo compatible, pulsa su acción positiva o negativa.
  Tocar fuera lo cierra solo si la propia app lo permite; un diálogo no cancelable
  debe permanecer abierto y no pasar el clic al contenido de atrás.
- En una lista compatible, arrastra el contenido o usa la rueda con ratón.
  Al elegir una fila se conserva el desplazamiento durante una actualización normal;
  **Reiniciar Android** inicia otra sesión y vuelve al principio. No garantiza
  que cualquier widget personalizado tenga ese mismo comportamiento.
- Con Android en ejecución, **Permisos de la app** muestra los permisos declarados.
  En **Permisos simulados**, únicamente los permisos declarados de lectura/escritura
  de almacenamiento virtual admitidos se pueden conceder o revocar. Los demás se
  muestran sin control de concesión. Algunas APK antiguas implican lectura al
  conceder escritura; se indica en el diálogo cuando corresponde. El cambio afecta
  a la sesión invitada de esa APK y se olvida al cerrar/reiniciar Android. No concede
  acceso a archivos reales del dispositivo, a OPFS del anfitrión, cámara, USB ni a
  permisos del navegador.

Estos controles están incorporados al candidato del componente canónico. Los casos
de prueba de EditText, diálogo, lista BaseAdapter y permisos simulados se ejercitan
con APK de pruebas y órdenes verificadas por sesión. El resultado del gate pertenece
a la revisión concreta; no se presupone su publicación ni la cobertura de todas
las apps Android.

### 5. Firma release y recuperación

En la copia, abre **Publicar · Firma release**. Elige tu almacén JKS/P12, escribe la contraseña
e **Inspeccionar clave**. Selecciona identidad, SDK y formato APK/AAB; revisa la
huella del certificado, el proyecto y la revisión guardada. Confirma el plan y
**Firmar localmente**. Conserva una copia de seguridad externa de tu clave: perderla
puede impedir futuras actualizaciones.

Tras verificar, **Descargar archivo firmado** ofrece los bytes verificados y
**Guardar copia local** archiva explícitamente el artefacto (separado del debug
y de la biblioteca). Reabrir **Versiones release guardadas** permite recuperar
el archivo por su huella; eliminar una copia exige confirmación. Se ejercitó
JKS RSA y verificación APK v1/v2 y AAB JAR v1 con oráculos externos; no demuestra
validación Play, rotación, firma v4 ni todas las variantes P12.
La contraseña no se guarda. Tras un cierre abrupto, reabrir el panel recupera
únicamente temporales propios verificables e inactivos; muestra los demás
sin eliminarlos. No garantiza borrado físico de memoria/almacenamiento.

### Red, privacidad y recuperación

El shell, compilador y SDK instalado se pueden reutilizar sin red una vez preparada
la página y su aislamiento. El almacenamiento pertenece al origen web, no a una ruta
o cuenta del proyecto; las páginas con el mismo origen no son una frontera de
seguridad. No borres los datos del sitio antes de exportar lo importante.

En **Inicio → Proyectos editables → Almacenamiento local** puedes consultar la
estimación de uso, cuota, espacio disponible, política de persistencia y número de
versiones de caché propias del ámbito de Studio. **Actualizar estimación** vuelve a
consultar sin modificar los proyectos. El navegador estima el origen completo,
no los bytes por proyecto ni todo el disco del dispositivo. Si no puede obtener
una cifra, aparece como desconocida, no como cero. La caché se cuenta por versión,
no por tamaño; no se inspeccionan los APK ni se recorre OPFS. Mover proyectos a la
papelera no libera espacio. Exporta un ZIP de lo importante y gestiona los datos
del sitio desde los ajustes del navegador solo si lo deseas; la vista no borra,
migra ni pide persistencia por sí misma.

**Accesibilidad del editor UUID:** las herramientas de fuente permiten abrir, recorrer
con Tab, cerrar con Escape y recuperar el foco. Con texto grande, los títulos de
diagnóstico pueden saltar de línea y los diálogos permiten desplazamiento interno
sin empujar la página horizontalmente. Se prueban perfiles de 320 y 390 px y escritorio,
incluida fuente raíz ampliada al 200 % y espaciado de letras; esto es una prueba
de ampliación de texto, no certificación del zoom del navegador, lector de pantalla
ni teléfono físico.
Los catálogos son opt-in y solo del mismo origen en la copia UUID. En el editor
clásico WISP tiene consentimiento independiente, revocable y no heredado por la copia;
sin confirmación de revocación se bloquean nuevas solicitudes y se muestra un error.
No hay fallback en claro. WebADB es un desarrollo separado: esta guía no promete
instalación física ni una conexión USB desde estas pantallas.

Consulta [contratos técnicos](EDITOR.md), [sistema visual](DESIGN.md) y
[criterios del producto](PRODUCT.md). Las secciones siguientes conservan la guía
del editor clásico y el empaquetado histórico; no describen automáticamente la
copia UUID ni afirman que se haya desplegado.

## Probar

```sh
node prueba.js                 # lo que genera: ascii, plantillas contra el repo, EOCD, reglas
node prueba-navegador.js       # chromium headless por CDP: DOM, clicks, descarga, localStorage
APKC=/ruta/apkc sh e2e.sh      # todo lo anterior + compilar y verificar los dos proyectos
```

`package.json` repite esos comandos con `npm test`, `npm run test:navegador` y `npm run e2e`.
No hay dependencias: el `package.json` existe para que un editor o una CI encuentren los nombres
de las tareas, no para instalar nada.

## La pestaña: apkc.wasm corriendo aquí dentro

`index.html` tiene una sección que **sí ejecuta apkc en el navegador**, con los ficheros detrás de
OPFS y el worker como hospedador. No hay backend: `servidor.js` solo sirve estáticos con las
cabeceras COOP/COEP que OPFS exige (por `file://` no cargan los módulos).

```sh
sh -c 'cd apkc && GOOS=js GOARCH=wasm CGO_ENABLED=0 go build -o "$PREFIX/tmp/apkc-wasm.wasm" .'
sh -c 'cd studio && APKC_WASM="$PREFIX/tmp/apkc-wasm.wasm" node servidor.js'   # http://127.0.0.1:8787/
# y la prueba que lo conduce todo, con una apk, un keystore y el jar del SDK para el selector
# de fichero. El servidor ya detecta el SDK local sin ANDROID_JAR; la prueba lo pide para poder
# ejercitar también el camino de elegir el jar desde el disco.
sh -c 'cd studio && APKC_WASM="$PREFIX/tmp/apkc-wasm.wasm" \
  APK_EJEMPLO="$PREFIX/tmp/sign-probe/app/build/app.apk" \
  KS_EJEMPLO="$HOME/.android/debug.keystore" \
  ANDROID_JAR="$HOME/Android/platforms/android-34/android.jar" node prueba-pestana.js'
```

Qué hace de verdad, y qué no:

- **hace**: `apkc create`, editar el fuente (con resaltado propio, sin dependencias), conservarlo
  entre sesiones en OPFS, **exportarlo e importarlo en un `.zip`**, `apkc sign` — una apk firmada
  v1+v2 que `apksigner`, `zipalign -c -p`, `jarsigner` y `zipcheck.py` aceptan por fuera — y
  **compilar el proyecto entero** con
  `build --linker go --compiler go`: enlazar los recursos, sacar el `.class`, dexar y firmar, todo dentro
  de la pestaña y sin levantar un proceso. En Inicio eliges la plantilla **Hola mundo** o
  **Contador** (botón, campo y listener); la segunda la compila `e2e.sh` de verdad. La consola
  pinta la salida mientras corre, convierte
  `ruta:línea` en un enlace al fuente y **Detener** termina el worker si un comando se atasca.
  «Compilar debug» no pide keystore: la primera vez
  genera `/sdk/debug.keystore` con `apkc debug-keystore` (alias `androiddebugkey`, contraseña
  `android`, `CN=Android Debug`) y reutiliza esa identidad; «Compilar release» sigue usando el
  keystore elegido. **Crear clave de release** genera un JKS en la pestaña con
  `apkc create-keystore` (alias, CN, organización, país y contraseña propios), lo descarga como
  `<alias>.jks` y exige confirmar que se guardó fuera del navegador antes de cerrar el diálogo.
  Cuando la clave ya existe, **Firma release** queda plegada, gris y con la etiqueta **listo**.
  El keystore y el `android.jar` no salen de la pestaña:
  con `servidor.js`, el jar se toma del SDK local y se sirve en `/android-jar`; en una página
  estática, la pestaña Compilar abre un diálogo que aclara que el `android.jar` es de Google, exige un
  acuse y enlaza a sus términos y a la descarga oficial; el editor extrae
  `android-34/android.jar` del `.zip` (o acepta el `.jar` suelto). Cuando el jar ya está en OPFS,
  la sección **SDK y android.jar** queda plegada, gris y con la etiqueta **listo**; el botón pasa a
  **Cambiar android.jar** y deja de pedirlo en cada visita. Esa
  descarga es una navegación que pulsa la persona, no una petición de la página: la pestaña sigue
  sin pedir nada fuera de su origen. En
  ambos casos se guarda una vez en OPFS y sobrevive a recargar. `tools/entorno.sh jar` instala
  `platforms;android-34` con el `sdkmanager` oficial si falta. La salida de la consola traduce los
  colores ANSI de `apkc` (nada de `\u001b[34m` crudo) y la barra de descargas deja a la vista el
  `app.apk`, su `.idsig` y la apk firmada; el fichero abierto se descarga desde el menú **Archivo**
  y cada fila del explorador tiene menú de mantener pulsado (abrir, descargar, renombrar, borrar;
  en una carpeta, además, nuevo fichero y subir archivos o una carpeta entera).
  La consola usa la paleta de `~/.termux/colors.properties` y un velo de carga para las
  operaciones lentas de OPFS. Medido en `docs/evidencia.md` §45 y
  §46: el apk que sale es **igual entrada por entrada** al del mismo comando en el binario nativo, y `d8`
  releee el dex que escribió el navegador.
- **hace también**: compilar un fuente que la página **no** generó. Campos con sus modificadores, variables
  locales con cast, cuentas enteras, el `if` con su `else` y la concatenación de cadenas
  (`docs/evidencia.md` §49 a §53), medidos contra `javap -c -l` de javac 21 línea por línea y contra las
  palabras de `d8`. Y la **app del contador** (§54): un botón con `@+id`, un `OnClickListener` anónimo que
  escribe el campo de la Activity, decide con `if` y arma el texto que muestra — compilada, firmada y
  dictaminada dentro de la pestaña. El editor guarda, compila y descarga ese apk.
- **no hace**: el `build` **con procesos**. En `js/wasm` no hay `fork/exec`, así que el `aapt2`/`javac`/`d8`
  de siempre no arrancan (apkc lo diría con `[build] aapt2 compile never started: pipe: not implemented
  on js`). En su lugar la pestaña usa `--linker go --compiler go`, que sí compila el proyecto entero:
  bucles, arreglos, `switch`, `try`, lambdas y recursos incluidos. Lo que no está medido del subconjunto
  se rechaza con su línea, no se compila a medias.
- **dictamina**: `apkc verify build/app.apk` vuelve a leer el apk desde OPFS y comprueba las dos firmas con
  lectores propios —digest de cada entrada, `.SF` sección a sección, PKCS#7 y bloque v2—, sin `apksigner` y
  sin conexión. El botón `verificar el apk` lo corre y el veredicto se lee en la página. Cotejado con
  `apksigner` en ocho casos, mismo veredicto y misma salida (`docs/evidencia.md` §47); la cadena de
  confianza no se valida porque no hay ancla, y lo no medido (DSA, SHA-1, v3, v4, varios firmantes) se
  rechaza por nombre.

## En un host estático

La documentación histórica de Surge corresponde a **https://apkc-studio.surge.sh/**; no verifica su estado actual. Surge no permite fijar cabeceras, así
que `_headers` no sirve allí: `sw.js` pone COOP/COEP en las respuestas del mismo origen y `index.html`
recarga la página **una vez** al abrirla para conseguir `crossOriginIsolated`. Eso es lo que hace
posible el `createSyncAccessHandle` de OPFS. La primera carga tarda un poco más; si el navegador no
lo consigue, la página lo dice en un aviso en vez de recargar en bucle.

El `android.jar` no viaja con el sitio: se elige del disco en **Compilar** o se baja del paquete
oficial de Google pulsando un enlace (una navegación de la persona, no una petición de la página).
Las pruebas de desarrollo (`prueba-pestana.js`, `e2e.sh`) usan `servidor.js`, que sí pone las
cabeceras; `prueba-sitio.js` sirve el paquete sin cabeceras ni endpoints y comprueba lo que verá
el visitante, tanto en local (`SITIO_DIR=…`) como en el host real (`SITIO_URL=…`). Medido en
`docs/evidencia.md` §153 y §155.

| Fichero | Qué es |
| --- | --- |
| `servidor.js` | estáticos + COOP/COEP, sirve `/apkc.wasm` (de `APKC_WASM`), `/wasm_exec.js` (del `GOROOT`), `/android-jar` y `/android-jar-info` (del `ANDROID_JAR` o del SDK local que detecta solo); ningún binario versionado |
| `main.js` | entrada ESM del sitio; importa el editor, las vistas y el diagnóstico |
| `app.js` | modelo puro del proyecto: plantillas, `buildProject`, `makeZip`, reglas y análisis de salida; sin DOM, con `export` para el navegador y node |
| `vistas.js` | qué vista se ve, reflejo del formulario y creación del proyecto en OPFS |
| `diagnostico.js` | el panel de diagnóstico de Inicio: pinta las reglas de `app.js` y ofrece el informe |
| `fs-fragmento.js` | el `fs` con forma de Node que exige `fs_js.go`, con la memoria delante y OPFS detrás |
| `hospedador.js` | worker de módulo: da `fs`/`path`/`process` a Go y ejecuta un comando por vez |
| `pestana.js` | editor, pestañas, árbol y botones de la sección; `resaltar()` es puro y se prueba en node |
| `historial.js` | undo tree por documento: deltas, checkpoints, poda e IndexedDB por ventana; sus funciones puras se prueban en node |
| `fusion.js` | fusión de tres vías (base, local, remoto) para resolver cambios de dos ventanas sin perder ramas |
| `busqueda.js` | barra de buscar/reemplazar e ir a línea, montada con las piezas del editor. |
| `ajustes.js` | lectura y escritura de minSdk/targetSdk/versionCode/versionName en el manifiesto. |
| `proyecto.js` | exportar/importar el proyecto en `.zip` (STORE y DEFLATE, con CRC y rutas seguras) y leer/escribir los ajustes en el manifiesto |
| `temas.js` | temas de interfaz y de terminal; solo cambia `data-tema` y variables CSS, sin dependencias |
| `offline.js` | registra el service worker cuando la página se sirve por http(s) |
| `sw.js` | service worker: cachea el shell y `apkc.wasm`/`wasm_exec.js`; no cachea jar, keystores ni OPFS |
| `EDITOR.md` | el detalle del editor: estructura, ids, atajos, pruebas y límites |
| `AGENTS.md` | lo que un agente necesita saber antes de tocar esta carpeta: comandos, contratos y trampas |
| `_headers` | COOP/COEP para publicar en un host estático que las respete |
| `package.json` | nombres de las tareas (`npm test`, `npm run e2e`); sin dependencias |
| `prueba-pestana.js` | chromium por CDP: crea, edita, recarga, firma, compila el proyecto entero con el jar del disco, dictamina el apk con `apkc verify` —también el alterado, el de un fuente escrito a mano y el de la app del contador— y comprueba más de 50 cosas |

## Varias ventanas y sin red

Dos pestañas del mismo origen comparten `/proyecto` en OPFS. Cada ventana tiene sus pestañas de
editor (sessionStorage), su undo tree (IndexedDB por ventana) y su worker. Al guardar, la ventana
toma un lock (`navigator.locks`), escribe una revisión y publica `guardado` por `BroadcastChannel`.
Las demás refrescan su espejo de OPFS. Si el fichero está limpio, lo recargan; si está sucio,
hacen una **fusión de tres vías** (base, local y remoto): los cambios que no se pisan se combinan
solos y los que tocan las mismas líneas abren una banda de conflicto con **Mantener el mío**,
**Usar el remoto** o **Marcar conflicto**. Las mutaciones de fichero (crear, subir, renombrar,
mover, borrar) se publican igual y refrescan el árbol.

`sw.js` cachea el shell y, si el host los sirve, `apkc.wasm` y `wasm_exec.js`. No cachea el `android.jar`
ni los keystores, y el proyecto no pasa por HTTP. Una recarga sin red conserva COOP/COEP porque las
respuestas cacheadas mantienen sus cabeceras. La primera visita debe ser online para instalar el
worker y llenar la caché.

## Publicar

La carpeta `studio/` es el sitio: no hay build. `tools/sitio.sh` (en el repo `apkc-web`) empaqueta
solo lo versionado, añade `apkc.wasm` y `wasm_exec.js` y comprueba COOP/COEP. Para que OPFS y el worker funcionen, el host
tiene que mandar `Cross-Origin-Opener-Policy: same-origin` y
`Cross-Origin-Embedder-Policy: require-corp`; `_headers` ya las declara para Netlify y Cloudflare
Pages. En **GitHub Pages** la rama `github-pages-preview` empaqueta el editor y el compilador;
el service worker recupera el aislamiento dentro de `/apkc-studio/` tras una recarga. La
caché del editor queda separada por alcance, pero OPFS y el almacenamiento web se rigen por el
origen: dos sitios de un mismo `usuario.github.io` no son una frontera de seguridad entre sí.

Para publicar este paquete en ese proyecto: **Settings → Pages → Source: GitHub Actions**.
Cada push a `github-pages-preview` comprueba el paquete y un arranque de Chromium bajo
`/apkc-studio/`. Solo un push cuyo mensaje de commit incluya `[deploy-pages]` despliega a
`https://leonisaurov.github.io/apkc-studio/`; si el entorno `github-pages` restringe ramas,
debe admitir `github-pages-preview`. La versión previa no se descarga ni cambia de host.
En Pages, un solo commit exacto de APKC Emulador aporta tanto el modelo Android
que se compila a WASM como la interfaz compartida. Studio lo monta sin iframe
y conserva su editor, proyectos y controles de compilación. Para actualizar ese
commit desde un checkout local de Emulador, usa
`python3 .github/scripts/actualizar-emulador-ui.py /ruta/apkc-emulador SHA_COMPLETO`;
el script sincroniza las copias locales y sus hashes, pero no publica. Actions
verifica el pin y los archivos antes de empaquetarlos.

Pages no distribuye el jar de Google, claves, APKs, ni los recortes de pantalla de la
vista previa. Para **compilar el APK**, importa tu propio `android.jar` desde **Compilar**.

Además:

- coloca `apkc.wasm` y la copia fijada de `wasm_exec.js` junto a `index.html`;
  ninguno se versiona y sus rutas relativas funcionan en raíz o bajo un subdirectorio.
- el `android.jar` y los keystores no viajan con la página: salen del SDK local (mismo origen) o
  del selector de fichero, y el paquete oficial de Google es una navegación del usuario tras
  el acuse y la aceptación de los términos en el sitio de Google.

## Abrir la pestaña en Brave Nightly

Con `servidor.js` escuchando (por ejemplo en `127.0.0.1:8787`), Brave Nightly se abre desde
Termux copiando primero el `BOOTCLASSPATH` de `zygote64` y lanzando el componente de la pestaña:

```sh
zygote=$(/usr/sbin/sudo sh -c 'pidof zygote64 2>/dev/null || pidof zygote 2>/dev/null' | tr -d '\r')
eval "$(/usr/sbin/sudo sh -c "tr '\0' '\n' < /proc/$zygote/environ" |
  grep -E '^(BOOTCLASSPATH|DEX2OATBOOTCLASSPATH)=' | sed 's/^/export /')"
am start --user 0 \
  -n com.brave.browser_nightly/org.chromium.chrome.browser.ChromeTabbedActivity \
  -a android.intent.action.VIEW -d 'http://127.0.0.1:8787/'
```

El porqué de cada pieza y los dos fallos que no funcionan (`am` sin `BOOTCLASSPATH` y `cmd
activity`) están medidos en `docs/evidencia.md` §140.

`e2e.sh` incluye la pestaña cuando `APKC_WASM` apunta a un binario wasm; si no, lo avisa en vez de
darla por probada.

`e2e.sh` es el que importa: descomprime el zip de verdad, corre `apkc build` sobre él y exige que
`apksigner verify` (v1 y v2) y `zipcheck.py` del harness acepten el apk. Con `node prueba.js`
solo no basta — encontró seis fallos que el test propio veía verdes: contador del EOCD duplicado,
directorios en modo `000`, `versiónCode` con tilde, un bloque de Java metido dentro de `onCreate`,
`STUDIO_KOTLIN=0` que era verdad en JS (la variante "java" compilaba Kotlin) y un `LEEME.txt` en
`lib/arm64-v8a/` que acababa dentro del apk como si fuera una `.so`.

La variante kotlin necesita `kotlinc` y un `kotlin-stdlib*.jar` por `~/Android`; si no hay, `e2e.sh`
la omite y lo dice.

## Riesgo conocido

`apkc/template/*` puede cambiar y la página no se entera sola: `prueba.js` compara contra el repo
que esté en `APKC_REPO` (por defecto `~/Develop/Go/apkc`), así que la desincronización salta al
correr la prueba, no al usar la página.

## La piel

La página tiene un marco de editor ligero, sin dependencias: barra de título, barra de
actividad, explorador del proyecto en la barra lateral, pestañas y barra de estado. En Inicio
solo se piden nombre, package y, si quieres, un icono PNG; al crear, el proyecto se escribe en
OPFS y el manifiesto se abre en el editor, que ocupa el alto completo. El editor tiene números
de línea, resaltado propio, Tab/Shift+Tab para sangrar, Enter que conserva la sangría y una
panel inferior con Consola, Historial, Compilar y Firmar (cerrado hasta que hace falta;
``Ctrl + ` `` la abre). Cada fichero abierto es una **pestaña**; cambiar de pestaña no pierde
cambios y al recargar vuelven las pestañas, la activa y las carpetas abiertas del árbol. El
contenido se lee de OPFS solo para la pestaña que se ve: las demás se cargan al pulsarlas. Cada
documento tiene un **undo tree** con ramas: deshacer y escribir otra cosa no borra la rama
anterior; el historial se guarda en IndexedDB por ventana y documento, con deltas y checkpoints.
La barra del fichero deja **Guardar** a la vista y agrupa en **Archivo** lo demás (nuevo,
subir, **exportar/importar el proyecto en `.zip`**, descargar, renombrar, borrar, historial); el
botón **Compilar** abre el panel en su
pestaña de compilación. `Ctrl+F` abre buscar, `Ctrl+H` buscar y reemplazar, `Ctrl+G` va a una
línea y `Ctrl+P` al filtro del árbol. El proyecto se exporta con rutas, carpetas y binarios, y al importarlo se
reemplaza `/proyecto` después de confirmar. En **Tema** puedes activar **Solo iconos en la barra del editor** para
quedarte con los iconos y sus tooltips; también eliges el **tamaño del editor** (12-16 px). El selector ofrece API 27–35, pero solo acepta JAR verificados para la API elegida.
Las API 27–33 permiten elegir el JAR generado de fuentes AOSP o el ZIP oficial de Google
para la API seleccionada. API 34 acepta el SDK de Google o el stub AOSP parcial,
y API 35 solo el SDK de Google. No se distribuye ningún JAR ni se descarga
automáticamente. La aceptación del JAR no certifica todas las declaraciones ni el
comportamiento de todas las aplicaciones. Si no coincide la huella, no se reemplaza
el archivo anterior. El SDK local solo se ofrece si coincide la API y se comprueba
su huella al traerlo.

Con un ZIP oficial descargado por separado, puedes verificar importación,
aislamiento entre APIs y, opcionalmente, Compilar debug en Chromium:
`node .github/scripts/pages-google-sdks.cjs SITIO API ZIP STUB_AOSP_34 [--compilar]`.
La prueba no sirve ni sube los SDK ni abre enlaces externos.

**Ajustes del proyecto** lee y guarda `minSdk`, `targetSdk`,
`versionCode` y `versionName` en el propio `AndroidManifest.xml` (sin fichero paralelo y sin
`maxSdkVersion`). El tema de interfaz (oscuro, Catppuccin, Rosé Pine, Tokyo Night,
Gruvbox) y la paleta de la terminal se eligen en **Tema**, en la barra de estado. El árbol arranca
**cerrado**; el campo de filtro deja el fichero buscado y sus carpetas (`Ctrl+P` lleva al campo) y
`build/` se ve atenuado con la etiqueta **generado**. La cabecera del explorador
tiene botones para contraerlo o desplegarlo entero. El botón de subir escribe en la carpeta del
fichero abierto; el menú de una carpeta permite subir ahí o una carpeta entera, conservando sus
subdirectorios. Para mover, se arrastra una fila a otra carpeta con ratón o lápiz, o se usa
**Mover a…** en el menú de mantener pulsado (la vía fiable en táctil). Todo va directo a OPFS:
ningún byte sale del navegador.
`pestana.js` lleva el editor, pestañas, árbol y apkc.wasm; `historial.js` el undo tree; `temas.js`
aplica la piel; `vistas.js` siembra el árbol, cambia de vista (también por hash,
`index.html#pestana`) y refleja rótulos; `diagnostico.js` explica la salida pegada. Las pruebas de navegador, de creación y de la pestaña usan los mismos ids de siempre. El
detalle de la estructura, los ids, los atajos y los límites del editor está en
`studio/EDITOR.md`.
