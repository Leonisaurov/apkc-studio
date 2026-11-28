// Sonda CDP del frente G (O9): falsa si la foto del editor aparece en el ImageView del modelo
// que publica `apkc preview`. No es el gate: no construye wasm, no firma con oráculos y no usa el
// servidor de la aplicación.
//
// Levanta un servidor estático propio con COOP/COEP sobre una copia del directorio indicado y
// conduce chromium headless por CDP. Cinco casos: los tres JSON que `medir.sh` dejó en la caché,
// pintados con el pintor REAL (`vista-previa.js`); la importación de un JPG real por la ficha del
// editor, compilada con el `apkc` nativo de la caché; y el aviso de «Usar última APK» cuando el
// proyecto es más reciente que la copia guardada. La foto sembrada es roja a la izquierda, verde a
// la derecha y azul en la franja central, así que no hace falta fiarse de un rótulo ni de una
// métrica: o están esos colores dentro del rect, o no están.
//
// Uso: node sonda-imagen.js [--directorio=<ruta>] [--cache=<ruta>]
// Salida: una línea PASS/FAIL por caso, el veredicto `[origen]` con cero peticiones ajenas y las
// capturas bajo <cache>/capturas/. Todos los temporales viven en disco, nunca en /tmp.
import { spawn, spawnSync } from "node:child_process";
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
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
  ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json",
  ".xml": "text/xml; charset=utf-8", ".txt": "text/plain; charset=utf-8",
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

// Los dos casos de interfaz cargan la página completa. El service worker se sustituye por uno
// inerte y `wasm_exec.js` por un Go vacío: ningún caso levanta el worker ni ejecuta wasm, así que
// no hace falta ningún binario servido y no se cachea nada entre casos.
const WASM_EXEC = "globalThis.Go = globalThis.Go || function Go() {};\n";
const SW_INERTE = "self.addEventListener('install', function (e) { self.skipWaiting(); });\n" +
  "self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });\n";
const servidor = http.createServer((peticion, respuesta) => {
  const url = (peticion.url || "/").split("?")[0];
  const relativa = decodeURIComponent(url === "/" ? "/sonda-imagen.html" : url);
  respuesta.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  respuesta.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
  respuesta.setHeader("X-Content-Type-Options", "nosniff");
  respuesta.setHeader("Referrer-Policy", "no-referrer");
  respuesta.setHeader("Cache-Control", "no-store");
  if (relativa === "/wasm_exec.js") {
    respuesta.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
    return void respuesta.end(WASM_EXEC);
  }
  if (relativa === "/sw.js") {
    respuesta.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
    return void respuesta.end(SW_INERTE);
  }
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
    let lienzo = document.getElementById("lienzo");
    if (!lienzo) {
      // En la página completa no hay lienzo con este id: se añade uno sobre la interfaz para que
      // la captura enseñe lo mismo que se mide, sin depender de la posición del panel.
      lienzo = document.createElement("canvas");
      lienzo.id = "lienzo";
      document.body.appendChild(lienzo);
      lienzo.style.setProperty("position", "fixed", "important");
      lienzo.style.setProperty("left", "12px", "important");
      lienzo.style.setProperty("top", "12px", "important");
      lienzo.style.setProperty("z-index", "2147483647", "important");
    }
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

// --- casos de interfaz: importación real y aviso de copia vieja ---------------------------------
// Los mismos binarios y el mismo jar que `preparar-variantes.sh`; la compilación ocurre en node,
// fuera de la página, para no fingir un worker ni pedir wasm ajeno al origen.
const CASA = process.env.HOME || "/home/leonisauro";
const APKC = path.join(CASA, ".cache", "apkc-web", "apps-ejemplo", "apkc");
const PREVIEW = path.join(CASA, ".cache", "apkc-web", "apkc-preview");
const JAR = "/home/leonisauro/opt/android-sdk/platforms/android-34/android.jar";
const KS = path.join(CASA, ".cache", "apkc-web", "apps-ejemplo", "debug.keystore");
const URL_APP = ORIGEN + "/index.html";
const FIRMA_PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

async function paginaAplicacion() {
  await exec("Page.navigate", { url: URL_APP });
  for (let i = 0; i < 120; i++) {
    try {
      const listo = await evaluar(`
        const boton = document.getElementById("previa-usar-ultima");
        // El título del botón lo escribe actualizarUltima al final de iniciar: esperarlo evita
        // que una pasada de arranque todavía en vuelo borre después el aviso sembrado por la sonda.
        return !!document.getElementById("codigo") && typeof PREVIA_PANEL !== "undefined" &&
          typeof EDITOR !== "undefined" && typeof estadoPestana !== "undefined" &&
          document.readyState === "complete" && location.pathname === "/index.html" &&
          !!boton && /sha256|Todavía no hay/.test(boton.title || "");
      `);
      if (listo) return true;
    } catch (e) { /* el contexto anterior se fue con la navegación */ }
    await esperar(150);
  }
  return false;
}

// Conduce la ficha real del editor: elige el ImageView, entra en modo editar y dispara el change
// del input de imagen con un File JPEG de verdad. El hospedador espejo guarda lo que la página
// escribiría en OPFS para que node lo compile y lo pase por el preview real.
async function casoImportarJpg() {
  const listo = await paginaAplicacion();
  if (!listo) return resultadoFalso("importar-jpg", "la página completa no terminó de cargar");
  if (![APKC, PREVIEW, JAR, KS].every((r) => fs.existsSync(r))) {
    return resultadoFalso("importar-jpg", "faltan apkc, preview, jar o keystore de la caché");
  }
  const jpg = Array.from(fs.readFileSync(path.join(CACHE, "variantes", "foto.jpg")));
  const xml = fs.readFileSync(path.join(CACHE, "fixture", "res", "layout", "main.xml"), "utf8");
  const sembrado = await evaluar(`
    window.estadoPestana.ruta = "/proyecto/res/layout/main.xml";
    window.EDITOR.poner(${JSON.stringify(xml)});
    const h = window.hospedador;
    h.arbol = async () => ({ nodos: [] });
    h.texto = async () => "";
    h.leer = async () => ({ tipo: "ok", bytes: new Uint8Array(0) });
    h.bytes = async () => new Uint8Array(0);
    h.refrescar = async () => ({ tipo: "ok" });
    window.__sondaEscritos = {};
    h.escribir = async (ruta, datos) => {
      window.__sondaEscritos[ruta] = Array.from(new Uint8Array(datos));
      return { tipo: "ok" };
    };
    if (!PREVIA_PANEL.estado().visible) document.getElementById("previa-alternar").click();
    document.getElementById("previa-modo-vivo").click();
    await PREVIA_PANEL.refrescarVivo();
    const modelo = PREVIA_PANEL.modeloVivo();
    const buscar = (n, p) => {
      if (!n || typeof n !== "object") return null;
      if (n.tipo === "ImageView") return p;
      for (let i = 0; i < (n.hijos || []).length; i++) {
        const q = buscar(n.hijos[i], p.concat(i));
        if (q) return q;
      }
      return null;
    };
    const ruta = modelo ? buscar(modelo.raiz, []) : null;
    if (ruta) PREVIA_PANEL.seleccionar(ruta);
    document.getElementById("previa-modo-editar").click();
    const fichero = new File([new Uint8Array(${JSON.stringify(jpg)})], "foto.jpg",
      { type: "image/jpeg" });
    const transferencia = new DataTransfer();
    transferencia.items.add(fichero);
    const input = document.getElementById("previa-imagen-archivo");
    input.files = transferencia.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return { modelo: !!modelo, ruta, editando: PREVIA_PANEL.estado().editando,
      xml: window.EDITOR.texto().indexOf("@drawable/foto") >= 0 };
  `);
  let escritos = null;
  for (let i = 0; i < 80 && !escritos; i++) {
    escritos = await evaluar(`return window.__sondaEscritos && Object.keys(window.__sondaEscritos).length
      ? window.__sondaEscritos : null;`);
    if (!escritos) await esperar(100);
  }
  const entrada = escritos ? Object.entries(escritos)
    .find(([ruta]) => ruta.endsWith("/res/drawable/foto.png")) : null;
  if (!entrada) {
    return resultadoFalso("importar-jpg", "la ficha no escribió res/drawable/foto.png",
      { sembrado, escritos: escritos ? Object.keys(escritos) : null });
  }
  const png = Buffer.from(entrada[1]);
  const esPng = png.subarray(0, 8).equals(FIRMA_PNG);
  const proyecto = path.join(CACHE, "proy-importar-" + process.pid);
  fs.rmSync(proyecto, { recursive: true, force: true, maxRetries: 10 });
  fs.cpSync(path.join(CACHE, "fixture"), proyecto, { recursive: true });
  fs.rmSync(path.join(proyecto, "build"), { recursive: true, force: true, maxRetries: 10 });
  for (const nombre of fs.readdirSync(path.join(proyecto, "res", "drawable"))) {
    if (nombre !== "foto.png") fs.rmSync(path.join(proyecto, "res", "drawable", nombre));
  }
  fs.writeFileSync(path.join(proyecto, "res", "drawable", "foto.png"), png);
  const build = spawnSync(APKC, ["build", "--linker", "go", "--compiler", "go",
    "--android-jar", JAR, "--sdk-version", "34", "--codename", "14", "--keystore", KS],
  { cwd: proyecto, encoding: "utf8", timeout: 180000 });
  const apk = path.join(proyecto, "build", "app.apk");
  if (build.status !== 0 || !fs.existsSync(apk)) {
    return resultadoFalso("importar-jpg", "el build del PNG convertido falló",
      { sembrado, esPng, estado: build.status, salida: (build.stderr || build.stdout || "").slice(-600) });
  }
  const preview = spawnSync(PREVIEW, ["preview", apk], { encoding: "utf8", timeout: 60000 });
  let modelo = null;
  try { modelo = JSON.parse(preview.stdout); } catch (e) { /* no hay modelo legible */ }
  if (!modelo) {
    return resultadoFalso("importar-jpg", "apkc preview no devolvió modelo",
      { sembrado, esPng, salida: (preview.stderr || preview.stdout || "").slice(-600) });
  }
  const medido = await pintarYMedir(modelo);
  const foto = rojo(medido.izq) && verde(medido.der) && azul(medido.franja);
  const captura = await capturar("imagen-importar-jpg.png");
  const ok = sembrado.modelo && sembrado.ruta && sembrado.editando && sembrado.xml && esPng &&
    medido.imagenEnModelo === true && foto === true && !medido.error;
  const motivo = ok
    ? "JPG importado por la ficha, convertido a PNG, compilado y pintado en el ImageView"
    : "causa " + JSON.stringify({ sembrado, esPng, imagenEnModelo: medido.imagenEnModelo,
      foto, error: medido.error, rect: medido.rect });
  console.log((ok ? "PASS " : "FAIL ") + "importar-jpg — " + motivo +
    " png=" + png.length + " bytes ruta=" + entrada[0] +
    " izq=" + JSON.stringify(medido.izq) + " der=" + JSON.stringify(medido.der) +
    " franja=" + JSON.stringify(medido.franja) + " captura=" + captura);
  return { nombre: "importar-jpg", pasa: ok };
}

function resultadoFalso(nombre, motivo, medidas) {
  console.log("FAIL " + nombre + " — " + motivo + (medidas ? " medidas=" + JSON.stringify(medidas) : ""));
  return { nombre, pasa: false };
}

// Cambia un fichero del proyecto DESPUÉS de la ficha de la última apk y pulsa el botón real. El
// aviso tiene que estar antes y después de la orden, y la orden tiene que seguir siendo un preview
// sin compilar: el contrato del botón no se cambia para que el aviso parezca una recompilación.
async function casoAvisoApkVieja() {
  const listo = await paginaAplicacion();
  if (!listo) return resultadoFalso("aviso-apk-vieja", "la página completa no terminó de cargar");
  const sembrado = await evaluar(`
    const ahora = Date.now();
    const meta = { ruta: "/sdk/ultimo.apk", origen: "build/app.apk", bytes: 4,
      sha256: ${JSON.stringify("9".repeat(64))}, fecha: new Date(ahora - 120000).toISOString() };
    const h = window.hospedador;
    h.leer = async (ruta) => String(ruta).endsWith("ultimo.json")
      ? { tipo: "ok", bytes: new TextEncoder().encode(JSON.stringify(meta)) }
      : { tipo: "ok", bytes: new Uint8Array(0) };
    h.bytes = async (ruta) => String(ruta).endsWith("ultimo.apk")
      ? new Uint8Array([1, 2, 3, 4]) : new Uint8Array(0);
    h.arbol = async () => ({ nodos: [
      { ruta: "/proyecto/AndroidManifest.xml", dir: false, bytes: 5, mtimeMs: ahora + 60000 },
      { ruta: "/proyecto/build/app.apk", dir: false, bytes: 5, mtimeMs: ahora + 120000 },
    ] });
    h.cwd = async () => ({ tipo: "ok" });
    window.__sondaArgv = null;
    h.ejecutar = async (argv) => {
      window.__sondaArgv = argv.slice();
      return { tipo: "terminado", codigo: 0, consola: "" };
    };
    document.dispatchEvent(new CustomEvent("apkc:ultima-apk"));
    return { boton: !!document.getElementById("previa-usar-ultima") };
  `);
  // El oyente de `EVENTO_ULTIMA_APK` se instala al terminar `iniciar()`, que puede acabar después
  // de que la página esté lista. Reenviar el evento hasta que `actualizarUltima` pinte el aviso
  // falsifica las dos cosas a la vez: el evento y el contenido persistente del botón.
  let avisoAntes = null;
  for (let i = 0; i < 60 && !avisoAntes; i++) {
    avisoAntes = await evaluar(`
      const aviso = document.getElementById("previa-aviso-apk-vieja");
      if (aviso && !aviso.hidden) return { visible: true, texto: aviso.textContent };
      document.dispatchEvent(new CustomEvent("apkc:ultima-apk"));
      return null;
    `);
    if (!avisoAntes) await esperar(100);
  }
  // La vista Pantalla con el emulador abierto es donde el aviso tiene que verse de verdad; el
  // botón que se pulsa es el de esa superficie, no el del panel plegado del editor.
  await evaluar(`
    document.querySelector('.pestana-vista[data-vista="vista"]').click();
    document.getElementById("vista-modo-emulador").click();
    document.getElementById("vista-usar-ultima").click();
    return true;
  `);
  let argv = null;
  for (let i = 0; i < 80 && !argv; i++) {
    argv = await evaluar("return window.__sondaArgv;");
    if (!argv) await esperar(100);
  }
  const despues = await evaluar(`
    const leer = (id) => {
      const a = document.getElementById(id);
      return a ? { visible: !a.hidden, texto: a.textContent } : null;
    };
    const vista = leer("vista-aviso-apk-vieja");
    const elemento = document.getElementById("vista-aviso-apk-vieja");
    if (elemento && !elemento.hidden) elemento.scrollIntoView({ block: "center" });
    return { panel: leer("previa-aviso-apk-vieja"), vista };
  `);
  const captura = await capturar("imagen-aviso-apk-vieja.png");
  const visible = (a) => !!a && a.visible && /AndroidManifest\.xml/.test(a.texto) &&
    /sin compilar/.test(a.texto) && /Compilar/.test(a.texto);
  const sinCompilar = Array.isArray(argv) && argv[0] === "preview" &&
    !argv.includes("build") && argv[argv.length - 1] === "/sdk/ultimo.apk";
  const ok = sembrado.boton && visible(avisoAntes) && visible(despues.panel) &&
    visible(despues.vista) && sinCompilar;
  const motivo = ok
    ? "aviso persistente en las dos superficies; la orden sigue siendo preview sin build"
    : "argv=" + JSON.stringify(argv) + " antes=" + JSON.stringify(avisoAntes) +
      " despues=" + JSON.stringify(despues);
  console.log((ok ? "PASS " : "FAIL ") + "aviso-apk-vieja — " + motivo +
    " captura=" + captura);
  return { nombre: "aviso-apk-vieja", pasa: ok };
}

for (const caso of [await casoImportarJpg(), await casoAvisoApkVieja()]) {
  if (!caso.pasa) fallos++;
}

const origenLimpio = detectorOrigen.informar();
if (!origenLimpio) fallos++;
try { conexion.close(); } catch (e) { /* ya cerró */ }
console.log(fallos === 0 ? "sonda-imagen: todo en orden" : "sonda-imagen: " + fallos + " fallo(s)");
process.exit(fallos === 0 ? 0 : 1);
