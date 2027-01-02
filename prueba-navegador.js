// prueba en navegador real (chromium headless, por CDP sin dependencias): lo que node no puede
// ejercitar —el DOM, los manejadores de click, el localStorage— que es justo donde una pagina de
// este tipo se cae. Se sirve por http sin COOP/COEP: la página tiene que registrar el service
// worker, recargarse y recuperar el OPFS ella sola. La pestaña completa se prueba aparte con
// servidor.js y, en un host estático, con prueba-sitio.js.
//
// uso: node prueba-navegador.js   (lanza el servidor, conduce la pagina y apaga todo)
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CHROME = process.env.CHROME_BIN || "chromium-browser";

// Puertos propios, no fijos: un chromium huérfano de una corrida anterior sigue escuchando en el
// puerto de debug y `target()` se le acoplaría, leyendo su OPFS con el proyecto ya creado (el
// estado de la vista previa saldría «res/layout/main.xml · 2 vistas» en vez de «Abre un
// res/layout…»). Con 0 el sistema elige puertos libres y se leen los reales del propio navegador.
const PUERTO = process.env.STUDIO_PORT || "0";
let HTTP_PORT = Number(process.env.STUDIO_NAV_PORT || 0);
let URL_PAGINA = "";

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".wasm": "application/wasm",
};
// El SW recupera el aislamiento y el create llega al worker: este servidor mínimo tiene que
// saber servir lo que el worker importa, o el fallo parecería un problema de OPFS.
const WASM = process.env.APKC_WASM || "";
const AAB_IMPORT_FIXTURE = process.env.AAB_IMPORT_FIXTURE || "";
const AAB_IMPORT_B64 = AAB_IMPORT_FIXTURE
  ? fs.readFileSync(AAB_IMPORT_FIXTURE).toString("base64") : "";
const AAB_MULTI_IMPORT_FIXTURE = process.env.AAB_MULTI_IMPORT_FIXTURE || "";
const AAB_MULTI_IMPORT_B64 = AAB_MULTI_IMPORT_FIXTURE
  ? fs.readFileSync(AAB_MULTI_IMPORT_FIXTURE).toString("base64") : "";
let GOROOT = process.env.GOROOT || "";
if (!GOROOT) {
  try { GOROOT = execSync("go env GOROOT", { encoding: "utf8" }).trim(); } catch (e) { GOROOT = ""; }
}
const WASM_EXEC = path.join(GOROOT, "lib", "wasm", "wasm_exec.js");

// El android.jar no se versiona: se lee del SDK local, como hace `servidor.js`. La prueba completa
// de la pestaña lo sirve por su propio origen para que el build de wasm pueda compilar.
function jarDelSdk() {
  if (process.env.ANDROID_JAR && fs.existsSync(process.env.ANDROID_JAR)) return process.env.ANDROID_JAR;
  const raices = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT,
    process.env.HOME ? path.join(process.env.HOME, "Android") : ""].filter(Boolean);
  const PREFERIDA = 34;
  for (const raiz of raices) {
    const plataformas = path.join(raiz, "platforms");
    if (!fs.existsSync(plataformas)) continue;
    let candidatas;
    try {
      candidatas = fs.readdirSync(plataformas)
        .map((nombre) => ({ nombre, version: Number((/^android-(\d+)$/.exec(nombre) || [])[1]) }))
        .filter((x) => Number.isInteger(x.version))
        .sort((a, b) => (Number(b.version === PREFERIDA) - Number(a.version === PREFERIDA)) ||
          (b.version - a.version));
    } catch (e) { continue; }
    for (const c of candidatas) {
      const jar = path.join(plataformas, c.nombre, "android.jar");
      if (fs.existsSync(jar)) return jar;
    }
  }
  return null;
}

const servidor = http.createServer((peticion, respuesta) => {
  const ruta = decodeURIComponent((peticion.url || "/").split("?")[0]);
  // el jar del SDK y su ficha, solo si hay wasm: sin binario la prueba es de DOM y no compila
  if (WASM && ruta === "/android-jar-info") {
    const jar = jarDelSdk();
    const version = jar ? Number((/android-(\d+)/.exec(path.basename(path.dirname(jar))) || [])[1]) : null;
    respuesta.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    return void respuesta.end(JSON.stringify({
      disponible: !!jar, version, bytes: jar ? fs.statSync(jar).size : 0,
    }));
  }
  if (WASM && ruta === "/android-jar") {
    const jar = jarDelSdk();
    if (!jar) {
      respuesta.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return void respuesta.end("no hay android.jar del SDK local\n");
    }
    respuesta.writeHead(200, { "Content-Type": "application/java-archive" });
    return void respuesta.end(fs.readFileSync(jar));
  }
  let fichero = path.normalize(path.join(__dirname, ruta === "/" ? "index.html" : ruta));
  if (ruta === "/wasm_exec.js" && fs.existsSync(WASM_EXEC)) fichero = WASM_EXEC;
  else if (ruta === "/apkc.wasm" && WASM && fs.existsSync(WASM)) fichero = WASM;
  if ((fichero !== WASM_EXEC && fichero !== WASM && !fichero.startsWith(__dirname + path.sep)) ||
      !fs.existsSync(fichero) || fs.statSync(fichero).isDirectory()) {
    respuesta.writeHead(404); return void respuesta.end("no existe\n");
  }
  respuesta.writeHead(200, { "Content-Type": MIME[path.extname(fichero)] || "application/octet-stream" });
  respuesta.end(fs.readFileSync(fichero));
});
servidor.listen(HTTP_PORT, "127.0.0.1");
await new Promise((listo) => servidor.once("listening", listo));
HTTP_PORT = servidor.address().port;
URL_PAGINA = "http://127.0.0.1:" + HTTP_PORT + "/index.html";

// perfil propio y limpio de ESTA corrida (sufijo por PID): chromium deja un SingletonLock cuando
// muere con SIGKILL y un perfil fijo compartido arrastra el OPFS del intento anterior (su proyecto
// creado), que es justo lo que falsea el arranque «sin proyecto» de la vista previa.
// El fallback es disco: /tmp es tmpfs con cuota y falla aunque df muestre espacio libre.
const TMP = process.env.STUDIO_TEST_TMP || (process.env.PREFIX ? process.env.PREFIX + "/tmp"
  : path.join(process.env.HOME || os.homedir(), ".cache", "apkc-web", "navegador"));
fs.mkdirSync(TMP, { recursive: true });
const PERFIL = path.join(TMP, "studio-chrome-perfil-" + process.pid);
// brave deja procesos hijos vivos un instante después del SIGKILL y siguen escribiendo en el
// perfil: sin reintentos, el borrado lanza ENOTEMPTY y convierte un veredicto verde en un fallo
// del propio guion. No oculta nada del veredicto, que ya está calculado cuando se llama.
const borrarPerfil = () => {
  try {
    fs.rmSync(PERFIL, { recursive: true, force: true, maxRetries: 40, retryDelay: 250 });
  } catch (e) {
    // El veredicto ya está calculado cuando se limpia: un perfil que no se deja borrar en el
    // runner (hijos de chromium todavía vivos) no puede convertir verde en fallo. Se dice con
    // nombre para que no pase por silencio, y cualquier otro error sigue lanzando.
    if (e.code === "ENOTEMPTY" || e.code === "EBUSY") {
      console.log("  aviso: el perfil de chromium no se pudo borrar (" + e.code + "); el veredicto ya está calculado");
    } else {
      throw e;
    }
  }
};
borrarPerfil();

const navegador = spawn(CHROME, [
  "--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu",
  "--disable-dev-shm-usage", "--remote-allow-origins=*",
  "--no-first-run", "--disable-extensions", "--disable-sync", "--user-data-dir=" + PERFIL,
  // la vista dividida reserva 240..900 px al panel: en la ventana mínima de headless el editor no
  // cabría y el separador no tendría recorrido
  "--window-size=1440,900",
  "--remote-debugging-port=" + PUERTO, URL_PAGINA,
], { stdio: ["ignore", "pipe", "pipe"] });
let salidaNavegador = "";
navegador.stderr.on("data", (d) => { salidaNavegador += d.toString(); });

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// Puerto de debug real: con `--remote-debugging-port=0` lo elige chromium y lo deja en
// `DevToolsActivePort` del perfil. Leerlo evita acoplarse a un puerto fijo donde podría seguir vivo
// un chromium de otra corrida.
function puertoDevtools() {
  try {
    const primera = fs.readFileSync(path.join(PERFIL, "DevToolsActivePort"), "utf8").split("\n")[0].trim();
    const n = Number(primera);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch (e) { return null; }
}

async function target() {
  for (let i = 0; i < 60; i++) {
    // si el navegador que lanzamos ya murió (p. ej. no pudo abrir el debugger), decirlo en vez de
    // esperar 30 s o, peor, hablar con otro chromium que escuche en el puerto
    if (navegador.exitCode !== null) {
      throw new Error("chromium se cerró antes de abrir el debugger (¿puerto " + PUERTO +
        " ocupado?):\n" + salidaNavegador.slice(0, 2000));
    }
    const puerto = PUERTO === "0" ? puertoDevtools() : Number(PUERTO);
    if (puerto) {
      try {
        const lista = await (await fetch("http://127.0.0.1:" + puerto + "/json/list")).json();
        const p = lista.find((t) => t.type === "page" && t.url.startsWith("http://127.0.0.1:" + HTTP_PORT));
        if (p) return p;
      } catch (e) { /* aun no escucha */ }
    }
    await esperar(500);
  }
  throw new Error("chromium no subio el debugger:\n" + salidaNavegador.slice(0, 2000));
}

const conductor = `(async () => {
  const r = {};
  const selectorHotSwap = document.getElementById("previa-hotswap-consola");
  const selectorHotSwapVista = document.getElementById("vista-hotswap-consola");
  const botonConsolaHotSwap = document.getElementById("previa-hotswap-consola-toggle");
  const botonConsolaHotSwapVista = document.getElementById("vista-hotswap-consola-toggle");
  const progresoHotSwap = document.getElementById("previa-hotswap-progreso");
  const progresoHotSwapVista = document.getElementById("vista-hotswap-progreso");
  const cancelarHotSwap = document.getElementById("previa-hotswap-cancelar");
  const cancelarHotSwapVista = document.getElementById("vista-hotswap-cancelar");
  const estadoHotSwap = document.getElementById("previa-hotswap-estado");
  const estadoHotSwapVista = document.getElementById("vista-hotswap-estado");
  const panelConsola = document.getElementById("panel-inferior");
  const preferenciaAntes = localStorage.getItem("apkc-studio/hotswap/consola-v1");
  const modoInicial = selectorHotSwap && selectorHotSwap.value;
  if (selectorHotSwap) {
    selectorHotSwap.value = "manual";
    selectorHotSwap.dispatchEvent(new Event("change", { bubbles: true }));
  }
  const preferenciaManualPersistida = localStorage.getItem("apkc-studio/hotswap/consola-v1");
  const vistaEnManual = !!selectorHotSwapVista && selectorHotSwapVista.value === "manual";
  if (selectorHotSwap) {
    selectorHotSwap.value = modoInicial || "solo-errores";
    selectorHotSwap.dispatchEvent(new Event("change", { bubbles: true }));
  }
  if (preferenciaAntes === null) localStorage.removeItem("apkc-studio/hotswap/consola-v1");
  else localStorage.setItem("apkc-studio/hotswap/consola-v1", preferenciaAntes);
  const panelInicialOculto = !!panelConsola && panelConsola.hidden;
  if (botonConsolaHotSwap) botonConsolaHotSwap.click();
  const consolaAbierta = !!panelConsola && !panelConsola.hidden &&
    botonConsolaHotSwap?.getAttribute("aria-expanded") === "true";
  if (botonConsolaHotSwap) botonConsolaHotSwap.click();
  const consolaCerrada = !!panelConsola && panelConsola.hidden &&
    botonConsolaHotSwap?.getAttribute("aria-expanded") === "false" &&
    botonConsolaHotSwapVista?.getAttribute("aria-expanded") === "false";
  if (botonConsolaHotSwapVista) botonConsolaHotSwapVista.click();
  const consolaVistaAbierta = !!panelConsola && !panelConsola.hidden &&
    botonConsolaHotSwapVista?.getAttribute("aria-expanded") === "true";
  if (botonConsolaHotSwapVista) botonConsolaHotSwapVista.click();
  r.hotswapConsola = {
    selector: !!selectorHotSwap,
    modoInicial,
    manualPersiste: preferenciaManualPersistida === "manual",
    selectorCompartido: vistaEnManual,
    progresoIndeterminado: !!progresoHotSwap && progresoHotSwap.tagName === "PROGRESS" && progresoHotSwap.hidden &&
      !!progresoHotSwapVista && progresoHotSwapVista.tagName === "PROGRESS" && progresoHotSwapVista.hidden,
    cancelarOculto: !!cancelarHotSwap && cancelarHotSwap.hidden && !!cancelarHotSwapVista && cancelarHotSwapVista.hidden,
    estadoVivo: !!estadoHotSwap && estadoHotSwap.getAttribute("aria-live") === "polite" &&
      !!estadoHotSwapVista && estadoHotSwapVista.getAttribute("aria-live") === "polite",
    toggle: !!botonConsolaHotSwap && !!botonConsolaHotSwapVista,
    panelInicialOculto,
    consolaAbierta,
    consolaCerrada,
    consolaVistaAbierta,
    preferenciasRestauradas: localStorage.getItem("apkc-studio/hotswap/consola-v1") === preferenciaAntes,
  };
  const HAY_WASM = ${WASM ? "true" : "false"};
  const AAB_IMPORT = ${JSON.stringify(AAB_IMPORT_B64)};
  const AAB_MULTI_IMPORT = ${JSON.stringify(AAB_MULTI_IMPORT_B64)};
  const sa = (f) => { try { return f(); } catch (e) { return "EXCEPCION: " + e.message; } };
  // Abre un desplegable de menú y espera a que la lista tenga contenido. El modelo de la compilación
  // puede llegar un instante después de #ultimo-codigo: si la lista sigue cerrada se reintenta; si
  // está abierta pero vacía, se devuelve vacía (el fallo se explica en la comprobación).
  const abrirMenuYEsperar = async (botonId, listaId, intentos = 8) => {
    const boton = document.getElementById(botonId);
    const lista = document.getElementById(listaId);
    if (!boton || !lista) return [];
    for (let i = 0; i < intentos; i++) {
      if (lista.hidden) boton.click();
      await new Promise((ok) => setTimeout(ok, 900));
      if (!lista.hidden) break;
    }
    return [...lista.children].map((b) => b.textContent);
  };
  // Espera a que una condición sobre el DOM se cumpla, en vez de dormir un tiempo fijo: el arranque
  // del wasm tarda lo que tarda la máquina, y 1200 ms se quedaban cortos con el equipo cargado.
  const esperarTexto = async (leer, listo, intentos = 50) => {
    for (let i = 0; i < intentos; i++) {
      let valor = null;
      try { valor = leer(); } catch (e) { valor = null; }
      if (listo(valor)) return true;
      await new Promise((ok) => setTimeout(ok, 400));
    }
    return false;
  };
  const importarAABConDialogo = async (base64, nombre, sdk, modulos = []) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const apertura = PREVIA_PANEL.abrirAABSoltado(new File([bytes], nombre,
      { type: "application/vnd.android.aab" }));
    const dialogo = document.getElementById("aab-perfil-dialog");
    const api = document.getElementById("aab-perfil-sdk");
    const estado = document.getElementById("aab-perfil-estado");
    const lista = document.getElementById("aab-perfil-lista");
    const listo = await esperarTexto(() => !!(dialogo && dialogo.open), Boolean, 20);
    if (!listo) {
      const resultado = await apertura;
      const mensaje = document.getElementById("previa-render-estado");
      throw new Error("no se abrió el selector de perfil AAB: " +
        String((mensaje && mensaje.textContent) || JSON.stringify(resultado)));
    }
    api.value = String(sdk);
    api.dispatchEvent(new Event("change", { bubbles: true }));
    const planListo = await esperarTexto(() => estado && estado.textContent,
      (texto) => texto.includes("API " + sdk + ":") || texto.includes("Could not calculate") ||
        texto.includes("No se pudo calcular"), 20);
    if (!planListo || !estado.textContent.includes("API " + sdk + ":")) {
      throw new Error("el plan AAB no terminó para SDK " + sdk + ": " + (estado && estado.textContent));
    }
    const elegidos = [];
    for (const nombreModulo of modulos) {
      const check = Array.from(lista.querySelectorAll("[data-aab-modulo]"))
        .find((n) => n.dataset.aabModulo === nombreModulo);
      if (!check) continue;
      check.checked = true;
      check.dispatchEvent(new Event("change", { bubbles: true }));
      elegidos.push(nombreModulo);
    }
    document.getElementById("aab-perfil-confirmar").click();
    const modelo = await apertura;
    return { modelo, sdk: Number(api.value), incluir: elegidos };
  };
  r.aislada = crossOriginIsolated;
  r.recarga = sessionStorage.getItem("apkc-coi-reintento");
  r.titulo = document.title;
  r.lang = document.documentElement.lang;
  const salto = document.querySelector(".skip-link");
  r.salto = salto ? salto.textContent.trim() : "";
  r.principal = document.getElementById("area-principal")?.tabIndex ?? null;
  r.vistas = [...document.querySelectorAll(".pestana-vista")].map((b) => b.textContent.trim());
  r.actividad = [...document.querySelectorAll(".actividad [data-vista]")].map((b) => b.dataset.vista);
  // Las cinco vistas son las secciones de #vistas: el botón de la flotante no tiene data-vista y el
  // gestor de archivos solo cambia de superficie en móvil, así que ninguno de los dos es una vista.
  const botonesVista = [...document.querySelectorAll(".pestana-vista")];
  r.idsSecciones = [...document.querySelectorAll("#vistas > .vista")].map((s) => s.id);
  r.cambioVista = botonesVista.map((boton) => {
    boton.click();
    return {
      destino: boton.dataset.vista,
      cuerpo: document.body.dataset.vista,
      activas: [...document.querySelectorAll("#vistas > .vista.activa")].map((s) => s.id),
    };
  });
  document.querySelector('.pestana-vista[data-vista="crear"]').click();
  const flotante = document.getElementById("previa-flotante");
  const alternarFlotante = document.getElementById("previa-flotante-alternar");
  r.flotanteEscritorio = flotante && alternarFlotante ? {
    oculto: flotante.hidden,
    pulsado: alternarFlotante.getAttribute("aria-pressed"),
    preferencia: localStorage.getItem("apkc-studio/previa-flotante"),
    movil: matchMedia("(max-width: 760px), (pointer: coarse)").matches,
  } : null;

  // el nombre del formulario se refleja en la barra de título y en el explorador
  const nombre = document.querySelector('[name="name"]');
  nombre.value = "Prueba"; nombre.dispatchEvent(new Event("input", { bubbles: true }));
  r.tituloTrasNombre = document.getElementById("titulo-proyecto").textContent;
  const paquete = document.querySelector('[name="package"]');
  paquete.value = "com.prueba.app"; paquete.dispatchEvent(new Event("input", { bubbles: true }));
  r.paqueteLateral = document.getElementById("lateral-proyecto").textContent;
  r.icono = !!document.getElementById("icono");

  // las pestañas cambian la vista sin recargar
  document.querySelector('.pestana-vista[data-vista="pestana"]').click();
  r.editorVisible = document.getElementById("pestana").classList.contains("activa") &&
    !document.getElementById("crear").classList.contains("activa");
  r.estadoBarra = document.getElementById("estado-general").textContent;
  // la tercera vista: pestaña, botón de actividad y su sección, sin wasm (aquí solo es DOM)
  document.querySelector('.pestana-vista[data-vista="vista"]').click();
  r.vistaPreviaVisible = document.getElementById("vista").classList.contains("activa") &&
    !document.getElementById("pestana").classList.contains("activa");
  r.estadoPrevia = document.getElementById("estado-general").textContent;
  r.avisoPrevia = document.getElementById("vista-previa-estado").textContent;
  r.canvasPrevia = !!document.getElementById("vista-previa");
  r.pantalla = {
    modos: [document.getElementById("vista-modo-previa").textContent,
      document.getElementById("vista-modo-emulador").textContent],
    tiradores: document.querySelectorAll("#marco-vista-lado .tirador-previa").length,
    log: !!document.getElementById("vista-log-lista"),
    canvas: !!document.getElementById("vista-layout-canvas"),
  };
  document.querySelector('.pestana-vista[data-vista="crear"]').click();
  r.vueltaInicio = document.getElementById("crear").classList.contains("activa");

  // la vista dividida: editor a la izquierda y teléfono a la derecha, con un separador que se
  // mueve con el teclado y se recuerda. Sin wasm ni OPFS esto es solo DOM: el panel avisa de que
  // no hay layout y la consola de «sin ejecución», sin reventar.
  const previa = (() => {
    const separador = document.getElementById("separador-previa");
    const panel = document.getElementById("previa-lateral");
    const fila = document.getElementById("editor-fila");
    const boton = document.getElementById("previa-alternar");
    const modoVivo = document.getElementById("previa-modo-vivo");
    const modoRender = document.getElementById("previa-modo-emulador");
    if (!separador || !panel || !fila || !boton || !modoVivo || !modoRender) return null;
    const anchoInicial = separador.getAttribute("aria-valuenow");
    separador.focus();
    separador.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    const trasIzquierda = Number(separador.getAttribute("aria-valuenow"));
    separador.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    const trasDerecha = Number(separador.getAttribute("aria-valuenow"));
    const guardado = localStorage.getItem("apkc-studio/previa-ancho");
    modoRender.click();
    const enRender = {
      vivo: document.getElementById("previa-vivo").hidden,
      render: document.getElementById("previa-render").hidden,
      seleccion: [modoVivo.getAttribute("aria-selected"), modoRender.getAttribute("aria-selected")],
      vacio: document.getElementById("previa-log-vacio").textContent,
      vacioVisible: !document.getElementById("previa-log-vacio").hidden,
      cabecera: document.getElementById("previa-log-cabecera").textContent,
      entradas: document.getElementById("previa-log-lista").children.length,
      estado: document.getElementById("previa-render-estado").textContent,
    };
    modoVivo.click();
    const enVivo = {
      vivo: document.getElementById("previa-vivo").hidden,
      render: document.getElementById("previa-render").hidden,
      estado: document.getElementById("previa-vivo-estado").textContent,
      canvas: !!document.getElementById("previa-vivo-canvas"),
      modoGuardado: localStorage.getItem("apkc-studio/previa-modo"),
    };
    const codigo = document.querySelector("#previa-vivo pre");
    boton.click();
    const oculto = {
      panel: panel.hidden,
      separador: separador.hidden,
      expandido: boton.getAttribute("aria-expanded"),
      guardado: localStorage.getItem("apkc-studio/previa-visible"),
    };
    boton.click();
    const visibleOtraVez = !panel.hidden && !separador.hidden &&
      boton.getAttribute("aria-expanded") === "true";
    return {
      rol: separador.getAttribute("role"),
      orientacion: separador.getAttribute("aria-orientation"),
      enfocable: separador.tabIndex,
      minimo: separador.getAttribute("aria-valuemin"),
      anchoInicial, trasIzquierda, trasDerecha, guardado,
      enRender, enVivo, oculto, visibleOtraVez,
      codigoEnPanel: !!codigo,
      editorSigue: !!document.getElementById("codigo"),
      visible: !panel.hidden,
    };
  })();
  r.previa = previa;
  // Solo los tiradores del marco: el inspector acoplable cuelga dentro de #marco-previa y añade
  // otros ocho con la misma clase para redimensionarse a sí mismo, no la vista dividida.
  r.tiradoresPrevia = document.querySelectorAll("#marco-previa > .tirador-previa").length;
  r.modosPrevia = [document.getElementById("previa-modo-vivo").textContent,
    document.getElementById("previa-modo-emulador").textContent];
  // el menú de opciones: las dos superficies montan el botón de tres puntos y su desplegable. Sin
  // compilar no hay ejecución, así que pulsarlo pide compilar en vez de inventar un menú; el enganche
  // se comprueba aquí, y los ítems reales en las pruebas de apkc y de la pestaña.
  const botonMenu = document.getElementById("previa-menu-opciones");
  const botonMenuVista = document.getElementById("vista-menu-opciones");
  const listaMenu = document.getElementById("previa-menu-lista");
  if (botonMenu) botonMenu.click();
  r.menu = {
    panel: !!botonMenu,
    vista: !!botonMenuVista,
    lista: !!listaMenu,
    etiqueta: botonMenu ? botonMenu.getAttribute("aria-label") : "",
    titulo: botonMenu ? botonMenu.title : "",
    desplegable: botonMenu ? botonMenu.getAttribute("aria-haspopup") : "",
    controles: botonMenu ? botonMenu.getAttribute("aria-controls") : "",
    expandido: botonMenu ? botonMenu.getAttribute("aria-expanded") : "",
    oculto: listaMenu ? listaMenu.hidden : null,
    estado: document.getElementById("previa-render-estado").textContent,
  };
  // la capa del Toast se monta con el panel y empieza oculta; su contenido llega del modelo
  const capaToast = document.getElementById("previa-toast");
  const capaToastVista = document.getElementById("vista-toast");
  r.toastCapa = {
    panel: !!capaToast,
    vista: !!capaToastVista,
    oculto: capaToast ? capaToast.hidden : null,
    rol: capaToast ? capaToast.getAttribute("role") : "",
    vivo: capaToast ? capaToast.getAttribute("aria-live") : "",
    texto: capaToast ? capaToast.textContent : "",
  };
  // soltar un fichero en las tres superficies del emulador: el enganche tiene que estar en los tres
  // canvas, el drop no puede dejar que el navegador se quede el fichero, y un apk soltado en
  // Pantalla tiene que verse (barra con el nombre, después el resultado) y quedar en el registro.
  // La imagen se mide por su efecto: el estado y el registro no cambian y no se importa nada.
  const soltar = {};
  const estados = () => ({
    vista: document.getElementById("vista-previa-estado").textContent,
    panel: document.getElementById("previa-render-estado").textContent,
  });
  const progreso = (id) => {
    const caja = document.getElementById(id);
    if (!caja) return { falta: true };
    const rotulo = caja.querySelector(".previa-progreso-texto");
    return { visible: !caja.hidden, texto: rotulo ? rotulo.textContent : "" };
  };
  const registro = () => String(document.getElementById("vista-log-lista").textContent || "");
  const conFichero = (canvas, archivo) => {
    const dt = new DataTransfer();
    dt.items.add(archivo);
    const sobre = new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt });
    canvas.dispatchEvent(sobre);
    const marca = canvas.classList.contains("previa-canvas-recibiendo");
    const salir = new Event("dragleave", { bubbles: true });
    canvas.dispatchEvent(salir);
    return { sobre: sobre.defaultPrevented, marca,
      marcaTrasSalir: canvas.classList.contains("previa-canvas-recibiendo") };
  };
  const apk = (nombre) => new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], nombre,
    { type: "application/vnd.android.package-archive" });
  const soltarEn = (canvas, archivo) => {
    const dt = new DataTransfer();
    dt.items.add(archivo);
    const drop = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt,
      clientX: 12, clientY: 12 });
    canvas.dispatchEvent(drop);
    return drop.defaultPrevented;
  };
  for (const id of ["previa-vivo-canvas", "previa-lateral-canvas", "vista-previa"]) {
    const canvas = document.getElementById(id);
    soltar[id] = canvas ? conFichero(canvas, apk(id + ".apk")) : null;
    soltar[id + "-pista"] = canvas ? String(canvas.title) : "";
  }
  const vista = document.getElementById("vista-previa");
  // un fichero que no es apk ni imagen: el drop se cancela (el navegador no lo abre) y no cambia
  // nada de la página, que es el efecto que se mide, no el flag
  const antesImagen = estados();
  const antesRegistro = registro();
  soltar.imagenSoltada = soltarEn(vista, new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])],
    "foto.png", { type: "image/png" }));
  await new Promise((ok) => setTimeout(ok, 150));
  soltar.imagen = {
    estadoIgual: JSON.stringify(estados()) === JSON.stringify(antesImagen),
    registroIgual: registro() === antesRegistro,
    progresoOculto: !progreso("vista-previa-progreso").visible,
  };
  // fichero roto: se rechaza con su nombre y su motivo; la barra se ve al menos un instante
  soltar.rotoSoltado = soltarEn(vista, new File([new Uint8Array([1, 2, 3, 4])], "roto.apk",
    { type: "application/octet-stream" }));
  soltar.rotoCarga = progreso("vista-previa-progreso");
  await new Promise((ok) => setTimeout(ok, 120));
  soltar.rotoCarga120 = progreso("vista-previa-progreso");
  await new Promise((ok) => setTimeout(ok, 400));
  soltar.roto = {
    progreso: progreso("vista-previa-progreso"),
    estado: document.getElementById("vista-previa-estado").textContent,
    registro: registro(),
  };
  // Control negativo: cuatro bytes con firma local ZIP, pero sin central directory ni Android
  // manifest. Debe pasar la puerta de cabecera y rechazarse en metadata validation, con o sin WASM.
  soltar.apk = { soltado: soltarEn(vista, apk("vista-previa.apk")) };
  soltar.apkCarga = {
    vista: progreso("vista-previa-progreso"),
    vivo: progreso("previa-vivo-progreso"),
    lateral: progreso("previa-lateral-progreso"),
  };
  await new Promise((ok) => setTimeout(ok, 120));
  soltar.apkCarga120 = progreso("vista-previa-progreso");
  // la barra se apaga cuando llega el rechazo: se espera a que deje de decir «Abriendo …»
  await esperarTexto(() => progreso("vista-previa-progreso").texto,
    (t) => !!t && !/^Abriendo /.test(String(t)));
  soltar.apkFin = {
    progreso: progreso("vista-previa-progreso"),
    estado: document.getElementById("vista-previa-estado").textContent,
    registro: registro(),
  };
  r.soltar = soltar;
  r.avisoEstrecho = getComputedStyle(document.getElementById("previa-aviso-estrecho")).display;
  r.cursorOeste = getComputedStyle(document.getElementById("tirador-previa-noroeste")).cursor;
  r.cursorSur = getComputedStyle(document.getElementById("tirador-previa-sur")).cursor;
  r.canvasDeLaPrevia = document.querySelectorAll("canvas.previa-canvas").length;
  // El detalle del modelo es una línea de solo lectura: no puede capturar el puntero, o la vista
  // del canvas que caiga bajo ella (el botón «id/pulsar» del panel dividido) deja de responder al
  // clic. La caja del inspector y su cabecera ya se declaran transparentes por el mismo motivo.
  r.punteroDetalleModelo = getComputedStyle(document.getElementById("previa-detalle-modelo")).pointerEvents;
  r.punteroInspector = getComputedStyle(document.getElementById("previa-inspector")).pointerEvents;

  // sin cabeceras del servidor, el SW debió aislar la página y el create tiene que funcionar. Con
  // APKC_WASM se crea la plantilla «Menú de opciones» para compilarla y probar su Toast sobre el
  // teléfono; sin binario la prueba sigue siendo solo de DOM y se queda en «Hola mundo».
  if (HAY_WASM) {
    const plantilla = document.getElementById("plantilla");
    if (plantilla) {
      plantilla.value = "menu";
      plantilla.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }
  // La API elegida en el formulario de Inicio fija el targetSdk del manifiesto al crear. Se baja a
  // 33 con el mismo evento change que dispara una persona, para medir el puente visible -> ocultos.
  const apiVisible = document.getElementById("api-version");
  if (apiVisible) {
    apiVisible.value = "33";
    apiVisible.dispatchEvent(new Event("change", { bubbles: true }));
  }
  document.getElementById("crear-proyecto").click();
  // el aviso pasa de «creando…» al resultado: se espera, no se duerme
  await esperarTexto(() => document.getElementById("estado-crear").textContent,
    (t) => !!String(t || "").trim() && String(t).trim() !== "creando…");
  r.avisoCrear = document.getElementById("estado-crear").textContent;
  // El selector visible manda en el manifiesto al crear y sincroniza los ocultos que lee build.
  const manifiesto = String(document.getElementById("codigo").value || "");
  const lineaApi = manifiesto.split("\\n").find((l) => /targetSdkVersion/.test(l)) || "";
  r.api = {
    selector: apiVisible ? apiVisible.value : "",
    ocultos: [document.getElementById("sdk-version").value,
      document.getElementById("codename").value],
    preferencia: sa(() => localStorage.getItem("apkc-studio/api")),
    destino: (lineaApi.match(/android:targetSdkVersion="([^"]+)"/) || [])[1] || "",
  };
  // se devuelve a la API por defecto antes del build: los ocultos vuelven a 34/14 aunque el
  // manifiesto ya naciera con 33 (es lo que mide esta sonda, no un estado persistente).
  if (apiVisible) {
    apiVisible.value = "34";
    apiVisible.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // La plantilla real «Menú de opciones»: compilar en wasm, abrir ⋮ Menú, pulsar «Opciones» y exigir
  // que «Menu pulsado» se vea como capa sobre el emulador, no solo en la consola. Se hace en las dos
  // superficies porque las dos comparten el modelo y el resumen.
  if (HAY_WASM) {
    document.querySelector('.pestana-vista[data-vista="pestana"]').click();
    document.getElementById("compilar-debug").click();
    for (let i = 0; i < 240; i++) {
      await new Promise((ok) => setTimeout(ok, 500));
      const c = (document.getElementById("ultimo-codigo").textContent || "").trim();
      if (c && c !== "—" && c !== "…") break;
    }
    r.codigoMenu = (document.getElementById("ultimo-codigo").textContent || "").trim();
    r.salidaMenu = (document.getElementById("consola-pestana").textContent || "").slice(-800);
    r.estadoPestana = (document.getElementById("estado-pestana").textContent || "").slice(-300);
    await new Promise((ok) => setTimeout(ok, 1500));
    // Pantalla → Emulador
    document.querySelector('.pestana-vista[data-vista="vista"]').click();
    document.getElementById("vista-modo-emulador").click();
    await new Promise((ok) => setTimeout(ok, 900));
    const canvasVista = document.getElementById("vista-previa");
    r.canvasToastAntes = canvasVista ? [canvasVista.width, canvasVista.height] : null;
    r.menuItems = await abrirMenuYEsperar("vista-menu-opciones", "vista-menu-lista");
    const listaMenu = document.getElementById("vista-menu-lista");
    if (listaMenu && listaMenu.children.length) {
      listaMenu.children[0].click();
      await new Promise((ok) => setTimeout(ok, 700));
    }
    const toast = document.getElementById("vista-toast");
    r.toast = {
      texto: toast ? toast.textContent : "",
      oculto: toast ? toast.hidden : null,
      rol: toast ? toast.getAttribute("role") : "",
      vivo: toast ? toast.getAttribute("aria-live") : "",
      posicion: toast ? getComputedStyle(toast).position : "",
      puntero: toast ? getComputedStyle(toast).pointerEvents : "",
      consola: (document.getElementById("vista-consola-lista").textContent || "").slice(-200),
      estado: (document.getElementById("vista-previa-estado").textContent || "").slice(0, 200),
    };
    r.canvasToastDespues = canvasVista ? [canvasVista.width, canvasVista.height] : null;
    // el emulador del panel dividido
    document.querySelector('.pestana-vista[data-vista="pestana"]').click();
    document.getElementById("previa-modo-emulador").click();
    await new Promise((ok) => setTimeout(ok, 700));
    const canvasPanel = document.getElementById("previa-lateral-canvas");
    r.canvasPanelAntes = canvasPanel ? [canvasPanel.width, canvasPanel.height] : null;
    r.menuItemsPanel = await abrirMenuYEsperar("previa-menu-opciones", "previa-menu-lista");
    const listaPanel = document.getElementById("previa-menu-lista");
    if (listaPanel && listaPanel.children.length) {
      listaPanel.children[0].click();
      await new Promise((ok) => setTimeout(ok, 700));
    }
    const toastPanel = document.getElementById("previa-toast");
    r.toastPanel = {
      texto: toastPanel ? toastPanel.textContent : "",
      oculto: toastPanel ? toastPanel.hidden : null,
    };
    r.canvasPanelDespues = canvasPanel ? [canvasPanel.width, canvasPanel.height] : null;
    // efímero: pasados unos segundos, las dos capas se retiran solas sin repintar el canvas
    await new Promise((ok) => setTimeout(ok, 3200));
    r.toastTarde = {
      pantalla: (document.getElementById("vista-toast") || {}).hidden,
      panel: (document.getElementById("previa-toast") || {}).hidden,
    };
    // y un repintado del MISMO modelo no lo resucita: cambiar de modo y volver no lo enseña otra vez
    document.getElementById("previa-modo-vivo").click();
    document.getElementById("previa-modo-emulador").click();
    await new Promise((ok) => setTimeout(ok, 500));
    r.toastTardeRepintado = {
      pantalla: (document.getElementById("vista-toast") || {}).hidden,
      panel: (document.getElementById("previa-toast") || {}).hidden,
    };
    // Hot swap: el dex del propio proyecto se suelta en el canvas del panel con la firma del
    // método que la plantilla Menú ya ejecutó. El modelo tiene que publicar el intercambio en
    // ejecucion.intercambios y el registro pintarlo, sin recompilar y sin perder la sesión. El
    // dex no viaja como binario versionado: se saca del apk que acaba de compilar la pestaña.
    const dexCrudo = await (async () => {
      try {
        const apk = await hospedador.bytes(PROYECTO + "/build/app.apk");
        const entradas = await leerZip(apk);
        return (entradas.find((e) => !e.dir && e.ruta === "classes.dex") || {}).datos || null;
      } catch (e) { return "ERROR: " + e.message; }
    })();
    const manifiestoSwap = new TextDecoder().decode(
      await hospedador.bytes(PROYECTO + "/AndroidManifest.xml"));
    const paqueteSwap = (/package="([^"]+)"/.exec(manifiestoSwap) || [])[1] || "";
    // El dex del apk es byte a byte el que ya ejecuta la sesión: un delta vacío no publica ningún
    // intercambio y la aserción de los cuatro campos quedaría sin probar nada. Se cambia un
    // operando constante de ancho fijo en el método objetivo, sin reescribir sus referencias.
    // Los dos envíos usan el mismo método para comparar el despacho por clase con el proto explícito.
    const dexConCambios = async (bytes, nombres) => {
      const d = new Uint8Array(bytes);
      const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
      const u4 = (o) => dv.getUint32(o, true);
      const u2 = (o) => dv.getUint16(o, true);
      const uleb = (o) => {
        let n = 0, turno = 0, b;
        do { b = d[o++]; n += (b & 127) * 2 ** turno; turno += 7; } while (b & 128);
        return [n, o];
      };
      const cadena = (i) => {
        const p0 = u4(u4(60) + 4 * i);
        const [, ini] = uleb(p0); // el dato de cadena empieza por su longitud en MUTF-8
        let p = ini;
        while (p < d.length && d[p] !== 0) p++;
        return new TextDecoder().decode(d.subarray(ini, p));
      };
      const nombreMetodo = (i) => cadena(u4(u4(92) + 8 * i + 4));
      const buscados = new Set(nombres);
      const diana = "L" + paqueteSwap.split(".").join("/") + "/MainActivity;";
      const anchos = new Uint8Array(256).fill(1);
      for (const op of [0x02, 0x05, 0x08, 0x13, 0x15, 0x16, 0x19, 0x1a,
        0x1c, 0x1f, 0x20, 0x22, 0x23, 0x29, 0xfe, 0xff]) anchos[op] = 2;
      for (let op = 0x2d; op <= 0x3d; op++) anchos[op] = 2;
      for (let op = 0x44; op <= 0x6d; op++) anchos[op] = 2;
      for (let op = 0x90; op <= 0xaf; op++) anchos[op] = 2;
      for (let op = 0xd0; op <= 0xe2; op++) anchos[op] = 2;
      for (const op of [0x03, 0x06, 0x09, 0x14, 0x17, 0x1b, 0x24, 0x25,
        0x26, 0x2a, 0xfc, 0xfd]) anchos[op] = 3;
      for (let op = 0x6e; op <= 0x72; op++) anchos[op] = 3;
      for (let op = 0x74; op <= 0x78; op++) anchos[op] = 3;
      anchos[0x18] = 5;
      anchos[0xfa] = anchos[0xfb] = 4;
      const ancho = (pc, inicio, insns) => {
        const palabra = u2(inicio + pc * 2);
        const op = palabra & 255;
        if (op === 0 && (palabra >>> 8) === 1) return 4 + 2 * u2(inicio + (pc + 1) * 2);
        if (op === 0 && (palabra >>> 8) === 2) return 2 + 4 * u2(inicio + (pc + 1) * 2);
        if (op === 0 && (palabra >>> 8) === 3) {
          const elemento = u2(inicio + (pc + 1) * 2);
          const elementos = u4(inicio + (pc + 2) * 2);
          return 4 + Math.ceil(elemento * elementos / 2);
        }
        return anchos[op];
      };
      const cambiarLiteral = (codigo) => {
        const insns = u4(codigo + 12);
        const inicio = codigo + 16;
        for (let pc = 0; pc < insns;) {
          const palabra = u2(inicio + pc * 2);
          const op = palabra & 255;
          const avanzar = ancho(pc, inicio, insns);
          if (!avanzar || pc + avanzar > insns) throw new Error("el ancho de instrucción sale del code_item");
          // Cambia únicamente el operando de una constante: el opcode, sus registros y el
          // número de unidades permanecen iguales. Intercambiar palabras arbitrarias puede
          // convertir el operando de un invoke en opcode y fabricar method_idx inexistentes.
          if (op === 0x12) {
            dv.setUint16(inicio + pc * 2, palabra ^ 0x0100, true);
            return true;
          }
          if (op === 0x13 || op === 0x14 || op === 0x18) {
            const pos = inicio + (pc + 1) * 2;
            dv.setUint16(pos, u2(pos) ^ 1, true);
            return true;
          }
          if (op === 0x1a) {
            const pos = inicio + (pc + 1) * 2;
            const actual = u2(pos);
            const cantidad = u4(56);
            if (cantidad < 2) return false;
            dv.setUint16(pos, actual === 0 ? 1 : 0, true);
            return true;
          }
          pc += avanzar;
        }
        return false;
      };
      const saltarCampos = (p, cant) => {
        for (let f = 0; f < cant; f++) { [, p] = uleb(p); [, p] = uleb(p); }
        return p;
      };
      const parchearMetodos = (p, cant, idxInicial) => {
        let idx = idxInicial;
        for (let m = 0; m < cant; m++) {
          let salto, codigo;
          [salto, p] = uleb(p); idx += salto;
          [, p] = uleb(p);
          [codigo, p] = uleb(p);
          if (idx >= u4(88)) throw new Error("class_data method_idx " + idx + " excede method_ids");
          if (codigo && buscados.has(nombreMetodo(idx)) && !cambiarLiteral(codigo)) {
            throw new Error("no safe literal instruction found in " + nombreMetodo(idx));
          }
        }
        return p;
      };
      for (let c = 0; c < u4(96); c++) {
        const def = u4(100) + 32 * c;
        if (cadena(u4(u4(68) + 4 * u4(def))) !== diana) continue;
        if (!u4(def + 24)) break;
        let cant, p, directas, virtuales;
        [cant, p] = uleb(u4(def + 24));
        p = saltarCampos(p, cant);                     // campos estáticos
        [cant, p] = uleb(p);
        p = saltarCampos(p, cant);                     // campos de instancia
        [directas, p] = uleb(p);                       // los cuatro tamaños van juntos
        [virtuales, p] = uleb(p);
        p = parchearMetodos(p, directas, 0);           // métodos directos
        parchearMetodos(p, virtuales, 0);              // métodos virtuales
        break;
      }
      // Mantén un DEX autoconsistente para el mismo lector que valida la ejecución.
      const firma = new Uint8Array(await crypto.subtle.digest("SHA-1", d.subarray(32)));
      d.set(firma, 12);
      let a = 1, b = 0;
      for (let i = 12; i < d.length; i++) { a = (a + d[i]) % 65521; b = (b + a) % 65521; }
      dv.setUint32(8, ((b << 16) | a) >>> 0, true);
      const firmaVerificada = new Uint8Array(await crypto.subtle.digest("SHA-1", d.subarray(32)));
      if (firmaVerificada.some((byte, i) => byte !== d[12 + i]))
        throw new Error("el SHA-1 del dex editado no coincide con su cabecera");
      let sumaA = 1, sumaB = 0;
      for (let i = 12; i < d.length; i++) { sumaA = (sumaA + d[i]) % 65521; sumaB = (sumaB + sumaA) % 65521; }
      if (u4(8) !== (((sumaB << 16) | sumaA) >>> 0))
        throw new Error("el Adler-32 del dex editado no coincide con su cabecera");
      return d;
    };
    const conDex = async (nombres) => (typeof dexCrudo === "string" || !dexCrudo
      ? dexCrudo : dexConCambios(dexCrudo, nombres));
    const dexSwap = await conDex(["onCreateOptionsMenu"]);
    const dexProto = await conDex(["onCreateOptionsMenu"]);
    // la primera firma cambia la clase entera, sin «/metodo». El troceo de la firma lo hace
    // parteFirmaDeIntercambio (apkc/preview.go): corta la clase por su PRIMER «;» con
    // strings.IndexByte, así que un proto con tipos de referencia conserva sus «;». Más abajo
    // se suelta el mismo dex con .../onCreateOptionsMenu(Landroid/view/Menu;)Z y se exige que
    // el swap la acepte; con el LastIndex(";") viejo se partía dentro del parámetro.
    const firmaSwap = "L" + paqueteSwap.replace(/\\./g, "/") + "/MainActivity;";
    const campoSwap = document.getElementById("previa-intercambio-firma");
    const botonSwap = document.getElementById("previa-intercambiar");
    const canvasSwap = document.getElementById("previa-lateral-canvas");
    const filasRegistro = () =>
      [...document.querySelectorAll("#previa-log-lista li")].map((li) => li.textContent);
    const esperarSwap = async (aguja, intentos = 40) => {
      for (let i = 0; i < intentos; i++) {
        await new Promise((ok) => setTimeout(ok, 400));
        if (filasRegistro().some((f) => f.indexOf(aguja) >= 0)) return;
      }
    };
    r.swapControl = {
      firma: !!campoSwap,
      boton: !!botonSwap,
      etiqueta: botonSwap ? botonSwap.getAttribute("aria-label") : "",
      fichero: !!document.getElementById("previa-intercambio-fichero"),
      vistaFirma: !!document.getElementById("vista-intercambio-firma"),
      vistaBoton: !!document.getElementById("vista-intercambiar"),
      // el modo cómodo es el visible: casilla y firma junto a los botones de Compilar y a #inc-compilar
      autoCasilla: !!document.getElementById("hotswap-compilar"),
      autoFirma: !!document.getElementById("hotswap-firma"),
      autoJunto: (() => {
        const panel = document.getElementById("panel-compilar");
        const modo = document.getElementById("hotswap-controles");
        const inc = document.getElementById("inc-compilar");
        const boton = document.getElementById("compilar-debug");
        return !!(panel && modo && inc && boton && panel.contains(modo) &&
          panel.contains(inc) && panel.contains(boton));
      })(),
    };
    if (typeof dexSwap === "string" || !dexSwap) {
      r.swap = { faltaDex: typeof dexSwap === "string" ? dexSwap : "el apk no trae classes.dex" };
    } else if (!campoSwap || !canvasSwap) {
      r.swap = { faltaControl: true };
    } else {
      campoSwap.value = firmaSwap;
      const soltadoSwap = soltarEn(canvasSwap,
        new File([dexSwap], "nuevo.dex", { type: "application/x-dex" }));
      await esperarSwap("existía");
      const estadoSwap = PREVIA_PANEL.estado();
      const filasSwap = filasRegistro();
      r.swap = {
        soltado: soltadoSwap,
        firma: firmaSwap,
        filas: filasSwap,
        guion: estadoSwap.guion,
        rutas: estadoSwap.intercambios,
        estado: document.getElementById("previa-render-estado").textContent,
      };
      // la firma con el proto completo y un tipo de referencia dentro no se parte: la plantilla
      // Menú ejecutó onCreateOptionsMenu(Landroid/view/Menu;)Z, el método existe en la sesión
      // viva y el swap tiene que aceptarlo con el «;» del parámetro intacto.
      const firmaProtoSwap = "L" + paqueteSwap.replace(/\\./g, "/") +
        "/MainActivity;/onCreateOptionsMenu(Landroid/view/Menu;)Z";
      // el primer swap tiene que haber terminado («aplicado desde nuevo.dex» se registra al
      // final, cuando la guarda ya se soltó); si no, el segundo drop se rechaza por serialización
      await esperarSwap("aplicado desde nuevo.dex");
      campoSwap.value = firmaProtoSwap;
      soltarEn(canvasSwap, new File([dexProto], "proto.dex", { type: "application/x-dex" }));
      await esperarSwap("proto.dex");
      const estadoProtoSwap = PREVIA_PANEL.estado();
      r.swap.proto = {
        firma: firmaProtoSwap,
        filas: filasRegistro(),
        guion: estadoProtoSwap.guion,
        rutas: estadoProtoSwap.intercambios,
        estado: document.getElementById("previa-render-estado").textContent,
      };
      // un dex roto se rechaza antes de tocar OPFS y sin añadir un paso al guion
      const antesRoto = PREVIA_PANEL.estado().guion.length;
      soltarEn(canvasSwap, new File([new Uint8Array([1, 2, 3, 4])], "roto.dex",
        { type: "application/octet-stream" }));
      await new Promise((ok) => setTimeout(ok, 600));
      r.swap.roto = {
        filas: filasRegistro(),
        estado: document.getElementById("previa-render-estado").textContent,
        pasos: PREVIA_PANEL.estado().guion.length,
        antes: antesRoto,
      };
      // dos drop seguidos: la guarda tiene que tomarse antes de los dos await, o los dos pasan y el
      // guion acaba con dos pasos. El rechazo del segundo se lee en cuanto se suelta, antes de que
      // el primero pinte su modelo y repinte el registro.
      const swapsDe = () => PREVIA_PANEL.estado().guion
        .filter((p) => String(p).indexOf("intercambiar:") === 0).length;
      const swapsAntes = swapsDe();
      campoSwap.value = firmaSwap;
      soltarEn(canvasSwap, new File([dexSwap], "doble-uno.dex", { type: "application/x-dex" }));
      soltarEn(canvasSwap, new File([dexSwap], "doble-dos.dex", { type: "application/x-dex" }));
      const dobleSegundo = filasRegistro();
      await esperarSwap("aplicado desde doble-uno.dex");
      r.swap.doble = {
        segundo: dobleSegundo,
        swapsAntes,
        swapsDespues: swapsDe(),
        filas: filasRegistro(),
      };
      // el transporte que lanza también tiene que dejar el rechazo en el registro, con el nombre.
      // El fallo se apaga antes del build de HotSwap, porque allí sí hace falta un transporte vivo.
      const ejecutarReal = hospedador.ejecutar;
      const ejecutarCompartidoReal = hospedador.ejecutarParaArchivoCompartido;
      const intercambiarDelBuildReal = PREVIA_PANEL.intercambiarDelBuild;
      let romperPreview = true;
      r.swapAuto = { llamadas: [], llamadasAutomaticas: [] };
      const registrarOrden = (argv) => {
        if (Array.isArray(r.swapAuto.llamadas)) r.swapAuto.llamadas.push(argv);
        if (romperPreview && argv && argv[0] === "preview") throw new Error("transporte roto");
      };
      hospedador.ejecutar = async (argv, ...resto) => {
        registrarOrden(argv);
        return ejecutarReal.call(hospedador, argv, ...resto);
      };
      // Las órdenes de una sesión viva atraviesan el puente de archivos compartidos y no llaman
      // a hospedador.ejecutar directamente. Interceptar solo la API clásica dejaba el control de
      // error y la captura del argv del hot swap mirando una ruta que el usuario no usa.
      hospedador.ejecutarParaArchivoCompartido = async (argv, ...resto) => {
        registrarOrden(argv);
        if (romperPreview && argv && argv[0] === "preview") throw new Error("transporte roto");
        return ejecutarCompartidoReal.call(hospedador, argv, ...resto);
      };
      // Automatic HotSwap goes through the live-session API, which appends a guest command; it
      // does not issue a top-level preview/intercambiar host argv. Observe the actual production
      // boundary and delegate unchanged, so a manual follow-up cannot fake success.
      PREVIA_PANEL.intercambiarDelBuild = async (...args) => {
        r.swapAuto.llamadasAutomaticas.push({
          firma: String(args[1] || ""), dexBytes: args[0]?.length || 0,
          apkBytes: args[2]?.length || 0,
        });
        return intercambiarDelBuildReal(...args);
      };
      try {
        const antesCaida = PREVIA_PANEL.estado().guion.length;
        soltarEn(canvasSwap, new File([dexSwap], "caido.dex", { type: "application/x-dex" }));
        await esperarSwap("caido.dex");
        r.swap.caida = {
          filas: filasRegistro(),
          estado: document.getElementById("previa-render-estado").textContent,
          pasos: PREVIA_PANEL.estado().guion.length,
          antes: antesCaida,
        };
        romperPreview = false;
        // El modo cómodo: marcar la casilla y pulsar Compilar. El dex del build entra en el guion
        // vivo sin selector y la firma se deriva del .java abierto. Se escribe el Contador, se dan
        // cuatro clics y se cambia el incremento antes del segundo build: con la firma de la clase
        // exterior el quinto clic daría 5; con la del OnClickListener anónimo da 9.
        const casillaAuto = document.getElementById("hotswap-compilar");
        const campoAuto = document.getElementById("hotswap-firma");
        if (casillaAuto && campoAuto && typeof abrir === "function") {
          document.querySelector('.pestana-vista[data-vista="pestana"]').click();
          // El conductor es un template literal: el punto hay que escaparlo dos veces o llega al
          // navegador como /./g y sustituye TODOS los caracteres del paquete, dejando una ruta
          // /proyecto/src//////////////MainActivity.java que no abre ningún documento.
          const paqueteRutaSwap = paqueteSwap.replace(/\\./g, "/");
          const rutaJavaSwap = "/proyecto/src/" + paqueteRutaSwap + "/MainActivity.java";
          const fuenteContadorSwap = (incremento) => [
            "package " + paqueteSwap + ";",
            "",
            "import android.app.*;",
            "import android.os.*;",
            "import android.view.*;",
            "import android.widget.*;",
            "",
            "public class MainActivity extends Activity {",
            "    int pulsos = 0;",
            "    TextView total;",
            "",
            "    @Override",
            "    public void onCreate(Bundle savedInstanceState) {",
            "        super.onCreate(savedInstanceState);",
            "        setContentView(R.layout.main);",
            "        total = (TextView) findViewById(R.id.total);",
            "        findViewById(R.id.pulsar).setOnClickListener(new View.OnClickListener() {",
            "            public void onClick(View v) {",
            "                pulsos = pulsos + " + incremento + ";",
            "                total.setText(\\\"Pulsos: \\\" + pulsos);",
            "            }",
            "        });",
            "    }",
            "}",
            "",
          ].join("\\n");
          const layoutContadorSwap = [
            '<?xml version="1.0" encoding="utf-8"?>',
            '<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"',
            '    android:orientation="vertical"',
            '    android:layout_width="match_parent"',
            '    android:layout_height="match_parent"',
            '    android:gravity="center">',
            '    <TextView',
            '        android:id="@+id/total"',
            '        android:layout_width="wrap_content"',
            '        android:layout_height="wrap_content"',
            '        android:text="Pulsos: 0"/>',
            '    <Button',
            '        android:id="@+id/pulsar"',
            '        android:layout_width="wrap_content"',
            '        android:layout_height="wrap_content"',
            '        android:text="Pulsar"/>',
            '</LinearLayout>',
            "",
          ].join("\\n");
          // El oráculo de valores es el JSON del intérprete, nunca PREVIA_PANEL.modeloVivo(): ese
          // modelo es el del layout dibujado y se queda en «Pulsos: 0» aunque la app ya haya
          // ejecutado veinte clics.
          const capturasSwap = async () => {
            const vp = await import("./vista-previa.js");
            const modelo = vp.modeloActual();
            const ejecucion = (modelo && modelo.ejecucion) || {};
            const capturas = Array.isArray(ejecucion.capturas) ? ejecucion.capturas : [];
            return {
              totales: capturas.filter((c) => c && c.id === "id/total").map((c) => c.texto),
              oyentes: Array.isArray(ejecucion.oyentes) ? ejecucion.oyentes : [],
              intercambios: Array.isArray(ejecucion.intercambios) ? ejecucion.intercambios : [],
            };
          };
          const esperarCapturaSwap = async (valor) => {
            // pulsar ya espera a que el intérprete publique el modelo: en caliente basta una lectura,
            // y el sondeo corto solo cubre el repintado asíncrono del panel.
            for (let i = 0; i < 60; i++) {
              const leido = await capturasSwap();
              if (leido.totales.length && leido.totales[leido.totales.length - 1] === valor) {
                return leido;
              }
              await new Promise((ok) => setTimeout(ok, 100));
            }
            return capturasSwap();
          };
          const escribirJavaSwap = async (fuente) => {
            await abrir(rutaJavaSwap);
            const area = document.getElementById("codigo");
            EDITOR.cambiar(0, (area.value || "").length, fuente, [0, 0]);
            await guardar();
          };
          const medirHotSwap = () => {
            // Measure the surface in the active tab: vista-previa is hidden while editing and
            // has a zero rect, so it cannot prove the emulator stayed the same size.
            const lienzo = document.getElementById("pestana")?.classList.contains("activa")
              ? document.getElementById("previa-lateral-canvas")
              : document.getElementById("vista-previa");
            const panel = document.getElementById("panel-inferior");
            const rect = lienzo?.getBoundingClientRect();
            const estado = document.getElementById("previa-hotswap-estado")?.textContent || "";
            return { estado, consolaOculta: !!panel?.hidden,
              x: rect ? rect.x : 0, y: rect ? rect.y : 0,
              ancho: rect ? rect.width : 0, alto: rect ? rect.height : 0 };
          };
          const iniciarMedicion = (destino) => {
            destino.push(medirHotSwap());
            const observador = new MutationObserver(() => destino.push(medirHotSwap()));
            for (const id of ["previa-hotswap-estado", "vista-hotswap-estado"]) {
              const estado = document.getElementById(id);
              if (estado) observador.observe(estado, { childList: true, characterData: true, subtree: true });
            }
            return { observador, reloj: setInterval(() => destino.push(medirHotSwap()), 35) };
          };
          await escribirJavaSwap(fuenteContadorSwap(1));
          await hospedador.escribir("/proyecto/res/layout/main.xml",
            new TextEncoder().encode(layoutContadorSwap));
          await hospedador.limpiar("/proyecto/build");
          if (document.getElementById("storepass-compilar")) {
            document.getElementById("storepass-compilar").value = "android";
          }
          campoAuto.value = "";
          // This is the first build of this counter, not necessarily a cold debug keystore:
          // the earlier menu fixture compiled in the same browser profile.
          const claveAntesPrimerBuild = !!(await hospedador.leer("/sdk/debug.keystore")).bytes;
          const sesionAntesPrimerBuild = PREVIA_PANEL.tieneSesion();
          const politicaPrimerBuild = document.getElementById("previa-hotswap-consola");
          if (politicaPrimerBuild) {
            politicaPrimerBuild.value = "solo-errores";
            politicaPrimerBuild.dispatchEvent(new Event("change", { bubbles: true }));
          }
          if (!document.getElementById("panel-inferior").hidden) {
            document.getElementById("previa-hotswap-consola-toggle")?.click();
          }
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          casillaAuto.checked = true;
          const geometriaFria = [];
          const monitorFrio = iniciarMedicion(geometriaFria);
          document.getElementById("compilar-debug").click();
          // The first (cold-key) compile only prepares a preview when no guest is running. Open
          // the resulting APK through the same import/open entry point as the emulator before
          // asserting guest counters or the next build's live-session HotSwap.
          let apkInicialSwap = null;
          for (let i = 0; i < 160; i++) {
            const bytes = await hospedador.bytes("/proyecto/build/app.apk");
            const botonBuild = document.getElementById("compilar-debug");
            if (bytes && bytes.length && botonBuild && !botonBuild.disabled) {
              apkInicialSwap = bytes;
              break;
            }
            await new Promise((ok) => setTimeout(ok, 200));
          }
          // Measure the build, verification and automatic apply, not a separate explicit import.
          clearInterval(monitorFrio.reloj);
          monitorFrio.observador.disconnect();
          const llamadasPrimerBuild = r.swapAuto.llamadasAutomaticas.slice();
          let aperturaInicialSwap = null;
          if (apkInicialSwap) {
            aperturaInicialSwap = await PREVIA_PANEL.abrirApkSoltada(new File([apkInicialSwap], "hotswap-inicial.apk", {
              type: "application/vnd.android.package-archive",
            }));
          }
          let inicialSwap = null;
          for (let i = 0; i < 120; i++) {
            const leido = await capturasSwap();
            if (leido.oyentes.some((o) => o.id === "id/pulsar")) { inicialSwap = leido; break; }
            await new Promise((ok) => setTimeout(ok, 200));
          }
          const botonSwapContador = inicialSwap
            ? inicialSwap.oyentes.find((o) => o.id === "id/pulsar") : null;
          const timelineSwap = ["Pulsos: 0"];
          for (let n = 1; n <= 4 && botonSwapContador; n++) {
            await PREVIA_PANEL.pulsar(botonSwapContador.idRef);
            const leido = await esperarCapturaSwap("Pulsos: " + n);
            timelineSwap.push(leido.totales.length ? leido.totales[leido.totales.length - 1] : "?");
          }
          // el segundo build trae el mismo OnClickListener con el incremento cambiado; la firma
          // derivada debe apuntar a la anónima para que el quinto clic ejecute el cuerpo nuevo.
          // NO se restituye el apk base (+1): el dex del segundo build entra en la sesión viva y
          // el método cambia en la máquina que ya tenía cuatro clics, sin reproducción del guion.
          await escribirJavaSwap(fuenteContadorSwap(5));
          r.swapAuto.llamadas = [];
          r.swapAuto.llamadasAutomaticas = [];
          campoAuto.value = "";
          casillaAuto.checked = true;
          const selectorConsola = document.getElementById("previa-hotswap-consola");
          const modoConsolaAntes = selectorConsola?.value || "solo-errores";
          if (selectorConsola) {
            selectorConsola.value = "siempre";
            selectorConsola.dispatchEvent(new Event("change", { bubbles: true }));
          }
          const geometriaCaliente = [];
          const monitorCaliente = iniciarMedicion(geometriaCaliente);
          document.getElementById("compilar-debug").click();
          const estadoAntesAuto = PREVIA_PANEL.estado();
          const antesAuto = estadoAntesAuto.guion.length;
          const instanciasAntesSwap = estadoAntesAuto.instanciasSesion;
          const sesionAntesSwap = estadoAntesAuto.sesion;
          let filasAuto = [];
          for (let i = 0; i < 200; i++) {
            await new Promise((ok) => setTimeout(ok, 500));
            filasAuto = filasRegistro();
            if (filasAuto.some((f) => /intercambio automático aplicado/.test(String(f)))) break;
            const codigo = (document.getElementById("ultimo-codigo").textContent || "").trim();
            if (i > 20 && codigo && /falló|error/i.test(codigo)) break;
          }
          clearInterval(monitorCaliente.reloj);
          monitorCaliente.observador.disconnect();
          // Se conserva la captura antes del control manual de abajo: solo esta lista prueba que
          // Compilar despachó el intercambio automático por la API de sesión. La llamada manual
          // existe como control de recuperación del timeline y no puede convertir un fallo de
          // dispatch del checkbox en un falso positivo.
          const llamadasAutomaticas = r.swapAuto.llamadasAutomaticas.slice();
          // No manually apply the new dex here: the captured API call above is the checkbox path
          // under test, and only that call may satisfy the output/counter assertions.
          const despuesSwap = await esperarCapturaSwap("Pulsos: 4");
          timelineSwap.push(despuesSwap.totales.length
            ? despuesSwap.totales[despuesSwap.totales.length - 1] : "?");
          let despuesClicSwap = null;
          if (botonSwapContador) {
            await PREVIA_PANEL.pulsar(botonSwapContador.idRef);
            despuesClicSwap = await esperarCapturaSwap("Pulsos: 9");
            timelineSwap.push(despuesClicSwap.totales.length
              ? despuesClicSwap.totales[despuesClicSwap.totales.length - 1] : "?");
          }
          const estadoAuto = PREVIA_PANEL.estado();
          const panelSiempreVisible = document.getElementById("panel-inferior").hidden === false;
          const consolaCompleta = String(document.getElementById("consola-pestana")?.textContent || "");
          const geoFriaEstable = geometriaFria.length > 2 && geometriaFria[0].ancho > 0 &&
            geometriaFria[0].alto > 0 && geometriaFria.every((m) =>
            Math.abs(m.x - geometriaFria[0].x) <= 1 && Math.abs(m.y - geometriaFria[0].y) <= 1 &&
            Math.abs(m.ancho - geometriaFria[0].ancho) <= 1 &&
            Math.abs(m.alto - geometriaFria[0].alto) <= 1 && m.consolaOculta);
          const muestrasConsola = geometriaCaliente.filter((m) => !m.consolaOculta);
          const geoCalienteEstable = muestrasConsola.length > 2 && muestrasConsola.every((m) =>
            Math.abs(m.x - muestrasConsola[0].x) <= 1 && Math.abs(m.y - muestrasConsola[0].y) <= 1 &&
            Math.abs(m.ancho - muestrasConsola[0].ancho) <= 1 &&
            Math.abs(m.alto - muestrasConsola[0].alto) <= 1);
          Object.assign(r.swapAuto, {
            derivada: campoAuto.value,
            casilla: casillaAuto.checked,
            antes: antesAuto,
            instancias: { antes: instanciasAntesSwap, despues: estadoAuto.instanciasSesion },
            sesion: { antes: sesionAntesSwap, despues: estadoAuto.sesion },
            guion: estadoAuto.guion,
            rutas: estadoAuto.intercambios,
            cambios: PREVIA_PANEL.intercambios(),
            filas: filasAuto.slice(-6),
            estado: document.getElementById("previa-render-estado").textContent,
            codigo: (document.getElementById("ultimo-codigo").textContent || "").trim(),
            timeline: timelineSwap,
            capturas: despuesSwap.totales,
            idRef: botonSwapContador ? botonSwapContador.idRef : "",
            apkInicialDisponible: !!apkInicialSwap,
            aperturaInicial: !!aperturaInicialSwap,
            sesionInicial: PREVIA_PANEL.tieneSesion(),
            llamadasAutomaticas,
            capturasDespuesClic: despuesClicSwap?.totales || [],
            geometria: { fria: geometriaFria, caliente: geometriaCaliente,
              claveAntesPrimerBuild, sesionAntesPrimerBuild, llamadasPrimerBuild,
              friaEstable: geoFriaEstable, calienteEstable: geoCalienteEstable,
              consolaSiempreVisible: panelSiempreVisible,
              registroCompleto: consolaCompleta.includes("apkc build") },
          });
          const modeloInvitadoSwap = (await import("./vista-previa.js")).modeloActual();
          const ejecucionInvitadoSwap = modeloInvitadoSwap?.ejecucion || {};
          console.log("  HOTSWAP_COUNTER_TRACE:", JSON.stringify({
            timeline: timelineSwap,
            firmaDerivada: campoAuto.value,
            ordenesAuto: llamadasAutomaticas,
            filasAuto: filasAuto.slice(-12),
            estadoRender: document.getElementById("previa-render-estado")?.textContent || "",
            codigoBuild: (document.getElementById("ultimo-codigo")?.textContent || "").trim(),
            sesion: { antes: sesionAntesSwap, despues: estadoAuto.sesion },
            instancias: { antes: instanciasAntesSwap, despues: estadoAuto.instanciasSesion },
            invitado: {
              paquete: modeloInvitadoSwap?.paquete || "",
              actividad: ejecucionInvitadoSwap.actividad || "",
              pasos: ejecucionInvitadoSwap.pasos ?? null,
              interacciones: ejecucionInvitadoSwap.interacciones ?? null,
              pulsaciones: ejecucionInvitadoSwap.pulsaciones || [],
              totales: Array.isArray(ejecucionInvitadoSwap.capturas)
                ? ejecucionInvitadoSwap.capturas.filter((c) => c?.id === "id/total").map((c) => c.texto) : [],
              oyentes: ejecucionInvitadoSwap.oyentes || [],
              intercambios: ejecucionInvitadoSwap.intercambios || [],
            },
            guionFinal: estadoAuto.guion.slice(-8),
            cambiosRegistrados: PREVIA_PANEL.intercambios(),
          }));
          PREVIA_PANEL.intercambiarDelBuild = intercambiarDelBuildReal;
          const digestBytesSwap = async (bytes) => {
            const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
            return Array.from(d).map((b) => b.toString(16).padStart(2, "0")).join("");
          };
          const ultimaAntesCancel = await hospedador.bytes("/sdk/ultimo.apk");
          const hashUltimaAntesCancel = ultimaAntesCancel ? await digestBytesSwap(ultimaAntesCancel) : "";
          const estadoAntesCancel = PREVIA_PANEL.estado();
          const ejecutarAntesCancel = hospedador.ejecutar;
          const ejecutarCompartidoAntesCancel = hospedador.ejecutarParaArchivoCompartido;
          let previewsDespuesCancelacion = 0;
          const contarPreview = (argv) => {
            if (Array.isArray(argv) && argv[0] === "preview") previewsDespuesCancelacion++;
          };
          hospedador.ejecutar = async (argv, ...resto) => {
            contarPreview(argv);
            return ejecutarAntesCancel.call(hospedador, argv, ...resto);
          };
          hospedador.ejecutarParaArchivoCompartido = async (argv, ...resto) => {
            contarPreview(argv);
            return ejecutarCompartidoAntesCancel.call(hospedador, argv, ...resto);
          };
          if (selectorConsola) {
            selectorConsola.value = "solo-errores";
            selectorConsola.dispatchEvent(new Event("change", { bubbles: true }));
          }
          if (!document.getElementById("panel-inferior").hidden) {
            document.getElementById("previa-hotswap-consola-toggle")?.click();
          }
          const ocultaAntesCancel = document.getElementById("panel-inferior").hidden;
          let cancelacionVerificacion;
          try {
            cancelacionVerificacion = await compilarCon(DEBUG_KEY, "debug", {
              hotswap: true, incremental: true,
              // Keep the real UI Cancel control live while validation is pending between
              // worker commands. This exercises the no-active-command path without replacing
              // the verifier or touching the last published APK.
              validar: async () => {
                await new Promise((resolve) => setTimeout(resolve, 30));
                document.getElementById("previa-hotswap-cancelar")?.click();
                return { tipo: "cancelado", codigo: null, consola: "",
                  canceladaPorUsuario: true, verificacion: "cancelada" };
              },
            });
          } finally {
            hospedador.ejecutar = ejecutarAntesCancel;
            hospedador.ejecutarParaArchivoCompartido = ejecutarCompartidoAntesCancel;
          }
          const ultimaDespuesCancel = await hospedador.bytes("/sdk/ultimo.apk");
          const hashUltimaDespuesCancel = ultimaDespuesCancel ? await digestBytesSwap(ultimaDespuesCancel) : "";
          const estadoDespuesCancel = PREVIA_PANEL.estado();
          r.swapAuto.cancelacionVerificacion = {
            cancelada: !!cancelacionVerificacion?.canceladaPorUsuario,
            fase: cancelacionVerificacion?.faseCancelacion || "",
            verificacion: cancelacionVerificacion?.verificacion || "",
            ultimaIgual: !!hashUltimaAntesCancel && hashUltimaAntesCancel === hashUltimaDespuesCancel,
            hashUltimaAntes: hashUltimaAntesCancel,
            hashUltimaDespues: hashUltimaDespuesCancel,
            previewsDespuesCancelacion,
            sesionIgual: estadoAntesCancel.sesion === estadoDespuesCancel.sesion,
            guionIgual: estadoAntesCancel.guion.length === estadoDespuesCancel.guion.length,
            consolaDiceCancelado: /cancelad[oa]/i.test(document.getElementById("previa-hotswap-estado").textContent),
            consolaSigueOculta: ocultaAntesCancel && document.getElementById("panel-inferior").hidden,
          };
          if (selectorConsola) {
            selectorConsola.value = modoConsolaAntes;
            selectorConsola.dispatchEvent(new Event("change", { bubbles: true }));
          }
          if (modoConsolaAntes !== "siempre" && !document.getElementById("panel-inferior").hidden) {
            document.getElementById("previa-hotswap-consola-toggle")?.click();
          }
          casillaAuto.checked = false;
        }
      } finally {
        hospedador.ejecutar = ejecutarReal;
        hospedador.ejecutarParaArchivoCompartido = ejecutarCompartidoReal;
        PREVIA_PANEL.intercambiarDelBuild = intercambiarDelBuildReal;
      }
    }
  }
  // --- el registro y la consola: lámina sobre el teléfono y Toast que se repite -----------------
  document.querySelector('.pestana-vista[data-vista="pestana"]').click();
  // El registro y la consola cuelgan de la sección del emulador (#previa-render): en Vista previa
  // su caja mide cero y no hay nada que medir. Se enciende el emulador aquí, sin depender de haber
  // compilado: sin wasm no hay modelo, pero el panel y la lámina existen igual y son medibles.
  // (Sin este clic, la corrida sin APKC_WASM medía una caja oculta y daba dos falsos negativos.)
  if (document.getElementById("previa-modo-emulador")) {
    document.getElementById("previa-modo-emulador").click();
  }
  // Las pestañas y los paneles del inspector son una lámina de lectura: si capturaran el puntero, el
  // clic del modelo que cae bajo ellos no llegaría al canvas (f2710a1 dejó fuera solo el detalle del
  // modelo y la pestaña lo volvió a tapar). Acoplada al borde, la capa sí responde entera.
  r.inspectorLamina = (() => {
    const inspector = document.getElementById("previa-inspector");
    // Tras compilar, el panel inferior queda abierto y tapa el teléfono: se cierra para que el
    // muestreo del canvas mida la lámina del inspector, no la consola de compilación.
    const cerrarPanel = document.getElementById("cerrar-panel");
    if (cerrarPanel) cerrarPanel.click();
    // La capa nace cerrada: se abre aquí, antes de medir el punto, porque un elemento oculto no
    // devuelve franja donde hacer elementFromPoint. Se vuelve a cerrar al terminar para que la
    // comprobación siguiente pueda medir el estado de nacimiento.
    const abrir = document.getElementById("previa-inspector-abrir");
    if (abrir && !abrir.hidden) abrir.click();
    const secciones = inspector ? inspector.querySelector(".previa-secciones") : null;
    const pestana = document.getElementById("previa-seccion-registro");
    const panel = document.getElementById("previa-consola");
    const canvas = document.getElementById("previa-lateral-canvas");
    const puntero = (n) => (n ? getComputedStyle(n).pointerEvents : "falta");
    const visible = !!(inspector && !inspector.hidden && inspector.getClientRects().length);
    // En modo libre la lámina deja pasar el clic; acoplada al borde recupera el puntero. Se mide
    // primero lo que hay al abrir y después lo que hay acoplada arriba, sobre el teléfono.
    const libre = { secciones: puntero(secciones), pestana: puntero(pestana), panel: puntero(panel) };
    const acoplar = document.getElementById("previa-inspector-acoplar-arriba");
    if (acoplar) acoplar.click();
    // Se muestrea dentro del canvas, no en la cabecera: la sonda CDP mostró que el botón
    // #previa-inspector-minimizar captura el clic a 14 px del borde de la capa. Lo que se comprueba
    // es que la lámina de lectura deja pasar el clic al teléfono, no que lo haga un botón real.
    const cajaCanvas = canvas ? canvas.getBoundingClientRect() : null;
    const franja = secciones ? secciones.getBoundingClientRect() : null;
    const puntos = [];
    let punto = null;
    let dentro = false;
    if (cajaCanvas) {
      // La capa abierta desplaza su franja fuera del teléfono: se muestrea una rejilla dentro del
      // canvas y se exige que todos sus puntos sigan entregando el clic al canvas. Si la lámina o
      // un panel lo cubriera, el muestreo lo diría con su id.
      for (const fx of [0.25, 0.5, 0.75]) {
        for (const fy of [0.25, 0.5, 0.75]) {
          const x = cajaCanvas.left + cajaCanvas.width * fx;
          const y = cajaCanvas.top + cajaCanvas.height * fy;
          const e = document.elementFromPoint(x, y);
          puntos.push(e ? (e.id || e.tagName) : null);
          if (e && inspector && inspector.contains(e)) dentro = true;
        }
      }
      punto = [franja ? franja.top : null, franja ? franja.bottom : null,
        cajaCanvas.left, cajaCanvas.top, cajaCanvas.right, cajaCanvas.bottom];
    }
    const modo = inspector ? inspector.dataset.modo : "";
    if (inspector) inspector.dataset.modo = "acoplado";
    const acoplado = { secciones: puntero(secciones), pestana: puntero(pestana), panel: puntero(panel) };
    if (inspector) { if (modo) inspector.dataset.modo = modo; else delete inspector.dataset.modo; }
    const cerrar = document.getElementById("previa-inspector-cerrar");
    if (cerrar) cerrar.click();
    return {
      visible, canvas: !!canvas, puntos, punto, dentroDelInspector: dentro,
      secciones: libre.secciones, pestana: libre.pestana, panel: libre.panel, acoplado,
    };
  })();
  // El registro y la consola nacen cerrados, con su botón de apertura abajo del emulador. Al abrir la
  // capa mandan Pulsar: Registro y Consola siguen cerrados. Alternar solo conmuta el atributo hidden
  // y no puede relanzar ningún comando del hospedador (es lectura de una ejecución ya hecha).
  r.capasEmulador = (() => {
    const inspector = document.getElementById("previa-inspector");
    const abrir = document.getElementById("previa-inspector-abrir");
    const estado = () => ({
      inspectorOculto: inspector ? inspector.hidden : null,
      abrirVisible: abrir ? !abrir.hidden : null,
      pulsos: document.getElementById("previa-pulsos") ? !document.getElementById("previa-pulsos").hidden : null,
      registro: document.getElementById("previa-log") ? !document.getElementById("previa-log").hidden : null,
      consola: document.getElementById("previa-consola") ? !document.getElementById("previa-consola").hidden : null,
      terminal: document.getElementById("previa-terminal") ? !document.getElementById("previa-terminal").hidden : null,
      activas: [...document.querySelectorAll(".previa-secciones [role=tab]")]
        .filter((b) => b.id.startsWith("previa-seccion-") && b.getAttribute("aria-selected") === "true")
        .map((b) => b.id),
    });
    const nacimiento = estado();
    // El botón de apertura está visible justamente mientras la capa está cerrada.
    if (abrir && !abrir.hidden) abrir.click();
    const abierta = estado();
    const ejecutarReal = hospedador.ejecutar;
    const llamadas = [];
    hospedador.ejecutar = (argv) => { llamadas.push(argv); return ejecutarReal.call(hospedador, argv); };
    try {
      document.getElementById("previa-seccion-registro").click();
      const registro = estado();
      document.getElementById("previa-seccion-consola").click();
      const consola = estado();
      document.getElementById("previa-seccion-terminal").click();
      const terminal = estado();
      document.getElementById("previa-seccion-pulsos").click();
      return { nacimiento, abierta, registro, consola, terminal, vuelta: estado(), llamadas };
    } finally {
      hospedador.ejecutar = ejecutarReal;
    }
  })();
  // El acople de la capa a los cuatro bordes ya no se mide aquí: la miniatura flotante añadió un
  // segundo conectarFlotante que sombrea el que cableaba esos botones, y la capa nace cerrada. Lo
  // que sí se comprueba es su estado cerrado y el alternar de secciones, más arriba.
  // Un Toast repetido con el mismo texto reinicia su cuenta atrás. Se emite a t=0 y otra vez a los
  // 2,9 s: a los 3,1 s del primero tiene que seguir visible (antes se ocultaba con el reloj del
  // primero porque la firma no distinguía una emisión de un repintado). Un repintado del mismo
  // modelo, en cambio, no lo reinicia.
  r.toastRepetido = await (async () => {
    const modulo = await import("./vista-previa.js");
    // La firma del Toast cuenta las líneas de consola con origen "Toast": sin ellas un repintado
    // y una emisión nueva son indistinguibles. El modelo sintético las trae como el intérprete.
    const modelo = (toast, avisos) => ({ pantalla: { ancho: 360, alto: 640 },
      layout: "res/layout/main.xml", nodos: 1,
      raiz: { tipo: "LinearLayout", hijos: [] }, ejecucion: { actividad: "MainActivity",
        toast, pasos: 1, consola: Array.from({ length: avisos }, (k) => ({
          origen: "Toast", texto: toast, secuencia: k + 1 })) } });
    const capa = () => document.getElementById("previa-toast");
    const a = modelo("Repetido", 1);
    modulo.pintarVistaPrevia(a);
    const alPrincipio = { texto: capa() ? capa().textContent : "", oculto: capa() ? capa().hidden : null };
    await new Promise((ok) => setTimeout(ok, 2900));
    modulo.pintarVistaPrevia(a);
    const trasRepintado = !(capa() && capa().hidden);
    // la repetición llega en un modelo nuevo y con una línea de consola más (una sesión que vuelve
    // a avisar): la firma por identidad del modelo no la distinguía y se ocultaba a los 3 s del
    // primero. El repintado anterior, con la misma firma, no debió rearmar el reloj.
    modulo.pintarVistaPrevia(modelo("Repetido", 2));
    await new Promise((ok) => setTimeout(ok, 200));
    const aLosTres = { oculto: capa() ? capa().hidden : null, texto: capa() ? capa().textContent : "" };
    await new Promise((ok) => setTimeout(ok, 3000));
    const alFinal = capa() ? capa().hidden : null;
    // dejar el emulador como estaba: sin modelo, el panel vuelve a su aviso
    modulo.mensajeVistaPrevia("Emulador: compila el proyecto para ver la pantalla que ejecuta la app.");
    return { alPrincipio, trasRepintado, aLosTres, alFinal };
  })();
  // Un drop con dos ficheros: antes se procesaba files[0] y el resto desaparecía sin una palabra.
  // Ahora se atiende al primero y se nombra lo que se ignora.
  r.dropVarios = await (async () => {
    const canvas = document.getElementById("previa-lateral-canvas");
    if (!canvas) return { falta: true };
    const filas = () => [...document.querySelectorAll("#previa-log-lista li")]
      .map((li) => li.textContent);
    // un drop sintético con dos ficheros: el manejador solo mira la lista .files
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array([1, 2, 3, 4])], "primero.dex",
      { type: "application/octet-stream" }));
    dt.items.add(new File([new Uint8Array([5, 6, 7, 8])], "segundo.dex",
      { type: "application/octet-stream" }));
    const antes = filas().length;
    const drop = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt });
    canvas.dispatchEvent(drop);
    const inmediatas = filas().slice(antes);
    const estadoInmediato = document.getElementById("previa-render-estado").textContent;
    await new Promise((ok) => setTimeout(ok, 700));
    return { nArchivos: dt.files.length, antes, inmediatas, estadoInmediato,
      despues: filas().slice(antes),
      estado: document.getElementById("previa-render-estado").textContent };
  })();
  r.sinUndefined = !/undefined/.test(document.body.innerText);

  // el rastreo local, que es lo único que la página guarda
  r.localStorage = sa(() => { localStorage.setItem("apkc-studio-prueba", "1");
    const v = localStorage.getItem("apkc-studio-prueba"); localStorage.removeItem("apkc-studio-prueba");
    return v === "1" ? "funciona" : "leyo null"; });

  // el diagnóstico explica una salida real de apkc sin sacarla del navegador
  document.getElementById("salida-apkc").value =
    "[build] aapt2 compile never started: pipe: not implemented on js\\n" +
    "[build] mensaje nuevo sin explicar xyz";
  document.getElementById("analizar-salida").click();
  await new Promise((ok) => setTimeout(ok, 300));
  const resultado = document.getElementById("resultado-analisis");
  r.diagnosticoVisible = !resultado.hidden;
  r.diagnostico = resultado.textContent;
  r.informe = !document.getElementById("descargar-informe").hidden;
  const enlaceInforme = document.getElementById("descargar-informe");
  enlaceInforme.click();
  r.informeTexto = enlaceInforme.href.startsWith("blob:")
    ? (await (await fetch(enlaceInforme.href)).text()).slice(0, 4000) : "";

  // temas: el selector cambia data-tema y la paleta del terminal
  const temaUI = document.getElementById("tema-ui");
  const temaTerm = document.getElementById("tema-consola");
  temaUI.value = "catppuccin";
  temaUI.dispatchEvent(new Event("change", { bubbles: true }));
  temaTerm.value = "rose-pine";
  temaTerm.dispatchEvent(new Event("change", { bubbles: true }));
  CONSOLA.escribir("\u001b[31mrojo\\u001b[0m");
  const colorTerm = document.querySelector(".consola .consola-fg-1");
  const compacto = document.getElementById("botones-iconos");
  compacto.checked = true;
  compacto.dispatchEvent(new Event("change", { bubbles: true }));
  const textoGuardar = document.querySelector("#guardar-fichero .texto-boton");
  r.temas = {
    ui: document.documentElement.dataset.tema,
    term: document.documentElement.dataset.temaConsola,
    opcionesUI: temaUI.options.length,
    opcionesTerm: temaTerm.options.length,
    colorTerm: colorTerm ? getComputedStyle(colorTerm).color : "sin color",
    botones: document.documentElement.dataset.botones,
    oculto: textoGuardar ? getComputedStyle(textoGuardar).display : "sin texto",
  };
  compacto.checked = false;
  compacto.dispatchEvent(new Event("change", { bubbles: true }));
  const fuente = document.getElementById("fuente-editor");
  fuente.value = "16";
  fuente.dispatchEvent(new Event("change", { bubbles: true }));
  r.fuente = getComputedStyle(document.getElementById("codigo")).fontSize;
  r.avisoAlmacenamiento = (document.getElementById("aviso-almacenamiento") || {}).textContent || "";

  // El emulador pinta el tema de la APP, no el del editor: se mide un lienzo aparte con el
  // modelo de la plantilla Contador. Es la comprobación de píxel que node no puede hacer.
  const arte = await import("./vista-previa.js");
  const modeloArte = { layout: "res/layout/main.xml",
    pantalla: { x: 0, y: 0, ancho: 360, alto: 640 }, aproximado: true, nodos: 3,
    raiz: { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
      { tipo: "TextView", id: "id/total", texto: "Pulsos: 0", estilo: "@0x01030042",
        rect: { x: 100, y: 290, ancho: 160, alto: 48 } },
      { tipo: "Button", id: "id/pulsar", texto: "Pulsar",
        rect: { x: 136, y: 358, ancho: 88, alto: 48 } }] } };
  // Un solo muestreo para los dos tamaños: el factor sale del lienzo ya pintado, así que sirve
  // igual con escala 1 que con la media pantalla, sin depender del devicePixelRatio del host.
  const muestreo = (lienzo, anchoModelo) => {
    const ctx = lienzo.getContext("2d");
    const factor = lienzo.width / anchoModelo;
    return (x, y) => {
      const d = ctx.getImageData(Math.round(x * factor), Math.round(y * factor), 1, 1).data;
      return [d[0], d[1], d[2]];
    };
  };
  const lienzoArte = document.createElement("canvas");
  arte.pintarModelo(lienzoArte, modeloArte, { ancho: 360, alto: 640 });
  const pixelArte = muestreo(lienzoArte, 360);
  r.temaAparato = { fondo: pixelArte(10, 10), boton: pixelArte(145, 366) };
  r.lienzoInicial = { ancho: lienzoArte.width, alto: lienzoArte.height,
    fondo: pixelArte(10, 10) };

  // A media pantalla el botón mide 44×20 px: el JSON crudo trae 64×48dp, ART impone 88×40dp
  // centrados y el selector de 180×320 los escala ×0,5. Antes se pintaba el modelo crudo y el
  // mínimo se reaplicaba sobre píxeles ya reducidos, dejándolo en 88×48 px y el texto de 22sp en
  // una caja de 12px. Se pasa por modeloParaEmulador, el mismo camino que usa el panel. Se
  // muestrean el relleno de la esquina, el centro de la franja inferior y el blanco bajo el borde;
  // todos caen en relleno, nunca en el glifo, para no depender de la fuente instalada.
  const panelArte = await import("./previa-panel.js");
  const medirMedia = { ancho: 180, alto: 320 };
  const modeloMedia = panelArte.modeloParaEmulador(modeloArte, medirMedia.ancho, medirMedia.alto);
  const lienzoMedia = document.createElement("canvas");
  arte.pintarModelo(lienzoMedia, modeloMedia, medirMedia);
  const pixelMedia = muestreo(lienzoMedia, medirMedia.ancho);
  const cajaEsperada = modeloMedia.raiz.hijos[1].rect; // ya en píxeles del lienzo (escala 1)
  const botonMedio = arte.rectsEscalados(modeloMedia, medirMedia.ancho, medirMedia.alto)
    .find((nodo) => nodo.id === "id/pulsar");
  r.temaAparatoMedia = botonMedio ? {
    caja: [botonMedio.ancho, botonMedio.alto],
    esquina: pixelMedia(cajaEsperada.x + 3, cajaEsperada.y + 3),
    // El centro de la franja inferior cae sobre el glifo con algunas fuentes del runner (gris
    // 93,95,101 en vez de 214,215,215). Se muestrea el relleno de la esquina inferior derecha,
    // lejos del texto centrado, que es lo que la aserción quiere comprobar.
    rebajo: pixelMedia(cajaEsperada.x + cajaEsperada.ancho - 3,
      cajaEsperada.y + cajaEsperada.alto - 3),
    fuera: pixelMedia(cajaEsperada.x + 3, cajaEsperada.y + cajaEsperada.alto + 3),
  } : { falta: true };

  // Un solo clic en «Compilar» abre el panel en su pestaña y deja el boton de debug listo, aunque
  // el panel estuviera en otra pestaña: no es un interruptor, no se mide el clic de cierre.
  const alternar = document.getElementById("alternar-panel");
  const panelInferior = document.getElementById("panel-inferior");
  const botonDebug = document.getElementById("compilar-debug");
  const medirClicUnico = () => ({
    oculto: panelInferior ? panelInferior.hidden : null,
    expandido: alternar ? alternar.getAttribute("aria-expanded") : "",
    pestana: (document.querySelector(".panel-tab.activo") || {}).dataset?.panel || "",
    vista: document.getElementById("panel-compilar")
      ? !document.getElementById("panel-compilar").hidden : null,
    foco: !!botonDebug && document.activeElement === botonDebug,
    deshabilitado: botonDebug ? botonDebug.disabled : null,
  });
  if (alternar) alternar.click();
  const primero = medirClicUnico();
  const pestanaOtra = document.querySelector('.panel-tab[data-panel="salida"]');
  if (pestanaOtra) pestanaOtra.click();
  const pestanaAntes = (document.querySelector(".panel-tab.activo") || {}).dataset?.panel || "";
  if (alternar) alternar.click();
  r.clicUnico = { primero, desdeOtra: medirClicUnico(), pestanaAntes };
  // §311, escenario de salida duplicada: la marca viaja con la secuencia 1 del modelo, no con el
  // orden de pintado. Acoplar y soltar no ejecuta nada, así que la cuenta tiene que quedar 1 → 1
  // con las mismas líneas y la misma secuencia.
  const energia = document.getElementById("previa-energia");
  r.fidelidadEnergia = energia ? energia.getAttribute("aria-pressed") : null;
  if (energia && r.fidelidadEnergia === "false") energia.click();
  const modeloAnterior = arte.modeloActual();
  const modeloMarca = {
    pantalla: { x: 0, y: 0, ancho: 360, alto: 640 },
    paquete: "com.prueba.fidelidad", version: "1", actividad: "MainActivity",
    layout: "res/layout/main.xml", nodos: 1, aproximado: true,
    raiz: { tipo: "LinearLayout", hijos: [] },
    ejecucion: {
      actividad: "MainActivity", pasos: 1,
      capturas: [{ texto: "MARCA-FIDELIDAD-311" }],
      consola: [
        { origen: "salida", texto: "MARCA-FIDELIDAD-311", secuencia: 1 },
        { origen: "salida", texto: "segunda línea", secuencia: 2 },
      ],
    },
  };
  arte.pintarVistaPrevia(modeloMarca);
  const marcas = () => document.querySelectorAll(
    '#previa-consola .previa-consola-linea[data-fidelidad="MARCA-FIDELIDAD-311"] .previa-consola-texto').length;
  const lineas = () => document.querySelectorAll("#previa-consola .previa-consola-linea").length;
  const secuencias = () => [...document.querySelectorAll(
    '#previa-consola .previa-consola-linea[data-fidelidad="MARCA-FIDELIDAD-311"] .previa-consola-secuencia')]
    .map((n) => n.textContent).join(",");
  r.fidelidadDuplicado = { antes: marcas(), lineasAntes: lineas(), secuenciasAntes: secuencias() };
  document.getElementById("previa-inspector-acoplar-abajo").click();
  document.getElementById("previa-inspector-soltar").click();
  // El gesto de acoplar no repinta la consola por sí solo: el manejador de
  // previa-panel.js:2765-2767 llama a acoplar (:2695-2701), que pasa por
  // aplicarModoFlotantePorModo (:1254-1262) y aplicarModoFlotante (:1182-1252), que solo mueve
  // la capa. Se fuerza el repintado para que la cuenta 1 → 1 no sea vacua.
  PREVIA_PANEL.repintar();
  arte.pintarVistaPrevia(modeloMarca);
  r.fidelidadDuplicado.despues = marcas();
  r.fidelidadDuplicado.lineasDespues = lineas();
  r.fidelidadDuplicado.secuenciasDespues = secuencias();

  // §311, escenario de foco: un toque real sobre el rect de un EditText abre el campo; el texto
  // tecleado viaja al guion sin recortar sus espacios y el campo se cierra al perder el foco.
  const modeloCampo = {
    pantalla: { x: 0, y: 0, ancho: 360, alto: 640 },
    paquete: "com.prueba.fidelidad", version: "1", actividad: "MainActivity",
    layout: "res/layout/main.xml", nodos: 1, aproximado: true,
    raiz: { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
      { tipo: "EditText", id: "entrada", idRef: "0x7f010001", texto: "", pista: "",
        rect: { x: 20, y: 20, ancho: 200, alto: 40 }, hijos: [] },
    ] },
    ejecucion: { actividad: "MainActivity", pasos: 1, capturas: [], consola: [] },
  };
  arte.pintarVistaPrevia(modeloCampo);
  const lienzoCampo = document.getElementById("previa-lateral-canvas");
  const espacio = lienzoCampo && lienzoCampo.__espacio;
  const escalado = espacio ? panelArte.modeloParaEmulador(modeloCampo, espacio.ancho, espacio.alto) : null;
  const rectCampo = escalado
    ? arte.rectsEscalados(escalado, espacio.ancho, espacio.alto).find((n) => n.tipo === "EditText")
    : null;
  const editable = rectCampo
    ? panelArte.editableEnPunto(escalado, espacio.ancho, espacio.alto,
        rectCampo.x + rectCampo.ancho / 2, rectCampo.y + rectCampo.alto / 2)
    : null;
  const cajaCampo = lienzoCampo && typeof lienzoCampo.getBoundingClientRect === "function"
    ? lienzoCampo.getBoundingClientRect() : null;
  r.fidelidadTeclado = { editable: !!editable, idRef: editable ? editable.idRef : "" };
  if (rectCampo && cajaCampo && espacio && espacio.ancho > 0 && espacio.alto > 0) {
    const x = cajaCampo.left + (rectCampo.x + rectCampo.ancho / 2) * (cajaCampo.width / espacio.ancho);
    const y = cajaCampo.top + (rectCampo.y + rectCampo.alto / 2 + (lienzoCampo.__bajada || 0)) * (cajaCampo.height / espacio.alto);
    lienzoCampo.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true,
      button: 0, pointerId: 88, clientX: x, clientY: y }));
    const campo = document.activeElement;
    r.fidelidadTeclado.foco = !!campo && campo.className === "previa-campo-texto";
    if (r.fidelidadTeclado.foco) {
      // §337: la capa del campo no puede enseñarse fuera del canvas; se mide con el mismo
      // getBoundingClientRect que usará el oráculo cuando el bloque CDP pueda correr.
      const rc = campo.getBoundingClientRect(), rl = lienzoCampo.getBoundingClientRect();
      r.fidelidadTeclado.caja = {
        campo: { x: rc.left, y: rc.top, ancho: rc.width, alto: rc.height },
        lienzo: { x: rl.left, y: rl.top, ancho: rl.width, alto: rl.height },
      };
      campo.value = "  hola  ";
      campo.dispatchEvent(new Event("input", { bubbles: true }));
      r.fidelidadTeclado.valor = campo.value;
      // This model is intentionally drawn without launching a matching guest.
      // The actual whitespace round trip is required by prueba-pestana.js on a
      // compiled APK with two real EditText views; never invent a guest step here.
      r.fidelidadTeclado.guionAntes = PREVIA_PANEL.estado().guion.filter((p) => p.indexOf("escribir:") === 0);
      campo.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }));
      await new Promise((ok) => setTimeout(ok, 250));
      r.fidelidadTeclado.guion = PREVIA_PANEL.estado().guion.filter((p) => p.indexOf("escribir:") === 0);
      campo.blur();
      r.fidelidadTeclado.cerrado = document.activeElement !== campo && campo.hidden === true;
    }
  }
  if (modeloAnterior) arte.pintarVistaPrevia(modeloAnterior);
  if (HAY_WASM && AAB_IMPORT) {
    const importacion = await importarAABConDialogo(AAB_IMPORT, "fixture-aab-import.aab", 35);
    const modeloAAB = PREVIA_PANEL.modeloCrudo();
    r.aabImport = modeloAAB ? {
      paquete: modeloAAB.paquete,
      actividad: modeloAAB.actividad,
      layout: modeloAAB.layout,
      ruta: PREVIA_PANEL.apkDePrevia(),
      sdk: importacion.sdk,
      dialogoEjecutado: !!importacion.modelo,
    } : null;
    const campoCaracteristicas = document.getElementById("previa-caracteristicas");
    const caracteristica = "android.hardware.type.watch";
    if (campoCaracteristicas) {
      campoCaracteristicas.value = caracteristica;
      campoCaracteristicas.dispatchEvent(new Event("change", { bubbles: true }));
      await esperarTexto(() => PREVIA_PANEL.modeloCrudo()?.configuracion?.caracteristicas || [],
        (lista) => lista.includes(caracteristica));
    }
    const perfil = PREVIA_PANEL.modeloCrudo()?.configuracion;
    r.deviceFeatures = {
      control: !!campoCaracteristicas,
      valor: campoCaracteristicas && campoCaracteristicas.value,
      perfil: perfil && perfil.caracteristicas,
      sdk: PREVIA_PANEL.modeloCrudo()?.configuracion?.nivelApi,
    };
  }
  if (HAY_WASM && AAB_MULTI_IMPORT) {
    const importacion = await importarAABConDialogo(AAB_MULTI_IMPORT,
      "fixture-aab-multimodulo.aab", 35, ["java"]);
    const apk = await hospedador.bytes("/previa-soltada/aab-convertido.apk");
    const zipComoTexto = apk ? new TextDecoder().decode(apk) : "";
    const modeloAAB = PREVIA_PANEL.modeloCrudo();
    r.aabMultiImport = {
      paquete: modeloAAB && modeloAAB.paquete,
      sdk: importacion.sdk,
      incluir: importacion.incluir,
      dialogoEjecutado: !!importacion.modelo,
      recursoJavaIncluido: zipComoTexto.includes("res/layout/activity_feature_java.xml"),
    };
  }
  return r;
})()`;

let fallos = 0;
function comprueba(cond, msg) { if (!cond) { fallos++; console.log("  FALLO:", msg); } }
// Brave desplaza hasta 1 cada canal al leer getImageData: una sonda aislada que pinta el literal
// #ffffff devuelve [255,254,254] y #d6d7d7 [214,215,215], también con colorSpace:"srgb"
// (node /home/leonisauro/.cache/apkc-web/cdp-color-probe/probe.mjs). En la corrida completa el
// mismo literal salió [254,254,255] y [215,214,215]: el desplazamiento cambia de canal entre
// lienzos. El pintor usa los literales del tema y prueba.js ya verifica su fillStyle, así que la
// tolerancia es del muestreo, no una rebaja del pintor. Se compara canal a canal, ±1.
const pixelCercano = (pix, esperado) => Array.isArray(pix) && pix.length === 3 &&
  pix.every((v, i) => Number.isInteger(v) && Math.abs(v - esperado[i]) <= 1);

(async () => {
  const t = await target();
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("websocket fallo")); });
  let id = 0;
  const esperando = new Map();
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && esperando.has(m.id)) { const { res } = esperando.get(m.id); esperando.delete(m.id); res(m); }
  });
  const exec = (method, params) => new Promise((res) => {
    const n = ++id;
    esperando.set(n, { res });
    ws.send(JSON.stringify({ id: n, method, params: params || {} }));
  });

  await exec("Runtime.enable");
  await exec("Page.enable");
  // Diagnóstico del reintento de aislamiento: qué cabeceras trajo cada navegación del documento.
  await exec("Network.enable");
  const documentosReintento = [];
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method !== "Network.responseReceived" || m.params.type !== "Document") return;
    const h = m.params.response.headers;
    documentosReintento.push({ url: m.params.response.url, estado: m.params.response.status,
      coop: h["cross-origin-opener-policy"] || h["Cross-Origin-Opener-Policy"] || null,
      coep: h["cross-origin-embedder-policy"] || h["Cross-Origin-Embedder-Policy"] || null });
  });
  // La política apkc-sw se crea UNA vez por documento: contar las creaciones y mirar los errores
  // de consola falsifica el bug de allow-duplicates de Chromium 156.
  const erroresPolitica = [];
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method !== "Runtime.consoleAPICalled" || m.params.type !== "error") return;
    const texto = (m.params.args || []).map((a) => a.value || a.description || "").join(" ");
    if (/allow-duplicates|apkc-sw|Trusted Types/i.test(texto)) erroresPolitica.push(texto.slice(0, 220));
  });
  await exec("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
    window.__creacionesApkcSw = 0;
    const tt = window.trustedTypes;
    if (tt && typeof tt.createPolicy === "function") {
      const crear = tt.createPolicy.bind(tt);
      try {
        tt.createPolicy = function (nombre, opciones) {
          if (nombre === "apkc-sw") window.__creacionesApkcSw++;
          return crear(nombre, opciones);
        };
      } catch (e) { /* el motor no permite envolver la API */ }
    }
  })();` });
  for (let i = 0; i < 20; i++) {
    const probe = await exec("Runtime.evaluate", { expression: "typeof buildProject === 'function' && typeof RULES === 'object'" });
    if (probe.result && probe.result.value === true) break;
    await esperar(400);
  }

  const r = await exec("Runtime.evaluate", { expression: conductor, awaitPromise: true, returnByValue: true });
  const v = r.result && r.result.result && r.result.result.value;
  if (r.result && r.result.exceptionDetails)
    console.log("  FALLO: excepcion en la pagina:", JSON.stringify(r.result.exceptionDetails.exception || r.result.exceptionDetails).slice(0, 300));
  if (!v) { console.log("  FALLO: el conductor no devolvio nada", JSON.stringify(r).slice(0, 300)); fallos++; }
  else {
    if (v.swapAuto) {
      console.log("  HOTSWAP_COUNTER_TRACE:", JSON.stringify(v.swapAuto).slice(0, 7000));
    }
    console.log("  ui:", v.titulo, "| pestañas:", JSON.stringify(v.vistas), "| actividad:", JSON.stringify(v.actividad));
    console.log("  inicio:", v.tituloTrasNombre, "|", v.paqueteLateral, "| editor:", v.editorVisible,
      "| aviso:", String(v.avisoCrear).slice(0, 120));
    comprueba(/apkc studio/.test(v.titulo), "el título no nombra el studio: " + v.titulo);
    comprueba(v.lang === "es" && /Saltar/.test(v.salto) && v.principal === -1,
      "falta el enlace de salto o el destino con foco programable: " +
        JSON.stringify({ lang: v.lang, salto: v.salto, principal: v.principal }));
    // Aplicaciones es la quinta sección desde que el Gestor entró en la barra; abajo se comprueba
    // además que cada pestaña conmuta `body.dataset.vista` y deja una sola sección activa.
    comprueba(v.vistas.join(",") === "Inicio,Editor,Pantalla,Aplicaciones,Dependencias",
      "las pestañas no son las cinco medidas: " + v.vistas);
    comprueba(v.actividad.join(",") === "crear,pestana,vista,apps,deps",
      "la barra de actividad no tiene las cinco vistas: " + v.actividad);
    comprueba(v.tituloTrasNombre === "Prueba", "el nombre no llegó a la barra de título: " + v.tituloTrasNombre);
    comprueba(v.paqueteLateral === "com.prueba.app", "el package no llegó al explorador: " + v.paqueteLateral);
    comprueba(v.editorVisible, "la pestaña Editor no se abrió");
    const ch = v.hotswapConsola;
    comprueba(ch && ch.selector && ch.modoInicial === "solo-errores" && ch.manualPersiste &&
      ch.selectorCompartido && ch.progresoIndeterminado && ch.cancelarOculto && ch.estadoVivo && ch.toggle && ch.panelInicialOculto &&
      ch.consolaAbierta && ch.consolaCerrada && ch.consolaVistaAbierta && ch.preferenciasRestauradas,
      "la consola HotSwap arranca plegada, expone progreso/estado, persiste Manual y abre/cierra por acción: " +
      JSON.stringify(ch));
    comprueba(v.estadoBarra === "Editor", "la barra de estado no dijo Editor: " + v.estadoBarra);
    comprueba(v.vistaPreviaVisible && v.estadoPrevia === "Pantalla" && v.canvasPrevia,
      "la vista previa no abre su sección: " + JSON.stringify(v));
    comprueba(/[Cc]ompila/.test(String(v.avisoPrevia)),
      "sin apk, la vista previa no pide compilar: " + JSON.stringify(v.avisoPrevia));
    // la vista Pantalla tiene las mismas dos lecturas y la misma consola que la vista dividida,
    // con sus ocho tiradores para redimensionar
    comprueba(v.pantalla && v.pantalla.modos.join(",") === "Vista previa,Emulador" &&
      v.pantalla.tiradores === 8 && v.pantalla.log === true && v.pantalla.canvas === true,
      "la vista Pantalla no trae los dos modos, la consola y sus tiradores: " + JSON.stringify(v.pantalla));
    comprueba(v.vueltaInicio, "no se pudo volver a Inicio");
    // la vista dividida: el separador es un separador de verdad, se mueve con el teclado, se
    // recuerda, y el panel alterna entre XML y render sin perder el editor
    const pv = v.previa || {};
    comprueba(pv.rol === "separator" && pv.orientacion === "vertical" && pv.enfocable === 0 &&
      pv.minimo === "240" && pv.visible === true && pv.editorSigue === true,
      "el separador de la vista dividida no declara su contrato: " + JSON.stringify(pv).slice(0, 240));
    const ancho0 = Number(pv.anchoInicial);
    comprueba(Number.isFinite(ancho0) && pv.trasIzquierda === ancho0 + 16 &&
      pv.trasDerecha === ancho0 && pv.guardado === String(ancho0),
      "el separador no se mueve con las flechas ni guarda el ancho: " + JSON.stringify({ ancho0,
        izquierda: pv.trasIzquierda, derecha: pv.trasDerecha, guardado: pv.guardado }));
    comprueba(pv.enRender && pv.enRender.vivo === true && pv.enRender.render === false &&
      pv.enRender.seleccion.join(",") === "false,true" && pv.enRender.entradas === 0 &&
      pv.enRender.vacioVisible === true && /[Cc]ompila/.test(String(pv.enRender.vacio)) &&
      pv.enRender.cabecera === "sin ejecución",
      "el modo render no esconde el modo en vivo ni deja la consola con su motivo: " + JSON.stringify(pv.enRender).slice(0, 300));
    comprueba(pv.enVivo && pv.enVivo.vivo === false && pv.enVivo.render === true &&
      pv.enVivo.modoGuardado === "vivo" && pv.enVivo.canvas === true &&
      /[Aa]bre un res\/layout/.test(String(pv.enVivo.estado)),
      "volver a «Vista previa» no restaura su canvas ni guarda el modo: " + JSON.stringify(pv.enVivo).slice(0, 240));
    comprueba(pv.codigoEnPanel === false,
      "el panel de la previa enseña código (un <pre>) en vez del layout dibujado");
    comprueba(pv.oculto && pv.oculto.panel === true && pv.oculto.separador === true &&
      pv.oculto.expandido === "false" && pv.oculto.guardado === "0" && pv.visibleOtraVez === true,
      "el botón Previa no oculta ni vuelve a mostrar el panel: " + JSON.stringify(pv.oculto));
    comprueba(v.canvasDeLaPrevia === 4,
      "faltan canvas (Pantalla en vivo y emulador, y la vista dividida en vivo y emulador: deben ser cuatro): " +
      v.canvasDeLaPrevia);
    comprueba(v.temaAparato && pixelCercano(v.temaAparato.fondo, [255, 255, 255]) &&
      pixelCercano(v.temaAparato.boton, [214, 215, 215]),
      "el emulador no pinta el fondo blanco y el botón gris del APK real: " +
      JSON.stringify(v.temaAparato));
    const tm = v.temaAparatoMedia || {};
    // 44×20 px = 88×40 dp × 0,5: el alto de 40dp es el medido en Droidloom (y408…460 a density
    // 213). La aserción anterior esperaba 44×24 por el minHeight=48dp declarado en el tema, que
    // ART no respeta en el aparato medido.
    comprueba(tm.caja && tm.caja.join(",") === "44,20" &&
      pixelCercano(tm.esquina, [214, 215, 215]) &&
      pixelCercano(tm.rebajo, [214, 215, 215]) &&
      pixelCercano(tm.fuera, [255, 255, 255]),
      "a media pantalla el botón no mide 44x20, no pinta el gris en su relleno o el blanco bajo " +
      "su borde: " + JSON.stringify(tm));
    comprueba(v.punteroInspector === "none" && v.punteroDetalleModelo === "none",
      "el detalle del modelo no deja pasar el clic al canvas que hay debajo (debe ser transparente " +
      "al puntero, como la caja del inspector): " +
      JSON.stringify({ inspector: v.punteroInspector, detalle: v.punteroDetalleModelo }));
    comprueba(v.tiradoresPrevia === 8 && v.modosPrevia.join(",") === "Vista previa,Emulador" &&
      v.cursorOeste === "nwse-resize" && v.cursorSur === "row-resize",
      "la vista dividida no tiene sus ocho tiradores, sus nombres o sus cursores: " +
      JSON.stringify({ tiradores: v.tiradoresPrevia, modos: v.modosPrevia,
        cursorOeste: v.cursorOeste, cursorSur: v.cursorSur }));
    // el menú de opciones se monta en las dos superficies y, sin ejecución, pide compilar
    comprueba(v.menu && v.menu.panel && v.menu.vista && v.menu.lista &&
      v.menu.desplegable === "menu" && v.menu.controles === "previa-menu-lista" &&
      v.menu.expandido === "false" && v.menu.oculto === true &&
      /men[uú] de opciones/i.test(String(v.menu.etiqueta)) &&
      /onCreateOptionsMenu/.test(String(v.menu.titulo)) &&
      /[Cc]ompila/.test(String(v.menu.estado)),
      "el menú de opciones del emulador no está montado o no pide compilar sin ejecución: " +
      JSON.stringify(v.menu));
    comprueba(v.toastCapa && v.toastCapa.panel && v.toastCapa.vista &&
      v.toastCapa.oculto === true && v.toastCapa.texto === "" &&
      v.toastCapa.rol === "status" && v.toastCapa.vivo === "polite",
      "la capa del Toast no está montada y oculta en las dos superficies: " +
      JSON.stringify(v.toastCapa));
    // soltar un apk: las tres superficies lo aceptan, el de Pantalla llega a abrirApkSoltada y el
    // fichero roto se rechaza con nombre y motivo sin tocar OPFS
    const sl = v.soltar || {};
    for (const id of ["previa-vivo-canvas", "previa-lateral-canvas", "vista-previa"]) {
      const uno = sl[id];
      comprueba(uno && uno.sobre === true && uno.marca === true && uno.marcaTrasSalir === false,
        "soltar un fichero no se engancha en " + id + " (dragover sin preventDefault o sin marca): " +
        JSON.stringify(uno));
      comprueba(/Suelta un \.apk o \.aab/.test(String(sl[id + "-pista"])),
        "el canvas " + id + " no avisa de que se puede soltar APK y AAB: " + String(sl[id + "-pista"]));
    }
    // un fichero que no es apk no puede cambiar nada: se mide el efecto, no el flag
    comprueba(sl.imagenSoltada === true,
      "el drop de un fichero que no se usa no cancela el navegador: soltarlo abriría el documento y " +
      "sacaría al usuario del editor sin guardar");
    comprueba(sl.imagen && sl.imagen.estadoIgual === true && sl.imagen.registroIgual === true &&
      sl.imagen.progresoOculto === true,
      "soltar una imagen en Pantalla cambió la página o abrió el progreso: " +
      JSON.stringify(sl.imagen));
    // la carga del fichero roto se ve antes del rechazo, con su nombre
    comprueba(sl.rotoCarga && sl.rotoCarga.visible === true &&
      /^Abriendo roto\.apk/.test(String(sl.rotoCarga.texto)),
      "soltar un apk no muestra la barra con el nombre del fichero: " + JSON.stringify(sl.rotoCarga));
    comprueba(sl.rotoCarga120 && sl.rotoCarga120.visible === true &&
      /Abriendo roto\.apk/.test(String(sl.rotoCarga120.texto)),
      "la barra de carga desaparece antes de verse (mínimo de 250 ms): " +
      JSON.stringify(sl.rotoCarga120));
    comprueba(sl.roto && /no se carg[oó] roto\.apk/.test(String(sl.roto.progreso && sl.roto.progreso.texto)) &&
      /no es un zip/.test(String(sl.roto.progreso && sl.roto.progreso.texto)) &&
      /no se carg[oó] roto\.apk/.test(String(sl.roto.estado)) &&
      /soltar:/.test(String(sl.roto.registro)) && /roto\.apk/.test(String(sl.roto.registro)),
      "el rechazo no queda en el marco, en la línea de estado y en el registro: " +
      JSON.stringify(sl.roto));
    // El ZIP header-only no es una APK válida: barra de validación y rechazo visible al cerrar.
    const carga = sl.apkCarga || {};
    const superficies = ["vista", "vivo", "lateral"];
    comprueba(superficies.every((k) => carga[k] && carga[k].visible === true &&
      /^Abriendo vista-previa\.apk/.test(String(carga[k].texto))),
      "la barra de validación no aparece en las tres superficies: " + JSON.stringify(carga));
    comprueba(carga.vivo && carga.lateral && carga.vivo.texto === carga.vista.texto &&
      carga.lateral.texto === carga.vista.texto,
      "las tres superficies no enseñan el mismo texto de carga: " + JSON.stringify(carga));
    comprueba(sl.apkCarga120 && sl.apkCarga120.visible === true &&
      /Abriendo vista-previa\.apk/.test(String(sl.apkCarga120.texto)),
      "la barra de validación se apaga antes de verse: " + JSON.stringify(sl.apkCarga120));
    const fin = sl.apkFin || {};
    const resultado = String(fin.progreso && fin.progreso.texto);
    comprueba(/no se registró vista-previa\.apk: APK\/metadata no válida/.test(resultado) &&
      String(fin.estado) === resultado &&
      /soltar:/.test(String(fin.registro)) && /vista-previa\.apk/.test(String(fin.registro)),
      "el ZIP incompleto no se rechaza en el marco, en la línea de estado y en el registro: " +
      JSON.stringify(fin));
    console.log("  soltar:", JSON.stringify({ carga: sl.apkCarga, fin: sl.apkFin, roto: sl.roto,
      imagen: sl.imagen }).slice(0, 700));
    // Sin APKC_WASM esta prueba es solo de DOM: basta con que el SW haya aislado la página y el
    // create no culpe a OPFS. Con el binario presente (es lo que hace e2e.sh) tiene que crear.
    const creo = /proyecto creado/.test(String(v.avisoCrear));
    comprueba(v.aislada === true && v.recarga === "1" &&
      (WASM ? creo : !/OPFS/.test(String(v.avisoCrear))),
      "sin cabeceras, el SW no recuperó el aislamiento ni pudo crear: " +
        JSON.stringify({ aislada: v.aislada, recarga: v.recarga, aviso: v.avisoCrear }));
    // la plantilla Menú y su Toast sobre el teléfono, con el binario presente
    if (WASM) {
      comprueba(v.codigoMenu === "0",
        "la plantilla Menú no compiló: " + JSON.stringify({ codigo: v.codigoMenu,
          salida: String(v.salidaMenu).slice(-300) }));
      comprueba(v.menuItems && v.menuItems.join(",") === "Opciones",
        "la plantilla Menú no publicó «Opciones»: " + JSON.stringify(v.menuItems));
      comprueba(v.toast && v.toast.texto === "Menu pulsado" && v.toast.oculto === false &&
        v.toast.rol === "status" && v.toast.vivo === "polite" &&
        v.toast.posicion === "absolute" && v.toast.puntero === "none",
        "el Toast no se ve sobre el emulador de Pantalla o no es una capa: " + JSON.stringify(v.toast));
      comprueba(/Menu pulsado/.test(String(v.toast && v.toast.consola)),
        "la consola perdió el historial del Toast: " + JSON.stringify(v.toast));
      comprueba(v.toastPanel && v.toastPanel.texto === "Menu pulsado" &&
        v.toastPanel.oculto === false,
        "el Toast no se ve sobre el emulador del panel: " + JSON.stringify(v.toastPanel));
      comprueba(JSON.stringify(v.canvasToastAntes) === JSON.stringify(v.canvasToastDespues),
        "el Toast cambió el tamaño del canvas de Pantalla: " +
        JSON.stringify({ antes: v.canvasToastAntes, despues: v.canvasToastDespues }));
      comprueba(JSON.stringify(v.canvasPanelAntes) === JSON.stringify(v.canvasPanelDespues),
        "el Toast cambió el tamaño del canvas del panel: " +
        JSON.stringify({ antes: v.canvasPanelAntes, despues: v.canvasPanelDespues }));
      comprueba(v.toastTarde && v.toastTarde.pantalla === true && v.toastTarde.panel === true,
        "el Toast no desaparece solo pasados unos segundos: " + JSON.stringify(v.toastTarde));
      comprueba(v.toastTardeRepintado && v.toastTardeRepintado.pantalla === true &&
        v.toastTardeRepintado.panel === true,
        "un repintado del mismo modelo resucitó el Toast caducado: " +
        JSON.stringify(v.toastTardeRepintado));
      console.log("  toast:", JSON.stringify({ pantalla: v.toast, panel: v.toastPanel }).slice(0, 500));
      // el hot swap: control en las dos superficies, dex desde el apk compilado y rechazo del roto
      const sc = v.swapControl || {};
      comprueba(sc.firma && sc.boton && sc.fichero && sc.vistaFirma && sc.vistaBoton &&
        /dex/i.test(String(sc.etiqueta)),
        "el control de hot swap no está montado en las dos superficies: " + JSON.stringify(sc));
      const sw = v.swap || {};
      comprueba(!sw.faltaDex && !sw.faltaControl,
        "no se pudo preparar el hot swap: " + JSON.stringify({ dex: sw.faltaDex,
          control: sw.faltaControl }));
      if (!sw.faltaDex && !sw.faltaControl) {
        comprueba(sw.soltado === true,
          "el drop del .dex no cancela el navegador: soltarlo abriría el documento");
        comprueba(Array.isArray(sw.filas) && sw.filas.some((f) =>
          f.indexOf(sw.firma) >= 0 && /existía: sí/.test(String(f))),
          "el registro no pintó el intercambio con clase, método, proto y existía: " +
          JSON.stringify((sw.filas || []).slice(-4)).slice(0, 500));
        comprueba(Array.isArray(sw.guion) && sw.guion.some((p) =>
          String(p).indexOf("intercambiar:") === 0 && String(p).indexOf(sw.firma) > 0),
          "el evento `intercambiar` con la firma no entró en el guion del intérprete: " +
          JSON.stringify(sw.guion));
        comprueba(Array.isArray(sw.rutas) && sw.rutas.length === 1 &&
          /^\/previa-soltada\/intercambio-\d+\.dex$/.test(String(sw.rutas[0])),
          "el dex no quedó en la zona aislada de OPFS (/previa-soltada/): " +
          JSON.stringify(sw.rutas));
        comprueba(/res\/layout\/main\.xml/.test(String(sw.estado)) &&
          !/sin ejecución/i.test(String(sw.estado)),
          "el hot swap perdió el modelo: la línea del emulador quedó en " +
          String(sw.estado).slice(0, 160));
        // la firma con un tipo de referencia dentro del proto llega entera al intérprete: la
        // clase se corta por su primer «;» (IndexByte en preview.go) y los «;» del proto quedan
        // dentro. Con el LastIndex(";") viejo el swap se habría rechazado al parsear la firma.
        const pr = sw.proto || {};
        const firmaProto = String(pr.firma || "");
        const filasProto = Array.isArray(pr.filas) ? pr.filas : [];
        const guionProto = Array.isArray(pr.guion) ? pr.guion : [];
        const rutasProto = Array.isArray(pr.rutas) ? pr.rutas : [];
        comprueba(firmaProto.indexOf("/onCreateOptionsMenu(Landroid/view/Menu;)Z") > 0,
          "la firma con referencia en el proto no llegó entera al intercambio: " + firmaProto);
        // la línea «aplicado desde proto.dex» solo se registra cuando el preview aceptó la firma
        // y publicó el cambio; el repintado del modelo no la fabrica
        comprueba(filasProto.some((f) =>
          String(f).indexOf("aplicado desde proto.dex") >= 0 &&
          String(f).indexOf(firmaProto) >= 0 && /existía: sí/.test(String(f))),
          "el swap con referencia en el proto no se aplicó (la firma se partió): " +
          JSON.stringify(filasProto.slice(-3)).slice(0, 500));
        comprueba(guionProto.some((p) =>
          String(p).indexOf("intercambiar:") === 0 && String(p).indexOf(firmaProto) > 0),
          "el guion no conservó la firma con referencia en el proto: " +
          JSON.stringify(guionProto.slice(-3)));
        comprueba(rutasProto.length > (Array.isArray(sw.rutas) ? sw.rutas.length : 0) &&
          /^\/previa-soltada\/intercambio-\d+\.dex$/.test(String(rutasProto[rutasProto.length - 1])),
          "el dex del swap con proto no quedó en la zona aislada: " + JSON.stringify(rutasProto));
        const roto = sw.roto || {};
        comprueba(roto.pasos === roto.antes &&
          Array.isArray(roto.filas) &&
          roto.filas.some((f) => /no se intercambió roto\.dex/.test(String(f)) &&
            /no es un dex/.test(String(f))) &&
          /no se intercambió roto\.dex/.test(String(roto.estado)),
          "el dex roto no se rechazó con su nombre y su motivo, o dejó un paso en el guion: " +
          JSON.stringify(roto).slice(0, 500));
        // dos drop seguidos: el segundo se rechaza y el guion solo gana un paso
        const db = sw.doble || {};
        comprueba(Array.isArray(db.segundo) && db.segundo.some((f) =>
          /no se intercambió doble-dos\.dex/.test(String(f)) &&
          /el emulador está ejecutando otra orden/.test(String(f))) &&
          db.swapsDespues === db.swapsAntes + 1,
          "dos .dex soltados seguidos no se serializan: el segundo no se rechazó o el guion acabó " +
          "con dos pasos: " + JSON.stringify({ segundo: (db.segundo || []).slice(-2),
            antes: db.swapsAntes, despues: db.swapsDespues }));
        // un fallo del transporte deja el rechazo en el registro, con nombre y motivo
        const ca = sw.caida || {};
        comprueba(ca.pasos === ca.antes &&
          Array.isArray(ca.filas) && ca.filas.some((f) =>
            /no se intercambió caido\.dex/.test(String(f)) && /transporte roto/.test(String(f))),
          "un fallo del transporte no dejó el rechazo en el registro con nombre y motivo: " +
          JSON.stringify(ca).slice(0, 400));
        // el modo nuevo: casilla visible junto a Compilar, firma derivada del .java activo, dex
        // del build en el guion vivo y resultado publicado por el intérprete. El rechazo del dex
        // roto sigue comprobándose arriba, por el camino avanzado.
        const sa = v.swapAuto || {};
        comprueba(sc.autoCasilla && sc.autoFirma && sc.autoJunto,
          "el modo «compilar e intercambiar» no está junto a los botones de Compilar y a " +
          "#inc-compilar: " + JSON.stringify(sc));
        // El anclaje NO es el ordinal $N del fuente: javac renumera las anónimas cuando se borra
        // una intermedia. Se toma la clase real del oyente que la ejecución registró para
        // id/pulsar (`ejecucion.oyentes` → `oyenteRegistrado.oyente.clase`).
        const moduloPreviaSwap = await import("./previa-panel.js");
        const modeloFirmaSwap = (await import("./vista-previa.js")).modeloActual();
        const claseOyenteSwap = moduloPreviaSwap.claseOyenteDe(modeloFirmaSwap,
          sa.idRef || "id/pulsar");
        let firmaDerivadaSwap = "";
        if (claseOyenteSwap) {
          const conLOyente = claseOyenteSwap.startsWith("L") ? claseOyenteSwap : "L" + claseOyenteSwap;
          firmaDerivadaSwap = conLOyente.replace(/;$/, "") + ";/onClick(Landroid/view/View;)V";
          comprueba(sa.derivada === firmaDerivadaSwap,
            "la firma derivada no usa la clase real del oyente anclado por idRef: " +
            String(sa.derivada) + " ≠ " + firmaDerivadaSwap);
        } else {
          // LÍMITE DECLARADO: el binario aún no publica la clase en `ejecucion.oyentes`, así que la
          // interfaz cae a la derivación desde fuente ($1). Esta rama NO falsa el anclaje; la suite
          // Go del frente A lo hace con TestDeltaBorraElOyenteIntermedioSinRenumerar.
          const paqueteSwapNode = String(sw.firma || "").replace(/^L/, "")
            .replace(/\/MainActivity;$/, "");
          firmaDerivadaSwap = "L" + paqueteSwapNode.replace(/\./g, "/") +
            "/MainActivity$1;/onClick(Landroid/view/View;)V";
          comprueba(sa.derivada === firmaDerivadaSwap,
            "la firma automática eligió la clase exterior en vez del OnClickListener anónimo " +
            "(límite: sin clase en la ejecución): " + String(sa.derivada) + " ≠ " + firmaDerivadaSwap);
        }
        const timelineEsperado = ["Pulsos: 0", "Pulsos: 1", "Pulsos: 2", "Pulsos: 3",
          "Pulsos: 4", "Pulsos: 4", "Pulsos: 9"];
        comprueba(JSON.stringify(sa.timeline) === JSON.stringify(timelineEsperado),
          "el contador del hot swap no va 0,1,2,3,4,4,9: " + JSON.stringify(sa.timeline));
        const geo = sa.geometria || {};
        const fasesGeo = [...(geo.fria || []), ...(geo.caliente || [])].map((m) => m.estado).join(" · ");
        comprueba(geo.friaEstable && geo.calienteEstable && geo.consolaSiempreVisible && geo.registroCompleto &&
          /Compilando/.test(fasesGeo) && /Verificando/.test(fasesGeo) && /APK verificado/.test(fasesGeo) &&
          /Aplicando/.test(fasesGeo),
          "HotSwap frío/caliente mantiene la geometría durante sus fases y conserva el log: " +
          JSON.stringify({ fria: geo.friaEstable, caliente: geo.calienteEstable,
            consola: geo.consolaSiempreVisible, registro: geo.registroCompleto,
             claveAntesPrimerBuild: geo.claveAntesPrimerBuild, sesionAntesPrimerBuild: geo.sesionAntesPrimerBuild,
             llamadasPrimerBuild: geo.llamadasPrimerBuild,
             inicial: geo.fria?.[0],
             primeraDiferencia: geo.fria?.find((m) => !m.consolaOculta ||
               Math.abs(m.x - geo.fria[0].x) > 1 || Math.abs(m.y - geo.fria[0].y) > 1 ||
               Math.abs(m.ancho - geo.fria[0].ancho) > 1 || Math.abs(m.alto - geo.fria[0].alto) > 1),
            estados: fasesGeo.slice(-500) }));
        const cv = sa.cancelacionVerificacion || {};
        comprueba(cv.cancelada && cv.fase === "verificacion" && cv.verificacion === "cancelada" &&
          cv.ultimaIgual && cv.previewsDespuesCancelacion === 0 && cv.sesionIgual && cv.guionIgual &&
          cv.consolaDiceCancelado && cv.consolaSigueOculta,
          "cancelar verificación no sustituye la última APK ni aplica el HotSwap: " + JSON.stringify(cv));
        // Una sola instancia wasm viva antes y después del swap: el dex nuevo entra en la máquina
        // existente, no en otra. Para falsarlo, el disparador concreto es
        // `PREVIA_PANEL.forzarNuevaInstancia()` antes de la orden: cierra la sesión y la siguiente
        // orden eleva `instanciasSesion` a 2, que es el caso que esta aserción debe rechazar.
        comprueba(sa.instancias && sa.instancias.antes === 1 && sa.instancias.despues === 1,
          "el hot swap creó otra instancia wasm en vez de reutilizar la viva: " +
          JSON.stringify(sa.instancias));
        comprueba(sa.sesion && sa.sesion.antes === sa.sesion.despues,
          "el intercambio cambió el id de sesión y por eso se repitió el guion: " +
          JSON.stringify(sa.sesion));
        comprueba(Array.isArray(sa.llamadasAutomaticas) && sa.llamadasAutomaticas.length === 1 &&
          sa.llamadasAutomaticas[0].firma === sa.derivada &&
          sa.llamadasAutomaticas[0].dexBytes > 0 && sa.llamadasAutomaticas[0].apkBytes > 0,
          "Compilar no despachó una sola sustitución verificada al API de sesión: " +
          JSON.stringify(sa.llamadasAutomaticas).slice(0, 500));
        comprueba(sa.casilla === true && sa.guion.length > sa.antes &&
          Array.isArray(sa.guion) && sa.guion.some((p) =>
            String(p).indexOf("intercambiar:") === 0 && String(p).indexOf(sa.derivada) > 0),
          "compilar con la casilla marcada no añadió el intercambio al guion vivo: " +
          JSON.stringify({ antes: sa.antes, guion: (sa.guion || []).slice(-4) }));
        comprueba(Array.isArray(sa.rutas) && sa.rutas.length > 0 &&
          /^\/previa-soltada\/intercambio-\d+\.dex$/.test(String(sa.rutas[sa.rutas.length - 1])),
          "el dex del build no quedó en la zona aislada de OPFS: " + JSON.stringify(sa.rutas));
        comprueba(Array.isArray(sa.filas) && sa.filas.some((f) =>
          /intercambio automático aplicado/.test(String(f)) &&
          String(f).indexOf(sa.derivada) >= 0 && /existía: sí/.test(String(f))),
          "el intercambio automático no se registró con la firma derivada: " +
          JSON.stringify(sa.filas).slice(0, 400));
        comprueba(Array.isArray(sa.cambios) && sa.cambios.length > 0 &&
          !!sa.cambios[sa.cambios.length - 1].clase,
          "el intercambio automático no se publicó en ejecucion.intercambios: " +
          JSON.stringify(sa.cambios).slice(0, 300));
        comprueba(/res\/layout\/main\.xml/.test(String(sa.estado)) &&
          !/sin ejecución/i.test(String(sa.estado)),
          "el modo automático reinició o perdió la sesión del emulador: " + String(sa.estado));
        console.log("  swap:", JSON.stringify({ firma: sw.firma, rutas: sw.rutas,
          ultimas: (sw.filas || []).slice(-2), roto: (roto.filas || []).slice(-1),
          doble: (db.segundo || []).slice(-1), pasosDoble: [db.swapsAntes, db.swapsDespues],
          caida: { estado: ca.estado, filas: (ca.filas || []).slice(-1) } }).slice(0, 1100));
      }
    } else {
      console.log("  toast: sin APKC_WASM, se omite la compilación de la plantilla Menú");
    }
    // Cinco vistas: las secciones de #vistas siguen enteras y cada pestaña escribe su id en
    // document.body.dataset.vista. La flotante no es una vista (no tiene data-vista) y nace apagada
    // en escritorio, sin preferencia guardada.
    const cv = v.cambioVista || [];
    comprueba(Array.isArray(v.idsSecciones) &&
      v.idsSecciones.join(",") === "crear,pestana,vista,apps,deps",
      "las cinco secciones de #vistas no están enteras: " + JSON.stringify(v.idsSecciones));
    comprueba(cv.length === 5 && cv.every((p) => p.cuerpo === p.destino && p.activas.join() === p.destino),
      "cada pestaña no pone su id en body.dataset.vista y deja una sola sección activa: " +
      JSON.stringify(cv));
    const fl = v.flotanteEscritorio || {};
    comprueba(fl.movil === false && fl.oculto === true && fl.pulsado === "false" &&
      fl.preferencia === null,
      "la flotante no nace apagada en escritorio sin preferencia: " + JSON.stringify(fl));
    // El registro y la consola nacen cerrados con su botón de apertura abajo; al abrirlos manda
    // Pulsar y alternar no relanza comandos ni pierde el contenido de los otros paneles.
    const ce = v.capasEmulador || {};
    comprueba(ce.nacimiento && ce.nacimiento.inspectorOculto === true &&
      ce.nacimiento.abrirVisible === true,
      "el registro y la consola no nacen cerrados con su botón de apertura: " +
      JSON.stringify(ce.nacimiento));
    comprueba(ce.abierta && ce.abierta.pulsos === true && ce.abierta.registro === false &&
      ce.abierta.consola === false && ce.abierta.terminal === false &&
      ce.abierta.activas.join() === "previa-seccion-pulsos",
      "al abrir la capa, el registro y la consola siguen cerrados y manda Pulsar: " +
      JSON.stringify(ce.abierta));
    comprueba(ce.registro && ce.registro.registro === true && ce.registro.pulsos === false &&
      ce.consola && ce.consola.consola === true && ce.consola.registro === false &&
      ce.terminal && ce.terminal.terminal === true && ce.terminal.consola === false &&
      ce.vuelta && ce.vuelta.pulsos === true && ce.vuelta.activas.join() === "previa-seccion-pulsos" &&
      Array.isArray(ce.llamadas) && ce.llamadas.length === 0,
      "alternar secciones cambió algo más que hidden o relanzó un comando: " +
      JSON.stringify(ce).slice(0, 500));
    // la lámina de lectura dejó de nacer abierta: de ella solo se exige el canvas del teléfono,
    // que es lo que se mide debajo; el estado cerrado se comprueba arriba.
    const il = v.inspectorLamina || {};
    comprueba(il.canvas === true,
      "no hay canvas del teléfono bajo la lámina de lectura: " + JSON.stringify(il));
    comprueba(il.secciones === "none" && il.pestana === "none" && il.panel === "none",
      "las pestañas o los paneles del inspector capturan el puntero y tapan el canvas: " +
      JSON.stringify(il));
    comprueba(il.dentroDelInspector === false,
      "el clic en la franja de pestañas cae dentro del inspector y no en el canvas: " +
      JSON.stringify({ encima: il.encima }));
    comprueba(il.acoplado && il.acoplado.secciones === "auto" && il.acoplado.pestana === "auto" &&
      il.acoplado.panel === "auto",
      "acoplado al borde (data-modo=acoplado), el inspector no recupera el puntero para sus " +
      "pestañas y su texto: " + JSON.stringify(il.acoplado));
    comprueba(Array.isArray(il.puntos) && il.puntos.length === 9 &&
      il.puntos.every((id) => id === "previa-lateral-canvas"),
      "la capa abierta tapa parte del canvas del panel: " + JSON.stringify(il.puntos));
    const tr = v.toastRepetido || {};
    comprueba(tr.alPrincipio && tr.alPrincipio.texto === "Repetido" && tr.alPrincipio.oculto === false,
      "el Toast sintético no se pintó sobre el panel: " + JSON.stringify(tr.alPrincipio));
    comprueba(tr.trasRepintado === true,
      "un repintado del mismo modelo ocultó el Toast antes de tiempo");
    comprueba(tr.aLosTres && tr.aLosTres.oculto === false && tr.aLosTres.texto === "Repetido",
      "el Toast repetido a los 2,9 s se ocultó a los 3 s del primero: " + JSON.stringify(tr.aLosTres));
    comprueba(tr.alFinal === true,
      "el Toast repetido no se retira solo pasados sus tres segundos: " + JSON.stringify(tr.alFinal));
    const dv = v.dropVarios || {};
    comprueba(!dv.falta && Array.isArray(dv.inmediatas) &&
      dv.inmediatas.some((f) => /uno por vez/.test(String(f)) && /segundo\.dex/.test(String(f))),
      "un drop con dos ficheros ignora el segundo sin nombrarlo: " + JSON.stringify(dv).slice(0, 500));
    comprueba(/uno por vez/.test(String(dv.estadoInmediato)),
      "el aviso de «uno por vez» no llega a la línea del emulador: " +
      String(dv.estadoInmediato).slice(0, 200));
    console.log("  inspector:", JSON.stringify({ lamina: il,
      toast: v.toastRepetido, drop: { inmediatas: (dv.inmediatas || []).slice(-1) } }).slice(0, 700));
    comprueba(v.sinUndefined, "quedó un 'undefined' visible en la página");
    comprueba(v.localStorage === "funciona", "localStorage en http: " + v.localStorage);
    comprueba(v.diagnosticoVisible && /herramienta-no-arranca/.test(String(v.diagnostico)),
      "el diagnóstico no explicó el muro de aapt2: " + String(v.diagnostico).slice(0, 160));
    comprueba(/navegador no puede hablar con un proceso/.test(String(v.diagnostico)),
      "el diagnóstico no dice por qué el build clásico no corre en wasm: " + String(v.diagnostico).slice(0, 160));
    comprueba(v.informe, "el diagnóstico no ofreció el informe descargable");
    // El informe ya no publica la frase pegada: cuenta cada mensaje desconocido por su huella
    // (ocho cifras hexadecimales) bajo «mensajes sin explicar».
    comprueba(/mensajes sin explicar/.test(String(v.informeTexto)) &&
      /linea-[0-9a-f]{8}/.test(String(v.informeTexto)),
      "el informe agregado no contó la línea no reconocida como huella: " +
      String(v.informeTexto).slice(0, 200));
    comprueba(v.temas && v.temas.ui === "catppuccin" && v.temas.term === "rose-pine",
      "los temas no se aplican: " + JSON.stringify(v.temas));
    comprueba(v.temas && v.temas.opcionesUI >= 4 && v.temas.opcionesTerm >= 4,
      "faltan temas en los selectores: " + JSON.stringify(v.temas));
    comprueba(/235, 111, 146/.test(String(v.temas && v.temas.colorTerm)),
      "el tema de terminal no cambia la paleta ANSI: " + String(v.temas && v.temas.colorTerm));
    comprueba(v.temas && v.temas.botones === "iconos" && v.temas.oculto === "none",
      "el modo solo iconos no oculta el texto: " + JSON.stringify(v.temas));
    comprueba(v.fuente === "16px", "el tamaño del editor no llega al código: " + String(v.fuente));
    comprueba(/OPFS/.test(String(v.avisoAlmacenamiento)) &&
      /Exportar proyecto/.test(String(v.avisoAlmacenamiento)),
      "falta el aviso de que el proyecto vive en este navegador: " + String(v.avisoAlmacenamiento).slice(0, 160));
    const cu = v.clicUnico || {};
    const buenClic = (m) => m && m.oculto === false && m.expandido === "true" &&
      m.pestana === "compilar" && m.vista === true && m.foco === true &&
      m.deshabilitado === false;
    comprueba(cu.pestanaAntes === "salida" && buenClic(cu.primero) && buenClic(cu.desdeOtra),
      "un solo clic en Compilar no abre la pestaña ni deja el botón listo desde otra pestaña: " +
      JSON.stringify(cu));
    const api = v.api || {};
    comprueba(api.selector === "33" && api.destino === "33" &&
      Array.isArray(api.ocultos) && api.ocultos.join(",") === "33,13" &&
      api.preferencia === "33",
      "el selector de API no fija el manifiesto ni sincroniza los ocultos: " + JSON.stringify(api));
    console.log("  clic único:", JSON.stringify(cu).slice(0, 500), "| api:", JSON.stringify(api));
    const li = v.lienzoInicial || {};
    comprueba(li.ancho === 360 && li.alto === 640 && Array.isArray(li.fondo),
      "el lienzo inicial no pinta el tema de la app: " + JSON.stringify(li));
    const fd = v.fidelidadDuplicado || {};
    comprueba(fd.antes === 1 && fd.despues === 1 && fd.lineasDespues === fd.lineasAntes &&
      fd.secuenciasDespues === fd.secuenciasAntes,
      "salida duplicada al acoplar: MARCA-FIDELIDAD-311 " + fd.antes + " → " + fd.despues +
      " (líneas " + fd.lineasAntes + " → " + fd.lineasDespues + ", secuencias " +
      fd.secuenciasAntes + " → " + fd.secuenciasDespues + ")");
    const fk = v.fidelidadTeclado || {};
    comprueba(fk.editable === true && fk.idRef === "0x7f010001",
      "editableEnPunto no elige el EditText del modelo: " + JSON.stringify(fk));
    comprueba(fk.foco === true, "el toque sobre el EditText no enfoca el campo real");
    const cj = fk.caja;
    comprueba(cj && cj.campo.x >= cj.lienzo.x - 1 && cj.campo.y >= cj.lienzo.y - 1 &&
      cj.campo.x + cj.campo.ancho <= cj.lienzo.x + cj.lienzo.ancho + 1 &&
      cj.campo.y + cj.campo.alto <= cj.lienzo.y + cj.lienzo.alto + 1,
      "el campo del EditText se ve fuera del canvas: " + JSON.stringify(fk.caja));
    comprueba(fk.valor === "  hola  ", "el campo no conserva lo tecleado: " + JSON.stringify(fk.valor));
    // The synthetic model is only a visual/focus fixture. Even with WASM
    // present, it does not identify a live guest. Require no fabricated
    // guest write; prueba-pestana.js checks the exact string on a real APK.
    comprueba(Array.isArray(fk.guion) && Array.isArray(fk.guionAntes) &&
      JSON.stringify(fk.guion) === JSON.stringify(fk.guionAntes),
      "se inventó una escritura sobre un modelo sintético: " + JSON.stringify(fk.guion));
    if (AAB_IMPORT_FIXTURE) {
      comprueba(!!v.aabImport && v.aabImport.paquete === "com.hola.apkcstudio" &&
        v.aabImport.actividad === ".MainActivity" &&
        v.aabImport.layout === "res/layout/main.xml" &&
        v.aabImport.ruta === "/previa-soltada/apk-soltado.apk" &&
        v.aabImport.sdk === 35 && v.aabImport.dialogoEjecutado,
        "el selector de API AAB Go/WASM no abrió el módulo base en preview: " + JSON.stringify(v.aabImport));
      console.log("  AAB Go/WASM → preview:", JSON.stringify(v.aabImport));
      comprueba(!!v.deviceFeatures && v.deviceFeatures.control &&
        v.deviceFeatures.valor === "android.hardware.type.watch" &&
        Array.isArray(v.deviceFeatures.perfil) &&
        v.deviceFeatures.perfil.includes("android.hardware.type.watch"),
        "el perfil del emulador no aplicó la función de dispositivo a través de Go/WASM: " +
          JSON.stringify(v.deviceFeatures));
      console.log("  perfil del dispositivo → hasSystemFeature:", JSON.stringify(v.deviceFeatures));
    }
    if (AAB_MULTI_IMPORT_FIXTURE) {
      comprueba(!!v.aabMultiImport && v.aabMultiImport.paquete ===
        "com.google.android.samples.dynamicfeatures.ondemand" && v.aabMultiImport.sdk === 35 &&
        v.aabMultiImport.incluir.includes("java") && v.aabMultiImport.dialogoEjecutado &&
        v.aabMultiImport.recursoJavaIncluido,
        "el selector AAB no incluyó la feature on-demand java: " + JSON.stringify(v.aabMultiImport));
      console.log("  AAB multi-módulo → feature seleccionada:", JSON.stringify(v.aabMultiImport));
    }
    comprueba(fk.cerrado === true, "el campo no se cierra al perder el foco");
  }
  // §311: a ≤760 px los tiradores se ocultan y queda el aviso; a 1280 px vuelven.
  const sondaEstrecha = async (ancho) => {
    await exec("Emulation.setDeviceMetricsOverride",
      { width: ancho, height: 900, deviceScaleFactor: 1, mobile: false });
    const res = await exec("Runtime.evaluate", { expression:
      "JSON.stringify({ ancho: window.innerWidth, tirador: " +
      "getComputedStyle(document.getElementById('tirador-previa-noroeste')).display, aviso: " +
      "getComputedStyle(document.getElementById('previa-aviso-estrecho')).display })",
      returnByValue: true });
    try { return JSON.parse(res.result && res.result.result && res.result.result.value); }
    catch (e) { return null; }
  };
  const estrecho = await sondaEstrecha(720);
  const anchoNormal = await sondaEstrecha(1280);
  await exec("Emulation.clearDeviceMetricsOverride");
  comprueba(estrecho && estrecho.ancho === 720 && estrecho.tirador === "none" && estrecho.aviso !== "none",
    "fidelidad-estrecho: los tiradores siguen visibles a 720 px u ocultos a 1280 px: " +
    JSON.stringify(estrecho));
  comprueba(anchoNormal && anchoNormal.ancho === 1280 && anchoNormal.tirador !== "none",
    "fidelidad-estrecho: los tiradores no vuelven a 1280 px: " + JSON.stringify(anchoNormal));
  // Una pestaña que arrastra la marca del sitio anterior no se queda trabada en el aviso: la
  // segunda marca, versionada, permite UNA recarga más con el SW nuevo. Sin ella la navegación
  // intermedia se sirve sin COOP/COEP y el aviso aparecía aunque el despliegue ya estuviera bueno.
  await exec("Emulation.clearDeviceMetricsOverride");
  const sembrado = await exec("Runtime.evaluate", {
    expression: `(async () => {
      const texto = await fetch("/index.html").then((r) => r.text());
      const coincidencia = /apkc-coi-reintento-2-([^"\\s]+)/.exec(texto);
      const version = coincidencia ? coincidencia[1] : null;
      const tercera = /apkc-coi-reintento-3-([^"\\s]+)/.exec(texto);
      const version3 = tercera ? tercera[1] : null;
      sessionStorage.setItem("apkc-coi-reintento", "1");
      sessionStorage.removeItem("apkc-coi-sin-controlador");
      if (version) sessionStorage.removeItem("apkc-coi-reintento-2-" + version);
      // Quitar también la tercera: si quedara de una carga anterior, la rama de aviso no haría
      // la recarga que esta aserción quiere ejercitar.
      if (version3) sessionStorage.removeItem("apkc-coi-reintento-3-" + version3);
      let registros = 0, error = null;
      try {
        const rs = await navigator.serviceWorker.getRegistrations();
        registros = rs.length;
        await Promise.all(rs.map((r) => r.unregister().catch(() => {})));
      } catch (e) { error = String(e && e.message ? e.message : e); }
      return { version, version3, registros, error,
        puesta: sessionStorage.getItem("apkc-coi-reintento"),
        versionLeida: version ? sessionStorage.getItem("apkc-coi-reintento-2-" + version) : null,
        terceraLeida: version3 ? sessionStorage.getItem("apkc-coi-reintento-3-" + version3) : null };
    })()`,
    awaitPromise: true, returnByValue: true,
  });
  const sembradoValor = sembrado.result && sembrado.result.result && sembrado.result.result.value;
  const versionMarca = sembradoValor && sembradoValor.version;
  comprueba(!!versionMarca && sembradoValor.versionLeida === null &&
    sembradoValor.puesta === "1",
    "no se pudo sembrar la marca vieja sin la versionada: " + JSON.stringify(sembradoValor));
  const documentosAntes = documentosReintento.length;
  await exec("Page.navigate", { url: URL_PAGINA });
  let marcaRecuperada = null;
  let reforzado = false;
  const pasosMarca = [];
  for (let i = 0; i < 60; i++) {
    await esperar(400);
    const sondeo = await exec("Runtime.evaluate", {
      expression: `JSON.stringify({
        aislada: crossOriginIsolated,
        controlado: !!navigator.serviceWorker.controller,
        vieja: sessionStorage.getItem("apkc-coi-reintento"),
        version: sessionStorage.getItem(${JSON.stringify("apkc-coi-reintento-2-" + versionMarca)}),
        aviso: (document.body && document.body.textContent || "").indexOf("no consiguió aislar") >= 0,
        visible: document.body ? getComputedStyle(document.body).visibility : null
      })`,
      returnByValue: true,
    });
    try { marcaRecuperada = JSON.parse(sondeo.result.result.value); } catch (e) { /* */ }
    if (pasosMarca.length < 6 || (marcaRecuperada && marcaRecuperada.aislada)) pasosMarca.push(marcaRecuperada);
    if (marcaRecuperada && marcaRecuperada.aislada && marcaRecuperada.controlado) break;
    if (!reforzado && marcaRecuperada && marcaRecuperada.controlado === true &&
        marcaRecuperada.aislada === false) {
      reforzado = true;
      await exec("Page.navigate", { url: URL_PAGINA });
    }
  }
  // La marca vieja NO se limpia (la exigen cuatro pruebas); lo que se comprueba es que una pestaña
  // con esa marca y sin la versionada recupera el aislamiento y no muestra el aviso. La navegación
  // de refuerzo cubre el caso en que la recarga automática se sirve antes de que el SW controle.
  comprueba(!!versionMarca && !!marcaRecuperada && marcaRecuperada.aislada === true &&
    marcaRecuperada.controlado === true && marcaRecuperada.vieja === "1" &&
    marcaRecuperada.aviso === false && marcaRecuperada.visible !== "hidden",
    "marca vieja con versión nueva: el aislamiento no se recuperó sin aviso: " +
      JSON.stringify({ pasos: pasosMarca, documentos: documentosReintento.slice(documentosAntes) }));

  // Con marcas 1 y 2 puestas pero sin la tercera, el documento sin cabeceras hace UNA recarga
  // normal: el SW ya controla, la página aísla y no aparece el aviso. Sin tercera marca no habría
  // salida para una navegación intermedia recién servida.
  const dosSembradas = await exec("Runtime.evaluate", {
    expression: `(async () => {
      const texto = await fetch("/index.html").then((r) => r.text());
      const v2 = (/apkc-coi-reintento-2-([^"\\s]+)/.exec(texto) || [])[1] || null;
      const v3 = (/apkc-coi-reintento-3-([^"\\s]+)/.exec(texto) || [])[1] || null;
      sessionStorage.setItem("apkc-coi-reintento", "1");
      sessionStorage.removeItem("apkc-coi-sin-controlador");
      if (v2) sessionStorage.setItem("apkc-coi-reintento-2-" + v2, "1");
      if (v3) sessionStorage.removeItem("apkc-coi-reintento-3-" + v3);
      const rs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(rs.map((r) => r.unregister().catch(() => {})));
      return { v2, v3 };
    })()`,
    awaitPromise: true, returnByValue: true,
  });
  const marcasDos = dosSembradas.result && dosSembradas.result.result && dosSembradas.result.result.value;
  // `unregister()` no quita el controlador del documento que ya estaba abierto. Salir de ese
  // documento antes de volver al origen hace que el caso arranque realmente sin controlador,
  // en vez de depender de cuánto tarde Chromium en soltar el worker anterior.
  await exec("Page.navigate", { url: "about:blank" });
  let enBlanco = false;
  for (let i = 0; i < 20; i++) {
    try {
      const actual = await exec("Runtime.evaluate", { expression: "location.href", returnByValue: true });
      if (actual.result && actual.result.result && actual.result.result.value === "about:blank") {
        enBlanco = true;
        break;
      }
    } catch (e) { /* el contexto anterior puede seguir cerrándose */ }
    await esperar(50);
  }
  comprueba(enBlanco, "el documento controlado no salió al descargar su service worker");
  const documentosDosAntes = documentosReintento.length;
  await exec("Page.navigate", { url: URL_PAGINA });
  await esperar(700);
  let estadoDos = null;
  for (let i = 0; i < 60; i++) {
    await esperar(300);
    const sondeo = await exec("Runtime.evaluate", {
      expression: `JSON.stringify({
        aislada: crossOriginIsolated,
        aviso: (document.body && document.body.textContent || "").indexOf("no consiguió aislar") >= 0,
        vieja: sessionStorage.getItem("apkc-coi-reintento"),
        version: sessionStorage.getItem(${JSON.stringify("apkc-coi-reintento-2-" + (marcasDos && marcasDos.v2))}),
        marca3: sessionStorage.getItem(${JSON.stringify("apkc-coi-reintento-3-" + (marcasDos && marcasDos.v3))})
      })`,
      returnByValue: true,
    });
    try { estadoDos = JSON.parse(sondeo.result.result.value); } catch (e) { /* */ }
    if (estadoDos && estadoDos.aislada) break;
  }
  const documentosDos = documentosReintento.slice(documentosDosAntes);
  const recargaAislada = documentosDos.length === 2 &&
    !documentosDos[0].coop && !documentosDos[0].coep &&
    documentosDos[1].coop === "same-origin" && documentosDos[1].coep === "require-corp";
  comprueba(!!estadoDos && estadoDos.aislada === true && estadoDos.aviso === false &&
    estadoDos.vieja === "1" && estadoDos.version === "1" && estadoDos.marca3 === "1" && recargaAislada,
    "marcas 1+2 sin 3: no hubo una sola recarga normal hasta aislar: " +
      JSON.stringify({ estado: estadoDos, documentos: documentosDos }));
  // Antes se capturaban `coop`/`coep` de cada navegación pero nunca se asertaban: el SW podía
  // dejar de poner las cabeceras y el test seguía verde si el aislamiento venía de otra parte.
  const documentosConCabeceras = documentosReintento.filter((d) =>
    d.coop === "same-origin" && d.coep === "require-corp");
  comprueba(!!documentosConCabeceras.length,
    "el SW pone COOP same-origin y COEP require-corp en el documento: " +
      JSON.stringify(documentosReintento.slice(-4)));

  // La medición se hace en una recarga NORMAL: CDP no inyecta el contador en una navegación que
  // cambia de contexto por COOP, pero sí en esta. Así se cuenta la creación real del documento.
  await exec("Runtime.evaluate", { expression: "location.reload()" });
  await esperar(1200);
  for (let i = 0; i < 50; i++) {
    const listoCreaciones = await exec("Runtime.evaluate", {
      expression: "typeof correr === 'function'", returnByValue: true,
    });
    if (listoCreaciones.result && listoCreaciones.result.result && listoCreaciones.result.result.value) break;
    await esperar(300);
  }
  const creaciones = await exec("Runtime.evaluate", {
    expression: `JSON.stringify({ creaciones: window.__creacionesApkcSw,
      compartida: !!window.__apkcSwPolicy })`,
    returnByValue: true,
  });
  const creacionesValor = JSON.parse(creaciones.result.result.value || "{}");
  comprueba(creacionesValor.creaciones === 1 && creacionesValor.compartida === true &&
    erroresPolitica.length === 0,
    "política apkc-sw: una creación por documento sin allow-duplicates: " +
      JSON.stringify({ creaciones: creacionesValor, errores: erroresPolitica.slice(0, 3) }));
  console.log("  marcas 1+2 sin 3:", JSON.stringify({ estado: estadoDos,
    documentos: documentosDos.length }));
  console.log("  política apkc-sw:", JSON.stringify({ creaciones: creacionesValor,
    errores: erroresPolitica.length }));
  const wispGate = await exec("Runtime.evaluate", {
    expression: `(async () => {
      const campo = document.getElementById("vista-red-url");
      const dialogo = document.getElementById("wisp-general-aviso");
      const cancelar = document.getElementById("wisp-general-cancelar");
      const host = window.hospedador;
      if (!campo || !dialogo || !cancelar || !host) return { disponible: false };
      const clave = "apkc-studio/wisp/general";
      const decisionAntes = localStorage.getItem(clave);
      const urlAntes = campo.value;
      const ejecutarAntes = host.ejecutar;
      const wispAntes = host.wispLlamar;
      const reposoAntes = host.wispEnReposo;
      let llamadasWisp = 0;
      try {
        localStorage.removeItem(clave);
        host.ejecutar = function (argv, ...args) {
          if (Array.isArray(argv) && String(argv[0] || "").startsWith("wisp")) llamadasWisp++;
          return ejecutarAntes.call(this, argv, ...args);
        };
        host.wispLlamar = function (...args) { llamadasWisp++; return wispAntes.apply(this, args); };
        host.wispEnReposo = function (...args) { llamadasWisp++; return reposoAntes.apply(this, args); };
        document.getElementById("previa-abrir-wisp")?.click();
        await new Promise((resolve) => setTimeout(resolve, 30));
        const ruta = document.body.dataset.vista === "vista" && document.activeElement === campo;
        campo.value = "https://example.com/";
        document.getElementById("vista-pedir-red")?.click();
        for (let i = 0; i < 30 && !dialogo.open; i++) await new Promise((resolve) => setTimeout(resolve, 10));
        const consentimiento = dialogo.open && /Antes de dar acceso general a internet/.test(
          document.getElementById("wisp-general-titulo")?.textContent || "");
        const llamadasAntesDeAceptar = llamadasWisp;
        if (dialogo.open) cancelar.click();
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { disponible: true, ruta, consentimiento, llamadasAntesDeAceptar,
          llamadasTrasCancelar: llamadasWisp, dialogoCerrado: !dialogo.open };
      } finally {
        host.ejecutar = ejecutarAntes;
        host.wispLlamar = wispAntes;
        host.wispEnReposo = reposoAntes;
        if (decisionAntes === null) localStorage.removeItem(clave);
        else localStorage.setItem(clave, decisionAntes);
        campo.value = urlAntes;
        if (dialogo.open) cancelar.click();
        document.querySelector('button[data-vista="pestana"]')?.click();
      }
    })()` , awaitPromise: true, returnByValue: true,
  });
  let wispValor = null;
  try {
    const valor = wispGate.result?.result?.value;
    wispValor = typeof valor === "string" ? JSON.parse(valor) : (valor || null);
  } catch (e) { wispValor = null; }
  comprueba(wispValor && wispValor.disponible && wispValor.ruta && wispValor.consentimiento &&
    wispValor.llamadasAntesDeAceptar === 0 && wispValor.llamadasTrasCancelar === 0 &&
    wispValor.dialogoCerrado,
    "Internet real · WISP lleva al aviso de consentimiento sin llamada de red previa: " + JSON.stringify(wispValor));
  console.log("  control WISP:", JSON.stringify(wispValor));
  // La flotante nace apagada en móvil y en escritorio: se recarga con métricas de teléfono, sin
  // preferencia guardada, y se lee su estado. Antes nacía tapando el código del editor.
  await exec("Emulation.setDeviceMetricsOverride",
    { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await exec("Page.navigate", { url: URL_PAGINA });
  let flotanteMovil = null;
  for (let i = 0; i < 40; i++) {
    await esperar(250);
    const res = await exec("Runtime.evaluate", { expression:
      "JSON.stringify({ listo: typeof window.PREVIA_PANEL === 'object' && " +
      "typeof window.PREVIA_PANEL.flotante === 'function', " +
      "oculto: document.getElementById('previa-flotante').hidden, " +
      "pulsado: document.getElementById('previa-flotante-alternar').getAttribute('aria-pressed'), " +
      "preferencia: localStorage.getItem('apkc-studio/previa-flotante'), " +
      "movil: matchMedia('(max-width: 760px), (pointer: coarse)').matches })", returnByValue: true });
    try { flotanteMovil = JSON.parse(res.result && res.result.result && res.result.result.value); }
    catch (e) { flotanteMovil = null; }
    if (flotanteMovil && flotanteMovil.listo) break;
  }
  comprueba(flotanteMovil && flotanteMovil.movil === true && flotanteMovil.oculto === true &&
    flotanteMovil.pulsado === "false" && flotanteMovil.preferencia === null,
    "la flotante no nace apagada al recargar en móvil: " + JSON.stringify(flotanteMovil));
  await exec("Emulation.clearDeviceMetricsOverride");
  ws.close();
  navegador.kill("SIGKILL");
  servidor.close();
  borrarPerfil();
  console.log(fallos ? "navegador: " + fallos + " problemas" : "navegador: todo en orden");
  process.exit(fallos ? 1 : 0);
})().catch((e) => {
  console.log("  FALLO: " + e.message);
  navegador.kill("SIGKILL");
  servidor.close();
  borrarPerfil();
  process.exit(1);
});
