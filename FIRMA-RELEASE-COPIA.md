# A7.4 — contrato de firma local para copias UUID

El módulo `firma-release-copia.mjs` no cambia el compilador ni la última APK
debug y no instala/publica nada. Puede incorporarse a un panel de la copia
editable que seleccione el archivo JKS/P12, el formato y una identidad de
certificado, sin crear ni guardar claves privadas automáticamente.

## Integración del anfitrión

1. La inspección usa un staging OPFS efímero de propiedad exclusiva, distinto
   del proyecto y del SDK. Llama a `inspeccionarClaveReleaseCopia` con bytes de
   clave, contraseña y un adaptador privado. Devuelve únicamente alias, hash
   SHA-256 y fecha de validez de las identidades; no devuelve consola ni clave.
2. El anfitrión muestra el proyecto UUID, revisión guardada, SDK, formato,
   alias y huella del certificado, y confirma explícitamente **una** operación
   de firma. No usa la selección de depuración. Crea
   `prepararFirmaReleaseCopia({proyectoId, revisionProyecto, sdk, formato,
   alias, certificadoSha256, keystoreSha256})`. Su `idBuild` aleatorio debe
   tener un staging propio; si se reintenta, se crea otro plan/UUID.
3. Tras la aprobación explícita, llama
   `autorizarFirmaReleaseCopia(plan,{confirmado:true})`. Es un permiso opaco
   de un solo uso ligado al plan, no un registro de consentimiento del usuario:
   la interfaz sigue siendo responsable de mostrar la revisión real y confirmar.
4. Bajo el mismo candado de la copia, el anfitrión vuelve a constatar la
   revisión guardada y la huella SDK, copia **sólo** las fuentes y SDK a un
   staging nuevo, y llama a `ejecutarFirmaReleaseCopia(plan,permiso,adaptador)`.
   Adaptador:
   - `clave` (Uint8Array) y `storepass` se entregan una vez; borra los campos
     del formulario y sus copias cuando se envían. No mantener la contraseña
     en mensajes, storage, URL, console, diagnósticos ni informes de build.
   - `escribirClave(ruta,bytes)` crea el archivo sólo en
     `/firma-release/<idBuild>/clave` del staging, nunca en el OPFS raíz del
     proyecto, debug ni SDK.
   - `ejecutar(argv)` manda la orden al worker privado, sin registrar
     argumentos ni salida. **Monta/refresca la raíz después de escribir la
     clave**: el worker lee el árbol al montar. El puente consume la consola
     estrictamente para los veredictos y no la propaga.
   - `leer(ruta)` devuelve una lectura independiente del resultado firmado.
   - `limpiarClave(ruta)` quita la clave y confirma ausencia. Si no se
     confirma, la operación falla sin ofrecer un archivo.
   - Siempre cerrar el worker y borrar su subárbol temporal propio en
     `finally`. El puente limpia su copia de bytes y sus arrays de argumentos,
     pero JavaScript no garantiza borrado físico de strings, clones del motor,
     memoria del worker o almacenamiento; el cierre y descarte siguen siendo
     necesarios.
5. `leerArtefactoReleaseCopia(artefacto,proyectoId)` comprueba identidad,
   referencia BuildService y hash, y devuelve copia de los bytes verificados
   para descarga local. Si se persiste en otro hito, usar un registro de
   release separado e inmutable por UUID de build y volver a comprobar hash;
   `referencia.ruta` es una identidad virtual, no prueba de persistencia.
   Nunca pasarlo a `publicarApkVerificado` (debug) ni a instalación automática.

El puente revalida contenido de la clave y huella elegida dentro del worker
antes de compilar. La firma se comprueba por contenido: APK exige v1 y v2
válidos (v4 desactivado deliberadamente); AAB exige firma JAR v1 válida y
reconocimiento de bundle de APKC por contenido. El certificado DER del bloque
JAR se compara con la huella aprobada. Se releen los bytes antes/después de
`verify` para evitar ofrecer un resultado distinto del verificado. APKC
comprueba criptografía y coherencia de los firmantes; la lectura DER sólo
confronta identidad, no implementa un verificador nuevo.

## Alcance y evidencia

- `node --test prueba-firma-release-pura.mjs` (sin red ni dispositivo).
- `JAVA_HOME=<JDK17> GOOGLE_JAR_34=<SDK34 verificado> CHROME=<Chromium>
  APKSIGNER=<build-tools/apksigner> AAPT2=<build-tools/aapt2>
  node prueba-firma-release-copia.cjs <paquete construido>`.
  La prueba crea un JKS RSA sintético propio, y lo elimina junto con APK/AAB
  temporales. Verifica con el worker Go/WASM existente y, por separado, con
  apksigner/aapt2 y jarsigner/keytool. No se usa ninguna clave del usuario.
- AAB probado: firma JAR, certificado exacto y entradas
  BundleConfig.pb/base/manifest/base/dex. No implica validación por Play,
  distribución, instalación, compatibilidad con todo APK/AAB arbitrario,
  validación de cadena de confianza, rotación ni soporte de todos los tipos
  de keystore. JKS RSA es la combinación ejercitada; el backend decide otras.

## Panel independiente

`firma-release-copia.html#<UUID>` ofrece el flujo de revisión y confirmación.
`firma-release-opfs.mjs` usa la captura guardada y las reglas del ZIP,
verifica el SDK por huella, revalida fuentes bajo el candado UUID y ejecuta
sobre `firmas-temporales-release/<idBuild>`. `panel-firma-release-copia.mjs`
limpia las contraseñas y el selector de clave incluso en fallos, y sólo
habilita la descarga explícita después de recibir un artefacto verificado.

Añadir al shell/servidor (precache y listas estáticas) los cinco recursos:
`firma-release-copia.html`, `firma-release-copia.css`,
`firma-release-copia.mjs`, `firma-release-opfs.mjs` y
`panel-firma-release-copia.mjs`. El editor puede enlazar al panel por UUID;
no necesita pasar credenciales ni modificar el flujo debug.

La prueba visible usa la misma invocación JDK/SDK/Chromium que la anterior,
con `prueba-panel-firma-release-copia.cjs` y opcionalmente
`APKC_PRUEBA_TACTIL=1`. Verifica rechazo por credenciales, cancelación
antes/durante operación, revisión obsoleta, descarga APK/AAB, conservación
de la APK debug y fuentes, borrado del staging y ausencia de credenciales
en storage/consola; todo con una clave sintética y sin red.

### Recuperación después de un cierre abrupto

Antes de crear fuentes, SDK o clave, el staging confirma una marca UTF-8
exacta `.apkc-studio-release-owner.json` de versión 1, propietario
`apkc-studio-release-staging` e identificador UUID del directorio. Toda la
operación conserva un candado exclusivo de Web Locks
`apkc-studio:firma-release-staging-v1:<UUID>`. Cuando se vuelve a abrir el
panel, la recuperación lista el namespace y solamente elimina una entrada
propia cuyo marcador coincide byte a byte, cuya identidad de directorio
coincide y cuyo candado exclusivo se obtiene con `ifAvailable`. Las entradas
activas, ajenas, antiguas sin marca o no verificables se conservan y el panel
muestra el resultado. La prueba de navegador comprueba esas cuatro clases y
un fallo de eliminación inyectado, usando un JKS sintético propio y dos
pestañas reales. Después de un cierre abrupto, no se promete borrado físico
ni que un almacén cifrado no quede hasta la próxima apertura del panel.
