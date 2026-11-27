// Prueba del launcher en chromium real por CDP. No levanta escritorio: `--headless=new`, perfil
// propio y puerto propio. Demuestra que la misma APK abierta dos veces —por arrastre directo y
// desde la ficha del registro de instaladas— entrega el MISMO modelo crudo de `apkc preview`.
//
// uso:
//   CHROME_BIN=chromium APKC_WASM=/ruta/apkc.wasm APK_EJEMPLO=/ruta/app.apk \
//     GOROOT=/ruta/go1.24.0 node prueba-launcher.js
//
// `APK_EJEMPLO` se sirve por el propio origen como `/apk-ejemplo`, se suelta en `#vista-previa`,
// se captura `PREVIA_PANEL.modeloCrudo()` y después se entra en `#apps`, se pulsa `#apps-abrir-0`
// y se captura el modelo otra vez. Fuera de la comparación quedan fecha, ruta, idSesion y los
// contadores de instancias y marcas de tiempo: no son el modelo de la app.
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CHROME = process.env.CHROME_BIN || "chromium-browser";
const WASM = process.env.APKC_WASM || "";
const APK = process.env.APK_EJEMPLO || "";
const KS = process.env.KS_EJEMPLO || "";
const TMP = process.env.PREFIX ? process.env.PREFIX + "/tmp"
  : path.join(process.env.HOME || os.homedir(), ".cache", "apkc-web", "fase2-launcher");
const PUERTO = Number(process.env.LAUNCHER_SERVIDOR_PORT || 8803);
const CDP = process.env.LAUNCHER_CDP || "9373";
const URL_PAGINA = "http://127.0.0.1:" + PUERTO + "/index.html";
const ORIGEN = "http://127.0.0.1:" + PUERTO;

let fallos = 0;
function comprueba(nombre, cond, detalle) {
  if (cond) console.log("  ok   " + nombre + (detalle ? " — " + detalle : ""));
  else { fallos++; console.log("  FALLA " + nombre + (detalle ? " — " + detalle : "")); }
}
function falta(que, codigo = 2) {
  console.error("falta " + que + ": esta prueba no puede jurar nada sin él");
  process.exit(codigo);
}
if (!WASM || !fs.existsSync(WASM)) falta("APKC_WASM apuntando al binario wasm construido");
if (!APK || !fs.existsSync(APK)) falta("APK_EJEMPLO apuntando a una apk construida por apkc");

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(TMP, { recursive: true });

function puertoOcupado(puerto) {
  return new Promise((res) => {
    const sonda = net.createServer();
    sonda.once("error", () => res(true));
    sonda.once("listening", () => sonda.close(() => res(false)));
    sonda.listen(puerto, "127.0.0.1");
  });
}
if (await puertoOcupado(PUERTO)) falta("el puerto " + PUERTO + " ya está ocupado: cambia LAUNCHER_SERVIDOR_PORT");
if (await puertoOcupado(Number(CDP))) falta("el puerto CDP " + CDP + " ya está ocupado: cambia LAUNCHER_CDP");

const envServidor = {
  ...process.env, SITIO_DIR: __dirname, APKC_WASM: path.resolve(WASM),
  APK_EJEMPLO: path.resolve(APK),
};
if (KS && fs.existsSync(KS)) envServidor.KS_EJEMPLO = path.resolve(KS);
if (process.env.GOROOT) envServidor.GOROOT = process.env.GOROOT;
const servidor = spawn(process.execPath, [path.join(__dirname, "servidor.js"), String(PUERTO)], {
  cwd: __dirname, env: envServidor, stdio: ["ignore", "pipe", "pipe"],
});
let salidaServidor = "";
servidor.stdout.on("data", (d) => { salidaServidor += d; });
servidor.stderr.on("data", (d) => { salidaServidor += d; });

const PERFIL = path.join(TMP, "launcher-chrome-perfil");
fs.rmSync(PERFIL, { recursive: true, force: true });
let sinChromium = false;
const navegador = spawn(CHROME, [
  "--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu",
  "--disable-dev-shm-usage", "--remote-allow-origins=*",
  "--no-first-run", "--disable-extensions", "--disable-sync",
  "--window-size=1440,900",
  "--user-data-dir=" + PERFIL, "--remote-debugging-port=" + CDP, URL_PAGINA,
], { stdio: ["ignore", "pipe", "pipe"] });
navegador.on("error", () => { sinChromium = true; });
let salidaNavegador = "";
navegador.stderr.on("data", (d) => { salidaNavegador += d; });

function apagar() {
  try { navegador.kill("SIGKILL"); } catch (e) { /* */ }
  try { servidor.kill("SIGKILL"); } catch (e) { /* */ }
}
process.on("exit", apagar);

async function target() {
  for (let i = 0; i < 90; i++) {
    if (sinChromium) throw new Error("sin chromium");
    try {
      const lista = await (await fetch("http://127.0.0.1:" + CDP + "/json/list")).json();
      const p = lista.find((t) => t.type === "page" && t.url.startsWith(ORIGEN));
      if (p) return p;
    } catch (e) { /* aún no escucha */ }
    await esperar(500);
  }
  throw new Error("chromium no subió el debugger:\n" + salidaNavegador.slice(0, 400) +
    "\nservidor:\n" + salidaServidor.slice(0, 400));
}

// Los campos del MODELO que se comparan. No se comparan fecha, ruta, idSesion, contadores de
// instancias ni marcas de tiempo: son del registro o del panel, no de la ejecución de la app.
const CAMPOS = ["paquete", "actividad", "layout", "pantalla", "aproximado", "nodos", "raiz", "ejecucion"];
const SELECCION = `(function (m) {
  if (!m || typeof m !== "object") return null;
  const campos = ${JSON.stringify(CAMPOS)};
  const salida = {};
  for (const campo of campos) salida[campo] = m[campo] === undefined ? null : m[campo];
  return salida;
})`;

async function conductor() {
  const t = await target();
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = () => rej(new Error("websocket del debugger falló"));
  });
  let id = 0;
  const colas = new Map();
  const peticiones = [];
  const excepciones = [];
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && colas.has(m.id)) { colas.get(m.id)(m); colas.delete(m.id); }
    if (m.method === "Network.requestWillBeSent") {
      peticiones.push(String((m.params && m.params.request && m.params.request.url) || ""));
    }
    if (m.method === "Runtime.exceptionThrown") {
      excepciones.push(String((m.params && m.params.exceptionDetails &&
        m.params.exceptionDetails.text) || "excepción"));
    }
  });
  const exec = (method, params) => new Promise((res) => {
    const n = ++id;
    colas.set(n, res);
    ws.send(JSON.stringify({ id: n, method, params: params || {} }));
  });
  await exec("Runtime.enable");
  await exec("Network.enable");
  const evaluarSinPlazo = async (expression) => {
    const r = await exec("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.result && r.result.exceptionDetails) {
      throw new Error(String((r.result.exceptionDetails.exception &&
        r.result.exceptionDetails.exception.description) || r.result.exceptionDetails.text).slice(0, 600));
    }
    return r.result && r.result.result ? r.result.result.value : null;
  };
  const evaluar = (exp) => Promise.race([
    evaluarSinPlazo(exp),
    esperar(150000).then(() => { throw new Error("plazo agotado en " + exp.slice(0, 60)); }),
  ]);

  const listo = await evaluar(`(async () => {
    for (let i = 0; i < 200; i++) {
      if (window.PREVIA_PANEL && window.LAUNCHER && window.crossOriginIsolated) return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  })()`);
  comprueba("la página carga aislada con el panel y el launcher montados", listo === true,
    JSON.stringify({ listo, excepciones: excepciones.slice(0, 2) }));
  if (listo !== true) throw new Error("la página no dejó usar OPFS");

  // 0. con el registro vacío, la vista dice que no hay aplicaciones
  const vacio = await evaluar(`(async () => {
    document.querySelector('.actividad [data-vista="apps"]').click();
    for (let i = 0; i < 60; i++) {
      if (document.getElementById("apps-vacias").hidden === false) {
        return { vacias: true, filas: document.querySelectorAll("#apps-lista > li").length };
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    return { vacias: false, aviso: document.getElementById("apps-estado").textContent };
  })()`);
  comprueba("sin fichas se muestra #apps-vacias", !!(vacio && vacio.vacias && vacio.filas === 0),
    JSON.stringify(vacio));

  // 1. apertura directa: soltar la APK en el canvas de Pantalla
  const soltado = await evaluar(`(async () => {
    const r = await fetch("/apk-ejemplo");
    if (!r.ok) return { error: "HTTP " + r.status };
    const bytes = await r.arrayBuffer();
    const archivo = new File([bytes], "launcher.apk",
      { type: "application/vnd.android.package-archive" });
    const dt = new DataTransfer();
    dt.items.add(archivo);
    const canvas = document.getElementById("vista-previa");
    for (const tipo of ["dragenter", "dragover", "drop"]) {
      canvas.dispatchEvent(new DragEvent(tipo, { bubbles: true, cancelable: true, dataTransfer: dt }));
    }
    for (let i = 0; i < 300; i++) {
      const m = window.PREVIA_PANEL.modeloCrudo();
      const texto = document.querySelector("#vista-previa-progreso .previa-progreso-texto");
      if (m && m.raiz && m.pantalla && texto && /^APK soltado launcher\.apk/.test(texto.textContent)) {
        window.__modeloDirecto = (${SELECCION})(m);
        return { bytes: bytes.byteLength, modelo: window.__modeloDirecto };
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    return { error: "no llegó el modelo del arrastre",
      progreso: document.querySelector("#vista-previa-progreso .previa-progreso-texto")
        ? document.querySelector("#vista-previa-progreso .previa-progreso-texto").textContent : "" };
  })()`);
  comprueba("el arrastre directo entrega un modelo crudo", !!(soltado && soltado.modelo && soltado.modelo.raiz),
    soltado && soltado.error ? soltado.error : JSON.stringify({ bytes: soltado && soltado.bytes }));

  // 2. entrar en Aplicaciones: el registro debe tener la ficha recién escrita
  const vistaApps = await evaluar(`(async () => {
    document.querySelector('.actividad [data-vista="apps"]').click();
    for (let i = 0; i < 200; i++) {
      const boton = document.getElementById("apps-abrir-0");
      if (boton) {
        return {
          vista: document.body.dataset.vista,
          estado: document.getElementById("estado-general").textContent,
          filas: document.querySelectorAll("#apps-lista > li").length,
          paquete: boton.dataset.paquete,
          sha: boton.dataset.sha,
          texto: boton.textContent,
          vacias: document.getElementById("apps-vacias").hidden,
          sesion: document.getElementById("apps-sesion").textContent,
          idSesion: sessionStorage.getItem("apkc-studio/ventana"),
        };
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    return { error: "no apareció #apps-abrir-0",
      aviso: document.getElementById("apps-estado").textContent,
      filas: document.querySelectorAll("#apps-lista > li").length };
  })()`);
  comprueba("la vista Aplicaciones lista la apk registrada",
    !!(vistaApps && vistaApps.vista === "apps" && vistaApps.estado === "Aplicaciones" &&
       vistaApps.filas === 1 && vistaApps.paquete &&
       /^[0-9a-f]{64}$/.test(String(vistaApps.sha || "")) && vistaApps.vacias === true &&
       String(vistaApps.sesion).includes(String(vistaApps.idSesion))),
    JSON.stringify(vistaApps).slice(0, 420));

  // 3. abrir desde el launcher y capturar el segundo modelo
  const desdeLauncher = await evaluar(`(async () => {
    document.getElementById("apps-abrir-0").click();
    for (let i = 0; i < 300; i++) {
      const m = window.PREVIA_PANEL.modeloCrudo();
      const texto = document.querySelector("#vista-previa-progreso .previa-progreso-texto");
      if (document.body.dataset.vista === "vista" && m && m.raiz && m.pantalla && texto &&
          /^APK de instaladas /.test(texto.textContent)) {
        window.__modeloLauncher = (${SELECCION})(m);
        return {
          modelo: window.__modeloLauncher,
          vista: document.body.dataset.vista,
          emulador: document.getElementById("vista-modo-emulador").getAttribute("aria-selected"),
          aviso: document.getElementById("apps-estado").hidden,
        };
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    return { error: "no llegó el modelo del launcher",
      progreso: document.querySelector("#vista-previa-progreso .previa-progreso-texto")
        ? document.querySelector("#vista-previa-progreso .previa-progreso-texto").textContent : "",
      aviso: document.getElementById("apps-estado").textContent,
      vista: document.body.dataset.vista,
      modelo: !!window.PREVIA_PANEL.modeloCrudo(),
      desactivado: document.getElementById("apps-abrir-0").disabled };
  })()`);
  comprueba("el launcher abre en Pantalla y en modo Emulador",
    !!(desdeLauncher && desdeLauncher.modelo && desdeLauncher.vista === "vista" &&
       desdeLauncher.emulador === "true" && desdeLauncher.aviso === true),
    JSON.stringify(desdeLauncher && desdeLauncher.error ? desdeLauncher
      : { vista: desdeLauncher.vista, emulador: desdeLauncher.emulador }).slice(0, 700));

  // 4. comparar los dos modelos, campo por campo, con JSON.stringify
  const directo = soltado && soltado.modelo;
  const abrierto = desdeLauncher && desdeLauncher.modelo;
  const distintos = [];
  if (!directo || !abrierto) distintos.push("sin modelo");
  else {
    for (const campo of CAMPOS) {
      if (JSON.stringify(directo[campo]) !== JSON.stringify(abrierto[campo])) distintos.push(campo);
    }
  }
  const excluidos = ["fecha", "ruta", "idSesion", "contadores de instancias", "marcas de tiempo"];
  comprueba("ninguno de los dos modelos comparados trae los campos excluidos",
    !!directo && !!abrierto &&
    !excluidos.some((k) => Object.prototype.hasOwnProperty.call(directo, k) ||
      Object.prototype.hasOwnProperty.call(abrierto, k)),
    "excluidos: " + excluidos.join(", "));
  const ajenos = peticiones.filter((u) => !u.startsWith(ORIGEN) &&
    !/^(data|blob|devtools|chrome-extension):/.test(u));
  comprueba("ninguna petición sale del origen de la página", ajenos.length === 0,
    "peticiones: " + peticiones.length + (ajenos.length ? " ajenas: " + ajenos.slice(0, 2).join(", ") : ""));

  // 5. un cambio en los bytes de la copia registrada convierte la fila en «no disponible» y no
  // reescribe el manifiesto: el hash se vuelve a medir antes de tocar la zona de prueba.
  const manipulado = await evaluar(`(async () => {
    const id = sessionStorage.getItem("apkc-studio/ventana");
    const rutaManifiesto = "/sdk/instaladas/" + id + "/manifiesto.json";
    const antes = await window.hospedador.texto(rutaManifiesto);
    const ficha = JSON.parse(antes).apps[0];
    const original = await window.hospedador.bytes(ficha.ruta);
    const cambiado = new Uint8Array(original.length + 1);
    cambiado.set(original);
    cambiado[original.length] = 0x41;
    await window.hospedador.escribir(ficha.ruta, cambiado);
    document.querySelector('.actividad [data-vista="apps"]').click();
    for (let i = 0; i < 100; i++) {
      const fila = document.querySelector("#apps-lista li.no-disponible");
      if (fila && !document.getElementById("apps-abrir-0")) {
        return { motivo: fila.textContent, manifiestoIgual: antes === await window.hospedador.texto(rutaManifiesto),
          filas: document.querySelectorAll("#apps-lista > li").length };
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    return { motivo: "", manifiestoIgual: antes === await window.hospedador.texto(rutaManifiesto),
      filas: document.querySelectorAll("#apps-lista > li").length };
  })()`);
  comprueba("hash distinto bloquea la fila sin reescribir el manifiesto",
    !!(manipulado && /no disponible: hash distinto/.test(manipulado.motivo) &&
       manipulado.manifiestoIgual === true && manipulado.filas === 1),
    JSON.stringify(manipulado));

  ws.close();
  if (distintos.length === 0 && fallos === 0) {
    console.log("launcher: modelos iguales (" + CAMPOS.join(", ") +
      "); excluidos: " + excluidos.join(", "));
  } else {
    console.log("launcher: modelos distintos (" + (distintos.join(", ") || "otras comprobaciones") +
      ")");
    fallos++;
  }
  console.log(fallos ? "PRUEBA FALLA: " + fallos + " problemas" : "prueba del launcher: todo en orden");
  // los hijos con pipe abierto mantienen el event loop vivo: hay que cerrarlos y salir
  apagar();
  process.exit(fallos ? 1 : 0);
}

try {
  await conductor();
} catch (e) {
  console.error(String((e && e.message) || e));
  if (sinChromium || /sin chromium/.test(String((e && e.message) || e))) {
    console.log("sin chromium: no se pudo verificar la pestaña");
  }
  // sin `process.exit` los hijos con pipe abierto dejan el proceso colgado tras el error
  apagar();
  process.exit(2);
}
