// Prueba CDP de la vista previa flotante, sin gates y sin binario de wasm: conduce chromium por
// debugger a 360x640, 390x844 y 1280x800, comprueba el defecto por ancho, el arrastre, el
// redimensionado, la opacidad, el modo mirar/editar y que ni el editor ni OPFS cambian por mirar.
// Las preferencias de la miniatura son de ventana (`sessionStorage`, previa-panel.js:887-901):
// aquí se limpian y se leen en ese almacén, se teclean las flechas del asa y de la esquina y se
// comprueba que otra pestaña no hereda ni pisa el valor. El z de las flotantes es dinámico
// (banda 45-90, nav 95, aviso 97): se exige que el foco lo reordene, no un literal fijo. También
// se falsifica el `pointer-events` del canvas y la geometría del auto-minimizado. Las instantáneas
// esperan a que el árbol OPFS deje de cambiar antes de comparar (la ROM de instaladas se escribe
// en diferido), y se añade la geometría flotante∩canvas = 0 en móvil. Usa el mismo detector de
// origen que `sonda-layout.js`.
//
// uso: node prueba-flotante.js [--directorio=<ruta>]
// salida: una línea por comprobación, capturas bajo ~/.cache/apkc-web/flotante-movil-fix/ y código de salida
// 0 solo si todo pasa y ninguna petición o websocket sale del origen.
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
if (!fs.existsSync(path.join(DIRECTORIO, "index.html"))) {
  console.error("no hay index.html en " + DIRECTORIO);
  process.exit(2);
}
const CACHE = path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web", "flotante-movil-fix");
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
const URL_PAGINA = ORIGEN + "/index.html";
const detector = crearDetectorOrigen(() => ORIGEN);

const CHROME = process.env.CHROME_BIN || "/usr/bin/chromium";
const CANDIDATOS_LIBS = [
  process.env.SHIMLIB,
  path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web-gate-final", "shimlib"),
  path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web", "shimlib"),
].filter((r) => r && fs.existsSync(r));
const LIBS = CANDIDATOS_LIBS.find((r) => fs.existsSync(path.join(r, "libsimdutf.so.36"))) || "";
const navegador = spawn(CHROME, [
  "--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu",
  "--disable-dev-shm-usage", "--remote-allow-origins=*", "--no-first-run",
  "--disable-extensions", "--disable-sync", "--window-size=1440,900",
  "--user-data-dir=" + PERFIL, "--remote-debugging-port=0", URL_PAGINA,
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

let fallos = 0, hechos = 0;
function comprueba(nombre, condicion, detalle) {
  if (condicion) { hechos++; console.log("  ok   " + nombre + (detalle ? " — " + detalle : "")); }
  else { fallos++; console.log("  FALLA " + nombre + (detalle ? " — " + detalle : "")); }
}

const pagina = await objetivo();
const cdp = await conectar(pagina);
const { exec, evaluar } = cdp;
const PUERTO_CDP = fs.readFileSync(path.join(PERFIL, "DevToolsActivePort"), "utf8").split("\n")[0].trim();

async function paginaLista(sinMarca) {
  for (let i = 0; i < 100; i++) {
    try {
      const listo = await evaluar(`return document.readyState === "complete" &&
        !!document.getElementById("previa-flotante") &&
        typeof window.PREVIA_PANEL === "object" &&
        typeof window.PREVIA_PANEL.flotante === "function" &&
        ${sinMarca ? 'typeof window.__flotanteMarca === "undefined"' : "true"};`);
      if (listo) return true;
    } catch (e) { /* contexto recién recargado */ }
    await esperar(200);
  }
  return false;
}

// `Page.reload` responde antes de que el contexto viejo desaparezca: sin una marca que se pierda
// con la navegación, una evaluación puede hablar con la página anterior y dar un verde falso.
async function recargarConMarca() {
  try { await evaluar("window.__flotanteMarca = 1; return true;"); } catch (e) { /* contexto ido */ }
  await exec("Page.reload", { ignoreCache: true });
  return paginaLista(true);
}

async function fijar(ancho, alto) {
  await exec("Emulation.setDeviceMetricsOverride", {
    width: ancho, height: alto, deviceScaleFactor: 1, mobile: ancho < 760,
  });
  await exec("Emulation.setTouchEmulationEnabled", { enabled: false });
}

async function recargarLimpio(ancho, alto) {
  // La preferencia por defecto se decide al cargar (`matchMedia`), así que el ancho tiene que
  // estar fijado ANTES de recargar: aplicarlo después deja el estado del tamaño anterior.
  await fijar(ancho, alto);
  // Limpiar solo `localStorage` dejaba viva la preferencia de la ventana anterior: el defecto por
  // ancho se heredaba entre anchos y el arnés daba falsos rojos en escritorio. Las claves flotantes
  // se escriben en `sessionStorage`; se limpian las de este prefijo sin tocar la identidad de
  // ventana ni la persistencia del editor.
  await evaluar(`
    localStorage.clear();
    for (const clave of Object.keys(sessionStorage)) {
      if (clave.startsWith("apkc-studio/previa-flotante")) sessionStorage.removeItem(clave);
    }
    return true;
  `);
  const lista = await recargarConMarca();
  await fijar(ancho, alto);
  // La migración de instaladas escribe el manifiesto compartido en OPFS de forma asíncrona al
  // cargar y solo al final fija este puntero: esperarlo deja la escritura terminada antes de que
  // el arnés tome su primera instantánea. Sin él, rom.json aparecía entre dos lecturas del árbol
  // y la comparación daba un falso rojo de mtimeMs. Si la migración no corre, tampoco hay escritura
  // que esperar y el bucle agota el plazo sin cambiar el resultado.
  for (let i = 0; i < 100; i++) {
    const migrada = await evaluar(`
      return localStorage.getItem("apkc-studio/instaladas/sesion") === "v2:compartido";
    `).catch(() => false);
    if (migrada) break;
    await esperar(100);
  }
  return lista;
}

async function capturar(nombre) {
  const respuesta = await exec("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const datos = respuesta.result && respuesta.result.data;
  if (!datos) return "sin captura";
  const fichero = path.join(CACHE, nombre);
  fs.writeFileSync(fichero, Buffer.from(datos, "base64"));
  return fichero;
}

// El bitmap del canvas aparte de la captura de pantalla: así se ve si la miniatura pintó aunque
// la opacidad y el fondo de la página hagan el detalle difícil de leer a tamaño completo.
async function capturarCanvas(nombre) {
  const url = await evaluar(`
    return document.getElementById("previa-flotante-canvas").toDataURL("image/png");
  `);
  const fichero = path.join(CACHE, nombre);
  fs.writeFileSync(fichero, Buffer.from(String(url).split(",")[1], "base64"));
  return fichero;
}

const XML = `<?xml version="1.0" encoding="utf-8"?>
<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent" android:layout_height="match_parent">
    <TextView android:id="@+id/titulo" android:text="Texto bajo la flotante"
        android:textSize="20sp" android:layout_width="200dp" android:layout_height="40dp"
        android:layout_marginLeft="10dp" android:layout_marginTop="100dp" />
    <Button android:id="@+id/aceptar" android:text="Aceptar" android:onClick="pulsar"
        android:layout_width="120dp" android:layout_height="48dp"
        android:layout_marginLeft="10dp" android:layout_marginTop="200dp" />
</FrameLayout>`;

async function sembrar() {
  return evaluar(`
    const texto = ${JSON.stringify(XML)};
    window.estadoPestana.ruta = "/proyecto/res/layout/main.xml";
    window.EDITOR.poner(texto);
    document.getElementById("previa-modo-vivo").click();
    await PREVIA_PANEL.refrescarVivo();
    const modelo = PREVIA_PANEL.modeloVivo();
    return { modelo: !!modelo, nodos: modelo ? modelo.nodos : 0,
      panel: document.getElementById("previa-vivo-canvas").dataset.nodos || "",
      flotante: document.getElementById("previa-flotante-canvas").dataset.nodos || "" };
  `);
}

async function medir() {
  return evaluar(`
    const nodo = document.getElementById("previa-flotante");
    const caja = nodo.getBoundingClientRect();
    const estilo = getComputedStyle(nodo);
    const lienzo = document.getElementById("previa-flotante-canvas");
    const alternar = document.getElementById("previa-flotante-alternar");
    const minimizar = document.getElementById("previa-flotante-minimizar");
    const restaurar = document.getElementById("previa-flotante-restaurar");
    const nav = document.querySelector(".actividad");
    const nr = nav.getBoundingClientRect();
    return {
      oculto: nodo.hidden, visualizacion: estilo.display, opacidad: estilo.opacity,
      capa: estilo.zIndex, pulsado: alternar.getAttribute("aria-pressed"),
      // La miniatura guarda sus preferencias en sessionStorage, no en localStorage: leer el
      // almacén viejo daba pref:null en todos los anchos y hacía verde por construcción la
      // aserción de persistencia.
      preferencia: sessionStorage.getItem("apkc-studio/previa-flotante"),
      preferenciaModo: sessionStorage.getItem("apkc-studio/previa-flotante-modo"),
      preferenciaPosicion: sessionStorage.getItem("apkc-studio/previa-flotante-posicion"),
      preferenciaOpacidad: sessionStorage.getItem("apkc-studio/previa-flotante-opacidad"),
      preferenciaCompartida: localStorage.getItem("apkc-studio/previa-flotante"),
      caja: { x: caja.x, y: caja.y, ancho: caja.width, alto: caja.height },
      minimizar: minimizar.getAttribute("aria-pressed"),
      restaurar: { oculto: restaurar.hidden, expandido: restaurar.getAttribute("aria-expanded"),
        pulsado: restaurar.getAttribute("aria-pressed") },
      lienzo: { ancho: lienzo.clientWidth, alto: lienzo.clientHeight,
        bits: lienzo.width + "x" + lienzo.height, nodos: lienzo.dataset.nodos || "",
        punteros: getComputedStyle(lienzo).pointerEvents,
        // El display:none está en el contenedor .previa-flotante-lienzo: el estilo calculado
        // del canvas sigue siendo block, pero no genera cajas. getClientRects lo falsifica.
        visible: lienzo.getClientRects().length > 0 },
      estado: typeof window.PREVIA_PANEL === "object" ? window.PREVIA_PANEL.flotante() : null,
      pulsos: typeof window.PREVIA_PANEL === "object" ? window.PREVIA_PANEL.estado().pulsos.length : 0,
      editando: nodo.classList.contains("editando"),
      minimizada: nodo.classList.contains("minimizada"),
      vvAlto: typeof visualViewport === "undefined" || !visualViewport ? innerHeight : visualViewport.height,
      nav: { capa: getComputedStyle(nav).zIndex, y: nr.y, alto: nr.height },
      pantallasMovil: document.documentElement.classList.contains("pantallas-movil"),
      ancho: innerWidth, desborde: document.documentElement.scrollWidth,
    };
  `);
}

// La ROM de instaladas se escribe de forma asíncrona al arrancar la sesión (instaladas-sesion.js):
// su `mtimeMs`, y el de `/tmp`, cambiaban entre dos lecturas del árbol aunque mirar y editar no
// escribieran nada, y la comparación daba un falso rojo. No se filtra ninguna entrada ni se
// suaviza la comparación: se espera a que el árbol deje de cambiar y solo entonces se toma la
// instantánea. Cinco lecturas iguales a 150 ms dan una ventana de quietud de 600 ms, suficiente
// para la escritura única de la migración sin esperar a un valor fijo de reloj.
async function arbolEstable() {
  let anterior = null, seguidas = 0;
  for (let i = 0; i < 60; i++) {
    const actual = await evaluar(`
      const arbol = await window.hospedador.arbol().catch(() => ({ nodos: [] }));
      return JSON.stringify(arbol && arbol.nodos ? arbol.nodos : arbol);
    `);
    seguidas = actual === anterior ? seguidas + 1 : 0;
    anterior = actual;
    if (seguidas >= 4) return actual;
    await esperar(150);
  }
  return anterior;
}

async function instante() {
  const arbol = await arbolEstable();
  const resto = await evaluar(`
    const texto = await window.hospedador.texto("/proyecto/res/layout/main.xml").catch(() => "");
    return {
      codigo: document.getElementById("codigo").value,
      bytes: Array.from(new TextEncoder().encode(texto)),
    };
  `);
  // El sobre del mensaje del worker lleva un contador propio; el árbol es lo que importa.
  return { ...resto, arbol };
}

function diffInstante(antes, despues) {
  if (antes.codigo !== despues.codigo) {
    return "código: " + JSON.stringify(antes.codigo.slice(0, 60)) + " -> " +
      JSON.stringify(despues.codigo.slice(0, 60));
  }
  if (JSON.stringify(antes.bytes) !== JSON.stringify(despues.bytes)) {
    return "OPFS: " + antes.bytes.length + " -> " + despues.bytes.length + " bytes";
  }
  if (antes.arbol !== despues.arbol) {
    let i = 0;
    while (i < antes.arbol.length && i < despues.arbol.length && antes.arbol[i] === despues.arbol[i]) i++;
    return "árbol @" + i + ": " + antes.arbol.slice(i, i + 100) + " -> " + despues.arbol.slice(i, i + 100);
  }
  return "sin diferencia";
}

async function crearProyecto() {
  return evaluar(`
    // El mismo perfil sirve para los tres anchos: si el proyecto ya existe, hace falta aceptar
    // el reemplazo para que la creación no se quede esperando una confirmación humana.
    const confirmar = window.confirm;
    window.confirm = () => true;
    document.querySelector('[data-vista="crear"]').click();
    const nombre = document.querySelector('[name="name"]');
    const paquete = document.querySelector('[name="package"]');
    nombre.value = "Flotante"; nombre.dispatchEvent(new Event("input", { bubbles: true }));
    paquete.value = "com.prueba.flotante";
    paquete.dispatchEvent(new Event("input", { bubbles: true }));
    document.getElementById("crear-proyecto").click();
    for (let i = 0; i < 120; i++) {
      if (/proyecto creado/.test(document.getElementById("estado-crear").textContent)) break;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    window.confirm = confirmar;
    return document.getElementById("estado-crear").textContent;
  `);
}

async function raton(tipo, punto, boton, botones) {
  await exec("Input.dispatchMouseEvent", {
    type: tipo, x: punto.x, y: punto.y, button: boton, buttons: botones, clickCount: 1,
  });
}

async function centro(id) {
  return evaluar(`
    const r = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  `);
}

// Teclea de verdad por CDP: los atajos viven en listeners de `keydown` y un `setItem` directo no
// demostraría que el asa o la esquina escriben la preferencia. Los modificadores de CDP son
// Alt=1, Ctrl=2, Meta=4 y Mayús=8.
async function tecla(nombre, codigo, codigoVirtual, modificadores) {
  const comun = { key: nombre, code: codigo, windowsVirtualKeyCode: codigoVirtual,
    nativeVirtualKeyCode: codigoVirtual, modifiers: modificadores || 0 };
  await exec("Input.dispatchKeyEvent", { type: "keyDown", ...comun });
  await exec("Input.dispatchKeyEvent", { type: "keyUp", ...comun });
}

async function comprobarAtajos(ancho) {
  const focoAsa = await evaluar(`
    const asa = document.getElementById("previa-flotante-asa");
    asa.focus();
    return document.activeElement === asa;
  `);
  const antes = await medir();
  await tecla("ArrowLeft", "ArrowLeft", 37, 0);
  const izquierda = await medir();
  comprueba("la flecha izquierda del asa mueve y persiste en sessionStorage (" + ancho + ")",
    focoAsa === true && izquierda.estado.desplazamiento === antes.estado.desplazamiento + 8 &&
      izquierda.preferenciaPosicion === String(izquierda.estado.desplazamiento) &&
      izquierda.preferenciaCompartida === null,
    JSON.stringify({ focoAsa, antes: antes.estado.desplazamiento,
      despues: izquierda.estado.desplazamiento, guardado: izquierda.preferenciaPosicion,
      compartida: izquierda.preferenciaCompartida }));
  await tecla("ArrowRight", "ArrowRight", 39, 2);
  const control = await medir();
  comprueba("Ctrl+flecha no mueve la miniatura ni escribe (" + ancho + ")",
    control.estado.desplazamiento === izquierda.estado.desplazamiento &&
      control.preferenciaPosicion === izquierda.preferenciaPosicion,
    JSON.stringify({ izquierda: izquierda.estado.desplazamiento,
      control: control.estado.desplazamiento, guardado: control.preferenciaPosicion }));
  const focoEsquina = await evaluar(`
    const esquina = document.getElementById("previa-flotante-esquina");
    esquina.focus();
    return document.activeElement === esquina;
  `);
  await tecla("ArrowRight", "ArrowRight", 39, 8);
  const mayus = await medir();
  comprueba("Mayús+flecha en la esquina cambia la opacidad y la guarda por ventana (" + ancho + ")",
    focoEsquina === true && mayus.estado.opacidad !== control.estado.opacidad &&
      mayus.preferenciaOpacidad === mayus.estado.opacidad &&
      mayus.preferenciaCompartida === null,
    JSON.stringify({ focoEsquina, antes: control.estado.opacidad,
      despues: mayus.estado.opacidad, guardado: mayus.preferenciaOpacidad,
      compartida: mayus.preferenciaCompartida }));
}

// El centro del botón con `android:onClick`, en coordenadas de pantalla. Se calcula con el mismo
// espacio lógico que usa `ponerPulsos` (canvas.__espacio), no con el bitmap, para que el clic
// caiga dentro del rect del oyente también en la miniatura estrecha.
async function centroBotonFlotante() {
  return evaluar(`
    const vp = await import("/vista-previa.js");
    const modelo = PREVIA_PANEL.modeloVivo();
    const lienzo = document.getElementById("previa-flotante-canvas");
    const caja = lienzo.getBoundingClientRect();
    const espacio = lienzo.__espacio || { ancho: lienzo.clientWidth, alto: lienzo.clientHeight };
    if (!modelo || !(espacio.ancho > 0) || !(caja.width > 0)) {
      return { error: "sin modelo o sin caja en la miniatura" };
    }
    const rect = vp.rectsEscalados(modelo, espacio.ancho, espacio.alto)
      .find((r) => r.id === "id/aceptar");
    if (!rect) return { error: "el botón con onClick no tiene rect" };
    const pp = await import("/previa-panel.js");
    const xLogico = rect.x + rect.ancho / 2, yLogico = rect.y + rect.alto / 2;
    return { x: caja.left + xLogico * (caja.width / espacio.ancho),
      y: caja.top + yLogico * (caja.height / espacio.alto),
      rect: { x: rect.x, y: rect.y, ancho: rect.ancho, alto: rect.alto },
      idRef: rect.idRef, oyente: rect.oyente, espacio,
      encontrado: pp.oyenteEnPunto(modelo, espacio.ancho, espacio.alto, xLogico, yLogico) };
  `);
}

// `instante()` y `estado.editando` no saben si el canvas recibe el toque: el botón del lápiz pone
// el estado aunque CSS deje `pointer-events:none`. Aquí se mide el estilo, se pregunta a
// `elementFromPoint` y se dispara un clic real que debe añadir un pulso al guion. El hospedador se
// sustituye por una respuesta con el mismo modelo para que `pulsar` no deshaga el pulso al no haber
// wasm; es montaje de la prueba, no cambio del producto.
async function comprobarPunteros(ancho) {
  await evaluar(`
    const vp = await import("/vista-previa.js");
    const modelo = PREVIA_PANEL.modeloVivo();
    if (!modelo) return false;
    // El layout dibujado no trae android:onClick de la ejecución: se inyecta en el modelo en vivo
    // como dato de prueba para que oyenteEnPunto tenga una vista que responder al toque. Es la
    // misma forma en que la sonda inyecta un nodo oculto, no un cambio del producto.
    const boton = modelo.raiz.hijos && modelo.raiz.hijos.find((n) => n.id === "id/aceptar");
    if (!boton) return false;
    boton.oyente = true;
    // El layout dibujado tampoco trae el idRef numérico que publica apkc preview; el clic
    // necesita un idRef no vacío para pedir el pulso, así que se siembra junto al oyente.
    boton.idRef = "id/aceptar";
    // ponerPulsos consulta modeloActual(), que solo actualiza pintarVistaPrevia: sin esta
    // publicación el clic caería sobre el último modelo del emulador, no sobre el sembrado.
    vp.pintarVistaPrevia(modelo);
    vp.pintarModelo(document.getElementById("previa-flotante-canvas"), modelo);
    const hospedador = window.hospedador;
    hospedador.cwd = async () => ({ tipo: "ok" });
    hospedador.ejecutar = async () => {
      const vivo = PREVIA_PANEL.modeloVivo();
      const salida = vivo ? { raiz: vivo.raiz, pantalla: vivo.pantalla, pulsos: [] } : {};
      return { tipo: "terminado", codigo: 0, consola: JSON.stringify(salida) + "\\n" };
    };
    return true;
  `);
  const punto = await centroBotonFlotante();
  if (punto.error) {
    comprueba("el canvas entrega el clic cuando el lápiz está encendido (" + ancho + ")", false,
      punto.error);
    return;
  }
  const mirar = await evaluar(`
    const lienzo = document.getElementById("previa-flotante-canvas");
    const x = ${punto.x}, y = ${punto.y};
    const tocado = document.elementFromPoint(x, y);
    return { punteros: getComputedStyle(lienzo).pointerEvents,
      dentro: !!(tocado && (tocado === lienzo || lienzo.contains(tocado))),
      tocado: tocado ? tocado.id || tocado.tagName.toLowerCase() : null };
  `);
  const pulsosMirar = (await medir()).pulsos;
  await raton("mousePressed", punto, "left", 1);
  await raton("mouseReleased", punto, "left", 0);
  await esperar(120);
  const trasMirar = (await medir()).pulsos;
  comprueba("en mirar el canvas deja pasar el toque (" + ancho + ")",
    mirar.punteros === "none" && mirar.dentro === false && trasMirar === pulsosMirar,
    JSON.stringify({ mirar, antes: pulsosMirar, despues: trasMirar }));
  await evaluar('document.getElementById("previa-modo-editar").click(); return true;');
  const editar = await evaluar(`
    const lienzo = document.getElementById("previa-flotante-canvas");
    const tocado = document.elementFromPoint(${punto.x}, ${punto.y});
    return { punteros: getComputedStyle(lienzo).pointerEvents,
      dentro: !!(tocado && (tocado === lienzo || lienzo.contains(tocado))),
      tocado: tocado ? tocado.id || tocado.tagName.toLowerCase() : null };
  `);
  await raton("mousePressed", punto, "left", 1);
  await raton("mouseReleased", punto, "left", 0);
  let trasEditar = (await medir()).pulsos;
  for (let i = 0; i < 20 && trasEditar <= trasMirar; i++) {
    await esperar(100);
    trasEditar = (await medir()).pulsos;
  }
  comprueba("el canvas entrega el clic cuando el lápiz está encendido (" + ancho + ")",
    editar.punteros === "auto" && editar.dentro === true &&
      trasEditar === trasMirar + 1,
    JSON.stringify({ editar, antes: trasMirar, despues: trasEditar,
      punto: { x: punto.x, y: punto.y, idRef: punto.idRef,
        oyente: punto.oyente, hit: !!punto.encontrado } }));
  await evaluar('document.getElementById("previa-modo-editar").click(); return true;');
}

async function gestos(ancho, alto) {
  const antes = await instante();
  const cajaInicial = (await medir()).caja;
  const asa = await centro("previa-flotante-asa");
  await raton("mousePressed", asa, "left", 1);
  await raton("mouseMoved", { x: asa.x - 35, y: asa.y }, "left", 1);
  await raton("mouseReleased", { x: asa.x - 35, y: asa.y }, "left", 0);
  const esquina = await centro("previa-flotante-esquina");
  await raton("mousePressed", esquina, "left", 1);
  await raton("mouseMoved", { x: esquina.x - 18, y: esquina.y }, "left", 1);
  await raton("mouseReleased", { x: esquina.x - 18, y: esquina.y }, "left", 0);
  const trasArrastre = await instante();
  comprueba("arrastrar y redimensionar no muta el editor ni OPFS (" + ancho + ")",
    JSON.stringify(antes) === JSON.stringify(trasArrastre), diffInstante(antes, trasArrastre));
  const despuesArrastre = await medir();
  comprueba("el arrastre solo horizontal conserva el anclaje superior (" + ancho + ")",
    despuesArrastre.caja.y === cajaInicial.y && despuesArrastre.estado.desplazamiento > 0 &&
      despuesArrastre.estado.tamano !== cajaInicial.ancho,
    JSON.stringify({ y: despuesArrastre.caja.y, mov: despuesArrastre.estado.desplazamiento,
      tamano: despuesArrastre.estado.tamano, inicial: cajaInicial.ancho }));
  await comprobarAtajos(ancho);
  await comprobarPunteros(ancho);

  await evaluar('document.getElementById("previa-flotante-alternar").click(); return true;');
  const apagado = await medir();
  comprueba("el alternador apaga y persiste (" + ancho + ")",
    apagado.oculto === true && apagado.visualizacion === "none" &&
      apagado.pulsado === "false" && apagado.preferencia === "inactivo",
    JSON.stringify({ oculto: apagado.oculto, pulsado: apagado.pulsado, pref: apagado.preferencia }));
  await evaluar('document.getElementById("previa-flotante-alternar").click(); return true;');
  const encendido = await medir();
  comprueba("el alternador enciende y vuelve a sincronizar aria (" + ancho + ")",
    encendido.oculto === false && encendido.pulsado === "true" &&
      encendido.preferencia === "activo" &&
      encendido.minimizar === "false" && encendido.restaurar.expandido === "true",
    JSON.stringify({ pulsado: encendido.pulsado, pref: encendido.preferencia }));

  // Cada comparación toma su propia base justo antes del gesto que falsifica. La base única del
  // principio de `gestos` abarcaba varios segundos de pruebas y la escritura diferida de la ROM de
  // instaladas caía en medio: el diff salía en rom.json y /tmp aunque mirar no escribiera nada.
  // Alejar la base del gesto no relaja la comprobación: sigue exigiendo que ESE clic no muta.
  const antesMirar = await instante();
  const lienzo = await centro("previa-flotante-canvas");
  await raton("mousePressed", lienzo, "left", 1);
  await raton("mouseReleased", lienzo, "left", 0);
  const trasMirar = await instante();
  comprueba("un clic en modo mirar no muta (" + ancho + ")",
    JSON.stringify(antesMirar) === JSON.stringify(trasMirar), diffInstante(antesMirar, trasMirar));

  const antesEditar = await instante();
  await evaluar('document.getElementById("previa-modo-editar").click(); return true;');
  await raton("mousePressed", lienzo, "left", 1);
  await raton("mouseReleased", lienzo, "left", 0);
  const trasEditar = await instante();
  const estadoEdicion = await medir();
  comprueba("el lápiz usa el mismo camino sin escribir en el documento (" + ancho + ")",
    JSON.stringify(antesEditar) === JSON.stringify(trasEditar) && estadoEdicion.estado.editando === true,
    "editando=" + estadoEdicion.estado.editando + "; " + diffInstante(antesEditar, trasEditar));
  await evaluar('document.getElementById("previa-modo-editar").click(); return true;');

  if (ancho === 390) {
    await fijar(ancho, 400);
    await esperar(300);
    const pequeno = await medir();
    comprueba("bajo 480 px de visualViewport se auto-minimiza y mide 44 px",
      pequeno.estado.minimizado === true && pequeno.restaurar.oculto === false &&
        pequeno.restaurar.expandido === "false" && pequeno.restaurar.pulsado === "true" &&
        pequeno.caja.alto <= 48 && pequeno.lienzo.visible === false,
      JSON.stringify({ aria: pequeno.restaurar, alto: pequeno.caja.alto,
        vv: pequeno.vvAlto, lienzo: pequeno.lienzo.visible }));
    await evaluar('document.getElementById("previa-flotante-restaurar").click(); return true;');
    await fijar(ancho, alto);
    await esperar(300);
    const restaurado = await medir();
    comprueba("restaurar sincroniza aria-expanded y aria-pressed",
      restaurado.estado.minimizado === false && restaurado.restaurar.oculto === true &&
        restaurado.restaurar.expandido === "true" && restaurado.minimizar === "false" &&
        restaurado.caja.alto > 100 && restaurado.lienzo.visible === true,
      JSON.stringify({ aria: restaurado.restaurar, alto: restaurado.caja.alto,
        vv: restaurado.vvAlto, lienzo: restaurado.lienzo.visible }));
    // El umbral está en `visualViewport.height < 480` (previa-panel.js:6301): sondear 479 y 481
    // caza un off-by-one que el estado y el aria por sí solos no ven.
    await fijar(ancho, 481);
    await esperar(300);
    const arriba = await medir();
    comprueba("a 481 px de visualViewport la miniatura sigue desplegada",
      arriba.vvAlto === 481 && arriba.estado.minimizado === false &&
        arriba.caja.alto > 100 && arriba.lienzo.visible === true,
      JSON.stringify({ vv: arriba.vvAlto, minimizado: arriba.estado.minimizado,
        alto: arriba.caja.alto, lienzo: arriba.lienzo.visible }));
    await fijar(ancho, 479);
    await esperar(300);
    const abajo = await medir();
    comprueba("a 479 px de visualViewport la miniatura se auto-minimiza",
      abajo.vvAlto === 479 && abajo.estado.minimizado === true &&
        abajo.caja.alto <= 48 && abajo.lienzo.visible === false,
      JSON.stringify({ vv: abajo.vvAlto, minimizado: abajo.estado.minimizado,
        alto: abajo.caja.alto, lienzo: abajo.lienzo.visible }));
    await fijar(ancho, alto);
    await esperar(300);
  }
  return antes;
}

async function comprobarRegistro(ancho, alto) {
  const inicial = await evaluar(`
    const capa = document.getElementById("previa-inspector");
    const abrir = document.getElementById("previa-inspector-abrir");
    return { oculta: capa.hidden || getComputedStyle(capa).display === "none",
      abrirVisible: !abrir.hidden,
      preferencia: localStorage.getItem("apkc-studio/previa-inspector") };
  `);
  comprueba("el registro nace cerrado (" + ancho + ")",
    inicial.oculta === true && inicial.abrirVisible === true && inicial.preferencia === null,
    JSON.stringify(inicial));
  const captura = await capturar("registro-cerrado-" + ancho + "x" + alto + ".png");
  console.log("  captura registro cerrado: " + captura);
}

// Las flotantes compiten en la banda 45-90 y el foco reordena los z (paneles.js:187-195 y
// previa-panel.js:1342-1358). Un literal `45` volvía verde con el foco desconectado: aquí se
// comparan dos ventanas reales, se toca cada una con el puntero y se les da el foco por teclado,
// exigiendo que la última enfocada tenga el z estrictamente mayor sin mover ventanas ni documento.
async function comprobarFocoFlotantes() {
  const preparado = await evaluar(`
    const mini = document.getElementById("previa-flotante");
    const insp = document.getElementById("previa-inspector");
    if (mini.hidden) document.getElementById("previa-flotante-alternar").click();
    if (insp.hidden) document.getElementById("previa-inspector-abrir").click();
    const caja = (n) => { const r = n.getBoundingClientRect();
      return { x: r.x, y: r.y, ancho: r.width, alto: r.height }; };
    return { visibles: !mini.hidden && !insp.hidden,
      mini: Number(getComputedStyle(mini).zIndex), insp: Number(getComputedStyle(insp).zIndex),
      cajaMini: caja(mini), cajaInsp: caja(insp) };
  `);
  const antes = await instante();
  const asa = await centro("previa-flotante-asa");
  await raton("mousePressed", asa, "left", 1);
  await raton("mouseReleased", asa, "left", 0);
  const tocadaMini = await evaluar(`
    const mini = document.getElementById("previa-flotante");
    const insp = document.getElementById("previa-inspector");
    const tocado = document.elementFromPoint(${asa.x}, ${asa.y});
    return { mini: Number(getComputedStyle(mini).zIndex),
      insp: Number(getComputedStyle(insp).zIndex),
      tocado: tocado ? tocado.id || tocado.tagName.toLowerCase() : null,
      dentroMini: !!(tocado && mini.contains(tocado)) };
  `);
  const enBanda = (n) => n >= 45 && n <= 90;
  comprueba("el puntero sobre la miniatura la pone por encima del registro",
    preparado.visibles === true && tocadaMini.mini > tocadaMini.insp &&
      enBanda(tocadaMini.mini) && enBanda(tocadaMini.insp) &&
      tocadaMini.dentroMini === true,
    JSON.stringify({ preparado, tocadaMini }));
  const focoInsp = await evaluar(`
    const insp = document.getElementById("previa-inspector");
    // La capa no es focusable por defecto: el arnés le da un tabindex para disparar el mismo
    // listener de focus que usa el producto cuando el usuario llega con el teclado.
    insp.tabIndex = -1;
    insp.focus();
    return { activo: document.activeElement === insp };
  `);
  const trasInsp = await evaluar(`
    const mini = document.getElementById("previa-flotante");
    const insp = document.getElementById("previa-inspector");
    const caja = (n) => { const r = n.getBoundingClientRect();
      return { x: r.x, y: r.y, ancho: r.width, alto: r.height }; };
    return { mini: Number(getComputedStyle(mini).zIndex),
      insp: Number(getComputedStyle(insp).zIndex),
      cajaMini: caja(mini), cajaInsp: caja(insp) };
  `);
  const despues = await instante();
  comprueba("el foco del registro intercambia el mayor z sin mover nada",
    focoInsp.activo === true && trasInsp.insp > trasInsp.mini &&
      enBanda(trasInsp.insp) && enBanda(trasInsp.mini) &&
      JSON.stringify(trasInsp.cajaMini) === JSON.stringify(preparado.cajaMini) &&
      JSON.stringify(trasInsp.cajaInsp) === JSON.stringify(preparado.cajaInsp) &&
      JSON.stringify(despues) === JSON.stringify(antes),
    JSON.stringify({ focoInsp, trasInsp, muto: diffInstante(antes, despues) }));
  const focoMini = await evaluar(`
    const mini = document.getElementById("previa-flotante");
    mini.tabIndex = -1;
    mini.focus();
    return document.activeElement === mini;
  `);
  const trasMini = await evaluar(`
    const mini = document.getElementById("previa-flotante");
    const insp = document.getElementById("previa-inspector");
    return { mini: Number(getComputedStyle(mini).zIndex),
      insp: Number(getComputedStyle(insp).zIndex) };
  `);
  comprueba("el foco de la miniatura recupera el mayor z",
    focoMini === true && trasMini.mini > trasMini.insp &&
      enBanda(trasMini.mini) && enBanda(trasMini.insp),
    JSON.stringify({ focoMini, trasMini }));
}

// En móvil el diseño a pantalla completa oculta la capa flotante por CSS; la geometría se falsa
// en escritorio, donde la capa se pinta y la barra de once controles está presente.
async function comprobarRegistroAbierto() {
  await evaluar(`
    document.querySelector('.pestana-vista[data-vista="pestana"]').click();
    document.getElementById("previa-modo-emulador").click();
    document.getElementById("previa-inspector-abrir").click();
    document.getElementById("previa-seccion-registro").click();
    return true;
  `);
  const medida = await evaluar(`
    const capa = document.getElementById("previa-inspector");
    const barra = document.getElementById("previa-emulador-controles");
    const caja = capa.getBoundingClientRect();
    const barraCaja = barra.getBoundingClientRect();
    const botones = [...barra.querySelectorAll("button, input, select")];
    const solapa = botones.filter((boton) => {
      const r = boton.getBoundingClientRect();
      return !(r.right <= caja.left || r.left >= caja.right ||
        r.bottom <= caja.top || r.top >= caja.bottom);
    });
    return { visible: !capa.hidden, top: caja.top, barraTop: barraCaja.top,
      barraBottom: barraCaja.bottom, solapa: solapa.length,
      registro: !document.getElementById("previa-log").hidden,
      borde: document.getElementById("previa-inspector").dataset.borde };
  `);
  comprueba("el registro abierto queda por debajo de la barra de controles",
    medida.visible === true && medida.registro === true && medida.top > medida.barraTop &&
      medida.solapa === 0,
    JSON.stringify(medida));
  const captura = await capturar("registro-abierto-1280x800.png");
  console.log("  captura registro abierto: " + captura);
  await comprobarFocoFlotantes();
  await evaluar('document.getElementById("previa-inspector-cerrar").click(); return true;');
}

async function comprobarContorno() {
  const resultado = await evaluar(`
    PREVIA_PANEL.editar(true);
    PREVIA_PANEL.seleccionar([0]);
    const vp = await import("/vista-previa.js");
    const modelo = PREVIA_PANEL.modeloVivo();
    const panel = document.getElementById("previa-vivo-canvas");
    const rects = vp.rectsEscalados(modelo, panel.clientWidth, panel.clientHeight);
    const cajaPanel = panel.getBoundingClientRect();
    if (rects.length && panel.clientWidth > 0 && panel.clientHeight > 0 &&
        Number.isFinite(cajaPanel.width)) {
      const r = rects[0];
      if (Number.isFinite(r.x) && Number.isFinite(r.ancho)) {
        const x = cajaPanel.x + (r.x + r.ancho / 2) * (cajaPanel.width / panel.clientWidth);
        const y = cajaPanel.y + (r.y + r.alto / 2) * (cajaPanel.height / panel.clientHeight);
        if (Number.isFinite(x) && Number.isFinite(y)) {
          panel.dispatchEvent(new PointerEvent("pointerdown", {
            bubbles: true, cancelable: true, clientX: x, clientY: y,
            pointerId: 1, pointerType: "mouse",
          }));
        }
      }
    }
    const flotante = PREVIA_PANEL.flotante();
    const lienzo = document.getElementById("previa-flotante-canvas");
    const esperado = vp.escalaPara(modelo, lienzo.clientWidth || lienzo.width,
      lienzo.clientHeight || lienzo.height);
    const seleccion = PREVIA_PANEL.estado().seleccion;
    PREVIA_PANEL.editar(false);
    return {
      seleccion,
      dibujo: lienzo.dataset.nodos || "",
      panel: panel.dataset.nodos || "",
      caja: flotante.caja, esperado,
      tinta: (() => { const ctx = lienzo.getContext("2d");
        const datos = ctx.getImageData(0, 0, lienzo.width, lienzo.height).data;
        let distintos = 0, inicial = datos[0];
        for (let i = 0; i < datos.length; i += 400) if (datos[i] !== inicial) distintos++;
        return distintos; })(),
    };
  `);
  comprueba("el contorno se dibuja con la misma caja de canvas",
    JSON.stringify(resultado.caja) === JSON.stringify(resultado.esperado) &&
      resultado.seleccion !== null && resultado.dibujo === resultado.panel && resultado.tinta > 0,
    JSON.stringify({ caja: resultado.caja, esperado: resultado.esperado,
      seleccion: resultado.seleccion, tinta: resultado.tinta }).slice(0, 300));
}

// Defecto de producto cerrado por la auditoría: a 390×844 la miniatura activa por defecto nacía
// en (226,8) con caja 156×277 y tapaba el canvas del emulador (9,53) de 372×782 en 36.011 px²,
// el 12 % de la superficie. No basta con `pointer-events:none`: el toque pasaba, la imagen no.
// Aquí se entra en Pantalla/Emulador con la flotante encendida y se mide la intersección real de
// las dos cajas; la reparación la hace el CSS al plegar la miniatura a una mini-barra de 44 px.
async function comprobarSolapeCanvasMovil(ancho, alto) {
  await evaluar(`
    if (document.getElementById("previa-flotante").hidden)
      document.getElementById("previa-flotante-alternar").click();
    document.querySelector('.pestana-vista[data-vista="vista"]').click();
    return true;
  `);
  await esperar(280);
  const geom = await evaluar(`
    const flotante = document.getElementById("previa-flotante");
    const caja = (n) => { if (!n) return null; const r = n.getBoundingClientRect();
      return { x: r.x, y: r.y, ancho: r.width, alto: r.height,
        derecha: r.right, abajo: r.bottom }; };
    const dibujado = document.getElementById("vista-layout-canvas");
    const emulado = document.getElementById("vista-previa");
    const visible = (n) => !!n && n.getClientRects().length > 0;
    const lienzo = visible(emulado) ? emulado : (visible(dibujado) ? dibujado : null);
    return {
      superficie: document.documentElement.dataset.movilSuperficie,
      oculto: flotante.hidden,
      flotante: caja(flotante),
      lienzo: lienzo ? { id: lienzo.id, ...caja(lienzo) } : null,
    };
  `);
  let area = 0;
  if (geom.flotante && geom.lienzo) {
    const anchoSolape = Math.max(0, Math.min(geom.flotante.derecha, geom.lienzo.derecha) -
      Math.max(geom.flotante.x, geom.lienzo.x));
    const altoSolape = Math.max(0, Math.min(geom.flotante.abajo, geom.lienzo.abajo) -
      Math.max(geom.flotante.y, geom.lienzo.y));
    area = Math.round(anchoSolape * altoSolape);
  }
  comprueba("la flotante no tapa el canvas del emulador en móvil (" + ancho + ")",
    geom.superficie === "vista" && geom.oculto === false &&
      geom.lienzo !== null && area === 0,
    JSON.stringify({ ...geom, area }));
  // Vuelve a la superficie de partida: el arnés sigue midiendo el estado del editor en esta vista.
  await evaluar(`
    document.querySelector('.pestana-vista[data-vista="crear"]').click();
    return true;
  `);
  await esperar(150);
}

// La X del marco cerraba el panel en móvil pero dejaba la miniatura a 90 sobre el editor. Se
// falsifica con un clic real sobre #previa-cerrar y se comprueba que la preferencia apagada
// sobrevive a una recarga con las mismas métricas, como hace el cierre con el botón alternador.
async function comprobarCierreXFlotante(ancho, alto) {
  const nav = await evaluar(`
    const b = document.querySelector('.actividad button[data-vista="pestana"]');
    const r = b.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  `);
  if (await evaluar(`return document.documentElement.dataset.movilSuperficie !== "pestana";`)) {
    await raton("mousePressed", nav, "left", 1);
    await raton("mouseReleased", nav, "left", 0);
  }
  // Se espera al atributo con rAF acotado: medir antes de que la X esté en la caja del editor
  // daría un verde falso por un clic caído fuera.
  const listo = await evaluar(`
    return await new Promise((resuelve) => {
      let fotogramas = 0;
      const paso = () => {
        const raiz = document.documentElement;
        if (raiz.classList.contains("pantallas-movil") && raiz.dataset.movilSuperficie === "pestana")
          resuelve(true);
        else if (++fotogramas >= 60) resuelve(false);
        else requestAnimationFrame(paso);
      };
      requestAnimationFrame(paso);
    });
  `);
  // Si el orden de las comprobaciones cambia y la miniatura está apagada, se enciende: cerrar
  // una flotante ya apagada no falsificaría el defecto.
  if ((await medir()).oculto) {
    await evaluar('document.getElementById("previa-flotante-alternar").click(); return true;');
    await esperar(150);
  }
  const encendida = await medir();
  const x = await centro("previa-cerrar");
  await raton("mousePressed", x, "left", 1);
  await raton("mouseReleased", x, "left", 0);
  await esperar(250);
  const tras = await medir();
  await fijar(ancho, alto);
  const recargada = await recargarConMarca();
  await fijar(ancho, alto);
  const trasRecarga = await medir();
  comprueba("la X del marco apaga la flotante y no resucita al recargar (" + ancho + ")",
    listo === true && encendida.oculto === false &&
      tras.oculto === true && tras.pulsado === "false" &&
      tras.preferencia === "inactivo" && tras.restaurar.expandido === "false" &&
      recargada === true && trasRecarga.oculto === true &&
      trasRecarga.pulsado === "false" && trasRecarga.preferencia === "inactivo",
    JSON.stringify({ listo, encendida: { oculto: encendida.oculto },
      tras: { oculto: tras.oculto, pulsado: tras.pulsado, pref: tras.preferencia,
        expandido: tras.restaurar.expandido },
      trasRecarga: { oculto: trasRecarga.oculto, pulsado: trasRecarga.pulsado,
        pref: trasRecarga.preferencia } }));
}

// Variante con `pointer: coarse`: el asa flotante hereda `.modulo-asa` y, si la lista táctil la
// infla a 44×44, tapa la X. El arnés de siempre desactiva la emulación táctil en `fijar()`, así
// que este defecto solo se ve si se enciende expresamente antes de medir y de hacer el clic.
async function comprobarCierreXTactil(ancho, alto) {
  const nav = await evaluar(`
    const b = document.querySelector('.actividad button[data-vista="pestana"]');
    const r = b.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  `);
  if (await evaluar(`return document.documentElement.dataset.movilSuperficie !== "pestana";`)) {
    await raton("mousePressed", nav, "left", 1);
    await raton("mouseReleased", nav, "left", 0);
  }
  const listo = await evaluar(`
    return await new Promise((resuelve) => {
      let fotogramas = 0;
      const paso = () => {
        const raiz = document.documentElement;
        if (raiz.classList.contains("pantallas-movil") && raiz.dataset.movilSuperficie === "pestana")
          resuelve(true);
        else if (++fotogramas >= 60) resuelve(false);
        else requestAnimationFrame(paso);
      };
      requestAnimationFrame(paso);
    });
  `);
  // La comprobación sin táctil acaba de cerrar el marco y persistir `CLAVE_VISIBLE=0`: al volver
  // a Editor sigue oculto, así que la X no tiene caja y el clic caería en la barra de pestañas.
  if (await evaluar(`return document.getElementById("marco-previa").hidden;`)) {
    await evaluar('document.getElementById("previa-alternar").click(); return true;');
    await esperar(200);
  }
  if ((await medir()).oculto) {
    await evaluar('document.getElementById("previa-flotante-alternar").click(); return true;');
    await esperar(150);
  }
  const encendida = await medir();
  let punto = null;
  let tras = null;
  try {
    await exec("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
    // El cambio de media query se aplica en el siguiente ciclo de estilo: medir antes dejaría
    // el asa en su tamaño de escritorio y el defecto no aparecería.
    await esperar(200);
    punto = await evaluar(`
      const b = document.getElementById("previa-cerrar");
      const r = b.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
      const t = document.elementFromPoint(x, y);
      const nombre = (n) => n ? n.tagName.toLowerCase() + (n.id ? "#" + n.id : "") +
        (typeof n.className === "string" && n.className ? "." + n.className.trim().split(/\\s+/).join(".") : "") : null;
      const a = document.querySelector(".modulo-asa-flotante").getBoundingClientRect();
      return { x, y, encima: nombre(t), dentro: !!t && (t === b || b.contains(t)),
        asa: { x: Math.round(a.x), y: Math.round(a.y), ancho: Math.round(a.width),
          alto: Math.round(a.height) },
        grosero: matchMedia("(pointer: coarse)").matches };
    `);
    await raton("mousePressed", punto, "left", 1);
    await raton("mouseReleased", punto, "left", 0);
    await esperar(250);
    tras = await medir();
  } finally {
    // El resto del arnés mide sin emulación táctil: se restaura aunque falle una aserción.
    await exec("Emulation.setTouchEmulationEnabled", { enabled: false });
  }
  comprueba("la X del marco cierra con puntero táctil (" + ancho + ")",
    listo === true && encendida.oculto === false && punto && punto.grosero === true &&
      punto.dentro === true && punto.encima.indexOf("modulo-asa-flotante") === -1 &&
      tras.oculto === true && tras.pulsado === "false" && tras.preferencia === "inactivo",
    JSON.stringify({ listo, encendida: { oculto: encendida.oculto }, punto,
      tras: { oculto: tras && tras.oculto, pulsado: tras && tras.pulsado,
        pref: tras && tras.preferencia } }));
}

async function conflicto() {
  await fijar(1280, 800);
  await evaluar(`
    if (document.getElementById("previa-flotante").hidden)
      document.getElementById("previa-flotante-alternar").click();
    return true;
  `);
  const respuesta = await fetch("http://127.0.0.1:" + PUERTO_CDP + "/json/new?" +
    encodeURIComponent(URL_PAGINA), { method: "PUT" });
  const segundaPagina = await respuesta.json();
  const segunda = await conectar(segundaPagina);
  try {
    for (let i = 0; i < 100; i++) {
      const listo = await segunda.evaluar('return typeof guardar === "function" && !!document.getElementById("codigo");');
      if (listo) break;
      await esperar(200);
    }
    // Aislamiento entre ventanas: la preferencia se escribe y se lee en sessionStorage. Cambiar B
    // no debe tocar A, y ninguna de las dos debe dejar la clave en localStorage (que es lo que
    // antes hacía que el defecto de una ventana se heredara en otra).
    const prefA = await evaluar('return sessionStorage.getItem("apkc-studio/previa-flotante");');
    const prefB = await segunda.evaluar(`
      sessionStorage.setItem("apkc-studio/previa-flotante", "inactivo");
      return sessionStorage.getItem("apkc-studio/previa-flotante");
    `);
    const almacenA = await evaluar(`
      return { pref: sessionStorage.getItem("apkc-studio/previa-flotante"),
        compartida: localStorage.getItem("apkc-studio/previa-flotante"),
        oculto: document.getElementById("previa-flotante").hidden };
    `);
    const almacenB = await segunda.evaluar(`
      return { pref: sessionStorage.getItem("apkc-studio/previa-flotante"),
        compartida: localStorage.getItem("apkc-studio/previa-flotante"),
        oculto: document.getElementById("previa-flotante").hidden };
    `);
    comprueba("la preferencia por ventana no se hereda ni se comparte",
      prefA === "activo" && prefB === "inactivo" && almacenA.pref === "activo" &&
        almacenB.pref === "inactivo" && almacenA.compartida === null &&
        almacenB.compartida === null && almacenA.oculto === false && almacenB.oculto === true,
      JSON.stringify({ prefA, prefB, almacenA, almacenB }));
    await evaluar(`
      await abrir("/proyecto/res/layout/main.xml");
      document.getElementById("codigo").value = "desde A\\n";
      document.getElementById("codigo").dispatchEvent(new Event("input", { bubbles: true }));
      await guardar();
      return true;
    `);
    await segunda.evaluar(`
      await abrir("/proyecto/res/layout/main.xml");
      document.getElementById("codigo").value = "desde B\\n";
      document.getElementById("codigo").dispatchEvent(new Event("input", { bubbles: true }));
      await guardar();
      return true;
    `);
    let recibido = "";
    for (let i = 0; i < 60; i++) {
      recibido = await evaluar('return document.getElementById("codigo").value;');
      if (recibido === "desde B\n") break;
      await esperar(200);
    }
    await evaluar(`
      const area = document.getElementById("codigo");
      area.value = "local A\\n";
      area.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    `);
    await segunda.evaluar(`
      const area = document.getElementById("codigo");
      area.value = "remoto B\\n";
      area.dispatchEvent(new Event("input", { bubbles: true }));
      await guardar();
      return true;
    `);
    let aviso = null;
    for (let i = 0; i < 60; i++) {
      aviso = await evaluar(`
        const n = document.getElementById("conflicto-aviso");
        return { visible: !n.hidden, capa: getComputedStyle(n).zIndex };
      `);
      if (aviso.visible) break;
      await esperar(200);
    }
    const capas = await evaluar(`
      const n = document.getElementById("conflicto-aviso");
      const r = n.getBoundingClientRect();
      const encima = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return {
        flotante: getComputedStyle(document.getElementById("previa-flotante")).zIndex,
        aviso: getComputedStyle(n).zIndex,
        dentro: !!(encima && (encima === n || n.contains(encima))),
      };
    `);
    comprueba("el conflicto real se ve por encima de la flotante",
      aviso.visible === true && Number(capas.aviso) === 97 &&
        Number(capas.flotante) >= 45 && Number(capas.flotante) <= 90 &&
        Number(capas.aviso) > Number(capas.flotante) && capas.dentro === true,
      JSON.stringify({ aviso, capas }));
    const resuelto = await evaluar(`
      document.getElementById("conflicto-remoto").click();
      return { texto: document.getElementById("codigo").value,
        oculto: document.getElementById("conflicto-aviso").hidden };
    `);
    comprueba("se puede resolver el conflicto con la versión remota",
      resuelto.texto === "remoto B\n" && resuelto.oculto === true, JSON.stringify(resuelto));
  } finally {
    segunda.cerrar();
    try { await fetch("http://127.0.0.1:" + PUERTO_CDP + "/json/close/" + segundaPagina.id); }
    catch (e) { /* ya cerró */ }
  }
}

(async () => {
  try {
    comprueba("la página levanta el puente de la flotante", await paginaLista(),
      "PREVIA_PANEL.flotante disponible");
    for (const [ancho, alto] of [[360, 640], [390, 844], [1280, 800]]) {
      console.log("  -- " + ancho + "x" + alto + " --");
      const lista = await recargarLimpio(ancho, alto);
      comprueba("recarga con almacenes limpios (" + ancho + ")", lista);
      await crearProyecto();
      const inicial = await medir();
      const movil = ancho < 760;
      // La miniatura arranca apagada en todos los anchos: en móvil no debe nacer tapando el
      // código del editor, y en escritorio nadie la enciende sin pulsar su botón.
      comprueba("defecto por ancho (" + ancho + ")",
        inicial.oculto === true && inicial.pulsado === "false" && inicial.preferencia === null,
        JSON.stringify({ oculto: inicial.oculto, pulsado: inicial.pulsado, pref: inicial.preferencia }));
      // Antes el móvil nacía con la miniatura encendida y solo había que encenderla en escritorio.
      // Ahora arranca apagada en todos los anchos: se enciende con su botón antes de medir el
      // estado activo, sin tocar el defecto de arranque que acaba de comprobarse.
      await evaluar('document.getElementById("previa-flotante-alternar").click(); return true;');
      if (movil) await comprobarRegistro(ancho, alto);
      const sembrado = await sembrar();
      comprueba("la miniatura pinta el mismo modelo que el panel (" + ancho + ")",
        sembrado.modelo === true && sembrado.panel === sembrado.flotante && !!sembrado.panel,
        JSON.stringify(sembrado));
      const medido = await medir();
      comprueba("sin desbordamiento horizontal (" + ancho + ")",
        medido.desborde === medido.ancho, medido.desborde + "/" + medido.ancho);
      // La banda de flotantes va de 45 a 90 (paneles.js:178-195) y el foco la reordena: exigir el
      // literal 45 volvía verde con `conectarEnfoqueFlotante` desconectado. La nav móvil está en
      // 95 y el aviso de conflicto en 97; la miniatura no puede taparlos.
      const capaEnBanda = Number(medido.capa) >= 45 && Number(medido.capa) <= 90;
      comprueba("opacidad, capa y anclaje superior (" + ancho + ")",
        medido.opacidad === "0.85" && capaEnBanda && medido.caja.y >= 8 &&
          (!medido.pantallasMovil || (Number(medido.nav.capa) === 95 &&
            (medido.caja.y + medido.caja.alto) < medido.nav.y)),
        JSON.stringify({ opacidad: medido.opacidad, capa: medido.capa, caja: medido.caja,
          lienzo: medido.lienzo, nav: medido.nav }));
      const captura = await capturar("flotante-" + ancho + "x" + alto + ".png");
      const lienzo = await capturarCanvas("lienzo-" + ancho + "x" + alto + ".png");
      console.log("  captura: " + captura + " | lienzo: " + lienzo);
      await gestos(ancho, alto);
      if (ancho === 390) await comprobarContorno();
      if (movil) await comprobarSolapeCanvasMovil(ancho, alto);
      if (movil) await comprobarCierreXFlotante(ancho, alto);
      if (movil) await comprobarCierreXTactil(ancho, alto);
    }
    await comprobarRegistroAbierto();
    // Preferencia corrupta: con valor heredado no gana y cae al defecto de escritorio. Se siembra
    // en sessionStorage, que es donde el producto la lee; sembrarla en localStorage no probaba nada.
    await fijar(1280, 800);
    await evaluar(`
      sessionStorage.setItem("apkc-studio/previa-flotante", "__proto__");
      sessionStorage.setItem("apkc-studio/previa-flotante-modo", "toString");
      return true;
    `);
    const recargada = await recargarConMarca();
    comprueba("la página vuelve a cargar con la preferencia corrupta", recargada);
    await fijar(1280, 800);
    const corrupta = await medir();
    comprueba("una preferencia corrupta cae al defecto de escritorio",
      corrupta.oculto === true && corrupta.pulsado === "false" &&
        !!corrupta.estado && corrupta.estado.modo === "adicional",
      JSON.stringify({ oculto: corrupta.oculto, pulsado: corrupta.pulsado, estado: corrupta.estado }));
    await conflicto();
    const origenLimpio = detector.informar();
    if (!origenLimpio) fallos++;
  } catch (error) {
    console.log("  FALLA error del arnés: " + String(error && error.stack || error).slice(0, 1200));
    fallos++;
    detector.informar();
  }
  console.log("flotante: " + hechos + " comprobaciones, " + fallos + " fallos");
  cdp.cerrar();
  apagar();
  process.stdout.write("", () => process.exit(fallos ? 1 : 0));
})();
