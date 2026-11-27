// Punto de entrada del sitio. Las dependencias se resuelven con imports; el HTML ya no decide
// el orden de carga. `temas.js` se carga aparte en el <head> para aplicar el tema antes de pintar.
import { hospedador, VENTANA, conBloqueo, PREVIA_PANEL } from "./pestana.js";
import { instalarPuenteEnReposo } from "./wisp-puente.js";
import { CONTRATO_NUCLEO } from "./wisp.js";
import "./autocompletado.js";
import { mostrar, EVENTO_VISTA } from "./vistas.js";
import { crearLauncher } from "./launcher.js";
import "./diagnostico.js";
// la paleta de comandos (Ctrl+Mayús+P) es de toda la página, no del panel de Inicio: vive aquí y
// no dentro de `diagnostico.js`, que solo pinta `analyze()`
import "./paleta.js";
import "./idioma.js";
import "./offline.js";
import "./reparar.js";

// El launcher solo lista el registro de la sesión. El panel es dueño de leer los bytes, medir el
// hash y ejecutar `apkc preview`; `vistas.js` sigue siendo el único que decide qué vista se ve.
const launcher = crearLauncher({
  hospedador,
  sesion: VENTANA,
  conBloqueo,
  abrirFicha: (ficha) => PREVIA_PANEL.abrirFicha(ficha),
  conmutar: mostrar,
  aplicarModo: (modo) => PREVIA_PANEL.aplicarModo(modo, true),
  eventoVista: EVENTO_VISTA,
});
launcher.iniciar();
// puente solo para las pruebas CDP; el código de la página usa los imports de arriba
if (typeof window !== "undefined") window.LAUNCHER = launcher;

// El proxy de reposo usa la misma cola del hospedador que el núcleo vivo. Se instala en el punto
// de entrada de la página —no en las pruebas de node que importan los módulos sueltos— para que
// `resolverPorWisp` pueda pedir un artefacto con `wisp-get` cuando no haya núcleo vivo.
instalarPuenteEnReposo({
  global: globalThis,
  contrato: CONTRATO_NUCLEO,
  enviar: (mensaje) => hospedador.wispEnReposo(mensaje.payload),
});
