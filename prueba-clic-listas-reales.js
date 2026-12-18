// Oráculo CDP del clic sobre las filas del Gestor con el MODELO REAL de `apkc preview`. Sirve el
// JSON desde un fichero (nunca incrustado en el código: eso daba SyntaxError y ningún argv), siembra
// la página en un puerto efímero, pulsa `test_files` en el punto que el pintor DIBUJA y comprueba el
// argv, el modelo que vuelve y una segunda fila. Sin gate, sin wasm y sin peticiones fuera del origen.
//
// uso: node prueba-clic-listas-reales.js [índice-de-fila] [desplazamiento-dp]
// por defecto: fila 3 (`test_files`) sin desplazamiento; con APKC_PREVIEW_REAL se ejecuta el binario
// nativo para responder al clic; si no, se sirve la captura `pulsar-3.json` de la misma ejecución.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { crearDetectorOrigen } from "./origen-seguro.js";

const DIRECTORIO = path.resolve(path.dirname(new URL(import.meta.url).pathname));
const CACHE = path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web", "clic-listas-real");
const GESTOR = path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web", "gestor-claro");
const MODELO_REAL = path.join(GESTOR, "preview.json");
const MODELO_PULSADO = path.join(GESTOR, "pulsar-3.json");
const APK_GESTOR = "/home/leonisauro/Downloads/com.martinmimigames.simplefileexplorer_20.apk";
const ROM_GESTOR = [
  path.join(DIRECTORIO, "apkc-emulador", "rom.json"),
  "/home/leonisauro/Develop/Go/apkc-web/studio/apkc-emulador/rom.json",
].find((r) => fs.existsSync(r)) || "";
const APKC_NATIVO = process.env.APKC_PREVIEW_REAL || path.join(GESTOR, "apkc-menu");
const FILA = Number(process.argv[2] ?? 3);
const DESP = Number(process.argv[3] ?? 0);
if (!fs.existsSync(MODELO_REAL) || !fs.existsSync(MODELO_PULSADO)) {
  // Esta prueba existe para medir el clic sobre el MODELO REAL: sin las capturas no puede
  // jurar nada. Antes salía con 0 y el orá parecía verde; ahora cuenta como fallo explícito.
  console.log(" FALLO sin las capturas reales del Gestor (" + MODELO_REAL + ", " + MODELO_PULSADO +
    "): la prueba del clic no puede correr");
  console.log("clic listas reales: 1 fallo");
  process.exit(1);
}
fs.mkdirSync(CACHE, { recursive: true });
const PERFIL = path.join(CACHE, "prueba-clic-" + process.pid);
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
  if (relativa === "/modelo-real.json") {
    respuesta.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    return void respuesta.end(fs.readFileSync(MODELO_REAL));
  }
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
const ORIGEN = "http://127.0.0.1:" + servidor.address().port;
const detector = crearDetectorOrigen(() => ORIGEN);

const LIBS = path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web", "chromium-libs");
const navegador = spawn(process.env.CHROME_BIN || "/usr/bin/chromium", [
  "--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu",
  "--disable-dev-shm-usage", "--remote-allow-origins=*", "--no-first-run",
  "--disable-extensions", "--disable-sync", "--window-size=1280,900",
  "--user-data-dir=" + PERFIL, "--remote-debugging-port=0", ORIGEN + "/index.html",
], { stdio: ["ignore", "pipe", "pipe"], env: {
  ...process.env,
  LD_LIBRARY_PATH: LIBS + (process.env.LD_LIBRARY_PATH ? ":" + process.env.LD_LIBRARY_PATH : ""),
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
        excepcion.text || "excepción en la página").slice(0, 700));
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

// El binario nativo es el oráculo del modelo que devuelve el intérprete; si no está, se usa la
// captura de esa MISMA ejecución. Nunca se inventa un modelo para que la prueba salga verde.
function modeloDelClic() {
  if (fs.existsSync(APKC_NATIVO) && fs.existsSync(ROM_GESTOR) && fs.existsSync(APK_GESTOR)) {
    const argv = ["preview", "--rom", ROM_GESTOR,
      "--permiso", "android.permission.READ_EXTERNAL_STORAGE",
      "--pulsar", "id/menu_quick_switch", "--pulsar", "id/drive_list:0",
      "--pulsar", "id/list:" + FILA, APK_GESTOR];
    const r = spawnSync(APKC_NATIVO, argv, { encoding: "utf8" });
    if (r.status === 0 && r.stdout.trim()) return r.stdout;
  }
  return fs.readFileSync(MODELO_PULSADO, "utf8");
}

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
    const modelo = await (await fetch("/modelo-real.json")).json();
    window.__modeloReal = modelo;
    window.__argvReal = [];
    const h = window.hospedador;
    h.cwd = async () => ({ tipo: "ok" });
    h.leer = async () => ({ tipo: "error", error: "sin opener en la sonda" });
    h.escribir = async () => ({ tipo: "error", error: "sin opener en la sonda" });
    h.ejecutar = async (argv) => {
      window.__argvReal.push(argv.slice());
      return { tipo: "terminado", codigo: 0, consola: window.__modeloRespuesta + "\\n" };
    };
    vp.pintarVistaPrevia(modelo);
    await new Promise((resuelve) => setTimeout(resuelve, 350));
    const lienzo = document.getElementById("previa-lateral-canvas");
    // pintarVistaPrevia pinta directamente; la página real pasa por pintarRender, que publica
    // en el lienzo la bajada del decor del sistema. Repetir aquí esa publicación es lo que hace
    // que el clic se mida sobre lo que el usuario VE, no sobre el marco crudo del modelo.
    const pintado = vp.pintarModelo(lienzo, modelo, { desplazamiento: 0 });
    lienzo.__espacio = { ancho: pintado.ancho, alto: pintado.alto };
    lienzo.__bajada = pintado.decor && Number.isFinite(pintado.decor.arriba) ? pintado.decor.arriba : 0;
    lienzo.__modeloPintado = pintado.modelo || null;
    const caja = lienzo.getBoundingClientRect();
    return { ancho: caja.width, alto: caja.height, x: caja.left + caja.width / 2,
      y: caja.top + caja.height / 2, espacio: lienzo.__espacio, bajada: lienzo.__bajada,
      nodos: modelo.nodos, tope: vp.maxDesplazamiento(modelo) };
  `);
  comprueba("el modelo real se sirvió y el canvas mide",
    sembrado.ancho > 0 && sembrado.alto > 0 && sembrado.nodos > 0,
    JSON.stringify({ ancho: sembrado.ancho, alto: sembrado.alto, tope: sembrado.tope }));
  await exec("Runtime.evaluate", { expression:
    "window.__modeloRespuesta = " + JSON.stringify(modeloDelClic()) + ";" });

  if (DESP !== 0) {
    await exec("Input.dispatchMouseEvent", { type: "mouseWheel", x: sembrado.x, y: sembrado.y,
      deltaX: 0, deltaY: DESP * (sembrado.espacio.alto / 640), button: "none", buttons: 0 });
    await esperar(300);
  }

  // El punto se toma de la geometría que el PINTOR usa de verdad (modeloConEjecución + lineas),
  // no de dp del modelo crudo divididos por el alto del espacio: eso sacaba el clic del canvas.
  const punto = await evaluar(`
    const pp = await import("/previa-panel.js");
    const vp = await import("/vista-previa.js");
    const lienzo = document.getElementById("previa-lateral-canvas");
    const caja = lienzo.getBoundingClientRect();
    const escalado = pp.modeloParaFramebuffer(window.__modeloReal, 360, 640);
    const ctx = document.createElement("canvas").getContext("2d");
    const pintado = vp.modeloConLineas(ctx, vp.modeloConEjecucion(escalado),
      lienzo.__espacio.ancho, lienzo.__espacio.alto);
    const r = vp.rectsEscalados(pintado, lienzo.__espacio.ancho, lienzo.__espacio.alto, null,
      Number(lienzo.dataset.desplazamiento || 0)).find((x) => x.idRef === "id/list:${FILA}");
    if (!r) throw new Error("sin id/list:${FILA} en la geometría pintada");
    const bajada = Number.isFinite(lienzo.__bajada) ? lienzo.__bajada : 0;
    return { x: caja.left + (r.x + r.ancho / 2) * caja.width / lienzo.__espacio.ancho,
      y: caja.top + (r.y + bajada + r.alto / 2) * caja.height / lienzo.__espacio.alto,
      idRef: r.idRef, oyente: r.oyente, desplazamiento: lienzo.dataset.desplazamiento };
  `);
  comprueba("la fila pintada responde al toque", punto.idRef === "id/list:" + FILA && punto.oyente,
    JSON.stringify(punto));
  await exec("Input.dispatchMouseEvent", {
    type: "mousePressed", x: punto.x, y: punto.y, button: "left", buttons: 1, clickCount: 1,
  });
  await exec("Input.dispatchMouseEvent", {
    type: "mouseReleased", x: punto.x, y: punto.y, button: "left", buttons: 0, clickCount: 1,
  });
  await esperar(450);
  const resultado = await evaluar(`
    const vp = await import("/vista-previa.js");
    const pulsados = window.__argvReal.filter((a) => a.includes("--pulsar"))
      .map((a) => a[a.indexOf("--pulsar") + 1]);
    const filas = [];
    const visitar = (n) => { if (!n) return;
      if (String(n.texto || "").startsWith("test_file")) filas.push(n.texto);
      (n.hijos || []).forEach(visitar); };
    visitar(vp.modeloActual() && vp.modeloActual().raiz);
    return { argv: window.__argvReal, pulsados, filas };
  `);
  console.log("  dato  argv y modelo: " + JSON.stringify(resultado));
  comprueba("el clic real entrega --pulsar id/list:" + FILA,
    resultado.pulsados.includes("id/list:" + FILA), JSON.stringify(resultado.pulsados));
  if (FILA === 3) {
    comprueba("el modelo repintado trae test_file1..3.txt",
      ["test_file1.txt", "test_file2.txt", "test_file3.txt"].every((t) => resultado.filas.includes(t)),
      JSON.stringify(resultado.filas));
  }

  const punto2 = await evaluar(`
    const pp = await import("/previa-panel.js");
    const vp = await import("/vista-previa.js");
    const lienzo = document.getElementById("previa-lateral-canvas");
    const caja = lienzo.getBoundingClientRect();
    const m = vp.modeloActual();
    const escalado = pp.modeloParaFramebuffer(m, 360, 640);
    const ctx = document.createElement("canvas").getContext("2d");
    const pintado = vp.modeloConLineas(ctx, vp.modeloConEjecucion(escalado),
      lienzo.__espacio.ancho, lienzo.__espacio.alto);
    const r = vp.rectsEscalados(pintado, lienzo.__espacio.ancho, lienzo.__espacio.alto, null,
      Number(lienzo.dataset.desplazamiento || 0)).find((x) => x.idRef === "id/list:1");
    if (!r) throw new Error("sin id/list:1 en el modelo repintado");
    const bajada = Number.isFinite(lienzo.__bajada) ? lienzo.__bajada : 0;
    return { x: caja.left + (r.x + r.ancho / 2) * caja.width / lienzo.__espacio.ancho,
      y: caja.top + (r.y + bajada + r.alto / 2) * caja.height / lienzo.__espacio.alto };
  `);
  await exec("Input.dispatchMouseEvent", {
    type: "mousePressed", x: punto2.x, y: punto2.y, button: "left", buttons: 1, clickCount: 1,
  });
  await exec("Input.dispatchMouseEvent", {
    type: "mouseReleased", x: punto2.x, y: punto2.y, button: "left", buttons: 0, clickCount: 1,
  });
  await esperar(400);
  const argv2 = await evaluar(`return window.__argvReal.filter((a) => a.includes("--pulsar"))
    .map((a) => a[a.indexOf("--pulsar") + 1]);`);
  comprueba("el segundo clic entrega --pulsar id/list:1", argv2.includes("id/list:1"),
    JSON.stringify(argv2));

  // El EditText de filtro pintado cae 48 px por debajo del marco del modelo. Un clic en su punto
  // VISIBLE no debe entregar --pulsar a la primera fila: debe abrir el campo y escribir con
  // --escribir sobre su idRef real.
  const filtro = await evaluar(`
    const pp = await import("/previa-panel.js");
    const vp = await import("/vista-previa.js");
    const lienzo = document.getElementById("previa-lateral-canvas");
    const caja = lienzo.getBoundingClientRect();
    const escalado = pp.modeloParaFramebuffer(vp.modeloActual(), 360, 640);
    const ctx = document.createElement("canvas").getContext("2d");
    const pintado = vp.modeloConLineas(ctx, vp.modeloConEjecucion(escalado), lienzo.__espacio.ancho, lienzo.__espacio.alto);
    const rect = vp.rectsEscalados(pintado, lienzo.__espacio.ancho, lienzo.__espacio.alto, null, 0)
      .find((x) => x.id === "id/filter");
    if (!rect) return null;
    const bajada = Number.isFinite(lienzo.__bajada) ? lienzo.__bajada : 0;
    return { x: caja.left + (rect.x + rect.ancho / 2) * caja.width / lienzo.__espacio.ancho,
      y: caja.top + (rect.y + bajada + rect.alto / 2) * caja.height / lienzo.__espacio.alto,
      idRef: rect.idRef, bajada };
  `);
  if (!filtro) {
    comprueba("el EditText de filtro existe en el modelo real", false);
  } else {
    await evaluar("window.__argvReal=[]; return true;");
    await exec("Input.dispatchMouseEvent", { type: "mousePressed", x: filtro.x, y: filtro.y,
      button: "left", buttons: 1, clickCount: 1 });
    await exec("Input.dispatchMouseEvent", { type: "mouseReleased", x: filtro.x, y: filtro.y,
      button: "left", buttons: 0, clickCount: 1 });
    await esperar(350);
    const abierto = await evaluar(`
      const campo=document.querySelector(".previa-campo-texto");
      return {pulsados:window.__argvReal.filter((a)=>a.includes("--pulsar")).map((a)=>a[a.indexOf("--pulsar")+1]),
        visible:!!(campo&&!campo.hidden),activo:document.activeElement===campo};`);
    comprueba("el clic en el filtro pintado no cae en la primera fila",
      abierto.visible && abierto.activo && !abierto.pulsados.includes("id/list:0"),
      JSON.stringify({ ...abierto, bajada: filtro.bajada }));
    await evaluar(`
      const campo=document.querySelector(".previa-campo-texto");
      campo.value="hola"; campo.dispatchEvent(new Event("input",{bubbles:true}));
      campo.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}));
      return true;`);
    await esperar(500);
    const escrito = await evaluar(`
      return window.__argvReal.filter((a)=>a.includes("--escribir")).map((a)=>a[a.indexOf("--escribir")+1]);`);
    comprueba("el filtro entrega --escribir sobre su idRef", escrito.includes(filtro.idRef + "/hola"),
      JSON.stringify({ escrito, esperado: filtro.idRef + "/hola" }));
  }
  const origenInfo = detector.informe();
  comprueba("ninguna petición sale del origen", origenInfo.limpio,
    JSON.stringify({ observadas: origenInfo.observadas, ajenas: origenInfo.ajenas }));
  cdp.cerrar();
} catch (e) {
  console.log(" FALLO " + String((e && e.message) || e));
  fallos++;
}
console.log(fallos ? "clic listas reales: " + fallos + " fallos" : "clic listas reales: todo en orden");
process.exit(fallos ? 1 : 0);
