// Sonda CDP del frente G (O9): falsa si la foto del editor aparece en el ImageView del modelo
// que publica `apkc preview`. No es el gate: no construye wasm, no firma y no toca OPFS.
//
// Levanta un servidor estático propio con COOP/COEP sobre una copia del directorio indicado y
// conduce chromium headless por CDP. Pinta los JSON que `medir.sh` dejó en la caché con el pintor
// REAL (`vista-previa.js`) y lee los píxeles del rect del ImageView; la foto sembrada es roja a la
// izquierda, verde a la derecha y azul en la franja central, así que no hace falta fiarse de un
// rótulo ni de una métrica: o están esos colores dentro del rect, o no están.
//
// Uso: node sonda-imagen.js [--directorio=<ruta>] [--cache=<ruta>]
// Salida: una línea PASS/FAIL por caso, el veredicto `[origen]` con cero peticiones ajenas y las
// capturas bajo <cache>/capturas/. Todos los temporales viven en disco, nunca en /tmp.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { crearDetectorOrigen } from "./origen-seguro.js";

function opcion(nombre, defecto) {
  const buscado = "--" + nombre + "=";
  const encontrado = process.argv.find((a) => a.startsWith(buscado));
  return encontrado ? encontrado.slice(buscado.length) : defecto;
}

const DIRECTORIO = path.resolve(opcion("directorio", "."));
const CACHE = path.resolve(opcion("cache", path.join(
  process.env.HOME || "/home/leonisauro", ".cache", "apkc-web", "xml-g")));
const CAPTURAS = path.join(CACHE, "capturas");
fs.mkdirSync(CAPTURAS, { recursive: true });

const MIMOS = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json",
};
const SITIO = path.join(CACHE, "sitio-sonda-" + process.pid);
const PERFIL = path.join(CACHE, "perfil-sonda-" + process.pid);
fs.rmSync(SITIO, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
fs.rmSync(PERFIL, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
fs.cpSync(DIRECTORIO, SITIO, {
  recursive: true,
  filter: (origen) => !/(^|\/)\.git(\/|$)/.test(origen),
});
// Página mínima del mismo origen: carga los módulos reales del pintor sin arrancar el worker ni
// el service worker de la aplicación, que aquí no intervienen en el modelo ni en los píxeles.
fs.writeFileSync(path.join(SITIO, "sonda-imagen.html"),
  "<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\"><title>sonda imagen</title>" +
  "</head><body style=\"margin:0;background:#fff\"><canvas id=\"lienzo\"></canvas></body></html>");

const esperar = (ms) => new Promise((resuelve) => setTimeout(resuelve, ms));
const CHROME = process.env.CHROME_BIN || "/usr/bin/chromium";
const CANDIDATOS_LIBS = [
  process.env.SHIMLIB,
  path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web-gate-final", "shimlib"),
  path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web", "shimlib"),
].filter((r) => r && fs.existsSync(r));
const LIBS = CANDIDATOS_LIBS.find((r) => fs.existsSync(path.join(r, "libsimdutf.so.36"))) || "";
const ENTORNO_NAVEGADOR = {
  ...process.env,
  LD_LIBRARY_PATH: LIBS
    ? (process.env.LD_LIBRARY_PATH ? process.env.LD_LIBRARY_PATH + ":" : "") + LIBS
    : (process.env.LD_LIBRARY_PATH || ""),
};

const servidor = http.createServer((peticion, respuesta) => {
  const url = (peticion.url || "/").split("?")[0];
  const relativa = decodeURIComponent(url === "/" ? "/sonda-imagen.html" : url);
  respuesta.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  respuesta.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
  respuesta.setHeader("X-Content-Type-Options", "nosniff");
  respuesta.setHeader("Referrer-Policy", "no-referrer");
  respuesta.setHeader("Cache-Control", "no-store");
  const fichero = path.resolve(SITIO, "." + relativa);
  if (!fichero.startsWith(SITIO + path.sep) || !fs.existsSync(fichero) || fs.statSync(fichero).isDirectory()) {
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
const URL_PAGINA = ORIGEN + "/sonda-imagen.html";
const detectorOrigen = crearDetectorOrigen(() => ORIGEN);

const navegador = spawn(CHROME, [
  "--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu",
  "--disable-dev-shm-usage", "--remote-allow-origins=*",
  "--no-first-run", "--disable-extensions", "--disable-sync",
  "--window-size=900,760",
  "--user-data-dir=" + PERFIL, "--remote-debugging-port=0", URL_PAGINA,
], { stdio: ["ignore", "pipe", "pipe"], env: ENTORNO_NAVEGADOR });
let salidaNavegador = "";
navegador.stderr.on("data", (d) => { salidaNavegador += d.toString(); });

function apagar() {
  try { navegador.kill("SIGKILL"); } catch (e) { /* ya murió */ }
  try { servidor.close(); } catch (e) { /* ya cerró */ }
  try { fs.rmSync(PERFIL, { recursive: true, force: true, maxRetries: 5 }); } catch (e) { /* perfil en uso */ }
  try { fs.rmSync(SITIO, { recursive: true, force: true, maxRetries: 5 }); } catch (e) { /* copia en uso */ }
}
process.on("exit", apagar);

function puertoDevtools() {
  try {
    const numero = Number(fs.readFileSync(path.join(PERFIL, "DevToolsActivePort"), "utf8").split("\n")[0].trim());
    return Number.isFinite(numero) && numero > 0 ? numero : null;
  } catch (e) { return null; }
}

async function objetivo() {
  for (let i = 0; i < 80; i++) {
    if (navegador.exitCode !== null) {
      throw new Error("chromium cerró antes del debugger:\n" + salidaNavegador.slice(0, 900));
    }
    const puerto = puertoDevtools();
    if (puerto) {
      try {
        const lista = await (await fetch("http://127.0.0.1:" + puerto + "/json/list")).json();
        const pagina = lista.find((t) => t.type === "page" && t.url.startsWith(ORIGEN));
        if (pagina) return pagina;
      } catch (e) { /* todavía no escucha */ }
    }
    await esperar(250);
  }
  throw new Error("chromium no subió el debugger:\n" + salidaNavegador.slice(0, 900));
}

const conPlazo = (promesa, ms, de) => Promise.race([
  promesa,
  esperar(ms).then(() => { throw new Error("plazo de " + ms + " ms agotado en: " + de); }),
]);

const objetivoPagina = await objetivo();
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
  detectorOrigen.registrar(mensaje);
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
  return respuesta.result.result.value;
};
await exec("Page.enable");
await exec("Network.enable");
await exec("Runtime.enable");
// La navegación inicial todavía puede estar en `about:blank`: un `import()` relativo al documento
// fallaría allí aunque el servidor ya esté sirviendo. Esperar a que el documento propio esté listo
// fija la base de los módulos antes de tocar el pintor.
for (let i = 0; i < 80; i++) {
  const listo = await evaluar(`return document.readyState === "complete" && location.origin === ${JSON.stringify(ORIGEN)};`);
  if (listo) break;
  await esperar(100);
}

const capturar = async (nombre) => {
  const respuesta = await exec("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const datos = respuesta.result && respuesta.result.data;
  if (!datos) return "sin captura";
  const fichero = path.join(CAPTURAS, nombre);
  fs.writeFileSync(fichero, Buffer.from(datos, "base64"));
  return fichero;
};

// Pinta un JSON del emulador en el canvas con el pintor real y devuelve lo que hay dentro del rect
// del ImageView: los colores de la foto sembrada y el rect escalado. No se inventa ningún byte:
// si el modelo trae `imagen`, el pintor la dibuja; si no la trae, el rect queda con el fondo.
async function pintarYMedir(modelo) {
  return evaluar(`
    const vp = await import("/vista-previa.js");
    const modelo = ${JSON.stringify(modelo)};
    const lienzo = document.getElementById("lienzo");
    lienzo.style.width = "360px";
    lienzo.style.height = "640px";
    const pintado = vp.pintarModelo(lienzo, modelo, { ancho: 360, alto: 640 });
    const rect = vp.rectsEscalados(modelo, 360, 640).find((r) => r.id === "id/foto");
    if (!rect) return { error: "sin rect para id/foto", datos: lienzo.dataset.nodos || "" };
    const ctx = lienzo.getContext("2d");
    const pix = (x, y) => {
      const d = ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data;
      return [d[0], d[1], d[2], d[3]];
    };
    const izq = pix(rect.x + rect.ancho * 0.25, rect.y + rect.alto * 0.25);
    const der = pix(rect.x + rect.ancho * 0.75, rect.y + rect.alto * 0.25);
    const franja = pix(rect.x + rect.ancho * 0.5, rect.y + rect.alto * 0.44);
    return { rect: { x: rect.x, y: rect.y, ancho: rect.ancho, alto: rect.alto },
      lienzo: { ancho: lienzo.width, alto: lienzo.height },
      imagenEnModelo: !!(function buscar(n) {
        if (!n || typeof n !== "object") return false;
        if (n.id === "id/foto" && n.imagen) return true;
        for (const h of (n.hijos || [])) if (buscar(h)) return true;
        return false;
      })(modelo.raiz),
      izq, der, franja, pintado: !!pintado, datos: lienzo.dataset.nodos || "" };
  `);
}

const rojo = (p) => p && p[0] > 150 && p[1] < 90 && p[2] < 90;
const verde = (p) => p && p[1] > 120 && p[0] < 100 && p[2] < 100;
const azul = (p) => p && p[2] > 140 && p[0] < 100 && p[1] < 110;

// `formato-jpg` es el caso que reproduce la queja: el APK SÍ trae res/drawable/foto.jpg y el
// build terminó bien, pero el modelo no publica `imagen` porque el decodificador de Go solo lee PNG.
const CASOS = [
  { nombre: "con-imagen", imagen: true, foto: true },
  { nombre: "sin-recompilar", imagen: false, foto: false },
  { nombre: "formato-jpg", imagen: false, foto: false },
];
let fallos = 0;
for (const caso of CASOS) {
  const nombre = caso.nombre;
  const fichero = path.join(CACHE, "modelo-" + nombre + ".json");
  if (!fs.existsSync(fichero)) {
    console.log("FAIL " + nombre + " — falta " + fichero);
    fallos++;
    continue;
  }
  const modelo = JSON.parse(fs.readFileSync(fichero, "utf8"));
  const medido = await pintarYMedir(modelo);
  const foto = rojo(medido.izq) && verde(medido.der) && azul(medido.franja);
  const ok = !medido.error && medido.imagenEnModelo === caso.imagen && foto === caso.foto;
  if (!ok) fallos++;
  const captura = await capturar("imagen-" + nombre + ".png");
  console.log((ok ? "PASS " : "FAIL ") + nombre + " — imagenEnModelo=" + medido.imagenEnModelo +
    " fotoEnRect=" + foto + " rect=" + JSON.stringify(medido.rect) +
    " izq=" + JSON.stringify(medido.izq) + " der=" + JSON.stringify(medido.der) +
    " franja=" + JSON.stringify(medido.franja) + " captura=" + captura +
    (medido.error ? " error=" + medido.error : ""));
}

const origenLimpio = detectorOrigen.informar();
if (!origenLimpio) fallos++;
try { conexion.close(); } catch (e) { /* ya cerró */ }
console.log(fallos === 0 ? "sonda-imagen: todo en orden" : "sonda-imagen: " + fallos + " fallo(s)");
process.exit(fallos === 0 ? 0 : 1);
