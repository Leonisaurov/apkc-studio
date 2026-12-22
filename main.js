// Punto de entrada del sitio. Las dependencias se resuelven con imports; el HTML ya no decide
// el orden de carga. `temas.js` se carga aparte en el <head> para aplicar el tema antes de pintar.
import { hospedador, VENTANA, conBloqueo, PREVIA_PANEL } from "./pestana.js";
import { instalarPuenteEnReposo } from "./wisp-puente.js";
import { CONTRATO_NUCLEO } from "./wisp.js";
import "./autocompletado.js";
import { mostrar, EVENTO_VISTA } from "./vistas.js";
import { crearLauncher, crearLecturaLauncherCompartida } from "./launcher.js";
import { SESION_INSTALADAS, conBloqueoInstaladas, migrar } from "./instaladas-sesion.js";
import "./diagnostico.js";
// la paleta de comandos (Ctrl+Mayús+P) es de toda la página, no del panel de Inicio: vive aquí y
// no dentro de `diagnostico.js`, que solo pinta `analyze()`
import "./paleta.js";
import "./idioma.js";
import "./offline.js";
import "./proyectos-inicio.mjs";
import "./reparar.js";

// Un solo punto de tabulación para la consola. El mismo clic existente selecciona
// el panel, también al usar el teclado; no se duplica ningún efecto del editor.
const pestanasConsola = document.querySelector("#panel-inferior .panel-tabs");
if (pestanasConsola) {
  const botones = () => [...pestanasConsola.querySelectorAll(".panel-tab[role=tab]")];
  const navegables = () => botones().filter(boton => !boton.disabled && !boton.hidden);
  const sincronizarTabulacion = () => {
    const disponibles = navegables();
    const activo = disponibles.find(boton => boton.getAttribute("aria-selected") === "true") || disponibles[0];
    for (const boton of botones()) boton.tabIndex = boton === activo ? 0 : -1;
  };
  sincronizarTabulacion();
  new MutationObserver(sincronizarTabulacion).observe(pestanasConsola, {
    subtree: true, childList: true, attributes: true, attributeFilter: ["aria-selected", "disabled", "hidden"],
  });
  pestanasConsola.addEventListener("keydown", evento => {
    if (evento.defaultPrevented || evento.isComposing || evento.keyCode === 229 ||
        evento.altKey || evento.ctrlKey || evento.metaKey || evento.shiftKey) return;
    const disponibles = navegables();
    const indice = disponibles.indexOf(evento.target);
    if (indice < 0) return;
    const rtl = getComputedStyle(pestanasConsola).direction === "rtl";
    const ultimo = disponibles.length - 1;
    let siguiente;
    switch (evento.key) {
      case "ArrowRight": siguiente = indice + (rtl ? -1 : 1); break;
      case "ArrowLeft": siguiente = indice + (rtl ? 1 : -1); break;
      case "Home": siguiente = 0; break;
      case "End": siguiente = ultimo; break;
      default: return;
    }
    evento.preventDefault();
    const boton = disponibles[(siguiente + disponibles.length) % disponibles.length];
    boton.click();
    boton.focus();
  });
}

// El launcher lista el registro del origen (la clave `localStorage` lo dice) y usa el mismo
// candado que el panel para no cruzarse con un borrado. El panel es dueño de leer los bytes, medir
// el hash y ejecutar `apkc preview`; `vistas.js` decide qué vista se ve.
const leerRegistroLauncher = crearLecturaLauncherCompartida();
const launcher = crearLauncher({
  leerRegistro: leerRegistroLauncher,
  hospedador,
  sesion: SESION_INSTALADAS,
  conBloqueo: conBloqueoInstaladas,
  abrirFicha: (ficha) => PREVIA_PANEL.abrirFicha(ficha),
  conmutar: mostrar,
  aplicarModo: (modo) => PREVIA_PANEL.aplicarModo(modo, true),
  eventoVista: EVENTO_VISTA,
});
launcher.iniciar();

// La misma vista del registro, pegada al teléfono en Pantalla. Es una segunda instancia con sus
// propios ids (`lado-apps-*`): comparte hospedador, cerradura, panel y sesión del origen, pero no
// comparte estado de pintura, así que borrar en una se ve en la otra por `EVENTO_INSTALADAS`.
// El prefijo lleva `lado-apps` para que `id("lista")` resuelva `#lado-apps-lista`.
const launcherLado = crearLauncher({
  leerRegistro: leerRegistroLauncher,
  hospedador,
  sesion: SESION_INSTALADAS,
  conBloqueo: conBloqueoInstaladas,
  abrirFicha: (ficha) => PREVIA_PANEL.abrirFicha(ficha),
  conmutar: mostrar,
  aplicarModo: (modo) => PREVIA_PANEL.aplicarModo(modo, true),
  eventoVista: EVENTO_VISTA,
  prefijo: "lado-apps",
});
launcherLado.iniciar();

// El `<details>` nace plegado en pantalla estrecha (`matchMedia`): en móvil ocuparía el ancho
// completo y taparía el teléfono. La clase `apps-abiertas` del `<html>` dice al CSS si el panel
// está desplegado para que, en modo teléfono, el canvas se desplace en vez de quedar cubierto.
if (typeof document !== "undefined") {
  const panelLado = document.getElementById("lado-apps");
  if (panelLado) {
    if (typeof window !== "undefined" && window.matchMedia &&
        window.matchMedia("(max-width: 760px)").matches) panelLado.open = false;
    const sincronizarAbierto = () => {
      document.documentElement.classList.toggle("apps-abiertas", panelLado.open);
    };
    panelLado.addEventListener("toggle", sincronizarAbierto);
    sincronizarAbierto();
  }
}

// Migración al cargar: mueve el registro de la ventana al origen y solo escribe la clave cuando
// los bytes y la carpeta vieja están verificados. Si falla, se sigue con `VENTANA` en esta pestaña,
// se avisa y se reintenta en el próximo cargue (la clave sigue sin estar).
migrar({ hospedador, sesionAnterior: VENTANA, conBloqueoInstaladas })
  .then(() => { launcher.actualizar(); launcherLado.actualizar(); })
  .catch((e) => {
    const texto = "las apps siguen en esta ventana: no se pudo migrar el registro (" +
      String((e && e.message) || e) + ")";
    for (const avisoId of ["apps-estado", "lado-apps-estado"]) {
      const aviso = typeof document === "undefined" ? null : document.getElementById(avisoId);
      if (aviso) {
        aviso.textContent = texto;
        aviso.hidden = false;
      }
    }
  });
// puente solo para las pruebas CDP; el código de la página usa los imports de arriba
if (typeof window !== "undefined") {
  window.LAUNCHER = launcher;
  window.LAUNCHER_LADO = launcherLado;
}

// El proxy de reposo usa la misma cola del hospedador que el núcleo vivo. Se instala en el punto
// de entrada de la página —no en las pruebas de node que importan los módulos sueltos— para que
// `resolverPorWisp` pueda pedir un artefacto con `wisp-get` cuando no haya núcleo vivo.
instalarPuenteEnReposo({
  global: globalThis,
  contrato: CONTRATO_NUCLEO,
  enviar: (mensaje) => hospedador.wispEnReposo(mensaje.payload),
});

const compartida = document.getElementById("previa-compartida-experimental");
if(compartida && new URLSearchParams(location.search).get("superficie-compartida")==="1"){
  compartida.hidden=false;
  compartida.addEventListener("toggle",()=>{
    if(!compartida.open || compartida.dataset.montada) return;
    compartida.dataset.montada="1";
    import("./previa-compartida.mjs").catch(()=>{
      document.getElementById("previa-compartida-carga").textContent="No se pudo cargar el panel experimental.";
    });
  });
}
