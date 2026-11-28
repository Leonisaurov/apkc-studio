// Prueba CDP de la vista previa flotante, sin gates y sin binario de wasm: conduce chromium por
// debugger a 360x640, 390x844 y 1280x800, comprueba el defecto por ancho, el arrastre, el
// redimensionado, la opacidad, el modo mirar/editar y que ni el editor ni OPFS cambian por mirar.
// También provoca un conflicto real entre dos ventanas para exigir que `#conflicto-aviso` quede
// por encima de la flotante. Usa el mismo detector de origen que `sonda-layout.js`.
//
// uso: node prueba-flotante.js [--directorio=<ruta>]
// salida: una línea por comprobación, capturas bajo ~/.cache/apkc-web/flotante/ y código de salida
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
const CACHE = path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web", "flotante");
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
  await evaluar("localStorage.clear(); return true;");
  const lista = await recargarConMarca();
  await fijar(ancho, alto);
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
    <Button android:id="@+id/aceptar" android:text="Aceptar"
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
      preferencia: localStorage.getItem("apkc-studio/previa-flotante"),
      preferenciaModo: localStorage.getItem("apkc-studio/previa-flotante-modo"),
      caja: { x: caja.x, y: caja.y, ancho: caja.width, alto: caja.height },
      minimizar: minimizar.getAttribute("aria-pressed"),
      restaurar: { oculto: restaurar.hidden, expandido: restaurar.getAttribute("aria-expanded"),
        pulsado: restaurar.getAttribute("aria-pressed") },
      lienzo: { ancho: lienzo.clientWidth, alto: lienzo.clientHeight,
        bits: lienzo.width + "x" + lienzo.height, nodos: lienzo.dataset.nodos || "" },
      estado: typeof window.PREVIA_PANEL === "object" ? window.PREVIA_PANEL.flotante() : null,
      nav: { capa: getComputedStyle(nav).zIndex, y: nr.y, alto: nr.height },
      pantallasMovil: document.documentElement.classList.contains("pantallas-movil"),
      ancho: innerWidth, desborde: document.documentElement.scrollWidth,
    };
  `);
}

async function instante() {
  return evaluar(`
    const texto = await window.hospedador.texto("/proyecto/res/layout/main.xml").catch(() => "");
    const arbol = await window.hospedador.arbol().catch(() => ({ nodos: [] }));
    return {
      codigo: document.getElementById("codigo").value,
      bytes: Array.from(new TextEncoder().encode(texto)),
      // El sobre del mensaje del worker lleva un contador propio; el árbol es lo que importa.
      arbol: JSON.stringify(arbol && arbol.nodos ? arbol.nodos : arbol),
    };
  `);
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

  const lienzo = await centro("previa-flotante-canvas");
  await raton("mousePressed", lienzo, "left", 1);
  await raton("mouseReleased", lienzo, "left", 0);
  const trasMirar = await instante();
  comprueba("un clic en modo mirar no muta (" + ancho + ")",
    JSON.stringify(antes) === JSON.stringify(trasMirar), diffInstante(antes, trasMirar));

  await evaluar('document.getElementById("previa-modo-editar").click(); return true;');
  await raton("mousePressed", lienzo, "left", 1);
  await raton("mouseReleased", lienzo, "left", 0);
  const trasEditar = await instante();
  const estadoEdicion = await medir();
  comprueba("el lápiz usa el mismo camino sin escribir en el documento (" + ancho + ")",
    JSON.stringify(antes) === JSON.stringify(trasEditar) && estadoEdicion.estado.editando === true,
    "editando=" + estadoEdicion.estado.editando + "; " + diffInstante(antes, trasEditar));
  await evaluar('document.getElementById("previa-modo-editar").click(); return true;');

  if (ancho === 390) {
    await fijar(ancho, 400);
    await esperar(300);
    const pequeno = await medir();
    comprueba("bajo 480 px de visualViewport se auto-minimiza",
      pequeno.estado.minimizado === true && pequeno.restaurar.oculto === false &&
        pequeno.restaurar.expandido === "false" && pequeno.restaurar.pulsado === "true",
      JSON.stringify(pequeno.restaurar));
    await evaluar('document.getElementById("previa-flotante-restaurar").click(); return true;');
    await fijar(ancho, alto);
    await esperar(300);
    const restaurado = await medir();
    comprueba("restaurar sincroniza aria-expanded y aria-pressed",
      restaurado.estado.minimizado === false && restaurado.restaurar.oculto === true &&
        restaurado.restaurar.expandido === "true" && restaurado.minimizar === "false",
      JSON.stringify(restaurado.restaurar));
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

// En móvil el diseño a pantalla completa oculta la capa flotante por CSS; la geometría se falsa
// en escritorio, donde la capa se pinta y la barra de once controles está presente.
async function comprobarRegistroAbierto() {
  await evaluar(`
    document.querySelector('.pestana-vista[data-vista="pestana"]').click();
    document.getElementById("previa-modo-render").click();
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
      aviso.visible === true && Number(capas.aviso) === 46 && Number(capas.flotante) === 45 &&
        capas.dentro === true,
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
      comprueba("recarga con localStorage limpio (" + ancho + ")", lista);
      await crearProyecto();
      const inicial = await medir();
      const movil = ancho < 760;
      comprueba("defecto por ancho (" + ancho + ")",
        inicial.oculto === !movil && inicial.pulsado === (movil ? "true" : "false") &&
          inicial.preferencia === null,
        JSON.stringify({ oculto: inicial.oculto, pulsado: inicial.pulsado, pref: inicial.preferencia }));
      if (!movil) {
        await evaluar('document.getElementById("previa-flotante-alternar").click(); return true;');
      }
      if (movil) await comprobarRegistro(ancho, alto);
      const sembrado = await sembrar();
      comprueba("la miniatura pinta el mismo modelo que el panel (" + ancho + ")",
        sembrado.modelo === true && sembrado.panel === sembrado.flotante && !!sembrado.panel,
        JSON.stringify(sembrado));
      const medido = await medir();
      comprueba("sin desbordamiento horizontal (" + ancho + ")",
        medido.desborde === medido.ancho, medido.desborde + "/" + medido.ancho);
      comprueba("opacidad, capa y anclaje superior (" + ancho + ")",
        medido.opacidad === "0.85" && medido.capa === "45" && medido.caja.y >= 8 &&
          (!medido.pantallasMovil || (medido.caja.y + medido.caja.alto) < medido.nav.y),
        JSON.stringify({ opacidad: medido.opacidad, capa: medido.capa, caja: medido.caja,
          lienzo: medido.lienzo, nav: medido.nav }));
      const captura = await capturar("flotante-" + ancho + "x" + alto + ".png");
      const lienzo = await capturarCanvas("lienzo-" + ancho + "x" + alto + ".png");
      console.log("  captura: " + captura + " | lienzo: " + lienzo);
      await gestos(ancho, alto);
      if (ancho === 390) await comprobarContorno();
    }
    await comprobarRegistroAbierto();
    // Preferencia corrupta: con valor heredado no gana y cae al defecto de escritorio.
    await fijar(1280, 800);
    await evaluar(`
      localStorage.setItem("apkc-studio/previa-flotante", "__proto__");
      localStorage.setItem("apkc-studio/previa-flotante-modo", "toString");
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
