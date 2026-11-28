// Prueba CDP de la identidad canónica de permisos en la vista previa. Falsifica los tres escenarios
// de la reauditoría: (A) dos hashes de un mismo paquete, (B) paquetes distintos con el mismo nombre
// de fichero y (C) hidratación ANTES de la primera orden al encender desde la copia estable. Mide
// tanto `PREVIA_PANEL.abrirFicha` como el botón real «Usar última APK», que pasa por
// `encenderDesdeUltima`: las dos puertas deben fijar la MISMA clave `paquete|sha256`. Sin wasm, sin
// OPFS real y sin gates: el hospedador se sustituye por espejos que capturan el argv de `preview`.
//
// uso: node prueba-identidad-panel.js --directorio=.
// salida: una línea por comprobación, `identidad: N comprobaciones, 0 fallos` y `[origen] PASS`
// cuando ninguna petición ni websocket sale del origen propio.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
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
if (!fs.existsSync(path.join(DIRECTORIO, "index.html"))) {
  console.error("no hay index.html en " + DIRECTORIO);
  process.exit(2);
}
const CACHE = path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web", "identidad-panel");
fs.mkdirSync(CACHE, { recursive: true });
const PERFIL = path.join(CACHE, "perfil-" + process.pid);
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
const LIBS = process.env.LD_LIBRARY_PATH || "";
const navegador = spawn(CHROME, [
  "--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu",
  "--disable-dev-shm-usage", "--remote-allow-origins=*", "--no-first-run",
  "--disable-extensions", "--disable-sync", "--window-size=1440,900",
  "--user-data-dir=" + PERFIL, "--remote-debugging-port=0", ORIGEN + "/index.html",
], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, LD_LIBRARY_PATH: LIBS } });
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
      const primera = fs.readFileSync(path.join(PERFIL, "DevToolsActivePort"), "utf8").split("\n")[0].trim();
      const puerto = Number(primera);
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
      throw new Error(String((excepcion.exception && excepcion.exception.exception && excepcion.exception.exception.description) ||
        (excepcion.exception && excepcion.exception.description) || excepcion.text ||
        "excepción en la página").slice(0, 600));
    }
    return respuesta.result && respuesta.result.result ? respuesta.result.result.value : undefined;
  };
  await exec("Page.enable");
  await exec("Network.enable");
  await exec("Runtime.enable");
  return { exec, evaluar, cerrar: () => { try { conexion.close(); } catch (e) { /* cerrada */ } } };
}

let fallos = 0, hechos = 0;
function comprueba(nombre, condicion, detalle) {
  if (condicion) { hechos++; console.log("  ok   " + nombre + (detalle ? " — " + detalle : "")); }
  else { fallos++; console.log("  FALLA " + nombre + (detalle ? " — " + detalle : "")); }
}

const pagina = await objetivo();
const cdp = await conectar(pagina);
const { exec, evaluar } = cdp;

async function listo() {
  for (let i = 0; i < 100; i++) {
    try {
      const estado = await evaluar(`
        return document.readyState === "complete" &&
          typeof window.PREVIA_PANEL === "object" &&
          typeof window.PREVIA_PANEL.abrirFicha === "function" &&
          typeof window.PREVIA_PANEL.identidadPermisos === "function" &&
          !!window.hospedador && typeof window.hospedador.ejecutar === "function" &&
          !!document.getElementById("vista-usar-ultima");`);
      if (estado) return true;
    } catch (e) { /* contexto recién recargado */ }
    await esperar(200);
  }
  return false;
}

// Un apk sintético con la cabecera mínima que pasa la puerta local; el contenido lo inventa el
// espejo de `preview`, así que basta con que los bytes sean distintos para que el SHA-256 lo sea.
function apkFalso(marcador) {
  return Buffer.concat([
    Buffer.from([0x50, 0x4b, 0x03, 0x04]),
    Buffer.from("apkc-identidad-panel"),
    Buffer.alloc(72, marcador),
  ]);
}
const shaDe = (bytes) => createHash("sha256").update(bytes).digest("hex");
const apkA = apkFalso(1), apkB = apkFalso(2), apkOtro = apkFalso(3);
const shaA = shaDe(apkA), shaB = shaDe(apkB), shaOtro = shaDe(apkOtro);

function banderas(argv) {
  const salida = [];
  for (let i = 1; i < ((argv || []).length); i++) {
    if (argv[i - 1] === "--permiso") salida.push(argv[i]);
  }
  return salida;
}

// El modelo que entrega el `preview` falso no pide permisos: el único cambio que se observa es el
// argv capturado y la identidad que el panel fijó antes de la orden.
const PLANTILLA = {
  paquete: "com.ejemplo", version: "0.1", actividad: ".MainActivity",
  layout: "res/layout/principal.xml",
  pantalla: { x: 0, y: 0, ancho: 360, alto: 640 }, aproximado: true, nodos: 1,
  raiz: {
    tipo: "LinearLayout", ancho: "match_parent", alto: "match_parent",
    rect: { x: 0, y: 0, ancho: 360, alto: 640 },
    hijos: [{
      tipo: "TextView", id: "id/estado", idRef: "0x7f010000", texto: "Identidad",
      textoDinamico: "sin permiso", ancho: "match_parent", alto: "wrap_content",
      rect: { x: 8, y: 8, ancho: 344, alto: 32 },
    }],
  },
};

// Tras `Page.reload` el contexto viejo puede seguir respondiendo durante unos milisegundos: una
// instalación hecha ahí se pierde al llegar el contexto nuevo. Se reintenta y se comprueba que el
// espejo sigue vivo un momento después, para no medir una página que ya se fue.
async function instalarEstable(rutas, meta) {
  for (let intento = 0; intento < 40; intento++) {
    try {
      await instalarFalsos(rutas, meta);
      await esperar(250);
      const sigue = await evaluar(`
        return !!window.__idPanel && !!window.hospedador &&
          typeof window.hospedador.ejecutar === "function" &&
          window.__idPanel.argv.length === 0;`);
      if (sigue) return { instalado: true };
    } catch (e) { /* contexto recién recargado: se reintenta */ }
    await esperar(200);
  }
  return { instalado: false };
}

// Se reinstala tras cada recarga: el objeto `hospedador` vuelve a ser el de la página. Las rutas
// llegan como listas de bytes para no depender de OPFS ni de un fixture fuera del repo.
async function instalarFalsos(rutas, meta) {
  return evaluar(`
    const crudo = ${JSON.stringify(rutas)};
    window.__idPanel = {
      argv: [],
      porRuta: Object.fromEntries(Object.entries(crudo).map(([r, b]) => [r, new Uint8Array(b)])),
      meta: ${JSON.stringify(meta)},
    };
    const pan = window.__idPanel;
    const plantilla = ${JSON.stringify(PLANTILLA)};
    const hosp = window.hospedador;
    hosp.cwd = async () => ({ tipo: "ok" });
    hosp.leer = async (ruta) => {
      if (ruta === "/sdk/ultimo.json") {
        return { tipo: "ok", bytes: new TextEncoder().encode(JSON.stringify(pan.meta || {})) };
      }
      if (Object.prototype.hasOwnProperty.call(pan.porRuta, ruta)) {
        return { tipo: "ok", bytes: pan.porRuta[ruta] };
      }
      return { tipo: "error", error: "ruta sin fichero falso: " + ruta };
    };
    hosp.bytes = async (ruta) => Object.prototype.hasOwnProperty.call(pan.porRuta, ruta)
      ? pan.porRuta[ruta] : new Uint8Array();
    hosp.escribir = async (ruta, bytes) => {
      pan.porRuta[ruta] = new Uint8Array(bytes);
      return { tipo: "ok" };
    };
    hosp.ejecutar = async (argv) => {
      pan.argv.push(argv.slice());
      return { tipo: "terminado", codigo: 0,
        consola: JSON.stringify(plantilla) + "\\n[apkc] finished" };
    };
    return { instalado: true };
  `);
}

comprueba("la página carga con el panel y el botón de última APK", await listo());
const instalado = await instalarEstable({}, null);
comprueba("el hospedador falso queda instalado", !!instalado && instalado.instalado === true);

// A: el mismo paquete con dos hashes distintos, con el mismo nombre de fichero. Cada apertura debe
// hidratar solo su decisión: ninguna clave puede llevar el prefijo `sin-paquete`.
const escenarioA = await evaluar(`
  localStorage.clear();
  const pan = window.__idPanel;
  pan.porRuta["/fichas/a.apk"] = new Uint8Array(${JSON.stringify([...apkA])});
  pan.porRuta["/fichas/b.apk"] = new Uint8Array(${JSON.stringify([...apkB])});
  const permisos = await import("/permisos.js");
  permisos.guardarDecision("com.ejemplo|${shaA}", ["android.permission.CAMERA"]);
  permisos.guardarDecision("com.ejemplo|${shaB}", ["android.permission.INTERNET"]);
  await PREVIA_PANEL.abrirFicha({ ruta: "/fichas/a.apk", paquete: "com.ejemplo",
    sha256: "${shaA}", nombre: "mismo.apk" });
  const a = { id: PREVIA_PANEL.identidadPermisos(),
    argv: pan.argv[pan.argv.length - 1] || [], concedidos: PREVIA_PANEL.permisosConcedidos() };
  await PREVIA_PANEL.abrirFicha({ ruta: "/fichas/b.apk", paquete: "com.ejemplo",
    sha256: "${shaB}", nombre: "mismo.apk" });
  const b = { id: PREVIA_PANEL.identidadPermisos(),
    argv: pan.argv[pan.argv.length - 1] || [], concedidos: PREVIA_PANEL.permisosConcedidos() };
  return { a, b, claves: Object.keys(localStorage).filter((c) => c.includes("permisos")) };
`);
comprueba("A: abrirFicha fija la identidad canónica del primer hash",
  !!escenarioA && escenarioA.a.id === "com.ejemplo|" + shaA, escenarioA && escenarioA.a.id);
comprueba("A: dos hashes del mismo paquete no comparten identidad",
  !!escenarioA && escenarioA.a.id !== escenarioA.b.id && escenarioA.b.id === "com.ejemplo|" + shaB,
  escenarioA && [escenarioA.a.id, escenarioA.b.id].join(" / "));
comprueba("A: la primera apertura entrega solo CAMERA",
  banderas(escenarioA && escenarioA.a.argv).join(",") === "android.permission.CAMERA",
  JSON.stringify(escenarioA && escenarioA.a.argv));
comprueba("A: la segunda apertura entrega solo INTERNET",
  banderas(escenarioA && escenarioA.b.argv).join(",") === "android.permission.INTERNET",
  JSON.stringify(escenarioA && escenarioA.b.argv));
comprueba("A: los conjuntos hidratados no se heredan",
  !!escenarioA && escenarioA.a.concedidos.join(",") === "android.permission.CAMERA" &&
  escenarioA.b.concedidos.join(",") === "android.permission.INTERNET",
  JSON.stringify(escenarioA && [escenarioA.a.concedidos, escenarioA.b.concedidos]));
comprueba("A: dos claves canónicas y ninguna sin paquete",
  !!escenarioA && escenarioA.claves.length === 2 &&
  escenarioA.claves.every((c) => c.startsWith("apkc-studio/permisos/v1/com.ejemplo%7C")) &&
  !escenarioA.claves.some((c) => c.includes("sin-paquete")),
  JSON.stringify(escenarioA && escenarioA.claves));

// B: paquete distinto con el mismo nombre de fichero. La clave debe cambiar aunque la ruta y el
// nombre sean idénticos; no puede aparecer la clave del paquete del escenario A.
const escenarioB = await evaluar(`
  localStorage.clear();
  const pan = window.__idPanel;
  pan.porRuta["/fichas/otro.apk"] = new Uint8Array(${JSON.stringify([...apkOtro])});
  const permisos = await import("/permisos.js");
  permisos.guardarDecision("com.otro|${shaOtro}",
    ["android.permission.CAMERA", "android.permission.INTERNET"]);
  await PREVIA_PANEL.abrirFicha({ ruta: "/fichas/otro.apk", paquete: "com.otro",
    sha256: "${shaOtro}", nombre: "mismo.apk" });
  return { id: PREVIA_PANEL.identidadPermisos(),
    argv: pan.argv[pan.argv.length - 1] || [], concedidos: PREVIA_PANEL.permisosConcedidos(),
    claves: Object.keys(localStorage).filter((c) => c.includes("permisos")) };
`);
comprueba("B: el mismo nombre con otro paquete fija otra identidad",
  !!escenarioB && escenarioB.id === "com.otro|" + shaOtro, escenarioB && escenarioB.id);
comprueba("B: entrega los dos permisos del paquete ajeno",
  banderas(escenarioB && escenarioB.argv).sort().join(",") ===
    "android.permission.CAMERA,android.permission.INTERNET",
  JSON.stringify(escenarioB && escenarioB.argv));
comprueba("B: no se crea la clave del otro paquete con este hash",
  !!escenarioB && escenarioB.claves.length === 1 &&
  escenarioB.claves[0].startsWith("apkc-studio/permisos/v1/com.otro%7C"),
  JSON.stringify(escenarioB && escenarioB.claves));

// C: la misma apk por las dos puertas. Primero se abre con `abrirFicha` y se siembra su decisión;
// después se recarga la página y se pulsa el botón real, que pasa por `encenderDesdeUltima`. Solo
// si esa ruta usa la MISMA función de identidad llega `--permiso` en la primera orden.
const antes = await evaluar(`
  localStorage.clear();
  const pan = window.__idPanel;
  pan.porRuta["/fichas/ultima.apk"] = new Uint8Array(${JSON.stringify([...apkA])});
  const permisos = await import("/permisos.js");
  await PREVIA_PANEL.abrirFicha({ ruta: "/fichas/ultima.apk", paquete: "com.ejemplo",
    sha256: "${shaA}", nombre: "chatbt.apk" });
  const idFicha = PREVIA_PANEL.identidadPermisos();
  permisos.guardarDecision(idFicha, ["android.permission.CAMERA"]);
  return { idFicha, decision: permisos.leerDecision(idFicha),
    clave: permisos.clavePermisos(idFicha) };
`);
comprueba("C: la ficha fija `paquete|sha256` antes de recargar",
  !!antes && antes.idFicha === "com.ejemplo|" + shaA && !!antes.decision, antes && antes.idFicha);

await exec("Page.reload", { ignoreCache: true });
comprueba("C: la página vuelve a cargar tras la recarga", await listo());
const reinstalado = await instalarEstable({ "/sdk/ultimo.apk": [...apkA] }, {
  ruta: "/sdk/ultimo.apk", origen: "/proyecto/build/app.apk", bytes: apkA.length,
  sha256: shaA, paquete: "com.ejemplo", fecha: new Date().toISOString(),
});
comprueba("C: la copia estable falsa queda instalada", !!reinstalado && reinstalado.instalado === true);

const despues = await evaluar(`
  const boton = document.getElementById("vista-usar-ultima");
  boton.click();
  for (let i = 0; i < 80; i++) {
    if (window.__idPanel.argv.length) break;
    await new Promise((resuelve) => setTimeout(resuelve, 50));
  }
  const permisos = await import("/permisos.js");
  return { id: PREVIA_PANEL.identidadPermisos(),
    argv: window.__idPanel.argv[0] || [], concedidos: PREVIA_PANEL.permisosConcedidos(),
    decision: permisos.leerDecision("com.ejemplo|${shaA}"),
    claveSola: permisos.leerDecision("sin-paquete|${shaA}"),
    claves: Object.keys(localStorage).filter((c) => c.includes("permisos")),
    boton: boton.textContent };
`);
comprueba("C: «Usar última APK» fija la MISMA identidad que abrirFicha",
  !!despues && despues.id === antes.idFicha,
  despues && [antes.idFicha, despues.id].join(" / "));
comprueba("C: el permiso viaja en la PRIMERA orden tras recargar",
  !!despues && despues.argv[0] === "preview" &&
  banderas(despues.argv).join(",") === "android.permission.CAMERA",
  JSON.stringify(despues && despues.argv));
comprueba("C: la decisión se hunde antes del lanzamiento",
  !!despues && despues.concedidos.join(",") === "android.permission.CAMERA" &&
  !!despues.decision,
  JSON.stringify(despues && [despues.concedidos, despues.decision]));
comprueba("C: no se siembra ni se lee una clave `sin-paquete`",
  !!despues && !despues.claveSola && despues.claves.length === 1 &&
  despues.claves[0] === antes.clave,
  JSON.stringify(despues && despues.claves));

// D: la ficha de la copia estable puede fallar y `leerUltimaApk` devuelve `hay: true, meta: null`.
// «Usar última APK» y Reiniciar no pueden fijar `sin-paquete|sin-hash` ni perder la decisión
// canónica de la apk que ya estaba en pantalla.
const metaNula = await evaluar(`
  const permisos = await import("/permisos.js");
  const pan = window.__idPanel;
  const leerReal = window.hospedador.leer;
  window.hospedador.leer = async (ruta) => ruta === "/sdk/ultimo.json"
    ? { tipo: "ok", bytes: new Uint8Array() } : leerReal(ruta);
  const idAntes = PREVIA_PANEL.identidadPermisos();
  const decisionAntes = permisos.leerDecision(idAntes);
  const despues = [];
  for (const id of ["vista-usar-ultima", "vista-reiniciar"]) {
    const n = pan.argv.length;
    document.getElementById(id).click();
    for (let i = 0; i < 80 && pan.argv.length === n; i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    despues.push({ id: PREVIA_PANEL.identidadPermisos(),
      decision: permisos.leerDecision(idAntes) });
  }
  window.hospedador.leer = leerReal;
  return { idAntes, decisionAntes, despues,
    claves: Object.keys(localStorage).filter((c) => c.includes("permisos")) };
`);
comprueba("D: con meta nula «Usar última APK» deja la identidad anterior",
  !!metaNula && metaNula.despues[0].id === metaNula.idAntes &&
  !/sin-hash/.test(metaNula.despues[0].id),
  JSON.stringify(metaNula && [metaNula.idAntes, metaNula.despues[0].id]));
comprueba("D: con meta nula Reiniciar tampoco fija una clave compartida",
  !!metaNula && metaNula.despues[1].id === metaNula.idAntes &&
  !/sin-hash/.test(metaNula.despues[1].id),
  JSON.stringify(metaNula && [metaNula.idAntes, metaNula.despues[1].id]));
comprueba("D: la decisión canónica sigue intacta y no aparece `sin-paquete`",
  !!metaNula && !!metaNula.decisionAntes &&
  metaNula.despues.every((d) => !!d.decision &&
    d.decision.concedidos.join(",") === metaNula.decisionAntes.concedidos.join(",")) &&
  metaNula.claves.every((c) => !c.includes("sin-paquete") && !c.includes("sin-hash")),
  JSON.stringify(metaNula && metaNula.claves));

// E: la misma apk soltada y reabierta desde instaladas tenía dos claves. El arrastre migra la
// decisión de `sin-paquete|sha` a la clave canónica en cuanto el modelo publica el paquete.
const arrastre = await evaluar(`
  localStorage.clear();
  const pan = window.__idPanel;
  const permisos = await import("/permisos.js");
  const sha = "${shaA}";
  permisos.guardarDecision("sin-paquete|" + sha, ["android.permission.CAMERA"]);
  const archivo = { name: "mismo.apk", arrayBuffer: async () =>
    new Uint8Array(${JSON.stringify([...apkA])}).buffer };
  await PREVIA_PANEL.abrirApkSoltada(archivo);
  const idArrastre = PREVIA_PANEL.identidadPermisos();
  const decisionArrastre = permisos.leerDecision(idArrastre);
  await PREVIA_PANEL.abrirFicha({ ruta: "/fichas/mismo.apk", paquete: "com.ejemplo",
    sha256: sha, nombre: "mismo.apk" });
  const idFicha = PREVIA_PANEL.identidadPermisos();
  return { idArrastre, idFicha, decisionArrastre,
    decisionFicha: permisos.leerDecision(idFicha),
    mismaClave: permisos.clavePermisos(idArrastre) === permisos.clavePermisos(idFicha),
    claves: Object.keys(localStorage).filter((c) => c.includes("permisos")) };
`);
comprueba("E: el arrastre migra la decisión a la clave canónica del paquete",
  !!arrastre && arrastre.idArrastre === "com.ejemplo|" + shaA &&
  !!arrastre.decisionArrastre &&
  arrastre.decisionArrastre.concedidos.includes("android.permission.CAMERA"),
  JSON.stringify(arrastre && [arrastre.idArrastre, arrastre.decisionArrastre]));
comprueba("E: arrastre y launcher dan la MISMA clave para el mismo SHA",
  !!arrastre && arrastre.mismaClave === true && arrastre.idFicha === arrastre.idArrastre,
  JSON.stringify(arrastre && [arrastre.idArrastre, arrastre.idFicha]));
comprueba("E: la decisión del arrastre se lee al abrir la ficha, sin clave vieja",
  !!arrastre && !!arrastre.decisionFicha &&
  arrastre.decisionFicha.concedidos.includes("android.permission.CAMERA") &&
  arrastre.claves.length === 1 &&
  !arrastre.claves.some((c) => c.includes("sin-paquete")),
  JSON.stringify(arrastre && [arrastre.decisionFicha, arrastre.claves]));

// G: doble soltado con una decisión canónica intermedia. Entre el primer arrastre (que migra y
// borra la clave genérica) y el segundo se toma una decisión NUEVA desde la ficha. Se vuelve a
// sembrar la clave vieja con fecha antigua para reproducir la colisión: ambas claves conviven al
// soltar otra vez y la canónica, más reciente, tiene que ganar sin que se borre la otra a ciegas.
const dobleSoltado = await evaluar(`
  localStorage.clear();
  const pan = window.__idPanel;
  const permisos = await import("/permisos.js");
  const sha = "${shaA}";
  const archivo = { name: "mismo.apk", arrayBuffer: async () =>
    new Uint8Array(${JSON.stringify([...apkA])}).buffer };
  permisos.guardarDecision("sin-paquete|" + sha, ["android.permission.CAMERA"]);
  await PREVIA_PANEL.abrirApkSoltada(archivo);
  const idPrimero = PREVIA_PANEL.identidadPermisos();
  // Decisión intermedia tomada desde la ficha: distinta y con fecha posterior a la migración.
  permisos.guardarDecision("com.ejemplo|" + sha, ["android.permission.INTERNET"]);
  localStorage.setItem(permisos.clavePermisos("sin-paquete|" + sha),
    JSON.stringify({ concedidos: ["android.permission.CAMERA", "android.permission.VIBRATE"],
      fecha: "2000-01-01T00:00:00.000Z" }));
  await PREVIA_PANEL.abrirApkSoltada(archivo);
  return {
    idPrimero, idSegundo: PREVIA_PANEL.identidadPermisos(),
    canonica: permisos.leerDecision("com.ejemplo|" + sha),
    antigua: permisos.leerDecision("sin-paquete|" + sha),
    argv: pan.argv[pan.argv.length - 1] || [],
    claves: Object.keys(localStorage).filter((c) => c.includes("permisos")),
  };
`);
comprueba("G: la primera soltada migra a la clave canónica",
  !!dobleSoltado && dobleSoltado.idPrimero === "com.ejemplo|" + shaA &&
  !!(dobleSoltado.canonica),
  JSON.stringify(dobleSoltado && [dobleSoltado.idPrimero, dobleSoltado.canonica]));
comprueba("G: la segunda soltada NO vierte la decisión vieja sobre la canónica",
  !!dobleSoltado && dobleSoltado.idSegundo === "com.ejemplo|" + shaA &&
  !!dobleSoltado.canonica &&
  dobleSoltado.canonica.concedidos.join(",") === "android.permission.INTERNET",
  JSON.stringify(dobleSoltado && [dobleSoltado.idSegundo, dobleSoltado.canonica]));
comprueba("G: la clave antigua no se borra si no se verificó su escritura canónica",
  !!dobleSoltado && !!dobleSoltado.antigua &&
  dobleSoltado.antigua.concedidos.join(",") ===
    "android.permission.CAMERA,android.permission.VIBRATE" &&
  dobleSoltado.claves.length === 2,
  JSON.stringify(dobleSoltado && [dobleSoltado.antigua, dobleSoltado.claves]));

// F: las vías de build no traen hash en el modelo. Se mide el SHA de build/app.apk; sin bytes no se
// fija identidad ni se escribe clave, y dos builds de contenido distinto no comparten decisión.
await exec("Page.reload", { ignoreCache: true });
comprueba("F: la página vuelve a cargar para medir el build desde cero", await listo());
const reinstaladoF = await instalarEstable({}, null);
comprueba("F: el hospedador falso queda instalado tras la recarga",
  !!reinstaladoF && reinstaladoF.instalado === true);
const builds = await evaluar(`
  localStorage.clear();
  const pan = window.__idPanel;
  const permisos = await import("/permisos.js");
  const vp = await import("/vista-previa.js");
  const plantilla = ${JSON.stringify(PLANTILLA)};
  // Sin artefacto legible, abrir el botón de Permisos no puede inventar una clave sin hash.
  document.getElementById("previa-permisos").click();
  await new Promise((r) => setTimeout(r, 150));
  const sinArtefacto = { id: PREVIA_PANEL.identidadPermisos(),
    claves: Object.keys(localStorage).filter((c) => c.includes("permisos")) };
  const ajustes = document.getElementById("previa-permisos-dialogo");
  if (ajustes && ajustes.open) ajustes.close();
  const mediciones = [];
  for (const par of [
    { sha: "${shaA}", bytes: ${JSON.stringify([...apkA])}, permiso: "android.permission.CAMERA" },
    { sha: "${shaB}", bytes: ${JSON.stringify([...apkB])}, permiso: "android.permission.INTERNET" },
  ]) {
    pan.porRuta["build/app.apk"] = new Uint8Array(par.bytes);
    permisos.guardarDecision("com.ejemplo|" + par.sha, [par.permiso]);
    vp.pintarVistaPrevia(JSON.parse(JSON.stringify(plantilla)));
    await new Promise((r) => setTimeout(r, 200));
    mediciones.push({ id: PREVIA_PANEL.identidadPermisos(),
      concedidos: PREVIA_PANEL.permisosConcedidos() });
  }
  return { sinArtefacto, mediciones,
    claves: Object.keys(localStorage).filter((c) => c.includes("permisos")) };
`);
comprueba("F: sin bytes del build no se fija identidad ni se escribe `sin-hash`",
  !!builds && builds.sinArtefacto.id === "" &&
  builds.sinArtefacto.claves.length === 0,
  JSON.stringify(builds && builds.sinArtefacto));
comprueba("F: el build mide el hash real del artefacto",
  !!builds && builds.mediciones[0].id === "com.ejemplo|" + shaA &&
  builds.mediciones[0].concedidos.join(",") === "android.permission.CAMERA",
  JSON.stringify(builds && builds.mediciones[0]));
comprueba("F: dos builds de contenido distinto no comparten clave",
  !!builds && builds.mediciones[1].id === "com.ejemplo|" + shaB &&
  builds.mediciones[0].id !== builds.mediciones[1].id &&
  builds.mediciones[1].concedidos.join(",") === "android.permission.INTERNET",
  JSON.stringify(builds && builds.mediciones));
comprueba("F: ninguna clave del panel lleva el sufijo `sin-hash`",
  !!builds && builds.claves.length === 2 &&
  builds.claves.every((c) => !c.includes("sin-hash") && !c.includes("sin-paquete")),
  JSON.stringify(builds && builds.claves));

const origenLimpio = detector.informar();
console.log("identidad: " + (hechos + fallos) + " comprobaciones, " + fallos + " fallos");
cdp.cerrar();
apagar();
process.exit(fallos === 0 && origenLimpio ? 0 : 1);
