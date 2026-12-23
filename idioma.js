// Idioma de la interfaz. Solo se traduyen las cadenas del marco y del Inicio; el editor y las
// opciones avanzadas conservan su vocabulario técnico. Sin red, sin bibliotecas (§182).
const CLAVE = "apkc-studio/idioma";

const TEXTO = {
  es: {
    "nav.inicio": "Inicio", "nav.editor": "Editor", "nav.explorador": "Explorador del proyecto",
    "nav.pantalla": "Pantalla", "nav.apps": "Aplicaciones", "nav.deps": "Dependencias",
    "nav.archivos": "Gestor de archivos",
    "inicio.renombrarProyecto": "Renombrar proyecto",
    "inicio.duplicarProyecto": "Duplicar proyecto",
    "inicio.duplicar": "Duplicar",
    "inicio.notaDuplicar": "Solo se copian fuentes guardadas, sin APK, SDK ni claves.",
    "inicio.sufijoCopia": " (copia)",
    "inicio.duplicando": "Copiando fuentes guardadas…",
    "inicio.cancelandoCopia": "Cancelando la copia…",
    "inicio.duplicado": "Proyecto duplicado.",
    "inicio.duplicarError": "No se pudo duplicar el proyecto. El original no se modificó.",
    "inicio.nombreProyecto": "Nombre del proyecto",
    "inicio.renombrarCancelar": "Cancelar",
    "inicio.renombrarGuardar": "Guardar nombre",
    "inicio.renombrarInvalido": "Escribe un nombre válido de hasta 120 caracteres.",
    "inicio.renombrarConflicto": "Otra pestaña cambió el nombre. Cierra y vuelve a abrir este diálogo.",
    "inicio.renombrarError": "No se pudo guardar el nombre. No se modificaron los archivos.",
    "inicio.renombrado": "Nombre guardado.",
    "inicio.importarZip": "Importar ZIP como proyecto nuevo",
    "inicio.archivoZip": "Archivo ZIP",
    "inicio.apiZip": "API de compilación",
    "inicio.notaZip": "Crea una copia separada. No instala un SDK ni sustituye otro proyecto.",
    "inicio.eligeApiZip": "Elige la API original de compilación",
    "inicio.importar": "Importar",
    "inicio.importandoZip": "Importando fuentes…",
    "inicio.importadoZip": "Proyecto importado.",
    "inicio.cancelandoZip": "Cancelando la importación…",
    "inicio.crearPlantilla": "Crear desde plantilla",
    "inicio.apiPlantilla": "API de compilación y objetivo",
    "inicio.notaPlantilla": "API mínima: 21. No instala un SDK ni reemplaza otro proyecto.",
    "inicio.eligeApiPlantilla": "Elige la API de compilación",
    "inicio.crearEditable": "Crear proyecto",
    "inicio.creandoEditable": "Creando fuentes…",
    "inicio.creadoEditable": "Proyecto creado.",
    "inicio.cancelandoEditable": "Cancelando la creación…",
    "inicio.plantilla.hola": "Hola mundo",
    "inicio.plantilla.contador": "Contador",
    "inicio.proyectos": "Proyectos editables",
    "selector.boton": "Proyectos",
    "papelera.titulo": "Papelera",
    "papelera.mover": "Mover a la papelera",
    "papelera.nota": "No se borran archivos. Restaura un proyecto para volver a abrirlo.",
    "papelera.confirmacion": "No se borrará nada. Puedes seguir guardando en las pestañas abiertas. Restaura el proyecto para volver a abrirlo, compilarlo o exportarlo.",
    "papelera.cancelar": "Cancelar",
    "papelera.vacia": "La papelera está vacía.",
    "papelera.restaurar": "Restaurar",
    "papelera.movido": "Proyecto movido a la papelera.",
    "papelera.restaurado": "Proyecto restaurado.",
    "papelera.conflicto": "El proyecto ya cambió en otra pestaña. Actualiza la selección.",
    "papelera.error": "No se pudo actualizar la papelera.",
    "selector.titulo": "Abrir proyecto",
    "selector.cerrar": "Cerrar",
    "selector.nota": "Abre en esta pestaña o usa ↗ para abrir en otra.",
    "selector.otraPestana": "Abrir en otra pestaña",
    "selector.salida.ocupado": "Espera a que termine la operación o composición. También puedes abrir en otra pestaña.",
    "selector.salida.pendientes": "Guarda o descarta los borradores y resuelve los conflictos antes de salir. También puedes abrir en otra pestaña.",
    "selector.buscar": "Buscar por nombre o paquete",
    "selector.sinResultados": "No hay proyectos que coincidan.",
    "inicio.proyectosOrden": "Los abiertos recientemente aparecen primero.",
    "inicio.proyectosLista": "Abrir proyecto",
    "inicio.proyectosBuscando": "Buscando proyectos guardados…",
    "inicio.proyectosVacio": "Aquí aparecerán los proyectos que crees, importes o prepares para editar.",
    "inicio.proyectosError": "No se pudieron consultar los proyectos editables. Vuelve a Inicio para reintentar.",
    "crear.titulo": "Crear un proyecto",
    "crear.sub": "Pon el nombre, el package y, si quieres, un icono. Después editas todos los ficheros generados y compilas la app aquí mismo, sin Gradle y sin salir del navegador.",
    "crear.nombre": "Nombre de la app", "crear.package": "Package",
    "crear.icono": "Icono (opcional, PNG)", "crear.plantilla": "Plantilla",
    "crear.api": "API de compilación",
    "crear.apiAyuda": "Compila con JAR propio para API 27 y 28 (parciales), 29 a 33. Para API 34 o 35, elige un JAR verificado.",
    "crear.boton": "Crear proyecto y editar", "crear.instalar": "Instalar apkc studio",
    "crear.almacenamiento": "El proyecto vive en el almacenamiento de este navegador (OPFS), en este origen y en este dispositivo. Cambiar de puerto o dominio, abrirlo en otro navegador o borrar los datos del sitio lo elimina. Usa Archivo → Exportar proyecto (.zip) para guardar una copia y poder importarla después.",
    "ayudas.titulo": "Atajos de teclado", "ajustes.idioma": "Idioma",
    "atajo.guardar": "guarda el fichero abierto", "atajo.repetir": "repite el último comando",
    "atajo.panel": "abre o cierra el panel",
    "flotante.alternar": "Vista previa flotante",
    "flotante.region": "Vista previa flotante del layout",
    "flotante.mover": "Mover la vista previa flotante",
    "flotante.enVez": "Usar la miniatura en vez del panel lateral",
    "flotante.titulo": "Previa",
    "flotante.restaurar": "Restaurar la vista previa flotante",
    "flotante.minimizar": "Minimizar la vista previa flotante",
    "flotante.cerrar": "Ocultar la vista previa flotante",
    "flotante.canvas": "Dibujo del layout del editor, sin compilar, en miniatura",
    "flotante.esquina": "Tamaño de la vista previa flotante",
    "flotante.redimensionar": "Arrastra para redimensionar; Mayús y flechas cambian la opacidad",
    "diag.resumen": "¿Falló un comando? Pega la salida y te la explico",
    "diag.privacidad": "Se queda en este navegador: nada sale de la página. Las reglas solo explican mensajes que apkc imprime de verdad.",
    "diag.etiqueta": "Salida de apkc",
    "diag.placeholder": "Pega aquí la salida de apkc, por ejemplo:\n[build] aapt2 compile never started: pipe: not implemented on js",
    "diag.analizar": "Analizar", "diag.limpiar": "Limpiar", "diag.descargar": "Descargar informe",
    "diag.vacio": "Pega la salida de apkc (la consola del panel o la de tu terminal) y pulsa Analizar.",
    "diag.noReconozco": "No reconozco ningún mensaje de apkc en lo pegado. Prueba con la salida completa del comando.",
    "diag.regla": " regla reconocida", "diag.reglas": " reglas reconocidas",
    "diag.sinExplicar": " línea(s) sin explicar", "diag.queHacer": "Qué hacer: ",
    "diag.tituloDesconocidas": "Líneas que no conozco",
    "diag.notaDesconocidas": "No las invento: este panel solo explica lo que tiene una regla medida. Si el error se repite, ese texto es el que hay que llevar a quien mantiene apkc.",
    "diag.error": "no se pudo analizar: ",
  },
  en: {
    "nav.inicio": "Start", "nav.editor": "Editor", "nav.explorador": "Project explorer",
    "nav.pantalla": "Screen", "nav.apps": "Apps", "nav.deps": "Dependencies",
    "nav.archivos": "File manager",
    "inicio.renombrarProyecto": "Rename project",
    "inicio.duplicarProyecto": "Duplicate project",
    "inicio.duplicar": "Duplicate",
    "inicio.notaDuplicar": "Copies only saved sources, not APKs, SDKs, or keys.",
    "inicio.sufijoCopia": " (copy)",
    "inicio.duplicando": "Copying saved sources…",
    "inicio.cancelandoCopia": "Cancelling duplication…",
    "inicio.duplicado": "Project duplicated.",
    "inicio.duplicarError": "Could not duplicate the project. The original was not changed.",
    "inicio.nombreProyecto": "Project name",
    "inicio.renombrarCancelar": "Cancel",
    "inicio.renombrarGuardar": "Save name",
    "inicio.renombrarInvalido": "Enter a valid name of up to 120 characters.",
    "inicio.renombrarConflicto": "Another tab changed the name. Close and reopen this dialog.",
    "inicio.renombrarError": "Could not save the name. No files were changed.",
    "inicio.renombrado": "Name saved.",
    "inicio.importarZip": "Import ZIP as a new project",
    "inicio.archivoZip": "ZIP file",
    "inicio.apiZip": "Compilation API",
    "inicio.notaZip": "Creates a separate copy. It does not install an SDK or replace another project.",
    "inicio.eligeApiZip": "Choose the original compilation API",
    "inicio.importar": "Import",
    "inicio.importandoZip": "Importing sources…",
    "inicio.importadoZip": "Project imported.",
    "inicio.cancelandoZip": "Cancelling import…",
    "inicio.crearPlantilla": "Create from template",
    "inicio.apiPlantilla": "Compilation and target API",
    "inicio.notaPlantilla": "Minimum API: 21. Does not install an SDK or replace another project.",
    "inicio.eligeApiPlantilla": "Choose the compilation API",
    "inicio.crearEditable": "Create project",
    "inicio.creandoEditable": "Creating sources…",
    "inicio.creadoEditable": "Project created.",
    "inicio.cancelandoEditable": "Cancelling creation…",
    "inicio.plantilla.hola": "Hello world",
    "inicio.plantilla.contador": "Counter",
    "inicio.proyectos": "Editable projects",
    "selector.boton": "Projects",
    "papelera.titulo": "Trash",
    "papelera.mover": "Move to trash",
    "papelera.nota": "No files are deleted. Restore a project to open it again.",
    "papelera.confirmacion": "Nothing will be deleted. You can still save in open tabs. Restore the project to reopen, build or export it.",
    "papelera.cancelar": "Cancel",
    "papelera.vacia": "Trash is empty.",
    "papelera.restaurar": "Restore",
    "papelera.movido": "Project moved to trash.",
    "papelera.restaurado": "Project restored.",
    "papelera.conflicto": "The project changed in another tab. Refresh your selection.",
    "papelera.error": "Could not update the trash.",
    "selector.titulo": "Open project",
    "selector.cerrar": "Close",
    "selector.nota": "Open in this tab or use ↗ to open another tab.",
    "selector.otraPestana": "Open in another tab",
    "selector.salida.ocupado": "Wait for the operation or text composition to finish. You can also open another tab.",
    "selector.salida.pendientes": "Save or discard drafts and resolve conflicts before leaving. You can also open another tab.",
    "selector.buscar": "Search by name or package",
    "selector.sinResultados": "No matching projects.",
    "inicio.proyectosOrden": "Recently opened projects appear first.",
    "inicio.proyectosLista": "Open project",
    "inicio.proyectosBuscando": "Looking for saved projects…",
    "inicio.proyectosVacio": "Projects you create, import, or prepare for editing will appear here.",
    "inicio.proyectosError": "Could not load editable projects. Return to Start to try again.",
    "crear.titulo": "Create a project",
    "crear.sub": "Set the name, package and, optionally, an icon. Then edit every generated file and build the app right here, without Gradle and without leaving the browser.",
    "crear.nombre": "App name", "crear.package": "Package",
    "crear.icono": "Icon (optional, PNG)", "crear.plantilla": "Template",
    "crear.api": "Build API",
    "crear.apiAyuda": "Build with an APKC AOSP JAR for API 27 and 28 (partial), 29 through 33. For API 34 or 35, choose a verified JAR.",
    "crear.boton": "Create project and edit", "crear.instalar": "Install apkc studio",
    "crear.almacenamiento": "The project lives in this browser's storage (OPFS), on this origin and this device. Changing port or domain, opening it in another browser or clearing site data removes it. Use File → Export project (.zip) to keep a copy and import it later.",
    "ayudas.titulo": "Keyboard shortcuts", "ajustes.idioma": "Language",
    "atajo.guardar": "saves the open file", "atajo.repetir": "runs the last command again",
    "atajo.panel": "toggles the panel",
    "flotante.alternar": "Floating preview",
    "flotante.region": "Floating layout preview",
    "flotante.mover": "Move the floating preview",
    "flotante.enVez": "Use the thumbnail instead of the side panel",
    "flotante.titulo": "Preview",
    "flotante.restaurar": "Restore the floating preview",
    "flotante.minimizar": "Minimize the floating preview",
    "flotante.cerrar": "Hide the floating preview",
    "flotante.canvas": "Drawing of the editor layout, not compiled, as a thumbnail",
    "flotante.esquina": "Size of the floating preview",
    "flotante.redimensionar": "Drag to resize; Shift and arrow keys change the opacity",
    "diag.resumen": "Did a command fail? Paste its output and I will explain it",
    "diag.privacidad": "It stays in this browser: nothing leaves the page. The rules only explain messages that apkc really prints.",
    "diag.etiqueta": "apkc output",
    "diag.placeholder": "Paste the apkc output here, for example:\n[build] aapt2 compile never started: pipe: not implemented on js",
    "diag.analizar": "Analyze", "diag.limpiar": "Clear", "diag.descargar": "Download report",
    "diag.vacio": "Paste the apkc output (the panel console or your terminal) and click Analyze.",
    "diag.noReconozco": "I do not recognize any apkc message in what you pasted. Try the full output of the command.",
    "diag.regla": " rule recognized", "diag.reglas": " rules recognized",
    "diag.sinExplicar": " line(s) unexplained", "diag.queHacer": "What to do: ",
    "diag.tituloDesconocidas": "Lines I do not know",
    "diag.notaDesconocidas": "I do not make them up: this panel only explains what has a measured rule. If the error repeats, that text is what you should send to whoever maintains apkc.",
    "diag.error": "could not analyze: ",
  },
};

// Las reglas del diagnóstico viven en app.js en español. Aquí solo se guarda la versión inglesa,
// indexada por el id de la regla, para no duplicar la fuente ni tocar el modelo puro.
const REGLAS_EN = {
  "proyecto-incompleto": {
    que: "there is no apkc project in the directory where the command ran",
    hacer: "enter the project folder, or start one with `apkc create .` (or `apkc create <folder>`). apkc does not search upwards: it works where the cwd is. Older versions only said `stat src: no such file or directory`.",
  },
  "sdk-java-home": {
    que: "apkc cannot find the Android SDK or the JDK",
    hacer: "export ANDROID_HOME (or JAVA_HOME) in the shell that runs the command; in Termux the SDK is usually in ~/Android and the JDK in $PREFIX/lib/jvm. Check with `apkc doctor`, which prints the path it resolved.",
  },
  "build-tools-parse": {
    que: "a folder under build-tools does not look like a version",
    hacer: "that folder is not from the SDK: move it out of build-tools/.",
  },
  "keystore-missing": {
    que: "the debug keystore does not exist, and without it there is no signed apk",
    hacer: "let the SDK create it by installing anything, or generate it: keytool -genkeypair -keystore ~/.android/debug.keystore -storepass android -keypass android -alias androiddebugkey -keyalg RSA -dname 'CN=Android Debug,O=Android,C=US'.",
  },
  "herramienta-no-arranca": {
    que: "the SDK tool never started (it did not fail while running)",
    hacer: "it is a startup problem, not your code: the file does not exist, is not executable, or the binary is for another architecture. `apkc doctor` prints the path it resolved for each tool. In a js/wasm build the reason is that the browser cannot talk to a process: neither aapt2 nor javac nor d8 exist there.",
  },
  "keystore-file-missing": {
    que: "the path passed with --keystore does not point to any file",
    hacer: "check it with ls: `apkc doctor` prints the path it is using and --keystore takes another one. Before this change Go signing rejected it with its own message, but --signer=jvm let the Java stack of apksigner through; now apkc stops it before choosing a backend.",
  },
  "aar-not-read": {
    que: "the store is not in a format apkc can open",
    hacer: "convert it: keytool -importkeystore -srckeystore old -destkeystore new -deststoretype PKCS12. If you cannot, build with --signer=jvm.",
  },
  "keystore-password": {
    que: "the keystore password does not open the store",
    hacer: "pass --storepass with the right one; for the debug store it is android.",
  },
  "keystore-alias": {
    que: "the requested alias is not in the keystore",
    hacer: "list the names: keytool -list -keystore <path>. With one key and no name, apkc uses it without asking.",
  },
  kotlinc: {
    que: "there are .kt sources but the Kotlin compiler is not installed",
    hacer: "install kotlinc or remove the .kt files; apkc does not download tools on its own.",
  },
  stdlib: {
    que: "the Kotlin standard library is missing from jar/",
    hacer: "copy kotlin-stdlib-<version>.jar into jar/: it compiles without it and then fails at startup.",
  },
  "duplicate-class": {
    que: "the same class is provided by the project and by a dependency",
    hacer: "remove the jar that repeats it or change your own package. It is a hard failure on purpose: two copies of a class are resolved at runtime by picking one.",
  },
  "d8-drop": {
    que: "d8 drops a class because of a type it cannot see",
    hacer: "usually the jar providing that type is missing; if it is a dependency between buckets, check that the jar is in jar/.",
  },
  "d8-bucket": {
    que: "a dependency bucket could not be dexed",
    hacer: "the log carries the output of d8 below. If it is memory, retry with APKC_JOBS=1; if it is a specific jar, remove it and try again.",
  },
  bundletool: {
    que: "an .aab was requested and bundletool is nowhere apkc looks",
    hacer: "download the jar to ~/Android/bundletool or put bundletool on the PATH.",
  },
  jarsigner: {
    que: "a bundle cannot be signed without jarsigner",
    hacer: "jarsigner comes with the JDK; if apkc resolved another one, check JAVA_HOME.",
  },
  "install-signature": {
    que: "the installed app is signed with a different key",
    hacer: "uninstall the installed version, or go back to the key it was first installed with.",
  },
  "install-other": {
    que: "the package manager rejected the installation",
    hacer: "the code says why; the log of apkc prints the line pm returned.",
  },
  pid: {
    que: "the app died before there was a process to read the log from",
    hacer: "apkc dumps the phone's crash buffer before saying anything: look at the FATAL exception above.",
  },
  "native-libs": {
    que: "notice: the .so files travel compressed because the manifest says nothing",
    hacer: "it is not an error. If you want the system to map them from the apk, set extractNativeLibs=\"false\" and apkc stores them uncompressed and page aligned.",
  },
  "type-changed": {
    que: "the project type (apk/aab) changed since the last build",
    hacer: "expected: one full round.",
  },
  "constants-moved": {
    que: "an R.* value or a constant forced a full rebuild",
    hacer: "expected: javac copies constant values into the .class files, so you cannot invalidate only the code that read them.",
  },
  "state-version": {
    que: "the incremental state was written by another version of apkc",
    hacer: "normal after an upgrade: one round produces everything again.",
  },
  "not-a-class": {
    que: "something apkc expected to read is not what it claimed to be",
    hacer: "if it appears in the middle of a successful build, it is a corrupt file in build/: run apkc clean and try another round.",
  },
};

function lee() {
  try {
    const v = localStorage.getItem(CLAVE);
    return v === "en" ? "en" : "es";
  } catch (e) { return "es"; }
}

export function idiomaActual() { return lee(); }

// Los módulos que pintan sus propios nodos no pueden usar `data-i18n`: piden la cadena por
// clave. Si falta la traducción se cae al español, que es el idioma por defecto de la página.
export function textoIdioma(clave) {
  const texto = TEXTO[lee()][clave];
  return texto === undefined ? TEXTO.es[clave] : texto;
}

// El texto de las reglas lo pinta diagnostico.js desde app.js, en español. Si no hay traducción
// para un id, se conserva el original en vez de dejar un hueco.
export function textoRegla(id, campo, original) {
  if (lee() === "en") {
    const traduccion = REGLAS_EN[id];
    if (traduccion && traduccion[campo] !== undefined) return traduccion[campo];
  }
  return original;
}

export function aplicarIdioma(cual) {
  const idioma = cual === "en" ? "en" : "es";
  try { localStorage.setItem(CLAVE, idioma); } catch (e) { /* sin persistencia */ }
  document.documentElement.lang = idioma;
  for (const elemento of document.querySelectorAll("[data-i18n]")) {
    const texto = TEXTO[idioma][elemento.dataset.i18n];
    if (texto !== undefined) elemento.textContent = texto;
  }
  // Los marcadores de posición no son texto del elemento: van en su propio atributo.
  for (const elemento of document.querySelectorAll("[data-i18n-placeholder]")) {
    const texto = TEXTO[idioma][elemento.dataset.i18nPlaceholder];
    if (texto !== undefined) elemento.placeholder = texto;
  }
  // Los títulos emergentes y los nombres accesibles también van en atributos. Así se traducen
  // los controles de la vista previa flotante, que no tienen texto visible que reescribir.
  for (const elemento of document.querySelectorAll("[data-i18n-title]")) {
    const texto = TEXTO[idioma][elemento.dataset.i18nTitle];
    if (texto !== undefined) elemento.title = texto;
  }
  for (const elemento of document.querySelectorAll("[data-i18n-aria]")) {
    const texto = TEXTO[idioma][elemento.dataset.i18nAria];
    if (texto !== undefined) elemento.setAttribute("aria-label", texto);
  }
  const selector = document.getElementById("idioma-ui");
  if (selector) selector.value = idioma;
  // Los módulos que pintan su propio resultado necesitan repintarlo con el idioma nuevo.
  document.dispatchEvent(new CustomEvent("apkc:idioma", { detail: idioma }));
  return idioma;
}

(() => {
  aplicarIdioma(lee());
  const selector = document.getElementById("idioma-ui");
  if (selector) selector.addEventListener("change", () => aplicarIdioma(selector.value));
})();
