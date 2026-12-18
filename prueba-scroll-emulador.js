// Prueba CDP del desplazamiento del emulador, sin gates y sin binario de wasm: conduce chromium
// por debugger sobre un puerto efímero (nunca el 8791 del preview), siembra un modelo del Gestor
// con veinte filas y comprueba que una rueda sobre el canvas cambia lo pintado, que el tope se
// aclampa al contenido y que un clic posterior pulsa la fila que se VE, no la que había debajo.
// El hospedador se sustituye por una respuesta con el mismo modelo: es montaje de la prueba, no
// un cambio del producto, y evita levantar el worker de wasm.
//
// uso: node prueba-scroll-emulador.js
// salida: una línea por comprobación, código 0 solo si todas pasan.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { crearDetectorOrigen } from "./origen-seguro.js";

const DIRECTORIO = path.resolve(path.dirname(new URL(import.meta.url).pathname));
const CACHE = path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web",
  "apps-instaladas-pagina");
fs.mkdirSync(CACHE, { recursive: true });
const PERFIL = path.join(CACHE, "scroll-perfil-" + process.pid);
fs.rmSync(PERFIL, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });

const MIMOS = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json",
};
const WASM_EXEC = "globalThis.Go = globalThis.Go || function Go() {};\n";
const SW_INERTE = "self.addEventListener('install', function (e) { self.skipWaiting(); });\n" +
  "self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });\n";
const servidor = http.createServer((peticion, respuesta) => {
  const url = (peticion.url || "/").split("?")[0];
  const relativa = decodeURIComponent(url === "/" ? "/index.html" : url);
  respuesta.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  respuesta.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
  respuesta.setHeader("X-Content-Type-Options", "nosniff");
  respuesta.setHeader("Cache-Control", "no-store");
  if (relativa === "/wasm_exec.js") {
    respuesta.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
    return void respuesta.end(WASM_EXEC);
  }
  if (relativa === "/sw.js") {
    respuesta.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
    return void respuesta.end(SW_INERTE);
  }
  const fichero = path.resolve(DIRECTORIO, "." + relativa);
  if (!fichero.startsWith(DIRECTORIO + path.sep) || !fs.existsSync(fichero) ||
      fs.statSync(fichero).isDirectory()) {
    respuesta.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return void respuesta.end("no existe\n");
  }
  respuesta.writeHead(200, { "Content-Type": MIMOS[path.extname(fichero)] || "application/octet-stream" });
  respuesta.end(fs.readFileSync(fichero));
});
servidor.listen(0, "127.0.0.1");
await new Promise((resuelve) => servidor.once("listening", resuelve));
const PUERTO = servidor.address().port;
const ORIGEN = "http://127.0.0.1:" + PUERTO;
const detector = crearDetectorOrigen(() => ORIGEN);

const CHROME = process.env.CHROME_BIN || "/usr/bin/chromium";
const CANDIDATOS_LIBS = [
  process.env.SHIMLIB,
  path.join(CACHE, "shimlib"),
  path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web", "chromium-libs"),
  path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web", "shimlib"),
].filter((r) => r && fs.existsSync(r));
const LIBS = CANDIDATOS_LIBS.find((r) => fs.existsSync(path.join(r, "libsimdutf.so.36"))) || "";
const navegador = spawn(CHROME, [
  "--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu",
  "--disable-dev-shm-usage", "--remote-allow-origins=*", "--no-first-run",
  "--disable-extensions", "--disable-sync", "--window-size=1280,900",
  "--user-data-dir=" + PERFIL, "--remote-debugging-port=0", ORIGEN + "/index.html",
], { stdio: ["ignore", "pipe", "pipe"], env: {
  ...process.env,
  LD_LIBRARY_PATH: LIBS ? LIBS + (process.env.LD_LIBRARY_PATH ? ":" + process.env.LD_LIBRARY_PATH : "")
    : (process.env.LD_LIBRARY_PATH || ""),
} });
let salidaNavegador = "";
navegador.stderr.on("data", (d) => { salidaNavegador += d.toString(); });
const esperar = (ms) => new Promise((resuelve) => setTimeout(resuelve, ms));
const conPlazo = (promesa, ms, de) => Promise.race([
  promesa,
  esperar(ms).then(() => { throw new Error("plazo de " + ms + " ms agotado en: " + de); }),
]);

function apagar() {
  try { navegador.kill("SIGKILL"); } catch (e) { /* ya murió */ }
  try { servidor.close(); } catch (e) { /* ya cerró */ }
  try { fs.rmSync(PERFIL, { recursive: true, force: true, maxRetries: 5 }); } catch (e) { /* en uso */ }
}
process.on("exit", apagar);

async function objetivo() {
  for (let i = 0; i < 80; i++) {
    if (navegador.exitCode !== null) {
      throw new Error("chromium cerró antes del debugger:\n" + salidaNavegador.slice(0, 800));
    }
    try {
      const puerto = Number(fs.readFileSync(path.join(PERFIL, "DevToolsActivePort"), "utf8")
        .split("\n")[0].trim());
      if (Number.isFinite(puerto) && puerto > 0) {
        const lista = await (await fetch("http://127.0.0.1:" + puerto + "/json/list")).json();
        const pagina = lista.find((t) => t.type === "page" && t.url.startsWith(ORIGEN));
        if (pagina) return pagina;
      }
    } catch (e) { /* todavía no escucha */ }
    await esperar(250);
  }
  throw new Error("chromium no subió el debugger:\n" + salidaNavegador.slice(0, 800));
}

async function conectar(objetivoPagina) {
  const conexion = new WebSocket(objetivoPagina.webSocketDebuggerUrl);
  await new Promise((resuelve, rechaza) => {
    conexion.onopen = resuelve;
    conexion.onerror = () => rechaza(new Error("websocket de CDP falló"));
  });
  let correlativo = 0;
  const pendientes = new Map();
  conexion.addEventListener("message", (evento) => {
    const mensaje = JSON.parse(evento.data);
    if (mensaje.id && pendientes.has(mensaje.id)) {
      pendientes.get(mensaje.id)(mensaje);
      pendientes.delete(mensaje.id);
    }
    detector.registrar(mensaje);
  });
  const exec = (method, params) => new Promise((resuelve) => {
    const id = ++correlativo;
    pendientes.set(id, resuelve);
    conexion.send(JSON.stringify({ id, method, params: params || {} }));
  });
  const evaluar = async (cuerpo) => {
    const respuesta = await conPlazo(exec("Runtime.evaluate", {
      expression: "(async () => {" + cuerpo + "})()",
      awaitPromise: true, returnByValue: true,
    }), 60000, cuerpo.slice(0, 90).replace(/\s+/g, " "));
    const excepcion = respuesta.result && respuesta.result.exceptionDetails;
    if (excepcion) {
      throw new Error(String((excepcion.exception && excepcion.exception.description) ||
        excepcion.text || "excepción en la página").slice(0, 500));
    }
    return respuesta.result && respuesta.result.result ? respuesta.result.result.value : undefined;
  };
  await exec("Page.enable");
  await exec("Network.enable");
  await exec("Runtime.enable");
  return { exec, evaluar, cerrar: () => { try { conexion.close(); } catch (e) { /* cerrada */ } } };
}

let fallos = 0;
const comprueba = (nombre, bien, detalle) => {
  console.log((bien ? "  ok  " : " FALLO ") + nombre + (detalle ? " — " + detalle : ""));
  if (!bien) fallos++;
};

try {
  const pagina = await objetivo();
  const cdp = await conectar(pagina);
  const { exec, evaluar } = cdp;
  await exec("Emulation.setDeviceMetricsOverride", {
    width: 1280, height: 900, deviceScaleFactor: 1, mobile: false,
  });
  let listo = false;
  for (let i = 0; i < 100; i++) {
    try {
      listo = await evaluar(`return document.readyState === "complete" &&
        typeof window.PREVIA_PANEL === "object" &&
        typeof window.PREVIA_PANEL.estado === "function";`);
      if (listo) break;
    } catch (e) { /* contexto recién recargado */ }
    await esperar(200);
  }
  comprueba("la página cargó con el panel del emulador", listo);
  if (!listo) throw new Error("sin panel: no se puede sembrar el modelo");

  const sembrado = await evaluar(`
    document.querySelector('nav.actividad button[data-vista="pestana"]').click();
    document.getElementById("previa-modo-emulador").click();
    const vp = await import("/vista-previa.js");
    const filas = Array.from({ length: 20 }, (_, i) => ({
      tipo: "c.b", texto: "fila " + i, rect: { x: 0, y: i * 48, ancho: 360, alto: 48 },
    }));
    const modelo = {
      paquete: "com.ejemplo.gestor", pantalla: { x: 0, y: 0, ancho: 360, alto: 640 },
      aproximado: true, nodos: filas.length,
      raiz: { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
        { tipo: "ListView", id: "id/list", rect: { x: 0, y: 0, ancho: 360, alto: 640 },
          hijos: filas },
      ] },
      ejecucion: { actividad: ".Main", metodo: "onCreate", interacciones: 0,
        oyentes: filas.map((_, i) => ({ idRef: "id/list:" + i })), capturas: [], consola: [] },
    };
    window.__modeloScroll = modelo;
    window.__argvScroll = [];
    const h = window.hospedador;
    h.cwd = async () => ({ tipo: "ok" });
    h.leer = async () => ({ tipo: "error", error: "sin opener en la sonda" });
    h.escribir = async () => ({ tipo: "error", error: "sin opener en la sonda" });
    h.ejecutar = async (argv) => {
      window.__argvScroll.push(argv.slice());
      return { tipo: "terminado", codigo: 0, consola: JSON.stringify(modelo) + "\\n" };
    };
    vp.pintarVistaPrevia(modelo);
    await new Promise((resuelve) => setTimeout(resuelve, 200));
    const lienzo = document.getElementById("previa-lateral-canvas");
    const caja = lienzo.getBoundingClientRect();
    return { ancho: caja.width, alto: caja.height, x: caja.left + caja.width / 2,
      y: caja.top + caja.height / 2, desplazamiento: lienzo.dataset.desplazamiento,
      imagen: lienzo.toDataURL().length, espacio: lienzo.__espacio,
      tope: vp.maxDesplazamiento(modelo) };
  `);
  comprueba("el canvas del emulador está visible y mide", sembrado.ancho > 0 && sembrado.alto > 0,
    JSON.stringify({ ancho: sembrado.ancho, alto: sembrado.alto }));
  comprueba("el modelo desborda y tiene tope medido", sembrado.tope === 320, String(sembrado.tope));

  const rueda = await evaluar(`
    const lienzo = document.getElementById("previa-lateral-canvas");
    return { antes: lienzo.dataset.desplazamiento, imagen: lienzo.toDataURL() };
  `);
  await exec("Input.dispatchMouseEvent", {
    type: "mouseWheel", x: sembrado.x, y: sembrado.y, deltaX: 0,
    deltaY: 96 * (sembrado.alto / 640), button: "none", buttons: 0,
  });
  await esperar(250);
  const trasRueda = await evaluar(`
    const lienzo = document.getElementById("previa-lateral-canvas");
    return { despues: lienzo.dataset.desplazamiento, imagen: lienzo.toDataURL(),
      rects: (await import("/previa-panel.js")).oyenteEnPunto(
        window.__modeloScroll, lienzo.__espacio.ancho, lienzo.__espacio.alto,
        lienzo.__espacio.ancho / 2, 72 * lienzo.__espacio.alto / 640,
        Number(lienzo.dataset.desplazamiento)) };
  `);
  const corrido = Number(trasRueda.despues) - Number(rueda.antes);
  comprueba("la rueda desplaza el lienzo en dp", corrido === 96,
    rueda.antes + " -> " + trasRueda.despues);
  comprueba("la rueda cambia lo que se pinta", rueda.imagen !== trasRueda.imagen);
  comprueba("tras la rueda el hit-test cae en la fila visible",
    !!trasRueda.rects && trasRueda.rects.idRef === "id/list:3",
    JSON.stringify(trasRueda.rects && trasRueda.rects.idRef));

  // Un clic real en la posición de la fila 3 ya desplazada: el guion tiene que llevar su idRef.
  const punto = await evaluar(`
    const caja = document.getElementById("previa-lateral-canvas").getBoundingClientRect();
    return { x: caja.left + caja.width / 2, y: caja.top + caja.height * (72 / 640) };
  `);
  await exec("Input.dispatchMouseEvent", {
    type: "mousePressed", x: punto.x, y: punto.y, button: "left", buttons: 1, clickCount: 1,
  });
  await exec("Input.dispatchMouseEvent", {
    type: "mouseReleased", x: punto.x, y: punto.y, button: "left", buttons: 0, clickCount: 1,
  });
  await esperar(350);
  const argv = await evaluar("return window.__argvScroll;");
  comprueba("el clic posterior envía --pulsar id/list:3",
    Array.isArray(argv) && argv.some((a) => a.includes("--pulsar") && a.includes("id/list:3")),
    JSON.stringify(argv));

  const origenInfo = detector.informe();
  comprueba("ninguna petición sale del origen", origenInfo.limpio,
    JSON.stringify({ observadas: origenInfo.observadas, ajenas: origenInfo.ajenas }));
  cdp.cerrar();
} catch (e) {
  console.log(" FALLO " + String((e && e.message) || e));
  fallos++;
}

console.log(fallos ? "scroll emulador: " + fallos + " fallos" : "scroll emulador: todo en orden");
process.exit(fallos ? 1 : 0);
