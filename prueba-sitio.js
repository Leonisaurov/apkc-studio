// Prueba del sitio publicado, o de una copia local servida SIN cabeceras ni endpoints de desarrollo.
// Comprueba lo que solo se ve en un host estático: el service worker pone COOP/COEP, la página se
// recarga sola, el android.jar entra por el selector de fichero (sin /android-jar), el
// android-stub-34.jar servido coincide con /android-stub.json y el apk que sale de la pestaña
// verifica con apksigner por fuera. Cero peticiones fuera del origen.
//
// uso local:  SITIO_DIR=../sitio ANDROID_JAR=/.../android.jar APKSIGNER=/.../apksigner node prueba-sitio.js
// en vivo:    SITIO_URL=https://apkc-studio.surge.sh/ ... node prueba-sitio.js
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as gates from "./wisp-gates.js";
import { hostsPermitidos, consentimientoDelEscenario } from "./wisp-gate-propia.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CHROME = process.env.CHROME_BIN || "chromium-browser";
const URL_SITIO = process.env.SITIO_URL || "";
const PUERTO = Number(process.env.SITIO_SERVIDOR_PORT || 8792);
const CDP = process.env.SITIO_PORT || "9346";
const URL_BASE = URL_SITIO || `http://127.0.0.1:${PUERTO}/`;
const ORIGEN = new URL(URL_BASE).origin;
const JAR = process.env.ANDROID_JAR || "";
const APKSIGNER = process.env.APKSIGNER || "";
// El fallback es disco: /tmp es tmpfs con cuota y falla aunque df muestre espacio libre.
const TMP = process.env.PREFIX ? process.env.PREFIX + "/tmp"
  : path.join(process.env.HOME || os.homedir(), ".cache", "apkc-web", "sitio");
fs.mkdirSync(TMP, { recursive: true });
const SALIDA = process.env.SITIO_APK || path.join(TMP, "sitio-compilado.apk");

let hechos = 0, fallos = 0;
function comprueba(nombre, condicion, detalle) {
  if (condicion) { hechos++; console.log("  ok   " + nombre + (detalle ? " — " + detalle : "")); }
  else { fallos++; console.log("  FALLA " + nombre + (detalle ? " — " + detalle : "")); }
}
function falta(que) {
  console.error("falta " + que + ": esta prueba no puede jurar nada sin él");
  process.exit(2);
}
if (!JAR || !fs.existsSync(JAR)) falta("ANDROID_JAR con el android.jar del SDK");
if (!APKSIGNER || !fs.existsSync(APKSIGNER)) falta("APKSIGNER con el apksigner de build-tools");

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

let servidor = null;
if (!URL_SITIO) {
  const sitio = path.resolve(process.env.SITIO_DIR || path.join(__dirname, "..", "sitio"));
  servidor = spawn(process.execPath, [path.join(__dirname, "servidor-estatico.js"), String(PUERTO)], {
    cwd: __dirname, env: { ...process.env, SITIO_DIR: sitio }, stdio: ["ignore", "pipe", "pipe"],
  });
  let arranque = "";
  servidor.stderr.on("data", (d) => { arranque += d; });
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(URL_BASE); if (r.ok) break; } catch (e) { /* aún no escucha */ }
    await esperar(200);
  }
  if (!arranque && !fs.existsSync(path.join(sitio, "index.html"))) {
    console.error("no hay index.html en " + sitio);
    process.exit(2);
  }
}

const PERFIL = path.join(TMP, "sitio-chrome-perfil");
fs.rmSync(PERFIL, { recursive: true, force: true });
const navegador = spawn(CHROME, [
  "--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu",
  "--disable-dev-shm-usage", "--remote-allow-origins=*",
  "--no-first-run", "--disable-extensions", "--disable-sync",
  "--user-data-dir=" + PERFIL, "--remote-debugging-port=" + CDP, "about:blank",
], { stdio: ["ignore", "pipe", "pipe"] });
let salidaNavegador = "";
navegador.stderr.on("data", (d) => { salidaNavegador += d; });

function apagar() {
  try { navegador.kill("SIGKILL"); } catch (e) { /* */ }
  try { servidor && servidor.kill("SIGKILL"); } catch (e) { /* */ }
}
process.on("exit", apagar);

async function conductor() {
  let objetivo = null;
  for (let i = 0; i < 90; i++) {
    try {
      const lista = await (await fetch("http://127.0.0.1:" + CDP + "/json/list")).json();
      objetivo = lista.find((t) => t.type === "page");
      if (objetivo) break;
    } catch (e) { /* aún no escucha */ }
    await esperar(500);
  }
  if (!objetivo) throw new Error("chromium no subió el debugger:\n" + salidaNavegador.slice(0, 500));
  const ws = new WebSocket(objetivo.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("websocket falló")); });
  let id = 0;
  const colas = new Map();
  // La misma regla que la pestaña: `requestWillBeSent` y `webSocketCreated` van al registro del
  // gate, sin filtrar por sesión (un socket abierto en un worker también es tráfico del sitio).
  // Un `wss://` no aparece en las peticiones HTTP, así que antes se escapaba de este gate.
  const registro = { peticiones: [], webSockets: [] };
  const peticiones = registro.peticiones;
  const webSockets = registro.webSockets;
  const socketsCreados = new Set();
  // Errores de consola y excepciones desde ANTES de navegar: la primera carga y la recarga que
  // impone el SW quedan cubiertas, no solo lo que ocurra después de conectar el debugger.
  const erroresConsola = [];
  const respuestas = [];
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && colas.has(m.id)) { colas.get(m.id)(m); colas.delete(m.id); }
    // COOP/COEP no se pueden leer con `fetch` desde la página (son cabeceras prohibidas), así
    // que se toman de CDP. Sin esta captura el gate solo veía el efecto (`crossOriginIsolated`)
    // y no podía decir qué valores puso el service worker.
    if (m.method === "Network.responseReceived" && m.params && m.params.response) {
      const h = m.params.response.headers || {};
      respuestas.push({ url: m.params.response.url, estado: m.params.response.status,
        coop: h["cross-origin-opener-policy"] || h["Cross-Origin-Opener-Policy"] || null,
        coep: h["cross-origin-embedder-policy"] || h["Cross-Origin-Embedder-Policy"] || null });
    }
    if (m.method === "Runtime.consoleAPICalled" && m.params && m.params.type === "error") {
      const args = (m.params.args || []).map((a) =>
        a.value !== undefined ? String(a.value) : String(a.description || a.value || ""));
      erroresConsola.push("consola: " + args.join(" "));
    }
    if (m.method === "Runtime.exceptionThrown" && m.params) {
      const d = m.params.exceptionDetails || {};
      erroresConsola.push("excepción: " + String((d.exception && d.exception.description) || d.text || ""));
    }
    if (m.method === "Log.entryAdded" && m.params && m.params.entry &&
        m.params.entry.level === "error") {
      erroresConsola.push("registro: " + String(m.params.entry.text || ""));
    }
    if (gates.acumularRed(registro, m)) {
      if (m.method === "Network.webSocketCreated" && m.params && m.params.requestId) {
        socketsCreados.add(m.params.requestId);
      }
      return;
    }
    // El handshake llega cuando el socket ya se creó: solo lo suma si no vimos su `Created`,
    // para no contar dos veces el mismo socket cuando CDP emite los dos eventos.
    if (m.method === "Network.webSocketWillSendHandshakeRequest") {
      const idSocket = m.params && m.params.requestId;
      const url = m.params && m.params.request && m.params.request.url;
      if (url != null && !(idSocket && socketsCreados.has(idSocket))) webSockets.push(String(url));
    }
  });
  const exec = (method, params) => new Promise((res) => {
    const n = ++id;
    colas.set(n, res);
    ws.send(JSON.stringify({ id: n, method, params: params || {} }));
  });
  const evaluarPlazo = async (expression) => {
    const r = await exec("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    const ex = r.result && r.result.exceptionDetails;
    if (ex) throw new Error(String((ex.exception && ex.exception.description) || ex.text).slice(0, 400));
    return r.result.result.value;
  };
  const evaluar = (expression) => Promise.race([
    evaluarPlazo(expression),
    esperar(180000).then(() => { throw new Error("plazo agotado en: " + expression.slice(0, 70)); }),
  ]);
  await exec("Network.enable");
  await exec("Runtime.enable");
  await exec("Log.enable");
  await exec("Page.enable");
  await exec("Page.navigate", { url: URL_BASE });
  for (let i = 0; i < 100; i++) {
    try { if (await evaluar(`!!document.getElementById("codigo") && typeof correr === "function"`)) break; }
    catch (e) { /* aún carga */ }
    await esperar(300);
  }
  return { exec, evaluar, peticiones, webSockets, erroresConsola, respuestas };
}

(async () => {
  const { exec, evaluar, peticiones, webSockets, erroresConsola, respuestas } = await conductor();

  // En un host remoto la primera carga, el registro del SW y la recarga pueden tardar varios
  // segundos: esperar al aislamiento antes de tocar el DOM, o la recarga destruye el contexto
  // en mitad de una evaluación y el fallo parece un error del selector de fichero.
  let aislamiento = null;
  for (let i = 0; i < 80; i++) {
    try {
      aislamiento = await evaluar(`({
        aislada: crossOriginIsolated,
        controlado: !!navigator.serviceWorker.controller,
        recarga: sessionStorage.getItem("apkc-coi-reintento")
      })`);
      if (aislamiento.aislada && aislamiento.controlado) break;
    } catch (e) { /* la recarga puede caer en mitad de la lectura */ }
    await esperar(500);
  }
  aislamiento = aislamiento || { aislada: false, controlado: false, recarga: null };
  comprueba("la página se recargó sola y el service worker la controla",
    aislamiento.recarga === "1" && aislamiento.controlado === true, JSON.stringify(aislamiento));
  comprueba("el sitio es crossOriginIsolated sin cabeceras del servidor",
    aislamiento.aislada === true, JSON.stringify(aislamiento));

  // Las cabeceras se comprueban por su VALOR, no solo por el efecto de `crossOriginIsolated`:
  // otro par de cabeceras podría aislar sin ser las que la página promete.
  const conCabeceras = respuestas.filter((r) =>
    r.coop === "same-origin" && r.coep === "require-corp");
  comprueba("el SW fija COOP same-origin y COEP require-corp en las respuestas",
    conCabeceras.length > 0,
    "respuestas: " + JSON.stringify(respuestas.slice(0, 4)));

  // Captura iniciada antes de navegar: cubre la primera carga y la recarga del SW (cuya aserción
  // ya está arriba). Antes solo fallaban los mensajes de Trusted Types o CSP: cualquier otra
  // excepción se ignoraba y la página podía estar rota con el gate en verde.
  comprueba("cero errores ni excepciones de consola en las dos cargas", erroresConsola.length === 0,
    erroresConsola.length ? erroresConsola.slice(0, 4).join(" | ") : "sin errores de consola");
  // offline.js crea apkc-sw en su listener de load: #codigo y correr existen antes.
  await evaluar(`(async () => {
    for (let i = 0; i < 200; i++) {
      if (document.readyState === "complete") return true;
      await new Promise((r) => setTimeout(r, 25));
    }
    return false;
  })()`);
  // Este Chromium expone createPolicy pero no getPolicy: si falta, crear con el mismo nombre
  // devuelve null cuando la política ya existe, lo que prueba que apkc-sw está registrada.
  const politicaSw = await evaluar(`(() => {
    if (typeof trustedTypes === "undefined") return false;
    if (typeof trustedTypes.getPolicy === "function") return trustedTypes.getPolicy("apkc-sw") !== null;
    // Con esta CSP (sin allow-duplicates), crear un nombre ya tomado devuelve null o lanza.
    try {
      const duplicada = trustedTypes.createPolicy("apkc-sw", { createScriptURL: (s) => s });
      return duplicada === null;
    } catch (e) {
      return /already|existe|exists/i.test(String((e && e.message) || e));
    }
  })()`);
  comprueba("la política apkc-sw existe en la carga aislada", politicaSw === true, String(politicaSw));

  const endpoints = await evaluar(`(async () => {
    const r = await fetch("/android-jar-info");
    return { estado: r.status, texto: (await r.text()).slice(0, 40) };
  })()`);
  comprueba("no hay endpoints de desarrollo en el sitio", endpoints.estado === 404, JSON.stringify(endpoints));

  const pwa = await evaluar(`(async () => {
    const r = await fetch("/manifest.webmanifest");
    const m = await r.json();
    const estados = await Promise.all((m.icons || []).map(async (i) =>
      (await fetch(i.src)).status));
    return { tipo: r.headers.get("content-type"), id: m.id, display: m.display,
      iconos: m.icons ? m.icons.length : 0, estados };
  })()`);
  comprueba("el manifiesto PWA y sus dos iconos se sirven",
    pwa.id === "/" && pwa.display === "standalone" && pwa.iconos === 2 &&
      pwa.estados.every((s) => s === 200),
    JSON.stringify(pwa));

  // F2: el índice de dependencias viaja dentro del paquete (DEPS_DIR en tools/sitio.sh) y se sirve
  // desde el propio origen. Comprobar que está, que describe un artefacto y que sus bytes y su
  // SHA-256 son los declarados: el generador local deja exactamente esa forma (DEPS.md).
  const deps = await evaluar(`(async () => {
    try {
      const r = await fetch("./deps-index.json");
      if (!r.ok) return { estado: r.status, indice: null, artefacto: null };
      const indice = await r.json();
      const e = indice.artefactos && indice.artefactos[0];
      if (!e) return { estado: r.status, indice, artefacto: null };
      const a = await fetch("./" + e.fichero);
      const bytes = new Uint8Array(await a.arrayBuffer());
      const resumen = await crypto.subtle.digest("SHA-256", bytes);
      const sha256 = Array.from(new Uint8Array(resumen))
        .map((b) => b.toString(16).padStart(2, "0")).join("");
      return { estado: r.status, estadoArtefacto: a.status, indice,
        artefacto: { fichero: e.fichero, bytes: bytes.length, declarados: e.bytes,
          sha256, declarado: e.sha256 } };
    } catch (e) {
      return { estado: 0, error: String(e).slice(0, 120), indice: null, artefacto: null };
    }
  })()`);
  comprueba("el sitio sirve deps-index.json del propio origen",
    deps.estado === 200 && !!deps.indice && Array.isArray(deps.indice.artefactos) &&
      deps.indice.artefactos.length > 0, JSON.stringify(deps).slice(0, 220));
  comprueba("el artefacto del índice coincide en bytes y SHA-256",
    !!deps.artefacto && deps.estadoArtefacto === 200 &&
      deps.artefacto.bytes === deps.artefacto.declarados &&
      deps.artefacto.sha256 === deps.artefacto.declarado,
    deps.artefacto ? deps.artefacto.fichero + " · " + deps.artefacto.bytes +
      " bytes · " + deps.artefacto.sha256.slice(0, 12) : JSON.stringify(deps).slice(0, 220));
  const peticionesDeps = peticiones.filter((u) => {
    try { const p = new URL(u).pathname; return p === "/deps-index.json" || p.startsWith("/deps/"); }
    catch (e) { return false; }
  });
  const fueraDeps = peticiones.filter((u) => {
    try { return new URL(u).origin !== ORIGEN; } catch (e) { return true; }
  });
  comprueba("deps se sirve sin peticiones fuera del origen",
    peticionesDeps.length >= 2 && fueraDeps.length === 0,
    peticionesDeps.length + " peticiones de deps, " + fueraDeps.length + " fuera del origen");

  // J5: el android.jar propio viaja en el sitio. Comprobar que el manifiesto y el jar servido
  // existen (no 404) y que bytes y SHA-256 cuadran con lo declarado, sin confundir este oráculo
  // con el check de >1 MB de más abajo, que mira el ANDROID_JAR inyectado por el selector.
  const stub = await evaluar(`(async () => {
    const j = await fetch("/android-stub.json");
    const meta = j.status === 200 ? await j.json() : null;
    const r = await fetch("/android-stub-34.jar");
    const b = r.status === 200 ? new Uint8Array(await r.arrayBuffer()) : new Uint8Array(0);
    const d = await crypto.subtle.digest("SHA-256", b);
    return { j: j.status, r: r.status, meta, bytes: b.length,
      sha: [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, "0")).join("") };
  })()`);
  comprueba("android-stub.json se sirve (no 404)", stub.j === 200, "estado " + stub.j);
  comprueba("android-stub-34.jar se sirve (no 404)", stub.r === 200, "estado " + stub.r);
  comprueba("el jar servido coincide con su manifiesto",
    stub.j === 200 && stub.r === 200 && stub.bytes === stub.meta.bytes &&
    stub.bytes === 2916833 && stub.sha === stub.meta.sha256 &&
    stub.sha === "e2ddfb55b63b32890cb77e55d9249dabc521e78510fd35d0c2a3e639bd7c8827",
    "bytes " + stub.bytes + ", sha " + stub.sha);

  // El módulo de la pestaña publica sus funciones en window al terminar de cargar; esperar a
  // que estén antes de tocar nada, porque la recarga del SW puede haber invalidado un contexto
  // previo donde sí estaban.
  const listo = await evaluar(`(async () => {
    for (let i = 0; i < 60; i++) {
      if (typeof usarJarElegido === "function" && typeof compilarDebug === "function" &&
          typeof hospedador !== "undefined" && typeof correr === "function") return true;
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  })()`);
  comprueba("el módulo de la pestaña está listo tras la recarga", listo === true, String(listo));

  const doc = await exec("DOM.getDocument");
  const entrada = await exec("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "#android-jar" });
  const puesto = await exec("DOM.setFileInputFiles", { files: [JAR], nodeId: entrada.result.nodeId });
  comprueba("chromium acepta el android.jar en el selector", !puesto.error && !puesto.result.exceptionDetails,
    JSON.stringify(puesto).slice(0, 160));
  const jar = await evaluar(`(async () => {
    await usarJarElegido();
    const aviso = document.getElementById("estado-jar");
    for (let i = 0; i < 120; i++) {
      if (/android\\.jar listo/.test(aviso.textContent)) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    const bytes = await hospedador.bytes("/sdk/android.jar");
    return { aviso: aviso.textContent, bytes: bytes ? bytes.length : 0 };
  })()`);
  comprueba("el android.jar entra en OPFS sin servidor que lo sirva", jar.bytes > 1000000,
    jar.bytes + " bytes, aviso " + JSON.stringify(jar.aviso).slice(0, 90));

  const compilado = await evaluar(`(async () => {
    await hospedador.limpiar("/proyecto");
    await correr(["create", "/proyecto"]);
    await compilarDebug();
    const apk = await hospedador.bytes("/proyecto/build/app.apk");
    return {
      bytes: apk ? apk.length : 0,
      veredicto: document.getElementById("estado-verificacion").textContent,
      codigo: document.getElementById("ultimo-codigo").textContent,
      consola: String(document.getElementById("consola-pestana").textContent).slice(-500),
    };
  })()`);
  comprueba("compila y firma entero en el sitio estático",
    compilado.bytes > 5000 && compilado.codigo === "0" && /v1 \(JAR signing\): ok/.test(compilado.veredicto),
    JSON.stringify(compilado).slice(0, 260));

  const base64 = await evaluar(`(async () => {
    const a = await hospedador.bytes("/proyecto/build/app.apk");
    let s = "";
    for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode.apply(null, a.subarray(i, i + 8192));
    return btoa(s);
  })()`);
  fs.writeFileSync(SALIDA, Buffer.from(base64, "base64"));
  const verificado = spawnSync(APKSIGNER, ["verify", "--verbose", "--min-sdk-version", "21", SALIDA],
    { encoding: "utf8" });
  const salida = String(verificado.stdout || "") + String(verificado.stderr || "");
  comprueba("apksigner verifica v1 y v2 la apk del sitio",
    verificado.status === 0 && /v1 scheme \(JAR signing\): true/.test(salida) &&
    /v2 scheme \(APK Signature Scheme v2\): true/.test(salida),
    salida.split("\n").filter((l) => /scheme \(/.test(l)).join(" | ").slice(0, 180));

  // El host del propio origen siempre cuenta como local; el relay propio solo se añade con
  // consentimiento declarado. El gate mira peticiones y aperturas de WebSocket con la misma regla
  // que `prueba-pestana.js`, así un `wss://` ajeno ya no se le escapa.
  const permitidos = hostsPermitidos({
    hosts: [new URL(ORIGEN).host],
    urlPropia: process.env.APKC_WISP_URL_PROPIA || "",
    consentimiento: consentimientoDelEscenario(),
  });
  // El gate tiene que haber VISTO tráfico: si CDP no entregó peticiones, «cero fuera del origen»
  // sería un verde vacío. Las aperturas de WebSocket se registran aparte (0 es válido).
  comprueba("el gate observó las peticiones del sitio", peticiones.length > 0,
    peticiones.length + " peticiones vistas, " + respuestas.length + " respuestas, " +
      webSockets.length + " WebSockets registrados");
  const { ajenas } = gates.clasificarUrls(peticiones.concat(webSockets),
    { puerto: PUERTO, hostsPermitidos: permitidos });
  comprueba("el sitio no pide nada fuera de su origen", ajenas.length === 0,
    peticiones.length + " peticiones" + (webSockets.length ? ", " + webSockets.length + " websockets" : "") +
      ", " + ajenas.length + " fuera" +
      (ajenas.length ? ": " + [...new Set(ajenas)].slice(0, 4).join(", ") : ""));

  console.log(hechos + " comprobaciones bien, " + fallos + " mal");
  console.log("apk: " + SALIDA + " (" + fs.statSync(SALIDA).size + " bytes)");
  process.exit(fallos ? 1 : 0);
})().catch((e) => {
  console.error("la prueba no terminó: " + (e && e.message ? e.message : String(e)));
  process.exit(1);
});
