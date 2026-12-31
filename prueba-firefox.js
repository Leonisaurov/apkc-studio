// Segundo navegador: comprueba en Firefox lo que en Chromium cubre prueba-sitio.js. Firefox no
// entiende los flag de CDP, así que se conduce por WebDriver (geckodriver) con la API W3C de HTTP.
// El servidor es el estático sin cabeceras: la página tiene que aislarse sola con el service worker.
//
// uso: GECKODRIVER=/ruta/geckodriver CHROME_BIN=/ruta/firefox \
//   SITIO_DIR=../sitio ANDROID_JAR=/.../android.jar node prueba-firefox.js
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DRIVER = process.env.GECKODRIVER || "geckodriver";
const FIREFOX = process.env.FIREFOX_BIN || process.env.CHROME_BIN || "firefox";
const JAR = process.env.ANDROID_JAR || "";
const PUERTO = Number(process.env.SITIO_SERVIDOR_PORT || 8796);
const DRIVER_PORT = Number(process.env.GECKODRIVER_PORT || 4455);
const BASE = `http://127.0.0.1:${DRIVER_PORT}`;
const URL_PAGINA = `http://127.0.0.1:${PUERTO}/index.html`;
// El fallback es disco: /tmp es tmpfs con cuota y falla aunque df muestre espacio libre.
const TMP = process.env.PREFIX ? process.env.PREFIX + "/tmp"
  : path.join(process.env.HOME || os.homedir(), ".cache", "apkc-web", "firefox");
fs.mkdirSync(TMP, { recursive: true });

let hechos = 0, fallos = 0;
function comprueba(nombre, cond, detalle) {
  if (cond) { hechos++; console.log("  ok   " + nombre + (detalle ? " — " + detalle : "")); }
  else { fallos++; console.log("  FALLA " + nombre + (detalle ? " — " + detalle : "")); }
}
function falta(que) {
  console.error("falta " + que);
  process.exit(2);
}
if (!fs.existsSync(DRIVER)) falta("GECKODRIVER con el binario de geckodriver");
if (!JAR) falta("ANDROID_JAR con la ruta al android.jar del SDK");
if (!fs.existsSync(JAR)) falta("ANDROID_JAR: no existe " + JAR);
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// Este arnés jura la compilación completa, así que el jar es requisito y no un aviso que deja
// la prueba en verde. La comprobación de red cubre lo que en Chromium mira prueba-sitio.js.
const ORIGEN = new URL(URL_PAGINA);
const esAjena = (url) => {
  try {
    const u = new URL(String(url), URL_PAGINA);
    return ["http:", "https:", "ws:", "wss:"].includes(u.protocol) && u.host !== ORIGEN.host;
  } catch (e) { return true; }
};
// W3C no ofrece un "script de inicio" como CDP: se inyecta en cuanto el documento definitivo
// (tras la recarga del service worker) está listo, antes de cualquier acción que toque red.
// Las peticiones HTTP de la carga inicial se cubren al final con Resource Timing.
const INSTRUMENTAR_RED = `return (() => {
  if (window.__redInstrumentada) return true;
  window.__redInstrumentada = true;
  window.__redAjena = [];
  const Nativa = window.WebSocket;
  window.WebSocket = class extends Nativa {
    constructor(url, protocolos) {
      window.__redAjena.push(String(url));
      super(url, protocolos);
    }
  };
  const fetchNativo = window.fetch;
  window.fetch = function (entrada, opciones) {
    const url = (typeof entrada === "string" || entrada instanceof URL) ? String(entrada)
      : (entrada && entrada.url) || "";
    if (url) window.__redAjena.push(url);
    return fetchNativo.call(window, entrada, opciones);
  };
  return true;
})();`;

const sitio = path.resolve(process.env.SITIO_DIR || path.join(__dirname, "..", "sitio"));
const servidor = spawn(process.execPath, [path.join(__dirname, "servidor-estatico.js"), String(PUERTO)], {
  cwd: __dirname, env: { ...process.env, SITIO_DIR: sitio, ANDROID_JAR: JAR }, stdio: "ignore",
});
const driver = spawn(DRIVER, ["--port", String(DRIVER_PORT)], { stdio: "ignore" });
function apagar() {
  try { driver.kill("SIGKILL"); } catch (e) { /* */ }
  try { servidor.kill("SIGKILL"); } catch (e) { /* */ }
}
process.on("exit", apagar);

async function wd(method, ruta, cuerpo) {
  const respuesta = await fetch(BASE + ruta, {
    method, headers: { "Content-Type": "application/json" },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const datos = await respuesta.json().catch(() => ({}));
  if (!respuesta.ok) throw new Error(method + " " + ruta + ": " + JSON.stringify(datos).slice(0, 300));
  return datos.value !== undefined ? datos.value : datos;
}

(async () => {
  for (let i = 0; i < 60; i++) {
    try { await wd("GET", "/status"); break; } catch (e) { await esperar(250); }
  }
  const sesion = await wd("POST", "/session", {
    capabilities: {
      alwaysMatch: {
        browserName: "firefox",
        webSocketUrl: true,
        "moz:firefoxOptions": { binary: FIREFOX, args: ["-headless"] },
      },
    },
  });
  const id = sesion.sessionId || (sesion.session && sesion.session.sessionId) || sesion.value?.sessionId;
  if (!id) throw new Error("geckodriver no devolvió sessionId: " + JSON.stringify(sesion).slice(0, 300));
  const S = "/session/" + id;
  await wd("POST", S + "/timeouts", { script: 180000, "page load": 180000 });
  const js = async (expresion, args = []) =>
    wd("POST", S + "/execute/sync", { script: expresion, args });

  // WebDriver BiDi conserva las excepciones de módulos que ocurren durante la carga inicial,
  // antes de que el arnés pueda ejecutar window.onerror. Son diagnósticos del navegador; no
  // cambian la página ni convierten una carga rota en una aprobación.
  const logsFirefox = [];
  const bidiUrl = sesion.capabilities && sesion.capabilities.webSocketUrl;
  let bidi = null;
  if (bidiUrl && typeof WebSocket === "function") {
    bidi = new WebSocket(bidiUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("WebDriver BiDi no abrió")), 5000);
      bidi.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
      bidi.addEventListener("error", () => { clearTimeout(timer); reject(new Error("WebDriver BiDi falló al abrir")); }, { once: true });
    });
    let respuestaSuscripcion;
    const recibida = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("WebDriver BiDi no confirmó la suscripción")), 5000);
      bidi.addEventListener("message", function esperarConfirmacion(evento) {
        let mensaje;
        try { mensaje = JSON.parse(evento.data); } catch (e) { return; }
        if (mensaje.id !== 1) return;
        bidi.removeEventListener("message", esperarConfirmacion);
        clearTimeout(timer);
        if (mensaje.error) reject(new Error(mensaje.message || mensaje.error));
        else resolve(mensaje);
      });
    });
    bidi.addEventListener("message", (evento) => {
      let mensaje;
      try { mensaje = JSON.parse(evento.data); } catch (e) { return; }
      if (mensaje.method === "log.entryAdded" || mensaje.method === "script.exceptionThrown") {
        const detalle = mensaje.params || {};
        logsFirefox.push({ method: mensaje.method, text: detalle.text || detalle.exception?.text || "",
          level: detalle.level || "", source: detalle.source?.realm || detalle.source?.context || "" });
      }
    });
    bidi.send(JSON.stringify({ id: 1, method: "session.subscribe",
      params: { events: ["log.entryAdded", "script.exceptionThrown"] } }));
    respuestaSuscripcion = await recibida;
    void respuestaSuscripcion;
  }

  await wd("POST", S + "/url", { url: URL_PAGINA });
  let estado = null;
  for (let i = 0; i < 80; i++) {
    try {
      estado = await js(`return {
        // WebDriver ejecuta el cuerpo en su propio wrapper. Firefox no siempre resuelve las
        // propiedades de Window como identificadores léxicos (correr, hospedador); usa
        // explícitamente la superficie pública que pestana.js instala en window.
        listo: !!document.getElementById("codigo") && typeof window.correr === "function" &&
          !!window.hospedador,
        aislada: crossOriginIsolated,
        controlado: !!navigator.serviceWorker.controller,
        recarga: sessionStorage.getItem("apkc-coi-reintento")
      }`);
      if (estado.listo && estado.aislada) break;
    } catch (e) { /* aún carga o se está recargando */ }
    await esperar(500);
  }
  comprueba("Firefox se recargó sola y el SW le dio crossOriginIsolated",
    estado && estado.listo && estado.aislada && estado.controlado && estado.recarga === "1",
    JSON.stringify(estado));
  if (!estado || !estado.listo) {
    console.error("Firefox no expuso la API de inicio; errores del navegador: " +
      JSON.stringify(logsFirefox).slice(0, 4000));
    throw new Error("el módulo principal no terminó de instalar window.correr/window.hospedador");
  }
  comprueba("el arnés instrumenta WebSocket y fetch en Firefox", await js(INSTRUMENTAR_RED) === true);

  const opfs = await js(`return (async () => {
    const h = window.hospedador;
    if (!h) throw new Error("window.hospedador aún no está disponible");
    const a = new Uint8Array([7, 8, 9]);
    const r = await h.escribir("/sdk/prueba-firefox.bin", a);
    const leido = await h.leer("/sdk/prueba-firefox.bin");
    await h.limpiar("/sdk/prueba-firefox.bin");
    return { escrito: r.tipo, bytes: leido.bytes ? leido.bytes.length : 0 };
  })()`);
  comprueba("el worker escribe y lee OPFS en Firefox", opfs.bytes === 3, JSON.stringify(opfs));

  // El servidor de desarrollo sirve el jar en /android-jar del mismo origen; así no hay que
  // meter 26 MB en base64 por el protocolo de WebDriver, que se ahoga con ese cuerpo.
  const Jur = await js(`return (async () => {
    await window.ponerJarDeUrl("/android-jar");
    const aviso = document.getElementById("estado-jar");
    for (let i = 0; i < 120; i++) {
      if (/android\\.jar listo/.test(aviso.textContent)) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    const bytes = await window.hospedador.bytes("/sdk/android.jar");
    return { bytes: bytes ? bytes.length : 0 };
  })()`);
  comprueba("el android.jar entra en OPFS en Firefox", Jur.bytes > 1000000, JSON.stringify(Jur));

  const compilado = await js(`return (async () => {
    const h = window.hospedador;
    await h.limpiar("/proyecto");
    await window.correr(["create", "/proyecto"]);
    await window.compilarDebug();
    const apk = await h.bytes("/proyecto/build/app.apk");
    return { bytes: apk ? apk.length : 0,
      veredicto: document.getElementById("estado-verificacion").textContent };
  })()`);
  comprueba("compila y firma entero en Firefox",
    compilado.bytes > 5000 && /v1 \(JAR signing\): ok/.test(compilado.veredicto),
    JSON.stringify(compilado).slice(0, 240));

  // `__redAjena` ve los sockets y los fetch que hicimos en las acciones anteriores; Resource
  // Timing cubre las peticiones HTTP de la carga inicial, que ocurrieron antes de inyectar.
  const red = await js(`return {
    ajena: window.__redAjena || [],
    cargas: performance.getEntriesByType("resource").map((e) => e.name)
  }`);
  const fuera = [...(red.ajena || []), ...(red.cargas || [])].filter(esAjena);
  comprueba("Firefox no pide nada fuera del origen", fuera.length === 0,
    JSON.stringify([...new Set(fuera)].slice(0, 4)));

  await wd("DELETE", S);
  try { if (bidi) bidi.close(); } catch (e) { /* sesión ya cerrada */ }
  console.log(hechos + " comprobaciones bien, " + fallos + " mal");
  process.exit(fallos ? 1 : 0);
})().catch((e) => {
  console.error("la prueba no terminó: " + (e && e.message ? e.message : String(e)));
  process.exit(1);
});
