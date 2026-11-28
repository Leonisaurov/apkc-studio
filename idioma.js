// Idioma de la interfaz. Solo se traduyen las cadenas del marco y del Inicio; el editor y las
// opciones avanzadas conservan su vocabulario técnico. Sin red, sin bibliotecas (§182).
const CLAVE = "apkc-studio/idioma";

const TEXTO = {
  es: {
    "nav.inicio": "Inicio", "nav.editor": "Editor", "nav.explorador": "Explorador",
    "crear.titulo": "Crear un proyecto",
    "crear.sub": "Pon el nombre, el package y, si quieres, un icono. Después editas todos los ficheros generados y compilas la app aquí mismo, sin Gradle y sin salir del navegador.",
    "crear.nombre": "Nombre de la app", "crear.package": "Package",
    "crear.icono": "Icono (opcional, PNG)", "crear.plantilla": "Plantilla",
    "crear.api": "API de compilación",
    "crear.boton": "Crear proyecto y editar", "crear.instalar": "Instalar apkc studio",
    "crear.almacenamiento": "El proyecto vive en el almacenamiento de este navegador (OPFS), en este origen y en este dispositivo. Cambiar de puerto o dominio, abrirlo en otro navegador o borrar los datos del sitio lo elimina. Usa Archivo → Exportar proyecto (.zip) para guardar una copia y poder importarla después.",
    "ayudas.titulo": "Atajos de teclado", "ajustes.idioma": "Idioma",
    "atajo.guardar": "guarda el fichero abierto", "atajo.repetir": "repite el último comando",
    "atajo.panel": "abre o cierra el panel",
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
    "nav.inicio": "Start", "nav.editor": "Editor", "nav.explorador": "Explorer",
    "crear.titulo": "Create a project",
    "crear.sub": "Set the name, package and, optionally, an icon. Then edit every generated file and build the app right here, without Gradle and without leaving the browser.",
    "crear.nombre": "App name", "crear.package": "Package",
    "crear.icono": "Icon (optional, PNG)", "crear.plantilla": "Template",
    "crear.api": "Build API",
    "crear.boton": "Create project and edit", "crear.instalar": "Install apkc studio",
    "crear.almacenamiento": "The project lives in this browser's storage (OPFS), on this origin and this device. Changing port or domain, opening it in another browser or clearing site data removes it. Use File → Export project (.zip) to keep a copy and import it later.",
    "ayudas.titulo": "Keyboard shortcuts", "ajustes.idioma": "Language",
    "atajo.guardar": "saves the open file", "atajo.repetir": "runs the last command again",
    "atajo.panel": "toggles the panel",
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
  const selector = document.getElementById("idioma-ui");
  if (selector) selector.value = idioma;
  return idioma;
}

(() => {
  aplicarIdioma(lee());
  const selector = document.getElementById("idioma-ui");
  if (selector) selector.addEventListener("change", () => aplicarIdioma(selector.value));
})();
