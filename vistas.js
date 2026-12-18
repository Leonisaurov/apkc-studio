// El marco de la página: cinco vistas (crear, editor, pantalla, dependencias y aplicaciones), y el
// botón que escribe el proyecto generado en OPFS y abre sus ficheros. La lógica de apkc.wasm y del editor
// sigue en pestana.js; aquí solo se decide qué se ve y se siembra el árbol con buildProject.

import { buildProject, DESCRIPCIONES } from "./app.js";
import { textoIdioma } from "./idioma.js";
import { estadoWorkspace, hashDeVista, vistaDesdeHash, vistaWorkspace } from "./workspace-comandos.mjs";
import {
  PROYECTO, hospedador, abrir, refrescarArbol, estaSucio,
  hayDocumentosSucios, confirmarDescartes, limpiarEstadoEditor,
  conBloqueo, publicar, PREVIA_PANEL, decidirImportacion,
} from "./pestana.js";

// Cinco vistas: Inicio, Editor, Pantalla (la vista previa a página completa), Dependencias y
// Aplicaciones (el launcher de la fase II). `mostrar()` conmuta por id, así que basta con registrar
// el nombre y poner la sección hermana. Se exporta para que el launcher conmute a Pantalla al abrir
// una app instalada sin duplicar la lógica de las pestañas ni del `body[data-vista]`.
export const NOMBRES = {
  crear: "Inicio", pestana: "Editor", vista: "Pantalla", deps: "Dependencias",
  apps: "Aplicaciones",
};
// El nombre de la vista vive en el mismo diccionario que la navegación: conservamos NOMBRES para
// quien lo consume tal cual y guardamos aparte la clave que traduce el estado general.
const CLAVES_NOMBRES = {
  crear: "nav.inicio", pestana: "nav.editor", vista: "nav.pantalla",
  deps: "nav.deps", apps: "nav.apps",
};
function pintarEstado(vista) {
  const estado = document.getElementById("estado-general");
  if (!estado) return;
  const clave = CLAVES_NOMBRES[vista];
  estado.textContent = clave ? textoIdioma(clave) : (NOMBRES[vista] || vista);
}
// Aviso para los launchers: se publica en cada cambio de vista, no solo al entrar en Aplicaciones,
// porque el panel junto al teléfono vive en Pantalla y también tiene que leer el registro de OPFS.
// No es una petición ni un estado nuevo; es el mismo cambio de vista.
export const EVENTO_VISTA = "apkc:vista";
// Seis superficies en móvil: las cuatro pedidas (archivos, creador, Pantalla y editor) y las
// dos vistas auxiliares que ya existen. No son ids nuevos: `archivos` es el `<aside>` y el resto
// son las secciones de `#vistas`.
export const SUPERFICIES_MOVIL = ["archivos", "crear", "pestana", "vista", "apps", "deps"];

const CONSULTA_MOVIL = typeof window !== "undefined" && window.matchMedia
  ? window.matchMedia("(max-width: 760px)") : null;
const desplazamientos = new Map();
let vistaActual = null;
let superficieActual = "crear";
// `aplicarIdioma` ya publica el cambio: el estado general se repinta sin esperar a cambiar de vista.
if (typeof document !== "undefined" && document.addEventListener) {
  document.addEventListener("apkc:idioma", () => pintarEstado(vistaActual));
}

// `modo-telefono` y `data-tel-superficie` son del emulador explícito: los pone y retira
// `previa-panel.js` junto a su estado interno. La navegación móvil usa su propia clase y su
// propio atributo, así que salir del emulador no tiene que recomponer nada y no deja la
// interfaz a media pantalla. La barra `.actividad` sigue visible en los dos estados.
export function aplicarSuperficieMovil(nombre) {
  if (typeof document === "undefined" || !document.documentElement) return;
  const raiz = document.documentElement;
  superficieActual = estadoWorkspace(vistaActual, nombre ?? null).superficieMovil;
  if (!CONSULTA_MOVIL || !CONSULTA_MOVIL.matches) {
    raiz.classList.remove("pantallas-movil");
    if (raiz.dataset.movilSuperficie) delete raiz.dataset.movilSuperficie;
    return;
  }
  raiz.classList.add("pantallas-movil");
  raiz.dataset.movilSuperficie = superficieActual;
  for (const boton of document.querySelectorAll("[data-vista], [data-movil]")) {
    const destino = boton.dataset.movil || boton.dataset.vista;
    const activo = destino === superficieActual;
    if (boton.classList.contains("pestana-vista")) boton.classList.toggle("activa", activo);
    else boton.classList.toggle("activo", activo);
  }
}

export function mostrar(vista) {
  // Un gesto de un módulo (asa, tirador o acople) no es un cambio de vista: `data-vista` solo lo
  // ponen los botones de navegación, así que un objeto sin id reconocido no conmuta nada (§344).
  if (typeof vista !== "string") return;
  // B4: un id cualquiera que exista en el DOM (`form`, `codigo`…) no es una vista. Validar contra
  // `#vistas > .vista` mantiene el selector que gobierna la navegación y evita dejar cero activas.
  vista = vistaWorkspace(vista);
  const secciones = [...document.querySelectorAll("#vistas > .vista")];
  if (!secciones.some((seccion) => seccion.id === vista)) vista = "crear";
  if (!secciones.some((seccion) => seccion.id === vista)) return;
  const vistas = document.getElementById("vistas");
  if (vistas) desplazamientos.set(vistaActual, vistas.scrollTop);
  for (const seccion of secciones) {
    seccion.classList.toggle("activa", seccion.id === vista);
  }
  for (const boton of document.querySelectorAll("[data-vista]")) {
    const activo = boton.dataset.vista === vista;
    if (boton.classList.contains("pestana-vista")) boton.classList.toggle("activa", activo);
    else boton.classList.toggle("activo", activo);
  }
  document.body.dataset.vista = vista;
  vistaActual = vista;
  if (vistas) {
    vistas.classList.toggle("modo-editor", vista === "pestana");
    // Cada vista recupera su propio desplazamiento: volver a Inicio no debe devolver al principio
    // una lista que el usuario estaba leyendo, pero sí empezar arriba la primera vez.
    vistas.scrollTop = desplazamientos.get(vista) || 0;
  }
  aplicarSuperficieMovil(vista);
  // al entrar en Pantalla se repinta con el último modelo: compilar puede ocurrir con esta
  // pestaña oculta y entonces el canvas mide cero. El panel es el ÚNICO dueño de `#vista-previa`
  // en este momento: antes lo pintaban también `vista-previa.js` y él, con modelos distintos
  // (el crudo y el reescalado), y a media pantalla ganaba el crudo. `vista-previa.js` sigue
  // publicando el modelo; su pintado inicial se corrige siempre con el evento del panel.
  if (vista === "vista" && PREVIA_PANEL && typeof PREVIA_PANEL.repintar === "function") {
    // Tras conmutar, el CSS acaba de dar altura al lienzo: repintar en el mismo turno mediría
    // cero en móvil, donde la sección nacía oculta.
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => PREVIA_PANEL.repintar());
    } else {
      PREVIA_PANEL.repintar();
    }
  }
  pintarEstado(vista);
  if (typeof document.dispatchEvent === "function" && typeof CustomEvent === "function") {
    document.dispatchEvent(new CustomEvent(EVENTO_VISTA, { detail: { vista } }));
  }
}

// Los clics de navegación sí merecen un paso de historial. Crear un proyecto,
// en cambio, reemplaza su paso actual: Atrás no vuelve a un asistente ya usado.
function navegar(vista, reemplazar = false) {
  const destino = vistaWorkspace(vista);
  const hash = hashDeVista(destino);
  if (location.hash !== hash) {
    const metodo = reemplazar || vistaDesdeHash(location.hash) === destino ? "replaceState" : "pushState";
    try { history[metodo](history.state, "", hash); } catch (e) { /* file:// sin historial */ }
  }
  if (vistaActual !== destino) mostrar(destino);
  else if (superficieActual !== destino) aplicarSuperficieMovil(destino);
}

function mostrarDesdeURL() {
  const destino = vistaDesdeHash(location.hash);
  // Un mismo Atrás/Adelante puede emitir ambos eventos. No volver a emitir
  // apkc:vista ni restaurar scroll para una vista que ya quedó aplicada.
  if (vistaActual !== destino) mostrar(destino);
}

(() => {
  // La descripción de la plantilla sale de una sola fuente (app.js): el title del selector es
  // solo una pista corta y el texto completo vive aquí y en el LEEME.txt del proyecto generado.
  const selectorPlantilla = document.getElementById("plantilla");
  const descripcionPlantilla = document.getElementById("plantilla-descripcion");
  function mostrarDescripcion() {
    if (!selectorPlantilla || !descripcionPlantilla) return;
    descripcionPlantilla.textContent =
      DESCRIPCIONES[selectorPlantilla.value] || DESCRIPCIONES.hola;
  }
  if (selectorPlantilla) selectorPlantilla.addEventListener("change", mostrarDescripcion);
  mostrarDescripcion();

  for (const boton of document.querySelectorAll("[data-vista]")) {
    boton.addEventListener("click", () => navegar(boton.dataset.vista));
  }

  // El gestor de archivos no es una sección de `#vistas`: alterna superficie sin cambiar
  // `body.dataset.vista`, así que `mostrar()` sigue siendo el único dueño de las cinco vistas.
  // Delegado en el documento: el botón puede vivir dentro de un módulo que se vuelve a montar
  // (el explorador y la barra se reconstruyen) y un listener directo se perdería con ese nodo.
  document.addEventListener("click", (evento) => {
    const boton = evento.target && evento.target.closest
      ? evento.target.closest("[data-movil]") : null;
    if (boton) aplicarSuperficieMovil(boton.dataset.movil);
  });

  // La tira de pestañas tiene desplazamiento horizontal: sin esto, Tab puede dejar el foco en
  // «Dependencias» fuera del viewport. Al enfocarlo se desplaza solo lo justo para verlo.
  const pestanas = document.getElementById("pestanas");
  if (pestanas) {
    pestanas.addEventListener("focusin", (evento) => {
      const boton = evento.target && evento.target.closest
        ? evento.target.closest(".pestana-vista") : null;
      if (!boton) return;
      const caja = boton.getBoundingClientRect();
      const marco = pestanas.getBoundingClientRect();
      if (caja.right > marco.right) pestanas.scrollLeft += caja.right - marco.right;
      else if (caja.left < marco.left) pestanas.scrollLeft -= marco.left - caja.left;
    });
  }

  if (CONSULTA_MOVIL) {
    const alCambiar = () => aplicarSuperficieMovil(superficieActual);
    if (typeof CONSULTA_MOVIL.addEventListener === "function") {
      CONSULTA_MOVIL.addEventListener("change", alCambiar);
    } else if (typeof CONSULTA_MOVIL.addListener === "function") {
      CONSULTA_MOVIL.addListener(alCambiar);
    }
  }
  // Solo se vigila el estado propio de la navegación. `previa-panel.js` es dueño de
  // `modo-telefono` y `data-tel-superficie`: si los retira al salir del emulador, aquí no se
  // vuelven a poner. El observador no escucha esos atributos para no reabrir una sesión cerrada.
  if (typeof MutationObserver === "function" && document.documentElement) {
    new MutationObserver(() => {
      if (!CONSULTA_MOVIL || !CONSULTA_MOVIL.matches) return;
      const raiz = document.documentElement;
      if (!raiz.classList.contains("pantallas-movil") || !raiz.dataset.movilSuperficie) {
        aplicarSuperficieMovil(superficieActual);
      }
    }).observe(document.documentElement, {
      attributes: true, attributeFilter: ["class", "data-movil-superficie"],
    });
  }

  mostrarDesdeURL();
  window.addEventListener("popstate", mostrarDesdeURL);
  window.addEventListener("hashchange", mostrarDesdeURL);

  // el nombre de la app en la barra de título y el package en el explorador
  const form = document.getElementById("form");
  const titulo = document.getElementById("titulo-proyecto");
  const proyecto = document.getElementById("lateral-proyecto");
  function reflejar() {
    if (!form) return;
    const datos = new FormData(form);
    const nombre = String(datos.get("name") || "").trim() || "Mi app";
    const paquete = String(datos.get("package") || "").trim();
    if (titulo) titulo.textContent = nombre;
    if (proyecto) proyecto.textContent = paquete || "MI APP";
    document.title = nombre + " — apkc studio";
  }
  if (form) {
    form.addEventListener("input", reflejar);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const boton = document.getElementById("crear-proyecto");
      if (boton) boton.click();
    });
    reflejar();
  }

  // el estado que escribe la pestaña se ve también en la barra de pestañas
  const estadoPestana = document.getElementById("estado-pestana");
  const estadoCab = document.getElementById("estado-pestana-cab");
  if (estadoPestana && estadoCab) {
    const copiar = () => { estadoCab.textContent = estadoPestana.textContent; };
    new MutationObserver(copiar).observe(estadoPestana, { childList: true, characterData: true, subtree: true });
    copiar();
  }

  const aviso = document.getElementById("estado-crear");
  const texto = (n) => new TextEncoder().encode(n);
  const botonCrear = document.getElementById("crear-proyecto");

  async function sembrar() {
    if (!form) return;
    // crear borra /proyecto entero: si alguna pestaña tiene cambios sin guardar, primero se pregunta
    const sucio = typeof hayDocumentosSucios === "function"
      ? hayDocumentosSucios()
      : (typeof estaSucio === "function" && estaSucio());
    if (sucio && !confirmarDescartes()) {
      return "no se creó: hay cambios sin guardar en el editor";
    }
    const datos = new FormData(form);
    const nombre = String(datos.get("name") || "").trim();
    const paquete = String(datos.get("package") || "").trim().toLowerCase();
    if (!nombre) return "Escribe el nombre de la app.";
    if (!/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/.test(paquete)) {
      return "El package tiene que ser minúsculas con al menos dos tramos: com.mi.app";
    }

    const apiElegida = document.getElementById("api-version");
    const plantilla = document.getElementById("plantilla");
    const estado = {
      name: nombre,
      package: paquete,
      minsdk: "21",
      targetsdk: apiElegida && apiElegida.value ? apiElegida.value : "34",
      template: plantilla && ["contador", "ciclo", "menu", "traducido",
        "lienzo", "notas", "chatbt", "tareas", "cronometro", "navegacion"].includes(plantilla.value)
        ? plantilla.value : "hola",
      hello: "Hello World!",
      button: false,
      buttonLabel: "Press me",
      toast: "Clicked!",
      kotlin: false,
      libs: false,
      native: false,
      assets: false,
      device: false,
    };
    const p = buildProject(estado);

    const icono = document.getElementById("icono");
    let png = null;
    if (icono && icono.files && icono.files.length) {
      const b = new Uint8Array(await icono.files[0].arrayBuffer());
      if (!(b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)) {
        return "El icono tiene que ser un PNG.";
      }
      png = b;
      p.files["AndroidManifest.xml"] = p.files["AndroidManifest.xml"]
        .replace("<application ", '<application android:icon="@drawable/icono" ');
    }

    const cancelado = await conBloqueo(async () => {
      // se borra el proyecto anterior: un /proyecto viejo se traga el create siguiente
      const limpieza = await hospedador.limpiar(PROYECTO);
      if (limpieza && limpieza.tipo === "error") throw new Error(limpieza.error);
      // B2: `limpiar` puede decir «0 nodos» y aun así no haber borrado del disco (otra pestaña
      // tiene un handle abierto). Escribir encima mezclaría el proyecto viejo con el nuevo;
      // se usa el mismo criterio que la importación y no se escribe nada.
      const decision = decidirImportacion(limpieza);
      if (!decision.puede) {
        return "no se pudo borrar /proyecto del disco (¿otra pestaña tiene un fichero abierto?); " +
          "la creación se cancela para no mezclar el proyecto nuevo con el anterior";
      }
      // y las pestañas y el árbol anterior no pueden quedar apuntando a ficheros que ya no existen
      if (typeof limpiarEstadoEditor === "function") limpiarEstadoEditor();
      for (const [ruta, contenido] of Object.entries(p.files)) {
        const escrito = await hospedador.escribir(PROYECTO + "/" + ruta, texto(contenido));
        if (escrito && escrito.tipo === "error") throw new Error(escrito.error);
      }
      for (const d of p.dirs) {
        // un fichero vacío y su borrado dejan el directorio creado, también en OPFS
        const creado = await hospedador.escribir(PROYECTO + "/" + d + "/.keep", new Uint8Array(0));
        if (creado && creado.tipo === "error") throw new Error(creado.error);
        await hospedador.limpiar(PROYECTO + "/" + d + "/.keep");
      }
      if (png) {
        const iconoEscrito = await hospedador.escribir(PROYECTO + "/res/drawable/icono.png", png);
        if (iconoEscrito && iconoEscrito.tipo === "error") throw new Error(iconoEscrito.error);
      }
    });
    if (cancelado) return cancelado;
    publicar({ tipo: "proyecto" });

    await refrescarArbol();
    if (!(await abrir(PROYECTO + "/AndroidManifest.xml", true))) {
      throw new Error("el proyecto se escribió pero no se pudo abrir el manifiesto");
    }
    navegar("pestana", true);
    // El editor ya está delante con el manifiesto abierto: el aviso de Inicio cuenta lo que de
    // verdad ha pasado (y no pide abrir un fichero que ya se abrió), para cuando se vuelva aquí.
    return "proyecto creado: manifiesto, layout y MainActivity, abiertos en el Editor";
  }

  if (botonCrear) {
    botonCrear.addEventListener("click", async () => {
      if (aviso) { aviso.textContent = "creando…"; }
      try {
        const r = await sembrar();
        if (aviso) aviso.textContent = r || "";
      } catch (e) {
        if (aviso) {
          aviso.textContent = "no se pudo crear aquí: " + (e && e.message ? e.message : e) +
            ". Sirve la página por http (servidor.js) para usar OPFS.";
        }
      }
    });
  }

  // Instalación PWA: el navegador decide cuándo se ofrece; si no hay API no mostramos el botón.
  // No es una petición de red: el manifest ya está enlazado en el documento (§176).
  const instalar = document.getElementById("instalar-app");
  if (instalar && typeof navigator.install === "function") {
    instalar.hidden = false;
    instalar.addEventListener("click", async () => {
      try {
        await navigator.install();
      } catch (e) {
        if (aviso) aviso.textContent = "el navegador no permitió instalar la app: " +
          (e && e.message ? e.message : e);
      }
    });
  }
})();
