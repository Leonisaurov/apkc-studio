// Sonda CDP del visor de solo lectura: falsa en chromium que una imagen, un SVG y los drawables se
// ven, que las esquinas y los gradientes pintan de verdad y que MIRAR no escribe nada. No es el
// gate: no construye wasm, no firma y no usa el servidor de la aplicación.
//
// Levanta un servidor estático propio con COOP/COEP sobre una copia del directorio indicado, con el
// service worker inerte y un `wasm_exec.js` vacío, y conduce chromium headless por CDP con el mismo
// patrón de `sonda-imagen.js:73-99,125-207`. Seis casos y un veredicto de origen: ninguna petición
// puede salir del propio origen. Capturas y temporales bajo ~/.cache/apkc-web/visor-imagenes, nunca
// en /tmp.
//
// Uso: node sonda-visor-recurso.mjs [--directorio=.]
//      [--cache=$HOME/.cache/apkc-web/visor-imagenes]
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
  process.env.HOME || "/home/leonisauro", ".cache", "apkc-web", "visor-imagenes")));
const CAPTURAS = path.join(CACHE, "capturas");
fs.mkdirSync(CAPTURAS, { recursive: true });
if (!fs.existsSync(path.join(DIRECTORIO, "index.html"))) {
  console.error("no hay index.html en " + DIRECTORIO);
  process.exit(2);
}

const MIMOS = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg",
  ".webp": "image/webp", ".svg": "image/svg+xml", ".xml": "text/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};
const SITIO = path.join(CACHE, "sitio-" + process.pid);
const PERFIL = path.join(CACHE, "perfil-" + process.pid);
fs.rmSync(SITIO, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
fs.rmSync(PERFIL, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
fs.cpSync(DIRECTORIO, SITIO, {
  recursive: true,
  filter: (origen) => !/(^|\/)\.git(\/|$)/.test(origen),
});

const WASM_EXEC = "globalThis.Go = globalThis.Go || function Go() {};\n";
const SW_INERTE = "self.addEventListener('install', function (e) { self.skipWaiting(); });\n" +
  "self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });\n";
const servidor = http.createServer((peticion, respuesta) => {
  const url = (peticion.url || "/").split("?")[0];
  const relativa = decodeURIComponent(url === "/" ? "/index.html" : url);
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
const URL_APP = ORIGEN + "/index.html";
const detectorOrigen = crearDetectorOrigen(() => ORIGEN);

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
const navegador = spawn(CHROME, [
  "--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu",
  "--disable-dev-shm-usage", "--remote-allow-origins=*",
  "--no-first-run", "--disable-extensions", "--disable-sync",
  "--window-size=1000,800",
  "--user-data-dir=" + PERFIL, "--remote-debugging-port=0", URL_APP,
], { stdio: ["ignore", "pipe", "pipe"], env: ENTORNO_NAVEGADOR });
let salidaNavegador = "";
navegador.stderr.on("data", (d) => { salidaNavegador += d.toString(); });

function apagar() {
  try { navegador.kill("SIGKILL"); } catch (e) { /* ya murió */ }
  try { servidor.close(); } catch (e) { /* ya cerró */ }
  try { fs.rmSync(PERFIL, { recursive: true, force: true, maxRetries: 5 }); } catch (e) { /* en uso */ }
  try { fs.rmSync(SITIO, { recursive: true, force: true, maxRetries: 5 }); } catch (e) { /* en uso */ }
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
  // Un `blob:` creado por esta página no es una petición ajena: su URL empieza por nuestro origen
  // y el navegador lo sirve desde memoria. El detector genérico lo contaría como externo, así que
  // se filtra aquí antes de registrar, sin tocar el detector compartido.
  const url = mensaje.params && mensaje.params.request && mensaje.params.request.url;
  if (mensaje.method === "Network.requestWillBeSent" && url &&
      url.startsWith("blob:" + ORIGEN + "/")) return;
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

const capturar = async (nombre) => {
  const respuesta = await exec("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const datos = respuesta.result && respuesta.result.data;
  if (!datos) return "sin captura";
  const fichero = path.join(CAPTURAS, nombre);
  fs.writeFileSync(fichero, Buffer.from(datos, "base64"));
  return fichero;
};

let fallos = 0;
function caso(nombre, ok, motivo, captura) {
  console.log((ok ? "PASS " : "FAIL ") + nombre + " — " + motivo +
    (captura ? " captura=" + captura : ""));
  if (!ok) fallos++;
}
function resultadoFalso(nombre, motivo) {
  caso(nombre, false, motivo);
}
async function paginaLista() {
  await exec("Page.navigate", { url: URL_APP });
  for (let i = 0; i < 120; i++) {
    try {
      const listo = await evaluar(`
        // El título de «Usar última APK» lo escribe el final de iniciarPestana(). Esperarlo evita
        // que la inicialización llegue después de abrir el recurso y lo cierre con
        // limpiarSinDocumento() (la carrera que dejaba la captura en «Sin fichero»).
        const ultima = document.getElementById("previa-usar-ultima");
        return document.readyState === "complete" && location.origin === ${JSON.stringify(ORIGEN)} &&
          !!document.getElementById("codigo") && typeof window.abrir === "function" &&
          typeof window.hospedador === "object" && !!document.getElementById("visor-recurso") &&
          !!ultima && /sha256|Todavía no hay/.test(ultima.title || "");
      `);
      if (listo) return true;
    } catch (e) { /* el contexto anterior se fue con la navegación */ }
    await esperar(150);
  }
  return false;
}

// El hospedador se sustituye por un espejo de los bytes sembrados. `escribir` cuenta: si mirar
// escribe OPFS, el caso sexto lo ve. Ningún caso ejecuta wasm ni levanta un comando real.
// El explorador real pulsa la pestaña Editor al abrir un fichero; la sonda hace lo mismo para que
// las capturas enseñen el visor y no la vista Inicio.
async function irAlEditor() {
  return evaluar(`
    const vista = document.querySelector('[data-vista="pestana"]');
    if (vista && document.body.dataset.vista !== "pestana") vista.click();
    return document.body.dataset.vista;
  `);
}

async function sembrar(archivos) {
  return evaluar(`
    window.__visorBytes = ${JSON.stringify(archivos)};
    window.__visorEscritos = [];
    const h = window.hospedador;
    h.bytes = async (r) => new Uint8Array(window.__visorBytes[r] || []);
    h.leer = async (r) => ({ tipo: "ok", bytes: new Uint8Array(window.__visorBytes[r] || []) });
    h.arbol = async () => ({ nodos: [] });
    h.refrescar = async () => ({ tipo: "ok" });
    h.cwd = async () => ({ tipo: "ok" });
    h.escribir = async (r) => { window.__visorEscritos.push(r); return { tipo: "ok" }; };
    return true;
  `);
}

async function abrirRecurso(ruta) {
  return evaluar(`
    await window.abrir(${JSON.stringify(ruta)});
    for (let i = 0; i < 100; i++) {
      const caja = document.getElementById("visor-recurso");
      if (caja && !caja.hidden) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    const doc = window.documentoActivo();
    const caja = document.getElementById("visor-recurso");
    return {
      visible: !!caja && !caja.hidden,
      ruta: doc ? doc.ruta : null,
      soloLectura: !!(doc && doc.soloLectura),
      sucio: !!(doc && doc.sucio),
      hist: !!(doc && doc.hist),
      tipo: doc && doc.visor ? doc.visor.tipo : null,
      codigo: document.getElementById("codigo").value,
      estado: document.getElementById("visor-estado").textContent,
      imagen: !document.getElementById("visor-imagen").hidden,
      canvas: !document.getElementById("visor-drawable").hidden,
      numeros: document.getElementById("numeros").hidden,
      capas: document.querySelector(".editor .capas").hidden,
      areaBloqueada: document.getElementById("codigo").readOnly,
      menuGuardar: document.getElementById("guardar-fichero").disabled,
      pestana: !!document.querySelector('.editor-tab[data-visor]'),
    };
  `);
}

async function limpiarPestanas() {
  return evaluar(`
    for (const doc of [...window.DOCUMENTOS.lista]) await window.cerrarDocumento(doc.ruta);
    return window.DOCUMENTOS.lista.length;
  `);
}

const medirCanvas = (puntos) => evaluar(`
  const ctx = document.getElementById("visor-drawable").getContext("2d");
  return ${JSON.stringify(puntos)}.map((p) => Array.from(ctx.getImageData(p[0], p[1], 1, 1).data));
`);

const medirImagen = (puntos) => evaluar(`
  const img = document.getElementById("visor-imagen");
  const c = document.createElement("canvas");
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  c.getContext("2d").drawImage(img, 0, 0);
  return ${JSON.stringify(puntos)}.map((p) => Array.from(c.getContext("2d").getImageData(p[0], p[1], 1, 1).data));
`);

const cerca = (pixel, objetivo, tolerancia = 25) => pixel &&
  Math.abs(pixel[0] - objetivo[0]) <= tolerancia &&
  Math.abs(pixel[1] - objetivo[1]) <= tolerancia &&
  Math.abs(pixel[2] - objetivo[2]) <= tolerancia;

if (!await paginaLista() || !await irAlEditor()) {
  console.log("FAIL arranque — la página completa no terminó de cargar");
  console.log("[origen] " + (detectorOrigen.informar() ? "PASS" : "FAIL"));
  process.exit(1);
}

// 1. La foto de §438 sembrada en `res/drawable`, con sus tres colores dentro del visor.
async function casoFoto() {
  const ruta = "/proyecto/res/drawable/foto.png";
  const png = Array.from(fs.readFileSync(path.join(
    process.env.HOME || "/home/leonisauro", ".cache", "apkc-web", "xml-g", "fixture", "res", "drawable", "foto.png")));
  await sembrar({ [ruta]: png });
  await limpiarPestanas();
  const vista = await abrirRecurso(ruta);
  await evaluar(`
    const img = document.getElementById("visor-imagen");
    for (let i = 0; i < 100 && !(img.complete && img.naturalWidth > 0); i++)
      await new Promise((r) => setTimeout(r, 50));
    return true;
  `);
  const pixeles = await medirImagen([[2, 4], [12, 4], [8, 8]]);
  const captura = await capturar("visor-foto.png");
  const bien = vista.visible && vista.soloLectura && !vista.sucio && !vista.hist &&
    vista.codigo === "" && vista.imagen && !vista.canvas && vista.numeros && vista.capas &&
    vista.areaBloqueada && vista.menuGuardar && vista.pestana &&
    cerca(pixeles[0], [218, 30, 39]) && cerca(pixeles[1], [23, 187, 60]) &&
    cerca(pixeles[2], [33, 61, 199]);
  caso("foto-png", bien, "estado=" + JSON.stringify(vista.estado) +
    " pixeles=" + JSON.stringify(pixeles), captura);
}

// 2. Un SVG sembrado: se muestra como imagen del mismo origen, con sus dimensiones naturales.
async function casoSvg() {
  const ruta = "/proyecto/res/drawable/logo.svg";
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30">' +
    '<rect width="40" height="30" fill="#ff0000"/></svg>';
  await sembrar({ [ruta]: Array.from(new TextEncoder().encode(svg)) });
  await limpiarPestanas();
  const vista = await abrirRecurso(ruta);
  const medida = await evaluar(`
    const img = document.getElementById("visor-imagen");
    for (let i = 0; i < 100 && !(img.complete && img.naturalWidth > 0); i++)
      await new Promise((r) => setTimeout(r, 50));
    const diagnostico = { onload: typeof img.onload, activa: window.DOCUMENTOS.activa,
      doc: window.documentoActivo() ? window.documentoActivo().ruta : null };
    return { ancho: img.naturalWidth, alto: img.naturalHeight, tipo: img.getAttribute("alt"),
      estado: document.getElementById("visor-estado").textContent, diagnostico };
  `);
  const pixeles = await medirImagen([[20, 15]]);
  const captura = await capturar("visor-svg.png");
  const bien = vista.visible && vista.tipo === "svg" && vista.soloLectura && vista.codigo === "" &&
    medida.ancho === 40 && medida.alto === 30 && /image\/svg\+xml/.test(medida.estado) &&
    cerca(pixeles[0], [255, 0, 0]);
  caso("svg", bien, "medida=" + JSON.stringify(medida) + " pixeles=" + JSON.stringify(pixeles) +
    " estado=" + JSON.stringify(vista.estado), captura);
}

const NS = 'xmlns:android="http://schemas.android.com/apk/res/android"';

// 3. Esquinas redondeadas: la esquina queda transparente y el centro toma el color del `solid`.
async function casoEsquinas() {
  const ruta = "/proyecto/res/drawable/rojo.xml";
  const xml = '<shape ' + NS + ' android:shape="rectangle">' +
    '<solid android:color="#ffda1e27"/><corners android:radius="16dp"/>' +
    '<size android:width="320dp" android:height="240dp"/></shape>';
  await sembrar({ [ruta]: Array.from(new TextEncoder().encode(xml)) });
  await limpiarPestanas();
  const vista = await abrirRecurso(ruta);
  const pixeles = await medirCanvas([[1, 1], [160, 120], [319, 1]]);
  const captura = await capturar("visor-esquinas.png");
  const bien = vista.visible && vista.canvas && vista.tipo === "drawable" &&
    /rectangle/.test(vista.estado) && vista.soloLectura && vista.codigo === "" &&
    pixeles[0][3] < 60 && pixeles[2][3] < 60 &&
    cerca(pixeles[1], [218, 30, 39]) && pixeles[1][3] > 200;
  caso("esquinas-redondeadas", bien, "estado=" + JSON.stringify(vista.estado) +
    " pixeles=" + JSON.stringify(pixeles), captura);
}

// 4. Gradiente lineal (extremos claro/oscuro) y radial (centro azul, esquina clara).
async function casoGradientes() {
  const lineal = "/proyecto/res/drawable/lineal.xml";
  const radial = "/proyecto/res/drawable/radial.xml";
  const xmlLineal = '<shape ' + NS + '><gradient android:type="linear" android:angle="0" ' +
    'android:startColor="#ff000000" android:endColor="#ffffffff"/></shape>';
  const xmlRadial = '<shape ' + NS + '><gradient android:type="radial" ' +
    'android:startColor="#ff0000ff" android:endColor="#ffffffff"/></shape>';
  await sembrar({ [lineal]: Array.from(new TextEncoder().encode(xmlLineal)),
    [radial]: Array.from(new TextEncoder().encode(xmlRadial)) });
  await limpiarPestanas();
  const vistaL = await abrirRecurso(lineal);
  const pixelesL = await medirCanvas([[10, 120], [310, 120]]);
  const capturaL = await capturar("visor-gradiente-lineal.png");
  await limpiarPestanas();
  const vistaR = await abrirRecurso(radial);
  const pixelesR = await medirCanvas([[160, 120], [3, 3]]);
  const capturaR = await capturar("visor-gradiente-radial.png");
  const brillo = (p) => p[0] + p[1] + p[2];
  const bien = vistaL.visible && vistaR.visible && vistaL.canvas && vistaR.canvas &&
    vistaL.soloLectura && vistaR.soloLectura &&
    brillo(pixelesL[1]) - brillo(pixelesL[0]) > 90 &&
    pixelesR[0][2] - pixelesR[0][0] > 30 && pixelesR[1][0] > 180;
  caso("gradientes", bien, "lineal=" + JSON.stringify(pixelesL) + " radial=" +
    JSON.stringify(pixelesR) + " estados=" + JSON.stringify([vistaL.estado, vistaR.estado]),
  capturaL + " " + capturaR);
}

// 5. `layer-list` y `selector` se anuncian como capas sin interpretar, sin cuadro de propiedades.
async function casoCapas() {
  const lista = "/proyecto/res/drawable/capas.xml";
  const selector = "/proyecto/res/drawable/estados.xml";
  const xmlLista = '<layer-list ' + NS + '><item><shape><solid android:color="#fff"/></shape></item>' +
    '<item><shape><solid android:color="#000"/></shape></item></layer-list>';
  const xmlSelector = '<selector ' + NS + '><item android:state_pressed="true">' +
    '<shape><solid android:color="#f00"/></shape></item></selector>';
  await sembrar({ [lista]: Array.from(new TextEncoder().encode(xmlLista)),
    [selector]: Array.from(new TextEncoder().encode(xmlSelector)) });
  await limpiarPestanas();
  const vistaL = await abrirRecurso(lista);
  const captura = await capturar("visor-capas.png");
  await limpiarPestanas();
  const vistaS = await abrirRecurso(selector);
  const bien = vistaL.visible && vistaS.visible && vistaL.canvas && vistaS.canvas &&
    /sin interpretar/.test(vistaL.estado) && /sin interpretar/.test(vistaS.estado) &&
    vistaL.codigo === "" && vistaS.codigo === "" && vistaL.soloLectura && vistaS.soloLectura &&
    !vistaL.hist && !vistaS.hist;
  caso("capas-sin-interpretar", bien, "estados=" + JSON.stringify([vistaL.estado, vistaS.estado]),
    captura);
}

// 6. Ida y vuelta de pestaña, recarga, cero escrituras, cero historial y guardar inactivo.
async function casoSinEscrituras() {
  const imagen = "/proyecto/res/drawable/foto.png";
  const texto = "/proyecto/res/layout/main.xml";
  const png = Array.from(fs.readFileSync(path.join(
    process.env.HOME || "/home/leonisauro", ".cache", "apkc-web", "xml-g", "fixture", "res", "drawable", "foto.png")));
  await sembrar({ [imagen]: png,
    [texto]: Array.from(new TextEncoder().encode('<LinearLayout ' + NS + '/>')) });
  await limpiarPestanas();
  const vista = await abrirRecurso(imagen);
  const idaVuelta = await evaluar(`
    await window.abrir(${JSON.stringify(texto)});
    const intermedia = window.documentoActivo().ruta;
    await window.abrir(${JSON.stringify(imagen)});
    const doc = window.documentoActivo();
    const antesGuardar = window.__visorEscritos.length;
    const guardado = await window.guardar();
    return {
      intermedia,
      final: doc.ruta,
      sucio: doc.sucio,
      historial: !!doc.hist,
      codigo: document.getElementById("codigo").value,
      escritos: window.__visorEscritos.slice(),
      antesGuardar,
      guardado,
      estado: document.getElementById("visor-estado").textContent,
    };
  `);
  const captura = await capturar("visor-ida-vuelta.png");
  // La recarga vuelve a clasificar desde OPFS: la pestaña se restaura por la persistencia y se
  // vuelve a sembrar el espejo antes de abrirla otra vez.
  if (!await paginaLista()) return resultadoFalso("sin-escrituras", "la recarga no terminó");
  await irAlEditor();
  await sembrar({ [imagen]: png,
    [texto]: Array.from(new TextEncoder().encode('<LinearLayout ' + NS + '/>')) });
  const trasRecarga = await abrirRecurso(imagen);
  const trasRecargaDatos = await evaluar(`
    const doc = window.documentoActivo();
    return { sucio: doc.sucio, historial: !!doc.hist,
      codigo: document.getElementById("codigo").value,
      escritos: window.__visorEscritos.slice(),
      pestanas: window.DOCUMENTOS.lista.map((d) => d.ruta + (d.soloLectura ? "*" : "")) };
  `);
  const capturaRecarga = await capturar("visor-recarga.png");
  const bien = vista.soloLectura && idaVuelta.intermedia === texto && idaVuelta.final === imagen &&
    !idaVuelta.sucio && !idaVuelta.historial && idaVuelta.codigo === "" &&
    idaVuelta.escritos.length === 0 && idaVuelta.antesGuardar === 0 &&
    idaVuelta.guardado === false && trasRecarga.visible && trasRecarga.soloLectura &&
    !trasRecargaDatos.sucio && !trasRecargaDatos.historial && trasRecargaDatos.codigo === "" &&
    trasRecargaDatos.escritos.length === 0 &&
    trasRecargaDatos.pestanas.includes(imagen + "*");
  caso("sin-escrituras", bien, "idaVuelta=" + JSON.stringify(idaVuelta) +
    " recarga=" + JSON.stringify(trasRecargaDatos), captura + " " + capturaRecarga);
}

for (const casoAJugar of [casoFoto, casoSvg, casoEsquinas, casoGradientes, casoCapas, casoSinEscrituras]) {
  try { await casoAJugar(); } catch (e) { resultadoFalso(casoAJugar.name, "excepción: " + e.message); }
}

const origenLimpio = detectorOrigen.informar();
if (!origenLimpio) fallos++;
try { conexion.close(); } catch (e) { /* ya cerró */ }
console.log(fallos === 0 ? "sonda-visor-recurso: 6/6 PASS" : "sonda-visor-recurso: " + fallos + " fallo(s)");
process.exit(fallos === 0 ? 0 : 1);
