// Prueba CDP del diálogo de permisos pedidos por la app, sin wasm real y sin gates. El disparador
// es el campo estructurado `ejecucion.solicitudesPermisos`; el texto de `avisos` nunca abre el
// diálogo. Se conduce chromium por debugger, se falsifica `hospedador` para capturar el argv de
// `apkc preview` y se comprueba que la decisión se guarda en `localStorage` (clave paquete|sha256)
// y que la pantalla de `chatbt` se repinta con el permiso concedido o denegado.
//
// uso: node prueba-dialogo-permisos.js --directorio=.
// salida: una línea por comprobación, capturas bajo ~/.cache/apkc-web/nombre-app-dialogo/ y
// veredicto `[origen] PASS` cuando ninguna petición ni websocket sale del origen propio.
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
const CACHE = path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web", "nombre-app-dialogo");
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

function banderasDe(argv) {
  const salida = [];
  for (let i = 1; i < ((argv || []).length); i++) {
    if (argv[i - 1] === "--permiso") salida.push(argv[i]);
  }
  return salida;
}

let fallos = 0, hechos = 0;
function comprueba(nombre, condicion, detalle) {
  if (condicion) { hechos++; console.log("  ok   " + nombre + (detalle ? " — " + detalle : "")); }
  else { fallos++; console.log("  FALLA " + nombre + (detalle ? " — " + detalle : "")); }
}

const pagina = await objetivo();
const cdp = await conectar(pagina);
const { exec, evaluar } = cdp;

async function capturar(nombre) {
  const respuesta = await exec("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const datos = respuesta.result && respuesta.result.data;
  if (!datos) return "sin captura";
  const fichero = path.join(CACHE, nombre);
  fs.writeFileSync(fichero, Buffer.from(datos, "base64"));
  return fichero;
}

// El modelo de `chatbt` que devuelve el `preview` falso: el texto de `id/estado` cambia con el
// permiso entregado, que es lo que la persona ve en pantalla tras la decisión.
const PLANTILLA = {
  paquete: "com.hola.chatbt", version: "0.1", actividad: ".MainActivity",
  layout: "res/layout/principal.xml",
  pantalla: { x: 0, y: 0, ancho: 360, alto: 640 }, aproximado: true, nodos: 2,
  ejecucion: {
    actividad: "com.hola.chatbt.MainActivity", metodo: "onCreate", pasos: 3,
    solicitudesPermisos: ["android.permission.BLUETOOTH_CONNECT"],
  },
  raiz: {
    tipo: "LinearLayout", ancho: "match_parent", alto: "match_parent",
    rect: { x: 0, y: 0, ancho: 360, alto: 640 },
    hijos: [{
      tipo: "TextView", id: "id/estado", idRef: "0x7f010000", texto: "Bluetooth",
      textoDinamico: "sin estado", ancho: "match_parent", alto: "wrap_content",
      rect: { x: 8, y: 8, ancho: 344, alto: 32 },
    }, {
      tipo: "TextView", id: "id/mensajes", idRef: "0x7f010001", texto: "Mensajes",
      textoDinamico: "0 mensajes", ancho: "match_parent", alto: "wrap_content",
      rect: { x: 8, y: 48, ancho: 344, alto: 32 },
    }],
  },
};

async function listo() {
  for (let i = 0; i < 100; i++) {
    try {
      const estado = await evaluar(`
        return document.readyState === "complete" &&
          typeof window.PREVIA_PANEL === "object" &&
          typeof window.PREVIA_PANEL.identidadPermisos === "function" &&
          !!document.getElementById("dialogo-peticion-permisos");`);
      if (estado) return true;
    } catch (e) { /* contexto recién recargado */ }
    await esperar(200);
  }
  return false;
}

comprueba("la página carga con el panel y el diálogo de permisos", await listo());

// El manifiesto falso declara el permiso pedido y uno más: la decisión no debe tocar el que no
// se pidió. El `preview` falso devuelve el modelo de `chatbt` con el estado que corresponda. Se
// comparte con F2: un artefacto de build nuevo debe seguir trayendo su manifiesto, o el diálogo de
// ajustes no tendría casillas que conmutar (un fixture con texto arbitrario no es una APK real).
const MANIFIESTO_FALSO = '<manifest xmlns:android="http://schemas.android.com/apk/res/android">' +
  '<uses-permission android:name="android.permission.BLUETOOTH_CONNECT"/>' +
  '<uses-permission android:name="android.permission.INTERNET"/></manifest>';
const sembrado = await evaluar(`
  localStorage.clear();
  // La decisión se toma con el teléfono a la vista: el canvas de vista-previa es el que repinta
  // el intérprete, y las capturas deben mostrar la pantalla de la app, no la página de Inicio.
  document.querySelector("[data-vista='vista']").click();
  document.getElementById("vista-modo-emulador").click();
  window.__dialogoArgv = [];
  const plantilla = ${JSON.stringify(PLANTILLA)};
  window.__dialogoModelo = (concedido) => {
    const modelo = JSON.parse(JSON.stringify(plantilla));
    modelo.raiz.hijos[0].textoDinamico = concedido
      ? "Permiso concedido: chatbt conectado" : "Permiso denegado: chatbt sin Bluetooth";
    return modelo;
  };
  const hosp = window.hospedador;
  hosp.cwd = async () => ({ tipo: "ok" });
  hosp.bytes = async () => new TextEncoder().encode(${JSON.stringify(MANIFIESTO_FALSO)});
  hosp.ejecutar = async (argv) => {
    window.__dialogoArgv.push(argv.slice());
    const concedido = argv.includes("android.permission.BLUETOOTH_CONNECT");
    return { tipo: "terminado", codigo: 0,
      consola: JSON.stringify(window.__dialogoModelo(concedido)) + "\\n[apkc] finished" };
  };
  return { sembrado: true };
`);
comprueba("el hospedador falso queda instalado", !!sembrado && !!sembrado.sembrado);

const puro = await evaluar(`
  const permisos = await import("/permisos.js");
  return {
    sinCampo: permisos.solicitudesDeModelo({ paquete: "com.hola.chatbt",
      ejecucion: { avisos: ["permisos-peticion: android.permission.BLUETOOTH_CONNECT"] } }),
    conCampo: permisos.solicitudesDeModelo({ paquete: "com.hola.chatbt",
      ejecucion: { solicitudesPermisos: ["android.permission.CAMERA", "android.permission.CAMERA"] } }),
    vacio: permisos.solicitudesDeModelo({ ejecucion: { solicitudesPermisos: [] } }),
  };
`);
comprueba("sin el campo estructurado no se abre nada, aunque el aviso diga permisos", puro.sinCampo === null);
comprueba("el campo estructurado se normaliza sin duplicados",
  !!puro.conCampo && puro.conCampo.app === "com.hola.chatbt" &&
  puro.conCampo.permisos.length === 1 && puro.conCampo.permisos[0] === "android.permission.CAMERA");
comprueba("un campo vacío no es una petición", puro.vacio === null);

// Inyectar el modelo por el mismo evento que publica el intérprete: el panel fija la identidad con
// el paquete y el módulo de permisos abre el diálogo. No se llama a ningún método del panel a mano.
const abierto = await evaluar(`
  const vp = await import("/vista-previa.js");
  vp.pintarVistaPrevia(window.__dialogoModelo(false));
  // el panel mide el hash del build de forma asíncrona; el módulo espera la identidad antes de abrir
  const dlg = document.getElementById("dialogo-peticion-permisos");
  for (let i = 0; i < 100 && !dlg.open; i++) {
    await new Promise((resuelve) => setTimeout(resuelve, 25));
  }
  const aceptar = document.getElementById("permiso-peticion-permitir");
  const rechazar = document.getElementById("permiso-peticion-denegar");
  const caja = (b) => b.getBoundingClientRect();
  return {
    abierto: dlg.open,
    etiquetado: dlg.getAttribute("aria-labelledby") === "dialogo-peticion-permisos-titulo",
    descrito: dlg.getAttribute("aria-describedby") === "dialogo-peticion-permisos-cuerpo",
    foco: document.activeElement && document.activeElement.id,
    app: document.getElementById("dialogo-peticion-permisos-app").textContent,
    permisos: [...document.querySelectorAll("#dialogo-peticion-permisos-lista code")]
      .map((e) => e.textContent),
    aceptar: { alto: caja(aceptar).height, ancho: caja(aceptar).width },
    rechazar: { alto: caja(rechazar).height, ancho: caja(rechazar).width },
    identidad: PREVIA_PANEL.identidadPermisos(),
  };
`);
comprueba("el campo del modelo abre el diálogo", abierto && abierto.abierto === true);
comprueba("el diálogo nombra la app y el permiso pedido",
  !!abierto && /chatbt/.test(abierto.app) &&
  (abierto.permisos || []).includes("android.permission.BLUETOOTH_CONNECT"),
  JSON.stringify(abierto && abierto.permisos));
comprueba("aria-labelledby y aria-describedby apuntan a los textos",
  !!abierto && abierto.etiquetado && abierto.descrito);
comprueba("el foco inicial está en Permitir", !!abierto && abierto.foco === "permiso-peticion-permitir");
comprueba("los dos botones miden al menos 44 px",
  !!abierto && abierto.aceptar.alto >= 44 && abierto.aceptar.ancho >= 44 &&
  abierto.rechazar.alto >= 44 && abierto.rechazar.ancho >= 44,
  JSON.stringify(abierto && { a: abierto.aceptar, d: abierto.rechazar }));
comprueba("la identidad de la decisión es paquete|sha256",
  !!abierto && /^com\.hola\.chatbt\|/.test(abierto.identidad), abierto && abierto.identidad);
const capturaDialogo = await capturar("dialogo-abierto.png");

await evaluar(`document.getElementById("permiso-peticion-permitir").click(); return true;`);
let concedido = null;
for (let i = 0; i < 100; i++) {
  concedido = await evaluar(`
    const permisos = await import("/permisos.js");
    const id = PREVIA_PANEL.identidadPermisos();
    const decision = permisos.leerDecision(id);
    return { argv: window.__dialogoArgv.length ? window.__dialogoArgv[window.__dialogoArgv.length - 1] : null,
      decision, id, clave: permisos.clavePermisos(id),
      abierto: document.getElementById("dialogo-peticion-permisos").open,
      sesion: Object.keys(sessionStorage).filter((c) => /permiso/i.test(c)),
      estado: (() => { const m = PREVIA_PANEL.modeloCrudo();
        const n = m && m.raiz && m.raiz.hijos && m.raiz.hijos[0];
        return n ? n.textoDinamico : ""; })(),
      injected: PREVIA_PANEL.modeloCrudo() && PREVIA_PANEL.modeloCrudo().ejecucion &&
        PREVIA_PANEL.modeloCrudo().ejecucion.solicitudesPermisos || [],
    };
  `);
  if (concedido && concedido.argv && concedido.decision) break;
  await esperar(100);
}
const banderas = [];
for (let i = 1; i < ((concedido && concedido.argv) || []).length; i++) {
  if (concedido.argv[i - 1] === "--permiso") banderas.push(concedido.argv[i]);
}
comprueba("«Permitir» relanza preview con el permiso en el argv",
  !!concedido && concedido.argv && concedido.argv[0] === "preview" &&
  banderas.includes("android.permission.BLUETOOTH_CONNECT"),
  JSON.stringify(concedido && concedido.argv));
comprueba("la decisión se guarda en localStorage con la clave de la apk",
  !!concedido && !!concedido.decision && !!concedido.clave &&
  concedido.clave.startsWith("apkc-studio/permisos/v1/") &&
  (concedido.decision.concedidos || []).includes("android.permission.BLUETOOTH_CONNECT"),
  JSON.stringify(concedido && concedido.decision));
comprueba("no se escribe ningún permiso en sessionStorage",
  !!concedido && concedido.sesion.length === 0, JSON.stringify(concedido && concedido.sesion));
comprueba("el diálogo se cierra al decidir", !!concedido && concedido.abierto === false);
comprueba("la pantalla de chatbt refleja el permiso concedido",
  !!concedido && /concedido/.test(concedido.estado), concedido && concedido.estado);
const capturaConcedido = await capturar("chatbt-permitido.png");

const reabrir = await evaluar(`
  const vp = await import("/vista-previa.js");
  vp.pintarVistaPrevia(window.__dialogoModelo(false));
  await new Promise((resuelve) => setTimeout(resuelve, 200));
  return document.getElementById("dialogo-peticion-permisos").open;
`);
comprueba("con decisión guardada la misma petición no reabre el diálogo", reabrir === false);

// Segunda ronda: se borra la decisión (como haría un cambio desde los ajustes) y Escape deniega.
const reabierto = await evaluar(`
  const permisos = await import("/permisos.js");
  const id = PREVIA_PANEL.identidadPermisos();
  localStorage.removeItem(permisos.clavePermisos(id));
  const vp = await import("/vista-previa.js");
  vp.pintarVistaPrevia(window.__dialogoModelo(false));
  const dlg = document.getElementById("dialogo-peticion-permisos");
  for (let i = 0; i < 100 && !dlg.open; i++) {
    await new Promise((resuelve) => setTimeout(resuelve, 25));
  }
  return dlg.open;
`);
comprueba("sin decisión la petición vuelve a abrirse", reabierto === true);
const eventoEscape = { type: "keyDown", key: "Escape", code: "Escape",
  windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 };
await exec("Input.dispatchKeyEvent", eventoEscape);
await exec("Input.dispatchKeyEvent", { ...eventoEscape, type: "keyUp" });
let escape = null;
for (let i = 0; i < 100; i++) {
  escape = await evaluar(`
    const permisos = await import("/permisos.js");
    const id = PREVIA_PANEL.identidadPermisos();
    return { abierto: document.getElementById("dialogo-peticion-permisos").open,
      decision: permisos.leerDecision(id),
      argv: window.__dialogoArgv.length ? window.__dialogoArgv[window.__dialogoArgv.length - 1] : null,
      estado: (() => { const m = PREVIA_PANEL.modeloCrudo();
        const n = m && m.raiz && m.raiz.hijos && m.raiz.hijos[0];
        return n ? n.textoDinamico : ""; })() };
  `);
  if (escape && escape.decision && !escape.abierto) break;
  await esperar(100);
}
const banderasDenegadas = [];
for (let i = 1; i < ((escape && escape.argv) || []).length; i++) {
  if (escape.argv[i - 1] === "--permiso") banderasDenegadas.push(escape.argv[i]);
}
comprueba("Escape cierra el diálogo y guarda la denegación",
  !!escape && escape.abierto === false && !!escape.decision &&
  (escape.decision.concedidos || []).length === 0,
  JSON.stringify(escape && escape.decision));
comprueba("la denegación relanza preview sin banderas de permiso",
  !!escape && !!escape.argv && escape.argv[0] === "preview" && banderasDenegadas.length === 0,
  JSON.stringify(escape && escape.argv));
comprueba("la pantalla de chatbt refleja la denegación",
  !!escape && /denegado/.test(escape.estado), escape && escape.estado);
const capturaDenegado = await capturar("chatbt-denegado.png");

// F1: la relanzada no devuelve modelo. La decisión sembrada (INTERNET) es distinta de la que se
// pide (BLUETOOTH_CONNECT), así que se puede ver si se escribió la nueva antes de saber si el
// cambio llegó a la pantalla. Con el arreglo no se escribe, se restauran los concedidos y sigue
// en pantalla el modelo anterior, con el motivo del fallo en la línea de estado.
const fallido = await evaluar(`
  const permisos = await import("/permisos.js");
  const vp = await import("/vista-previa.js");
  const id = PREVIA_PANEL.identidadPermisos();
  const centinela = ["android.permission.INTERNET"];
  permisos.borrarDecision(id);
  vp.pintarVistaPrevia(window.__dialogoModelo(false));
  const dlg = document.getElementById("dialogo-peticion-permisos");
  for (let i = 0; i < 100 && !dlg.open; i++) await new Promise((r) => setTimeout(r, 25));
  permisos.guardarDecision(id, centinela);
  const ejecutarReal = window.hospedador.ejecutar;
  const argvAntes = window.__dialogoArgv.length;
  // La línea de estado se repinta después por otros observadores: se capturan TODAS las escrituras
  // para comprobar que el motivo del fallo se enseñó y que no se anunció éxito.
  window.__lineasVistas = [];
  const vigilante = new MutationObserver(() => {
    const estado = document.getElementById("vista-previa-estado");
    if (estado) window.__lineasVistas.push(estado.textContent || "");
  });
  vigilante.observe(document.getElementById("vista-previa-estado"),
    { childList: true, characterData: true, subtree: true });
  window.hospedador.ejecutar = async (argv) => {
    window.__dialogoArgv.push(argv.slice());
    return { tipo: "terminado", codigo: 1, consola: "[apkc] preview roto\\n" };
  };
  document.getElementById("permiso-peticion-permitir").click();
  for (let i = 0; i < 100; i++) {
    if (window.__dialogoArgv.length > argvAntes) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  await new Promise((r) => setTimeout(r, 100));
  vigilante.disconnect();
  const resultado = {
    decision: permisos.leerDecision(id),
    concedidos: PREVIA_PANEL.permisosConcedidos(),
    // Con --rom puede haber más de un lanzamiento: se devuelven todos los de este vuelo.
    argv: window.__dialogoArgv.slice(argvAntes),
    lineas: window.__lineasVistas,
    abierto: dlg.open,
  };
  window.hospedador.ejecutar = ejecutarReal;
  return resultado;
`);
comprueba("F1: la relanzada fallida sí entrega el permiso en el argv",
  !!fallido && Array.isArray(fallido.argv) &&
  fallido.argv.some((a) => banderasDe(a).includes("android.permission.BLUETOOTH_CONNECT")),
  JSON.stringify(fallido && fallido.argv));
comprueba("F1: la decisión anterior NO se sobrescribe cuando falla",
  !!fallido && !!fallido.decision &&
  fallido.decision.concedidos.join(",") === "android.permission.INTERNET",
  JSON.stringify(fallido && fallido.decision));
comprueba("F1: el conjunto del panel vuelve a la decisión anterior",
  !!fallido && fallido.concedidos.join(",") === "android.permission.INTERNET",
  JSON.stringify(fallido && fallido.concedidos));
comprueba("F1: se muestra el motivo del fallo, no «Permiso actualizado»",
  !!fallido && fallido.lineas.some((l) => /no devolvió un modelo legible/.test(l)) &&
  !fallido.lineas.some((l) => /Permiso actualizado/.test(l)),
  JSON.stringify(fallido && fallido.lineas));

// F1b: sin cajas en los ajustes (manifiesto sin permisos) la petición no puede descartarse en
// silencio. Debe quedar pendiente, avisar visiblemente y no escribir decisión. Al restaurar el
// manifiesto, el mismo diálogo debe poder decidirse.
const sinCajas = await evaluar(`
  const permisos = await import("/permisos.js");
  const vp = await import("/vista-previa.js");
  const id = PREVIA_PANEL.identidadPermisos();
  permisos.borrarDecision(id);
  vp.pintarVistaPrevia(window.__dialogoModelo(false));
  const dlg = document.getElementById("dialogo-peticion-permisos");
  for (let i = 0; i < 100 && !dlg.open; i++) await new Promise((r) => setTimeout(r, 25));
  // Los dos botones de ajustes desaparecen: aplicarDesdeAjustes no encuentra dónde aplicar y
  // debe devolver false. Es la forma determinista de falsificar el camino silencioso.
  const ids = ["previa-permisos", "vista-permisos"];
  const botones = ids.map((id) => document.getElementById(id));
  botones.forEach((b) => { if (b) b.removeAttribute("id"); });
  const ordenesAntes = window.__dialogoArgv.length;
  const permitir = document.getElementById("permiso-peticion-permitir");
  permitir.click();
  for (let i = 0; i < 100; i++) {
    if (document.getElementById("dialogo-peticion-permisos-aviso")) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  const aviso = document.getElementById("dialogo-peticion-permisos-aviso");
  const primero = {
    aviso: aviso ? aviso.textContent : "",
    abierto: dlg.open,
    decision: permisos.leerDecision(id),
    nuevasOrdenes: window.__dialogoArgv.length - ordenesAntes,
  };
  botones.forEach((b, i) => { if (b) b.id = ids[i]; });
  permitir.click();
  for (let i = 0; i < 100; i++) {
    if (permisos.leerDecision(id) && !dlg.open) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  return { primero, decision: permisos.leerDecision(id), abierto: dlg.open };
`);
comprueba("F1b: sin cajas se avisa en el diálogo en vez de descartar en silencio",
  !!sinCajas && /No se pudo aplicar la respuesta/.test(sinCajas.primero.aviso),
  sinCajas && sinCajas.primero.aviso);
comprueba("F1b: la petición queda pendiente (diálogo abierto y sin decisión)",
  !!sinCajas && sinCajas.primero.abierto === true && sinCajas.primero.decision === null,
  JSON.stringify(sinCajas && sinCajas.primero));
comprueba("F1b: no se relanza preview sin casillas que aplicar",
  !!sinCajas && sinCajas.primero.nuevasOrdenes === 0,
  sinCajas && sinCajas.primero.nuevasOrdenes);
comprueba("F1b: al restaurar las casillas la misma petición se decide",
  !!sinCajas && !!sinCajas.decision && sinCajas.abierto === false &&
  sinCajas.decision.concedidos.includes("android.permission.BLUETOOTH_CONNECT"),
  JSON.stringify(sinCajas && sinCajas.decision));

// F2: carrera de identidad en el build. Se publica un modelo con petición mientras el SHA del
// artefacto nuevo sigue sin resolverse. El id del build anterior no puede descartar la petición ni
// ligarla a su clave: el panel publica la medición en su puente y el módulo la espera en el evento.
// Un comentario distinto cambia el hash del artefacto sin cambiar sus permisos: así F2 sigue
// probando la carrera de identidad pero el diálogo de ajustes puede conmutar la casilla pedida.
const MANIFIESTO_NUEVO = "<!-- build nuevo -->" + MANIFIESTO_FALSO;
const shaNuevo = createHash("sha256").update(MANIFIESTO_NUEVO, "utf8").digest("hex");
const carrera = await evaluar(`
  const permisos = await import("/permisos.js");
  const vp = await import("/vista-previa.js");
  const dlg = document.getElementById("dialogo-peticion-permisos");
  await new Promise((r) => setTimeout(r, 200));
  const idViejo = PREVIA_PANEL.identidadPermisos();
  permisos.guardarDecision(idViejo, ["android.permission.INTERNET"]);
  // La medición del SHA queda suspendida a propósito: el evento llega ANTES de que exista el id.
  const bytesNuevos = new TextEncoder().encode(${JSON.stringify(MANIFIESTO_NUEVO)});
  const bytesReal = window.hospedador.bytes;
  let resolverBytes;
  window.hospedador.bytes = () => new Promise((res) => { resolverBytes = res; });
  vp.pintarVistaPrevia(window.__dialogoModelo(false));
  await new Promise((r) => setTimeout(r, 80));
  const durante = { id: PREVIA_PANEL.identidadPermisos(), abierto: dlg.open };
  resolverBytes(bytesNuevos);
  await new Promise((r) => setTimeout(r, 200));
  window.hospedador.bytes = async () => bytesNuevos;
  const idNuevo = PREVIA_PANEL.identidadPermisos();
  for (let i = 0; i < 100 && !dlg.open; i++) await new Promise((r) => setTimeout(r, 25));
  const abierto = dlg.open;
  const argvAntes = window.__dialogoArgv.length;
  document.getElementById("permiso-peticion-permitir").click();
  let decision = null;
  for (let i = 0; i < 100; i++) {
    decision = permisos.leerDecision(idNuevo);
    if (decision) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  // El --rom del frente de instaladas puede provocar otro lanzamiento después del de permisos.
  const argv = window.__dialogoArgv.slice(argvAntes);
  window.hospedador.bytes = bytesReal;
  return { idViejo, idNuevo, durante, abierto, decision, argv,
    decisionVieja: permisos.leerDecision(idViejo) };
`);
comprueba("F2: con el SHA en vuelo el diálogo no se abre ligado al id viejo",
  !!carrera && carrera.durante.id === carrera.idViejo && carrera.durante.abierto === false,
  JSON.stringify(carrera && [carrera.idViejo, carrera.durante]));
comprueba("F2: el diálogo se abre con el hash NUEVO, no con el del build anterior",
  !!carrera && carrera.abierto === true && carrera.idNuevo === "com.hola.chatbt|" + shaNuevo &&
  carrera.idNuevo !== carrera.idViejo,
  JSON.stringify(carrera && [carrera.idViejo, carrera.idNuevo, carrera.abierto]));
comprueba("F2: la decisión se guarda bajo el id NUEVO y la petición no se descarta",
  !!carrera && !!carrera.decision &&
  carrera.decision.concedidos.includes("android.permission.BLUETOOTH_CONNECT") &&
  Array.isArray(carrera.argv) &&
  carrera.argv.some((a) => banderasDe(a).includes("android.permission.BLUETOOTH_CONNECT")),
  JSON.stringify(carrera && [carrera.decision, carrera.argv]));
comprueba("F2: la decisión del build anterior queda intacta",
  !!carrera && !!carrera.decisionVieja &&
  carrera.decisionVieja.concedidos.join(",") === "android.permission.INTERNET",
  JSON.stringify(carrera && carrera.decisionVieja));

// F3: dos `change` de casilla concurrentes. El segundo lanzamiento devuelve null. Con el cerrojo
// solo hay dos órdenes (la segunda con la ÚLTIMA propuesta) y, al fallar, se restaura lo que la
// primera acabó de escribir: las casillas y la decisión persistida deben coincidir.
const concurrente = await evaluar(`
  const permisos = await import("/permisos.js");
  const id = PREVIA_PANEL.identidadPermisos();
  permisos.guardarDecision(id, ["android.permission.INTERNET"]);
  // El vuelo de la decisión anterior debe haber cerrado antes de sustituir el ejecutador: si no,
  // su última orden caería en el espejo de F3 y el recuento de dos lanzamientos sería engañoso.
  await new Promise((r) => setTimeout(r, 400));
  const boton = document.getElementById("vista-permisos");
  boton.click();
  const dlg = document.getElementById("vista-permisos-dialogo");
  const cajaDe = (nombre) => [...dlg.querySelectorAll(".previa-permisos-caja")].find((c) => {
    const codigo = c.parentElement.querySelector("code");
    return codigo && codigo.textContent === nombre;
  });
  // Las casillas ya existían de la ronda anterior: esperar solo a que haya casillas no basta. Se
  // espera a que el diálogo abierto repinte INTERNET marcado y BLUETOOTH sin marcar, que es cuando
  // la manejadora asíncrona ya hidrató el conjunto de concedidos desde la decisión sembrada.
  for (let i = 0; i < 100; i++) {
    const btListo = cajaDe("android.permission.BLUETOOTH_CONNECT");
    const inLista = cajaDe("android.permission.INTERNET");
    if (dlg.open && btListo && inLista && inLista.checked && !btListo.checked) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  const antesDeCambiar = PREVIA_PANEL.permisosConcedidos();
  const bt = cajaDe("android.permission.BLUETOOTH_CONNECT");
  const inEt = cajaDe("android.permission.INTERNET");
  const ejecutarReal = window.hospedador.ejecutar;
  const ordenes = [];
  window.hospedador.ejecutar = async (argv) => {
    ordenes.push(argv.slice());
    if (ordenes.length === 1) {
      return { tipo: "terminado", codigo: 0,
        consola: JSON.stringify(window.__dialogoModelo(true)) + "\\n[apkc] finished" };
    }
    return { tipo: "terminado", codigo: 1, consola: "[apkc] preview roto\\n" };
  };
  bt.checked = true;
  bt.dispatchEvent(new Event("change", { bubbles: true }));
  inEt.checked = false;
  inEt.dispatchEvent(new Event("change", { bubbles: true }));
  for (let i = 0; i < 100 && ordenes.length < 2; i++) {
    await new Promise((r) => setTimeout(r, 25));
  }
  await new Promise((r) => setTimeout(r, 150));
  window.hospedador.ejecutar = ejecutarReal;
  const decision = permisos.leerDecision(id);
  const casillas = [...dlg.querySelectorAll(".previa-permisos-caja")]
    .filter((c) => c.checked)
    .map((c) => c.parentElement.querySelector("code").textContent).sort();
  const banderas = (argv) => {
    const salida = [];
    for (let i = 1; i < argv.length; i++) if (argv[i - 1] === "--permiso") salida.push(argv[i]);
    return salida;
  };
  return { id, decision, casillas, antesDeCambiar,
    ordenes: ordenes.length, argv: ordenes[ordenes.length - 1] || [],
    lanzamientos: ordenes.map(banderas) };
`);
comprueba("F3: los cambios parten de la decisión sembrada, no del conjunto anterior",
  !!concurrente && concurrente.antesDeCambiar.join(",") === "android.permission.INTERNET",
  JSON.stringify(concurrente && concurrente.antesDeCambiar));
comprueba("F3: dos cambios concurrentes se serializan en dos lanzamientos",
  !!concurrente && concurrente.ordenes === 2 && concurrente.argv[0] === "preview",
  JSON.stringify(concurrente && [concurrente.ordenes, concurrente.lanzamientos]));
comprueba("F3: la decisión guardada es la de la primera escritura verificada",
  !!concurrente && !!concurrente.decision &&
  concurrente.decision.concedidos.join(",") ===
    "android.permission.BLUETOOTH_CONNECT,android.permission.INTERNET",
  JSON.stringify(concurrente && concurrente.decision));
comprueba("F3: las casillas coinciden con la decisión persistida tras el fallo",
  !!concurrente && !!concurrente.decision &&
  concurrente.casillas.join(",") === concurrente.decision.concedidos.join(","),
  JSON.stringify(concurrente && [concurrente.casillas, concurrente.decision]));

// Helper del emulador: el diálogo es del ESTUDIO, se abre en cada corrida y no guarda la respuesta.
// Se falsifica `hospedador.ejecutar` para que la corrida relanzada ya no pida el permiso, como haría
// una ROM que pudo leer el archivo después de concederlo.
const helperPrep = await evaluar(`
  const permisos = await import("/permisos.js");
  localStorage.clear();
  window.__dialogoArgv = [];
  window.__ejecutarAntesHelper = window.hospedador.ejecutar;
  const plantilla = ${JSON.stringify(PLANTILLA)};
  window.__modeloHelper = () => {
    const modelo = JSON.parse(JSON.stringify(plantilla));
    modelo.ejecucion.solicitudesPermisos = [
      { permiso: "android.permission.BLUETOOTH_CONNECT", helper: true, entregada: false },
    ];
    return modelo;
  };
  window.hospedador.ejecutar = async (argv) => {
    window.__dialogoArgv.push(argv.slice());
    const modelo = window.__modeloHelper();
    modelo.ejecucion.solicitudesPermisos = [];
    modelo.raiz.hijos[0].textoDinamico = argv.includes("android.permission.BLUETOOTH_CONNECT")
      ? "Permiso concedido: chatbt conectado" : "Permiso denegado: chatbt sin Bluetooth";
    return { tipo: "terminado", codigo: 0,
      consola: JSON.stringify(modelo) + "\\n[apkc] finished" };
  };
  const detectada = permisos.solicitudesDeModelo({ paquete: "com.hola.chatbt",
    ejecucion: { solicitudesPermisos: [
      { permiso: "android.permission.CAMERA", helper: true, entregada: false },
    ] } });
  const normal = permisos.solicitudesDeModelo({ paquete: "com.hola.chatbt",
    ejecucion: { solicitudesPermisos: ["android.permission.CAMERA"] } });
  return {
    helper: !!(detectada && detectada.helper),
    permisos: (detectada && detectada.permisos) || [],
    normalHelper: !!(normal && normal.helper),
  };
`);
comprueba("H0: una entrada helper se detecta y una petición normal no",
  !!helperPrep && helperPrep.helper === true && helperPrep.normalHelper === false &&
  (helperPrep.permisos || []).join(",") === "android.permission.CAMERA",
  JSON.stringify(helperPrep));

const helperUno = await evaluar(`
  const vp = await import("/vista-previa.js");
  const dlg = document.getElementById("dialogo-peticion-permisos");
  if (dlg.open) dlg.close();
  vp.pintarVistaPrevia(window.__modeloHelper());
  for (let i = 0; i < 100 && !dlg.open; i++) await new Promise((r) => setTimeout(r, 25));
  const ayuda = document.getElementById("dialogo-peticion-permisos-helper");
  const cuerpo = document.getElementById("dialogo-peticion-permisos-cuerpo");
  const nota = [...cuerpo.querySelectorAll("p.nota")]
    .find((p) => p.id !== "dialogo-peticion-permisos-helper");
  const caja = ayuda ? ayuda.getBoundingClientRect() : { height: 0 };
  return {
    abierto: dlg.open,
    descrito: (dlg.getAttribute("aria-describedby") || "").split(/\\s+/),
    texto: ayuda ? ayuda.textContent : "",
    visible: !!ayuda && !ayuda.hidden && caja.height > 0,
    notaOculta: nota ? !!nota.hidden : false,
  };
`);
comprueba("H1: la petición helper abre el diálogo (primera corrida)",
  !!helperUno && helperUno.abierto === true);
comprueba("H3: el texto de ayuda del emulador está visible",
  !!helperUno && helperUno.visible &&
  /Se detectó que este permiso estaba denegado y no se pidió el permiso/.test(helperUno.texto) &&
  /no un comportamiento de Android/.test(helperUno.texto),
  helperUno && helperUno.texto);
comprueba("H3: aria-describedby apunta al texto de ayuda y al cuerpo",
  !!helperUno && helperUno.descrito.includes("dialogo-peticion-permisos-helper") &&
  helperUno.descrito.includes("dialogo-peticion-permisos-cuerpo"),
  JSON.stringify(helperUno && helperUno.descrito));
comprueba("H3: la nota de decisión guardada se oculta en una petición helper",
  !!helperUno && helperUno.notaOculta === true);
const capturaHelper = await capturar("dialogo-helper.png");

const helperDos = await evaluar(`
  const permisos = await import("/permisos.js");
  const vp = await import("/vista-previa.js");
  const dlg = document.getElementById("dialogo-peticion-permisos");
  const id = PREVIA_PANEL.identidadPermisos();
  const clavesAntes = Object.keys(localStorage).sort();
  const ordenesAntes = window.__dialogoArgv.length;
  document.getElementById("permiso-peticion-permitir").click();
  for (let i = 0; i < 100; i++) {
    if (window.__dialogoArgv.length > ordenesAntes && !dlg.open) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  const argv = window.__dialogoArgv[window.__dialogoArgv.length - 1] || [];
  const banderas = [];
  for (let i = 1; i < argv.length; i++) if (argv[i - 1] === "--permiso") banderas.push(argv[i]);
  const despues = {
    argv, banderas, abierto: dlg.open, claves: Object.keys(localStorage).sort(),
    clavesAntes, decision: permisos.leerDecision(id), id,
  };
  // Otra corrida con la MISMA petición helper debe volver a abrir el diálogo.
  vp.pintarVistaPrevia(window.__modeloHelper());
  for (let i = 0; i < 100 && !dlg.open; i++) await new Promise((r) => setTimeout(r, 25));
  return { ...despues, segunda: dlg.open };
`);
comprueba("H2: Permitir relanza preview con --permiso del helper",
  !!helperDos && helperDos.argv[0] === "preview" &&
  (helperDos.banderas || []).includes("android.permission.BLUETOOTH_CONNECT"),
  JSON.stringify(helperDos && helperDos.argv));
comprueba("H2: la relanzada helper conserva la ROM de la sesión y la apk correcta",
  !!helperDos && helperDos.argv.indexOf("--rom") > 0 &&
  !!helperDos.argv[helperDos.argv.indexOf("--rom") + 1] &&
  helperDos.argv[helperDos.argv.length - 1] === "build/app.apk",
  JSON.stringify(helperDos && helperDos.argv));
comprueba("H2: la decisión helper no escribe ninguna clave en localStorage",
  !!helperDos && helperDos.claves.join(",") === helperDos.clavesAntes.join(",") &&
  helperDos.decision === null,
  JSON.stringify(helperDos && [helperDos.clavesAntes, helperDos.claves, helperDos.decision]));
comprueba("H2: la misma petición helper abre el diálogo en otra corrida",
  !!helperDos && helperDos.segunda === true);

const helperDenegar = await evaluar(`
  const dlg = document.getElementById("dialogo-peticion-permisos");
  const antes = window.__dialogoArgv.length;
  document.getElementById("permiso-peticion-denegar").click();
  for (let i = 0; i < 100; i++) {
    if (window.__dialogoArgv.length > antes && !dlg.open) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  const argv = window.__dialogoArgv[window.__dialogoArgv.length - 1] || [];
  const banderas = [];
  for (let i = 1; i < argv.length; i++) if (argv[i - 1] === "--permiso") banderas.push(argv[i]);
  return { argv, banderas, abierto: dlg.open };
`);
comprueba("H2: Denegar relanza preview sin la bandera del helper",
  !!helperDenegar && helperDenegar.argv[0] === "preview" && helperDenegar.banderas.length === 0,
  JSON.stringify(helperDenegar && helperDenegar.argv));

const normalRound = await evaluar(`
  const permisos = await import("/permisos.js");
  const vp = await import("/vista-previa.js");
  const dlg = document.getElementById("dialogo-peticion-permisos");
  window.hospedador.ejecutar = window.__ejecutarAntesHelper;
  if (dlg.open) dlg.close();
  const plantilla = ${JSON.stringify(PLANTILLA)};
  const modeloNormal = () => JSON.parse(JSON.stringify(plantilla));
  vp.pintarVistaPrevia(modeloNormal());
  for (let i = 0; i < 100 && !dlg.open; i++) await new Promise((r) => setTimeout(r, 25));
  const primera = dlg.open;
  const ayuda = !!document.getElementById("dialogo-peticion-permisos-helper");
  const descrito = dlg.getAttribute("aria-describedby") || "";
  document.getElementById("permiso-peticion-permitir").click();
  const id = PREVIA_PANEL.identidadPermisos();
  let decision = null;
  for (let i = 0; i < 100; i++) {
    decision = permisos.leerDecision(id);
    if (decision && !dlg.open) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  vp.pintarVistaPrevia(modeloNormal());
  await new Promise((r) => setTimeout(r, 250));
  return { primera, ayuda, descrito, decision, reabrio: dlg.open,
    clave: permisos.clavePermisos(id) };
`);
comprueba("H4: una petición normal abre sin texto de ayuda y con el aria original",
  !!normalRound && normalRound.primera === true && normalRound.ayuda === false &&
  normalRound.descrito === "dialogo-peticion-permisos-cuerpo",
  JSON.stringify(normalRound && [normalRound.primera, normalRound.ayuda, normalRound.descrito]));
comprueba("H4: la petición normal sigue persistiendo su decisión",
  !!normalRound && !!normalRound.decision &&
  (normalRound.decision.concedidos || []).includes("android.permission.BLUETOOTH_CONNECT"),
  JSON.stringify(normalRound && normalRound.decision));
comprueba("H4: la petición normal sigue deduplicando",
  !!normalRound && normalRound.reabrio === false);

// Los JSON REALES que publica `apkc preview` con apps instaladas, no los objetos inventados arriba:
// `oracle-chatbt.json` trae un `requestPermissions` entregado (petición normal) y `oracle-gestor.json`
// trae un `canRead` denegado marcado como helper. El arnés debe abrir el diálogo correcto en cada
// uno aunque la forma de `solicitudesPermisos` no sea la del `permiso` suelto de las fixtures.
const ORACULOS = path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web",
  "apps-instaladas-rom");
const chatbtReal = fs.readFileSync(path.join(ORACULOS, "oracle-chatbt.json"), "utf8");
const gestorReal = fs.readFileSync(path.join(ORACULOS, "oracle-gestor.json"), "utf8");
const reales = await evaluar(`
  const permisos = await import("/permisos.js");
  const vp = await import("/vista-previa.js");
  const dlg = document.getElementById("dialogo-peticion-permisos");
  localStorage.clear();
  if (dlg.open) dlg.close();
  const forma = (texto) => {
    const s = permisos.solicitudesDeModelo(JSON.parse(texto));
    return s && { helper: s.helper, permisos: s.permisos, app: s.app };
  };
  const chat = forma(${JSON.stringify(chatbtReal)});
  const gestor = forma(${JSON.stringify(gestorReal)});
  const estadoDialogo = () => ({
    abierto: dlg.open,
    ayuda: !!document.getElementById("dialogo-peticion-permisos-helper"),
    descrito: dlg.getAttribute("aria-describedby") || "",
    app: (document.getElementById("dialogo-peticion-permisos-app") || {}).textContent || "",
    permisos: [...document.querySelectorAll("#dialogo-peticion-permisos-lista code")]
      .map((e) => e.textContent),
  });
  vp.pintarVistaPrevia(JSON.parse(${JSON.stringify(chatbtReal)}));
  for (let i = 0; i < 120 && !dlg.open; i++) await new Promise((r) => setTimeout(r, 25));
  const chatDialogo = estadoDialogo();
  if (dlg.open) dlg.close();
  vp.pintarVistaPrevia(JSON.parse(${JSON.stringify(gestorReal)}));
  for (let i = 0; i < 120 && !dlg.open; i++) await new Promise((r) => setTimeout(r, 25));
  const gestorDialogo = estadoDialogo();
  return { chat, gestor, chatDialogo, gestorDialogo };
`);
comprueba("R0: los JSON reales se leen con su forma verdadera (uno normal, uno helper)",
  !!reales && reales.chat && reales.chat.helper === false &&
  (reales.chat.permisos || []).includes("android.permission.BLUETOOTH_CONNECT") &&
  !!reales.gestor && reales.gestor.helper === true &&
  (reales.gestor.permisos || []).join(",") === "android.permission.READ_EXTERNAL_STORAGE",
  JSON.stringify(reales && [reales.chat, reales.gestor]));
comprueba("R1: el JSON real de chatbt abre un diálogo normal, sin texto de ayuda",
  !!reales && reales.chatDialogo.abierto === true && reales.chatDialogo.ayuda === false &&
  reales.chatDialogo.descrito === "dialogo-peticion-permisos-cuerpo" &&
  reales.chatDialogo.permisos.includes("android.permission.BLUETOOTH_CONNECT"),
  JSON.stringify(reales && reales.chatDialogo));
comprueba("R2: el JSON real del Gestor abre el diálogo helper con su texto y su aria",
  !!reales && reales.gestorDialogo.abierto === true && reales.gestorDialogo.ayuda === true &&
  /dialogo-peticion-permisos-helper/.test(reales.gestorDialogo.descrito) &&
  /dialogo-peticion-permisos-cuerpo/.test(reales.gestorDialogo.descrito) &&
  reales.gestorDialogo.permisos.join(",") === "android.permission.READ_EXTERNAL_STORAGE",
  JSON.stringify(reales && reales.gestorDialogo));
// El modelo de chatbt dice `com.hola.contador`, pero su petición real dice `com.hola.reloj`: el
// diálogo debe nombrar a quien pidió el permiso. La petición helper del Gestor trae `paquete:"a"`
// como marcador, así que ahí sigue mandando el paquete del modelo.
comprueba("R3: el diálogo nombra la app de la petición, no la del modelo que envuelve la pantalla",
  !!reales && reales.chat.app === "com.hola.reloj" &&
  reales.chatDialogo.app === "com.hola.reloj" &&
  reales.chatDialogo.app !== "com.hola.contador",
  JSON.stringify(reales && [reales.chat.app, reales.chatDialogo.app]));
comprueba("R4: la petición helper sigue nombrando al modelo, no al marcador del emulador",
  !!reales && reales.gestorDialogo.app === "com.martinmimigames.simplefileexplorer",
  JSON.stringify(reales && reales.gestorDialogo.app));

// La APK de la respuesta helper no está en el JSON de `preview`: se toma del puente del panel, que
// publica la MISMA ruta que usa `argvDePrevia`. El arnés no monta el fichero del equipo, así que la
// ruta de Termux se publica en el espejo del puente como centinela; el modelo lleva a propósito la
// ruta vieja para demostrar que el JSON no manda en esta decisión.
const RUTA_TERMUX = "/home/leonisauro/Downloads/termux-app_v0.118.3+github-debug_x86_64.apk";
const termux = await evaluar(`
  const vp = await import("/vista-previa.js");
  const dlg = document.getElementById("dialogo-peticion-permisos");
  const puente = window.PREVIA_PANEL;
  const RUTA = ${JSON.stringify(RUTA_TERMUX)};
  const apkReal = puente.apkDePrevia;
  const ejecutarAntes = window.hospedador.ejecutar;
  window.__dialogoArgv = [];
  window.hospedador.ejecutar = async (argv) => {
    window.__dialogoArgv.push(argv.slice());
    const modelo = window.__modeloHelper();
    modelo.ejecucion.solicitudesPermisos = [];
    return { tipo: "terminado", codigo: 0,
      consola: JSON.stringify(modelo) + "\\n[apkc] finished" };
  };
  // Una orden REAL del panel (cambiar idioma vuelve a lanzar preview) debe dejar expuesta la
  // MISMA ruta que viajó en su argv, no la copia de la última compilación.
  await puente.cambiarLocale("es");
  const argvPanel = window.__dialogoArgv[window.__dialogoArgv.length - 1] || [];
  const expuesta = typeof apkReal === "function" ? apkReal() : null;
  const modelo = window.__modeloHelper();
  modelo.apk = "build/app.apk";
  if (dlg.open) dlg.close();
  puente.apkDePrevia = () => RUTA;
  vp.pintarVistaPrevia(modelo);
  for (let i = 0; i < 100 && !dlg.open; i++) await new Promise((r) => setTimeout(r, 25));
  const antes = window.__dialogoArgv.length;
  document.getElementById("permiso-peticion-permitir").click();
  for (let i = 0; i < 100 && window.__dialogoArgv.length === antes && dlg.open; i++) {
    await new Promise((r) => setTimeout(r, 25));
  }
  const argv = window.__dialogoArgv[window.__dialogoArgv.length - 1] || [];
  // Una APK cargada sin ruta resoluble no debe relanzar contra otra apk: queda pendiente y avisa.
  puente.apkDePrevia = () => "";
  vp.pintarVistaPrevia(window.__modeloHelper());
  for (let i = 0; i < 100 && !dlg.open; i++) await new Promise((r) => setTimeout(r, 25));
  const antesSinRuta = window.__dialogoArgv.length;
  document.getElementById("permiso-peticion-permitir").click();
  for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 25));
  const aviso = document.getElementById("dialogo-peticion-permisos-aviso");
  const sinRuta = { abierto: dlg.open, ordenes: window.__dialogoArgv.length - antesSinRuta,
    aviso: !!aviso && !!aviso.textContent };
  puente.apkDePrevia = apkReal;
  window.hospedador.ejecutar = ejecutarAntes;
  if (dlg.open) dlg.close();
  return { expuesta, argvPanel, argv, sinRuta };
`);
comprueba("R5: el puente publica la ruta exacta que usó la última orden del panel",
  !!termux && typeof termux.expuesta === "string" && termux.expuesta.length > 0 &&
  termux.expuesta === termux.argvPanel[termux.argvPanel.length - 1],
  JSON.stringify(termux && [termux.expuesta, termux.argvPanel]));
comprueba("R6: Permitir en el helper recarga la APK de Termux, nunca build/app.apk",
  !!termux && termux.argv[0] === "preview" &&
  termux.argv.indexOf("--rom") > 0 &&
  termux.argv[termux.argv.length - 1] === RUTA_TERMUX &&
  !termux.argv.includes("build/app.apk"),
  JSON.stringify(termux && termux.argv));
comprueba("R7: sin ruta resoluble la petición queda pendiente, con aviso y sin relanzar",
  !!termux && termux.sinRuta.abierto === true && termux.sinRuta.ordenes === 0 &&
  termux.sinRuta.aviso === true,
  JSON.stringify(termux && termux.sinRuta));

console.log("  capturas: " + [capturaDialogo, capturaConcedido, capturaDenegado, capturaHelper].join(", "));
const origenLimpio = detector.informar();
console.log("dialogo: " + (hechos + fallos) + " comprobaciones, " + fallos + " fallos");
cdp.cerrar();
apagar();
process.exit(fallos === 0 && origenLimpio ? 0 : 1);
