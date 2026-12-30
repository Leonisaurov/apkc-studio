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
import { createHash } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CHROME = process.env.CHROME_BIN || "chromium-browser";
const WASM = process.env.APKC_WASM || "";
const APK = process.env.APK_EJEMPLO || "";
const APK_SECUNDARIA = process.env.APK_EJEMPLO_2 || "";
const KS = process.env.KS_EJEMPLO || "";
// El fallback es disco: /tmp es tmpfs con cuota y falla aunque df muestre espacio libre.
const TMP = process.env.PREFIX ? process.env.PREFIX + "/tmp"
  : path.join(process.env.HOME || os.homedir(), ".cache", "apkc-web", "fase2-launcher");
const PUERTO = Number(process.env.LAUNCHER_SERVIDOR_PORT || 8803);
const CDP = process.env.LAUNCHER_CDP || "9373";
const URL_PAGINA = "http://127.0.0.1:" + PUERTO + "/index.html";
const ORIGEN = "http://127.0.0.1:" + PUERTO;
const SITIO = process.env.SITIO_DIR || __dirname;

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
  ...process.env, SITIO_DIR: path.resolve(SITIO), APKC_WASM: path.resolve(WASM),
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
  const trazasWasm = [];
  const excepciones = [];
  let sesionWorker = "";
  let exec;
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === "Target.attachedToTarget" && m.params?.targetInfo?.type === "worker") {
      sesionWorker = String(m.params.sessionId || "");
      trazasWasm.push({ evento: "attached", target: "worker", id: m.params.targetInfo.targetId,
        url: m.params.targetInfo.url, sessionId: sesionWorker });
      if (exec && sesionWorker) {
        void exec("Runtime.enable", {}, sesionWorker);
        void exec("Network.enable", {}, sesionWorker);
        void exec("Runtime.evaluate", { expression: "JSON.stringify({secure: self.isSecureContext, crypto: typeof crypto !== 'undefined' && !!crypto.subtle, decompress: typeof DecompressionStream, response: typeof Response, origin: self.location.origin})", returnByValue: true }, sesionWorker)
          .then((r) => trazasWasm.push({ evento: "worker-capabilities", value: r.result?.result?.value || "", error: r.error?.message || "" }));
        if (process.env.APKC_TEST_BYPASS_SW === "1") {
          void exec("Network.setBypassServiceWorker", { bypass: true }, sesionWorker);
        }
      }
    }
    if (m.id && colas.has(m.id)) { colas.get(m.id)(m); colas.delete(m.id); }
    if (m.method === "Network.requestWillBeSent") {
      const url = String((m.params && m.params.request && m.params.request.url) || "");
      peticiones.push(url);
      if (/wasm-manifest|apkc\.wasm/.test(url)) trazasWasm.push({ evento: "request", target: m.sessionId === sesionWorker ? "worker" : "page", url,
        requestId: m.params.requestId, initiator: m.params.initiator?.type || "" });
    }
    if (m.method === "Network.responseReceived" &&
        /wasm-manifest|apkc\.wasm/.test(String(m.params?.response?.url || ""))) {
      trazasWasm.push({ evento: "response", target: m.sessionId === sesionWorker ? "worker" : "page", url: m.params.response.url,
        requestId: m.params.requestId, status: m.params.response.status,
        source: m.params.response.fromServiceWorker ? "service-worker" : "network",
        mime: m.params.response.mimeType });
    }
    if (m.method === "Network.loadingFinished" && trazasWasm.some((x) => x.requestId === m.params.requestId)) {
      trazasWasm.push({ evento: "finished", target: m.sessionId === sesionWorker ? "worker" : "page",
        requestId: m.params.requestId, bytes: m.params.encodedDataLength });
      if (m.sessionId === sesionWorker && exec) {
        void exec("Network.getResponseBody", { requestId: m.params.requestId }, sesionWorker).then((r) => {
          const body = r.result || {};
          const texto = body.body || "";
          const bytes = body.base64Encoded
            ? Math.floor(texto.length * 3 / 4) - (texto.endsWith("==") ? 2 : texto.endsWith("=") ? 1 : 0)
            : texto.length;
          trazasWasm.push({ evento: "worker-body", requestId: m.params.requestId,
            bytes,
            base64: !!body.base64Encoded, error: r.error?.message || "" });
        });
      }
    }
    if (m.method === "Network.loadingFailed" && trazasWasm.some((x) => x.requestId === m.params.requestId)) {
      trazasWasm.push({ evento: "failed", target: m.sessionId === sesionWorker ? "worker" : "page", requestId: m.params.requestId,
        error: m.params.errorText, canceled: m.params.canceled === true });
    }
    if (m.method === "Runtime.consoleAPICalled" && m.sessionId === sesionWorker) {
      trazasWasm.push({ evento: "worker-console", level: m.params.type,
        texto: (m.params.args || []).map((x) => x.value || x.description || "").join(" ").slice(0, 500) });
    }
    if (m.method === "Runtime.exceptionThrown" && m.sessionId === sesionWorker) {
      trazasWasm.push({ evento: "worker-exception", texto: String(m.params.exceptionDetails?.text || "").slice(0, 500) });
    }
    if (m.method === "Runtime.exceptionThrown") {
      excepciones.push(String((m.params && m.params.exceptionDetails &&
        m.params.exceptionDetails.text) || "excepción"));
    }
  });
  exec = (method, params, sessionId = "") => new Promise((res) => {
    const n = ++id;
    colas.set(n, res);
    ws.send(JSON.stringify({ id: n, method, params: params || {}, ...(sessionId ? { sessionId } : {}) }));
  });
  await exec("Runtime.enable");
  await exec("Network.enable");
  if (process.env.APKC_TEST_BYPASS_SW === "1") await exec("Network.setBypassServiceWorker", { bypass: true });
  await exec("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  const destinos = await exec("Target.getTargets");
  const workers = (destinos.result?.targetInfos || []).filter((x) => x.type === "worker");
  if (workers.length) trazasWasm.push({ evento: "targets", workers: workers.map((x) => ({ id: x.targetId, url: x.url })) });
  const worker = workers[0];
  if (worker) {
    const adjunto = await exec("Target.attachToTarget", { targetId: worker.targetId, flatten: true });
    sesionWorker = String(adjunto.result?.sessionId || "");
    if (sesionWorker) {
      await exec("Runtime.enable", {}, sesionWorker);
      await exec("Network.enable", {}, sesionWorker);
    }
  }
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

  // Verify the origin-served static bytes in Node, outside the page's CDP Runtime.evaluate promise.
  // Chromium's separate full suite verifies the worker and SW cache paths; this check is only the
  // exact network bundle check and must not serialize a 27 MB ArrayBuffer through CDP.
  const respuestaManifiesto = await fetch(ORIGEN + "/wasm-manifest.json?directo=1&launcher-test=1",
    { cache: "no-store" });
  const manifiesto = await respuestaManifiesto.json();
  const respuestaWasm = await fetch(ORIGEN + "/apkc.wasm?directo=1&launcher-test=1", { cache: "no-store" });
  const bytesWasm = Buffer.from(await respuestaWasm.arrayBuffer());
  const respuestaGz = await fetch(ORIGEN + "/apkc.wasm.gz?directo=1&launcher-test=1", { cache: "no-store" });
  const bytesGz = Buffer.from(await respuestaGz.arrayBuffer());
  const bytesDescomprimidos = gunzipSync(bytesGz);
  const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const wasmIntegridad = { status: respuestaWasm.status, manifestStatus: respuestaManifiesto.status,
    gzStatus: respuestaGz.status, bytes: bytesWasm.length, sha: sha256(bytesWasm),
    expectedBytes: manifiesto.bytes, expectedSha: manifiesto.sha256,
    cabecera: [...bytesWasm.subarray(0, 4)], cabeceraWasm: bytesWasm.subarray(0, 4).equals(Buffer.from([0, 97, 115, 109])),
    gzBytes: bytesGz.length, gzSha: sha256(bytesGz), expectedGzBytes: manifiesto.gzBytes,
    expectedGzSha: manifiesto.gzSha256, descomprimido: { bytes: bytesDescomprimidos.length,
      sha: sha256(bytesDescomprimidos) } };
  const wasmValido = !!(wasmIntegridad.status === 200 && wasmIntegridad.manifestStatus === 200 &&
    wasmIntegridad.gzStatus === 200 && wasmIntegridad.bytes === wasmIntegridad.expectedBytes &&
    wasmIntegridad.sha === wasmIntegridad.expectedSha && wasmIntegridad.cabeceraWasm &&
    wasmIntegridad.gzBytes === wasmIntegridad.expectedGzBytes && wasmIntegridad.gzSha === wasmIntegridad.expectedGzSha &&
    wasmIntegridad.descomprimido.bytes === wasmIntegridad.bytes && wasmIntegridad.descomprimido.sha === wasmIntegridad.sha);
  comprueba("el WASM servido por el origen coincide con manifiesto, gzip y cabecera", wasmValido,
    JSON.stringify(wasmIntegridad));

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
  const romSinApps = await evaluar(`(async () => {
    const modulo = await import("/instaladas.js");
    const ruta = await modulo.romDeInstaladas({ hospedador: window.hospedador, sesion: "compartido" });
    const rom = JSON.parse(await window.hospedador.texto(ruta));
    return { ruta, apps: rom.apps, lista: Array.isArray(rom.apps) };
  })()`);
  comprueba("una sesión vacía entrega apps=[] a PackageManager, sin paquetes de compatibilidad",
    !!(romSinApps && romSinApps.lista && romSinApps.apps.length === 0), JSON.stringify(romSinApps));
  const editorVacio = await evaluar(`(() => ({
    panel: !!document.getElementById("editor-apps"),
    vacio: document.getElementById("editor-apps-vacias")?.hidden === false,
    filas: document.querySelectorAll("#editor-apps-lista > li").length,
  }))()`);
  comprueba("el lateral del Editor comparte el estado vacío del registro",
    !!(editorVacio && editorVacio.panel && editorVacio.vacio && editorVacio.filas === 0),
    JSON.stringify(editorVacio));

  // 1. apertura directa: soltar la APK en el canvas de Pantalla
  const soltado = await evaluar(`(async () => {
    const r = await fetch("/apk-ejemplo");
    if (!r.ok) return { error: "HTTP " + r.status };
    const bytes = await r.arrayBuffer();
    window.__launcherBytes = new Uint8Array(bytes.slice(0));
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
    soltado && soltado.error ? soltado.error + " · wasm=" + JSON.stringify(trazasWasm) : JSON.stringify({ bytes: soltado && soltado.bytes }));
  if (process.env.APKC_TEST_DIAGNOSTIC_ONLY === "1") return;

  const lateralEditor = await evaluar(`(async () => {
    for (let i = 0; i < 200; i++) {
      const boton = document.getElementById("editor-apps-abrir-0");
      if (boton) return {
        filas: document.querySelectorAll("#editor-apps-lista > li").length,
        paquete: boton.dataset.paquete,
        sha: boton.dataset.sha,
        vacias: document.getElementById("editor-apps-vacias").hidden,
      };
      await new Promise((r) => setTimeout(r, 100));
    }
    return { filas: document.querySelectorAll("#editor-apps-lista > li").length,
      estado: document.getElementById("editor-apps-estado")?.textContent || "" };
  })()`);
  comprueba("el lateral del Editor refleja la APK registrada con el mismo hash",
    !!(lateralEditor && lateralEditor.filas === 1 && lateralEditor.paquete &&
      /^[0-9a-f]{64}$/.test(String(lateralEditor.sha || "")) && lateralEditor.vacias === true),
    JSON.stringify(lateralEditor));

  const cicloEmulador = await evaluar(`(async () => {
    const bytes = window.__launcherBytes;
    const previo = await import("/ultima-apk.js");
    const guardada = await previo.guardarUltimaApk(window.hospedador,
      "/previa-soltada/apk-soltado.apk", { tipo: "fixture de ciclo", paquete: "com.hola.apkcstudio" });
    const espera = async (etiqueta, referencia) => {
      for (let i = 0; i < 160; i++) {
        const modelo = window.PREVIA_PANEL.modeloCrudo();
        const estado = document.getElementById("previa-render-estado")?.textContent || "";
        if (modelo && modelo !== referencia && modelo.raiz &&
            modelo.paquete === "com.hola.apkcstudio") {
          return { ok: true, ruta: modelo.ruta, estado, pasos: modelo.ejecucion?.pasos };
        }
        if (/no se pudo|no hay copia|no devolvió/i.test(estado)) return { ok: false, estado };
        await new Promise((r) => setTimeout(r, 100));
      }
      return { ok: false, estado: etiqueta + ": plazo agotado" };
    };
    let referencia = window.PREVIA_PANEL.modeloCrudo();
    document.getElementById("previa-usar-ultima").click();
    const usar = await espera("usar última", referencia);
    referencia = window.PREVIA_PANEL.modeloCrudo();
    document.getElementById("previa-energia").click();
    const apagado = document.getElementById("previa-energia").getAttribute("aria-pressed");
    document.getElementById("previa-energia").click();
    const encendido = document.getElementById("previa-energia").getAttribute("aria-pressed");
    const vuelta = await espera("encendido", referencia);
    referencia = window.PREVIA_PANEL.modeloCrudo();
    document.getElementById("previa-reiniciar").click();
    const reinicio = await espera("reinicio", referencia);
    return { guardada: { bytes: guardada.bytes, sha256: guardada.sha256 },
      usar, apagado, encendido, vuelta, reinicio };
  })()`);
  comprueba("la última APK persistida puede usarse, apagarse/encenderse y reiniciarse",
    !!(cicloEmulador && cicloEmulador.guardada?.sha256 && cicloEmulador.usar?.ok &&
      cicloEmulador.apagado === "false" && cicloEmulador.encendido === "true" &&
      cicloEmulador.vuelta?.ok && cicloEmulador.reinicio?.ok),
    JSON.stringify(cicloEmulador).slice(0, 500));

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
          idSesion: localStorage.getItem("apkc-studio/instaladas/sesion").replace(/^v2:/, ""),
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

  const shaFicha = String((vistaApps && vistaApps.sha) || "");
  const shaLiteral = JSON.stringify(shaFicha);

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
    const id = localStorage.getItem("apkc-studio/instaladas/sesion").replace(/^v2:/, "");
    const rutaManifiesto = "/sdk/instaladas/" + id + "/manifiesto.json";
    const antes = await window.hospedador.texto(rutaManifiesto);
    const ficha = JSON.parse(antes).apps[0];
    const original = await window.hospedador.bytes(ficha.ruta);
    window.__rutaFicha = ficha.ruta;
    window.__bytesOriginales = original;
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

  // 6. persistencia real: se devuelven los bytes que se manipularon, se recarga la página y la
  // fila con su SHA sigue ahí. El registro ya no depende de sessionStorage.
  const prepararRecarga = await evaluar(`(async () => {
    await window.hospedador.escribir(window.__rutaFicha, window.__bytesOriginales);
    sessionStorage.setItem("apkc-launcher-recarga", "1");
    // La marca cambia JUSTO antes de navegar: así una evaluación en el contexto viejo no se
    // confunde con la página recargada.
    setTimeout(() => {
      sessionStorage.setItem("apkc-launcher-recarga", "2");
      location.reload();
    }, 150);
    return true;
  })()`);
  comprueba("se restauran los bytes y se recarga la página", prepararRecarga === true);
  let trasRecarga = null;
  for (let i = 0; i < 120 && !trasRecarga; i++) {
    try {
      trasRecarga = await evaluar(`(async () => {
        const SHA = ${shaLiteral};
        if (sessionStorage.getItem("apkc-launcher-recarga") !== "2") return null;
        if (!window.PREVIA_PANEL || !window.LAUNCHER || !window.crossOriginIsolated) return null;
        document.querySelector('.actividad [data-vista="apps"]').click();
        for (let j = 0; j < 150; j++) {
          const fila = document.querySelector("#apps-lista li[data-sha='" + SHA + "']");
          if (fila) {
            const boton = fila.querySelector("button[data-indice]");
            const inicial = window.PREVIA_PANEL.modeloCrudo();
            document.getElementById("previa-usar-ultima").click();
            let ultima = null;
            for (let k = 0; k < 160; k++) {
              const modelo = window.PREVIA_PANEL.modeloCrudo();
              if (modelo && modelo !== inicial && modelo.raiz && modelo.paquete === "com.hola.apkcstudio") {
                ultima = { ok: true, pasos: modelo.ejecucion?.pasos };
                break;
              }
              const estado = document.getElementById("previa-render-estado")?.textContent || "";
              if (/no se pudo|no hay copia|no devolvió/i.test(estado)) {
                ultima = { ok: false, estado };
                break;
              }
              await new Promise((r) => setTimeout(r, 100));
            }
            return { sha: fila.dataset.sha, botonSha: boton ? boton.dataset.sha : "",
              filas: document.querySelectorAll("#apps-lista > li").length,
              clave: localStorage.getItem("apkc-studio/instaladas/sesion"),
              ultima, ultimoTitulo: document.getElementById("previa-usar-ultima")?.title };
          }
          await new Promise((r) => setTimeout(r, 100));
        }
        return { error: "sin fila tras recargar",
          aviso: document.getElementById("apps-estado").textContent };
      })()`);
    } catch (e) { /* la navegación destruyó el contexto de evaluación */ }
    if (!trasRecarga) await esperar(500);
  }
  comprueba("persistencia: la recarga conserva la ficha y el sha",
    !!(trasRecarga && trasRecarga.sha === shaFicha && trasRecarga.botonSha === shaFicha &&
       trasRecarga.filas === 1 && trasRecarga.clave === "v2:compartido" && trasRecarga.ultima?.ok),
    JSON.stringify(trasRecarga));

  // 7. borrar una: el botón exige que el borrado llegue al disco antes de quitar la ficha.
  const borrarUna = await evaluar(`(async () => {
    const SHA = ${shaLiteral};
    const id = localStorage.getItem("apkc-studio/instaladas/sesion").replace(/^v2:/, "");
    const rutaManifiesto = "/sdk/instaladas/" + id + "/manifiesto.json";
    const antes = JSON.parse(await window.hospedador.texto(rutaManifiesto));
    const ficha = antes.apps.find((a) => a.sha256 === SHA);
    if (!ficha) return { error: "sin ficha que borrar" };
    const boton = document.getElementById("apps-borrar-0");
    if (!boton) return { error: "sin botón para borrar una" };
    boton.click();
    for (let i = 0; i < 200; i++) {
      const ahora = JSON.parse(await window.hospedador.texto(rutaManifiesto));
      const lectura = await window.hospedador.leer(ficha.ruta);
      // El worker devuelve tipo contenido con bytes null cuando el fichero ya no está.
      if (!ahora.apps.some((a) => a.sha256 === SHA) && !lectura.bytes &&
          !document.querySelector("#apps-lista li[data-sha='" + SHA + "']")) {
        return { apps: ahora.apps.length, lectura: lectura.tipo, bytes: lectura.bytes,
          filas: document.querySelectorAll("#apps-lista > li").length };
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    return { error: "no se borró la ficha",
      apps: JSON.parse(await window.hospedador.texto(rutaManifiesto)).apps.length };
  })()`);
  comprueba("borrar una: bytes y ficha ausentes",
    !!(borrarUna && borrarUna.apps === 0 && borrarUna.bytes === null &&
       borrarUna.filas === 0), JSON.stringify(borrarUna));

  // 8. borrar todas: se registra una apk nueva y se borra la carpeta entera de un golpe.
  const soltarDeNuevo = `(async () => {
    const r = await fetch("/apk-ejemplo");
    if (!r.ok) return { error: "HTTP " + r.status };
    const bytes = await r.arrayBuffer();
    const archivo = new File([bytes], "launcher-borrar.apk",
      { type: "application/vnd.android.package-archive" });
    const dt = new DataTransfer();
    dt.items.add(archivo);
    const canvas = document.getElementById("vista-previa");
    for (const tipo of ["dragenter", "dragover", "drop"]) {
      canvas.dispatchEvent(new DragEvent(tipo, { bubbles: true, cancelable: true, dataTransfer: dt }));
    }
    for (let i = 0; i < 300; i++) {
      const texto = document.querySelector("#vista-previa-progreso .previa-progreso-texto");
      const id = localStorage.getItem("apkc-studio/instaladas/sesion").replace(/^v2:/, "");
      const crudo = await window.hospedador.texto("/sdk/instaladas/" + id + "/manifiesto.json");
      const apps = crudo ? JSON.parse(crudo).apps : [];
      if (texto && /^APK soltado launcher-borrar\.apk/.test(texto.textContent) && apps.length) {
        return { ruta: apps[0].ruta, apps: apps.length };
      }
      await new Promise((res) => setTimeout(res, 100));
    }
    return { error: "no se registró la apk al soltarla" };
  })`;
  const paraTodas = await evaluar(soltarDeNuevo + "()");
  const borrarTodas = await evaluar(`(async () => {
    const id = localStorage.getItem("apkc-studio/instaladas/sesion").replace(/^v2:/, "");
    const rutaManifiesto = "/sdk/instaladas/" + id + "/manifiesto.json";
    const boton = document.getElementById("apps-borrar-todas");
    if (!boton || boton.disabled) return { error: "sin botón de borrar todas" };
    boton.click();
    for (let i = 0; i < 200; i++) {
      const crudo = await window.hospedador.texto(rutaManifiesto);
      const apps = crudo ? JSON.parse(crudo).apps : null;
      const lectura = await window.hospedador.leer(${JSON.stringify(
        paraTodas && paraTodas.ruta ? paraTodas.ruta : "/sdk/instaladas/compartido/apps/ninguna.apk")});
      const filas = document.querySelectorAll("#apps-lista > li").length;
      const editorFilas = document.querySelectorAll("#editor-apps-lista > li").length;
      const ladoFilas = document.querySelectorAll("#lado-apps-lista > li").length;
      if (apps && apps.length === 0 && !lectura.bytes && filas === 0 && editorFilas === 0 && ladoFilas === 0) {
        return { apps: apps.length, lectura: lectura.tipo, bytes: lectura.bytes,
          filas, editorFilas, ladoFilas };
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    return { error: "borrar todas no terminó" };
  })()`);
  comprueba("borrar todas: manifiesto apps=[]",
    !!(borrarTodas && borrarTodas.apps === 0 && borrarTodas.bytes === null &&
       borrarTodas.filas === 0), JSON.stringify(paraTodas) + " " + JSON.stringify(borrarTodas));

  // 9. interleaved: registrar mientras corre un borrado de todas. Con el mismo Web Lock, el
  // manifiesto y los bytes tienen que quedar coherentes sea cual sea el orden en que acaben.
  const preparaInterleaved = await evaluar(soltarDeNuevo + "()");
  const interleaved = await evaluar(`(async () => {
    const id = localStorage.getItem("apkc-studio/instaladas/sesion").replace(/^v2:/, "");
    const rutaManifiesto = "/sdk/instaladas/" + id + "/manifiesto.json";
    const shaDe = async (bytes) => {
      const resumen = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
      return [...new Uint8Array(resumen)].map((b) => b.toString(16).padStart(2, "0")).join("");
    };
    const soltar = ${soltarDeNuevo};
    if (!${JSON.stringify(!!(preparaInterleaved && preparaInterleaved.ruta))}) {
      return { error: "sin primera ficha para el cruce" };
    }
    const primera = ${JSON.stringify(preparaInterleaved && preparaInterleaved.ruta ? preparaInterleaved.ruta : "")};
    const borrando = window.LAUNCHER.borrarTodo()
      .catch((e) => ({ error: "el borrado cruzado falló: " + String((e && e.message) || e) }));
    const registrando = soltar().catch(() => ({ error: "el registro cruzado falló" }));
    const resultados = await Promise.all([borrando, registrando]);
    let dato = JSON.parse(await window.hospedador.texto(rutaManifiesto));
    for (let i = 0; i < 100 && dato.apps.length > 1; i++) {
      await new Promise((r) => setTimeout(r, 100));
      dato = JSON.parse(await window.hospedador.texto(rutaManifiesto));
    }
    const medidos = [];
    for (const ficha of dato.apps) {
      const leida = await window.hospedador.leer(ficha.ruta);
      if (leida.tipo !== "contenido" || !leida.bytes) {
        return { error: "ficha sin bytes", apps: dato.apps.length, resultados: resultados.length };
      }
      const medido = await shaDe(leida.bytes);
      if (medido !== ficha.sha256) {
        return { error: "hash distinto", apps: dato.apps.length, medido, esperado: ficha.sha256 };
      }
      medidos.push(medido.slice(0, 12));
    }
    const lecturaPrimera = await window.hospedador.leer(primera);
    if (dato.apps.length === 0 && lecturaPrimera.bytes) {
      return { error: "bytes huérfanos tras borrar y registrar", apps: 0 };
    }
    return { apps: dato.apps.length, medidos, primera: lecturaPrimera.tipo,
      resultados: resultados.length };
  })()`);
  comprueba("interleaved: manifiesto y bytes coherentes",
    !!(interleaved && (interleaved.apps === 0 || interleaved.apps === 1) &&
       interleaved.medidos && interleaved.medidos.length === interleaved.apps &&
       interleaved.resultados === 2), JSON.stringify(interleaved));

  if (APK_SECUNDARIA && fs.existsSync(APK_SECUNDARIA)) {
    const bytesSegunda = Array.from(fs.readFileSync(APK_SECUNDARIA));
    const dosApps = await evaluar(`(async () => {
      const bytes = new Uint8Array(${JSON.stringify(bytesSegunda)});
      const abierto = await window.PREVIA_PANEL.abrirApkSoltada(new File([bytes], "traducido.apk",
        { type: "application/vnd.android.package-archive" }));
      if (!abierto) return { error: "la segunda APK first-party no abrió" };
      await Promise.all([window.LAUNCHER.actualizar(), window.LAUNCHER_LADO.actualizar(),
        window.LAUNCHER_EDITOR.actualizar()]);
      const paquetes = (selector) => Array.from(document.querySelectorAll(selector),
        (n) => n.dataset.paquete).filter(Boolean).sort();
      const esperado = ["com.hola.apkcstudio", "com.hola.traducido"];
      const apps = JSON.parse(await window.hospedador.texto(
        "/sdk/instaladas/compartido/manifiesto.json")).apps;
      const resultado = {
        manifiesto: apps.map((a) => a.paquete).sort(),
        editor: paquetes("#editor-apps-lista button[data-paquete]"),
        pantalla: paquetes("#lado-apps-lista button[data-paquete]"),
        aplicaciones: paquetes("#apps-lista button[data-paquete]"),
        hashes: apps.map((a) => a.sha256),
      };
      await window.LAUNCHER.borrarTodo();
      return { ...resultado,
        vacio: JSON.parse(await window.hospedador.texto(
          "/sdk/instaladas/compartido/manifiesto.json")).apps.length === 0,
        esperado };
    })()`);
    const esperado = ["com.hola.apkcstudio", "com.hola.traducido"];
    comprueba("dos APK first-party aparecen desde PackageManager/registro y en Editor + Pantalla",
      !!(dosApps && JSON.stringify(dosApps.manifiesto) === JSON.stringify(esperado) &&
        JSON.stringify(dosApps.editor) === JSON.stringify(esperado) &&
        JSON.stringify(dosApps.pantalla) === JSON.stringify(esperado) &&
        JSON.stringify(dosApps.aplicaciones) === JSON.stringify(esperado) &&
        Array.isArray(dosApps.hashes) && dosApps.hashes.length === 2 &&
        dosApps.hashes.every((h) => /^[0-9a-f]{64}$/.test(h)) && dosApps.vacio),
      JSON.stringify(dosApps).slice(0, 650));
  } else {
    console.log("no aplica: segunda APK first-party ausente (APK_EJEMPLO_2)");
  }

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
