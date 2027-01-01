// Punto de entrada del sitio. Las dependencias se resuelven con imports; el HTML ya no decide
// el orden de carga. `temas.js` se carga aparte en el <head> para aplicar el tema antes de pintar.
import { hospedador, VENTANA, conBloqueo, PREVIA_PANEL } from "./pestana.js";
import { instalarPuenteEnReposo } from "./wisp-puente.js";
import { CONTRATO_NUCLEO } from "./wisp.js";
import "./autocompletado.js";
import { mostrar, EVENTO_VISTA } from "./vistas.js";
import { crearLauncher } from "./launcher.js";
import { SESION_INSTALADAS, conBloqueoInstaladas, migrar } from "./instaladas-sesion.js";
import "./diagnostico.js";
// la paleta de comandos (Ctrl+Mayús+P) es de toda la página, no del panel de Inicio: vive aquí y
// no dentro de `diagnostico.js`, que solo pinta `analyze()`
import "./paleta.js";
import "./idioma.js";
import { conectarPanelCopias } from "./panel-copias-proyecto.mjs";
import "./offline.js";
import "./reparar.js";
import "./multi-emulador.mjs";

// El launcher lista el registro del origen (la clave `localStorage` lo dice) y usa el mismo
// candado que el panel para no cruzarse con un borrado. El panel es dueño de leer los bytes, medir
// el hash y ejecutar `apkc preview`; `vistas.js` decide qué vista se ve.
const launcher = crearLauncher({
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

// La lista también vive junto al preview dividido del Editor. Las tres instancias usan el mismo
// registro OPFS, candado, abridor y eventos; solo cambia el prefijo de sus ids.
const launcherEditor = crearLauncher({
  hospedador,
  sesion: SESION_INSTALADAS,
  conBloqueo: conBloqueoInstaladas,
  abrirFicha: (ficha) => PREVIA_PANEL.abrirFicha(ficha),
  conmutar: mostrar,
  aplicarModo: (modo) => PREVIA_PANEL.aplicarModo(modo, true),
  eventoVista: EVENTO_VISTA,
  prefijo: "editor-apps",
});
launcherEditor.iniciar();

// The saved-copy workflow is opt-in and snapshots only committed `/proyecto` bytes.
// It never redirects or mutates the legacy editor that is already open.
conectarPanelCopias({
  fs: hospedador,
  generacionActual: () => VENTANA,
  datosGuardados(manifiesto, nombre) {
    const packageMatch = String(manifiesto).match(/<manifest\b[^>]*\bpackage\s*=\s*"([^"]+)"/);
    if (!packageMatch) throw new Error("El manifiesto guardado no contiene package.");
    const sdk = String(manifiesto).match(/<uses-sdk\b[^>]*\bandroid:minSdkVersion\s*=\s*"(\d+)"[^>]*>/);
    const target = String(manifiesto).match(/<uses-sdk\b[^>]*\bandroid:targetSdkVersion\s*=\s*"(\d+)"[^>]*>/);
    const minSdk = Number(sdk?.[1] || 21);
    const targetSdk = Number(target?.[1] || Math.max(minSdk, 34));
    const compileSdk = Number(document.getElementById("api-version")?.value || 34);
    return { nombre: nombre || packageMatch[1], build: {
      compileSdk: Math.max(compileSdk, targetSdk), minSdk, targetSdk,
      runtimeSdk: null, incremental: true, v4: true,
    } };
  },
});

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
  .then(() => { launcher.actualizar(); launcherLado.actualizar(); launcherEditor.actualizar(); })
  .catch((e) => {
    const texto = "las apps siguen en esta ventana: no se pudo migrar el registro (" +
      String((e && e.message) || e) + ")";
    for (const avisoId of ["apps-estado", "lado-apps-estado", "editor-apps-estado"]) {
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
  window.LAUNCHER_EDITOR = launcherEditor;
}

// El proxy de reposo usa la misma cola del hospedador que el núcleo vivo. Se instala en el punto
// de entrada de la página —no en las pruebas de node que importan los módulos sueltos— para que
// `resolverPorWisp` pueda pedir un artefacto con `wisp-get` cuando no haya núcleo vivo.
instalarPuenteEnReposo({
  global: globalThis,
  contrato: CONTRATO_NUCLEO,
  enviar: (mensaje) => hospedador.wispEnReposo(mensaje.payload),
});
