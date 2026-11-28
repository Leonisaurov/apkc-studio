// Sonda CDP de regresión de layout: línea base y verificación de los tres frentes de reparación
// (texto, selección y móvil). No es el gate: no corre e2e.sh, no construye wasm y no firma nada.
//
// Levanta un servidor ESTÁTICO PROPIO con COOP/COEP sobre una copia del directorio indicado y
// conduce chromium headless por CDP, reutilizando el patrón de prueba-pestana.js: ayudas
// `comprueba`, `evaluar` y `conPlazo`, servidor y perfil propios. No se usa servidor.js porque
// sale con código 2 sin APKC_WASM (servidor.js:207-210) y aquí no hace falta ningún binario:
// los casos se siembran con el editor y el modelo en vivo, sin comandos del worker.
//
// Uso:
//   node sonda-layout.js [--directorio=<ruta>] [--caso=<nombre>]
//   nombre: texto | seleccion | ocultos | superficies | vistas | apps | ultima. Sin --caso corren los siete.
//
// Salida: una línea `PASS`/`FAIL` por caso con el motivo y las medidas reales; las capturas y el
// perfil se guardan bajo ~/.cache/apkc-web/sonda/, nunca en /tmp. Sale 0 solo si todos los casos
// ejecutados están en PASS y ninguna petición ni websocket sale del origen; en la línea base
// algunos casos deben salir FAIL y eso no se disfraza.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { crearDetectorOrigen } from "./origen-seguro.js";

const CASOS = ["texto", "seleccion", "ocultos", "superficies", "vistas", "apps", "ultima"];
const MIMOS = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json",
  ".xml": "text/xml; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".jar": "application/java-archive",
};

function opcion(nombre, defecto) {
  const buscado = "--" + nombre + "=";
  const encontrado = process.argv.find((a) => a.startsWith(buscado));
  return encontrado ? encontrado.slice(buscado.length) : defecto;
}

const DIRECTORIO = path.resolve(opcion("directorio", "."));
const CASO_UNICO = opcion("caso", "");
const CASOS_A_CORRER = CASO_UNICO ? [CASO_UNICO] : CASOS;
if (CASO_UNICO && !CASOS.includes(CASO_UNICO)) {
  console.error("caso desconocido: " + CASO_UNICO + " (usa " + CASOS.join(", ") + ")");
  process.exit(2);
}
if (!fs.existsSync(path.join(DIRECTORIO, "index.html"))) {
  console.error("no hay index.html en " + DIRECTORIO);
  process.exit(2);
}

const CACHE = path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web", "sonda");
fs.mkdirSync(CACHE, { recursive: true });
const SITIO = path.join(CACHE, "sitio-" + process.pid);
const PERFIL = path.join(CACHE, "perfil-" + process.pid);
fs.rmSync(SITIO, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
fs.rmSync(PERFIL, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
// Copia del directorio del worktree: el servidor nunca escribe en el repo y cada corrida tiene su
// propio árbol. Se omite .git para no arrastrar objetos innecesarios.
fs.cpSync(DIRECTORIO, SITIO, {
  recursive: true,
  filter: (origen) => !/(^|\/)\.git(\/|$)/.test(origen),
});

const esperar = (ms) => new Promise((resuelve) => setTimeout(resuelve, ms));
const CHROME = process.env.CHROME_BIN || "/usr/bin/chromium";

// En este escritorio el chromium del sistema pide libsimdutf.so.36 y no está en ldconfig; el
// repositorio guarda el shimlib en la caché (tools/entorno.sh:95-105). La sonda lo añade sola para
// que el Done se pueda ejecutar sin fuente previa, sin tocar la configuración de nadie.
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

// Servidor mínimo, solo estáticos del propio origen. El service worker real se sustituye por uno
// inerte para que no cachee entre casos; COOP/COEP los fija aquí, igual que servidor.js:221-226.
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
const URL_PAGINA = ORIGEN + "/index.html";
// El detector es el mismo que usa la prueba de la flotante: registrar mensajes del socket de CDP
// e imprimir al final el veredicto, sin duplicar aquí la regla de peticiones ajenas.
const detectorOrigen = crearDetectorOrigen(() => ORIGEN);

const navegador = spawn(CHROME, [
  "--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu",
  "--disable-dev-shm-usage", "--remote-allow-origins=*",
  "--no-first-run", "--disable-extensions", "--disable-sync",
  "--window-size=1440,900",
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
    const primera = fs.readFileSync(path.join(PERFIL, "DevToolsActivePort"), "utf8").split("\n")[0].trim();
    const numero = Number(primera);
    return Number.isFinite(numero) && numero > 0 ? numero : null;
  } catch (e) { return null; }
}

async function objetivo() {
  for (let i = 0; i < 80; i++) {
    if (navegador.exitCode !== null) {
      throw new Error("chromium cerró antes de abrir el debugger:\n" + salidaNavegador.slice(0, 1000));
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
  throw new Error("chromium no subió el debugger:\n" + salidaNavegador.slice(0, 1000));
}

const conPlazo = (promesa, ms, de) => Promise.race([
  promesa,
  esperar(ms).then(() => { throw new Error("plazo de " + ms + " ms agotado en: " + de); }),
]);

async function conductor() {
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
  const capturar = async (nombre) => {
    const respuesta = await exec("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const datos = respuesta.result && respuesta.result.data;
    if (!datos) return "sin captura";
    const fichero = path.join(CACHE, nombre);
    fs.writeFileSync(fichero, Buffer.from(datos, "base64"));
    return fichero;
  };
  const cerrar = () => { try { conexion.close(); } catch (e) { /* ya cerró */ } };
  return { exec, evaluar, capturar, cerrar };
}

const { exec, evaluar, capturar, cerrar } = await conductor();

async function paginaLista() {
  for (let i = 0; i < 100; i++) {
    try {
      const listo = await evaluar(`
        return !!document.getElementById("codigo") && typeof PREVIA_PANEL !== "undefined" &&
          typeof EDITOR !== "undefined" && typeof estadoPestana !== "undefined" &&
          document.readyState === "complete" && typeof window.__sondaMarca === "undefined";
      `);
      if (listo) {
        // iniciarPestana termina DESPUÉS de que el módulo y el DOM ya existan, y su restauración
        // puede dejar `estadoPestana.ruta` en null y vaciar el editor: esperar a que el documento
        // deje de cambiar evita que borre el layout sembrado. Es espera de la sonda, no un cambio
        // del producto, y no depende de un plazo fijo.
        const foto = () => evaluar(`
          return JSON.stringify({ ruta: estadoPestana ? estadoPestana.ruta : null,
            activa: DOCUMENTOS.activa, texto: EDITOR.texto().length });
        `);
        let anterior = await foto();
        let estables = 0;
        for (let i = 0; i < 30 && estables < 3; i++) {
          await esperar(150);
          const actual = await foto();
          estables = actual === anterior ? estables + 1 : 0;
          anterior = actual;
        }
        return true;
      }
    } catch (e) { /* la página todavía se está cargando */ }
    await esperar(200);
  }
  return false;
}

// Marca la página antes de recargar: sin ella una evaluación puede llegar al contexto antiguo y
// entonces `estadoPestana` todavía no existe en el nuevo. La marca desaparece con el contexto.
async function marcarYRecargar() {
  try { await evaluar("window.__sondaMarca = 1; return true;"); } catch (e) { /* contexto ya ido */ }
  await exec("Page.reload", { ignoreCache: true });
  return paginaLista();
}

async function recargar() {
  await exec("Emulation.clearDeviceMetricsOverride");
  await exec("Emulation.setTouchEmulationEnabled", { enabled: false });
  return marcarYRecargar();
}

const XML = {
  texto: `<?xml version="1.0" encoding="utf-8"?>
<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent" android:layout_height="match_parent">
    <TextView android:id="@+id/titulo" android:text="Hola" android:textSize="20sp"
        android:layout_width="30dp" android:layout_height="30dp"
        android:layout_marginLeft="10dp" android:layout_marginTop="100dp" />
</FrameLayout>`,
  seleccion: `<?xml version="1.0" encoding="utf-8"?>
<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent" android:layout_height="match_parent">
    <TextView android:id="@+id/titulo" android:text="Hola" android:textSize="20sp"
        android:layout_width="200dp" android:layout_height="40dp"
        android:layout_marginLeft="10dp" android:layout_marginTop="100dp" />
    <Button android:id="@+id/aceptar" android:text="Aceptar"
        android:layout_width="200dp" android:layout_height="48dp"
        android:layout_marginLeft="10dp" android:layout_marginTop="200dp" />
</FrameLayout>`,
  ocultos: `<?xml version="1.0" encoding="utf-8"?>
<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent" android:layout_height="match_parent">
    <Button android:id="@+id/visible" android:text="Visible"
        android:layout_width="220dp" android:layout_height="18dp"
        android:layout_marginLeft="10dp" android:layout_marginTop="0dp" />
    <Button android:id="@+id/oculto" android:text="Oculto"
        android:layout_width="220dp" android:layout_height="18dp"
        android:layout_marginLeft="10dp" android:layout_marginTop="0dp" />
</FrameLayout>`,
  superficies: `<?xml version="1.0" encoding="utf-8"?>
<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent" android:layout_height="match_parent">
    <Button android:id="@+id/chico" android:text="X"
        android:layout_width="20dp" android:layout_height="20dp"
        android:layout_marginLeft="10dp" android:layout_marginTop="100dp" />
</FrameLayout>`,
};

// Siembra un layout de prueba sin OPFS ni wasm: el buffer del editor es la fuente que lee
// refrescarVivo (previa-panel.js:4184-4194) cuando estadoPestana.ruta apunta a él. El hospedador se
// sustituye por lecturas vacías para que ningún caso levante el worker ni espere 20 s.
async function sembrar(xml) {
  return evaluar(`
    const texto = ${JSON.stringify(xml)};
    window.estadoPestana.ruta = "/proyecto/res/layout/main.xml";
    window.EDITOR.poner(texto);
    const hospedador = window.hospedador;
    hospedador.arbol = async () => ({ nodos: [] });
    hospedador.texto = async () => "";
    hospedador.bytes = async () => new Uint8Array(0);
    if (!PREVIA_PANEL.estado().visible) document.getElementById("previa-alternar").click();
    document.getElementById("previa-modo-vivo").click();
    await PREVIA_PANEL.refrescarVivo();
    // Una refrescada programada puede invalidar la nuestra y dejar modeloVivo en null. Reintentar
    // en caliente, sin esperas, reconstruye el modelo con el mismo buffer antes de que llegue el
    // plazo del observador del árbol. Es espera de la sonda, no un cambio del producto.
    for (let intento = 0; intento < 6 && !PREVIA_PANEL.modeloVivo(); intento++) {
      await PREVIA_PANEL.refrescarVivo();
    }
    const modelo = PREVIA_PANEL.modeloVivo();
    return { modelo: !!modelo, datos: document.getElementById("previa-vivo-canvas").dataset.nodos || "",
      nodos: modelo ? modelo.nodos : 0 };
  `);
}

// El canvas real se fija a 960x640 CSS px: es la caja del framebuffer del cell (plan §0) y la única
// forma de ejercitar escala 2,667 contra escalaY 1, que es donde se manifiesta el defecto.
async function fijarCanvas() {
  return evaluar(`
    const lienzo = document.getElementById("previa-vivo-canvas");
    // Lo saca del panel a document.body: dentro de un contenedor plegado el rect medía cero y el
    // clic no podía caer en el dibujo. Los manejadores siguen unidos al mismo elemento.
    if (lienzo.parentElement !== document.body) document.body.appendChild(lienzo);
    lienzo.style.setProperty("position", "fixed", "important");
    lienzo.style.setProperty("left", "8px", "important");
    lienzo.style.setProperty("top", "8px", "important");
    lienzo.style.setProperty("width", "960px", "important");
    lienzo.style.setProperty("height", "640px", "important");
    // max-width:360px de .previa-canvas-lateral (style.css:1673-1678) recorta el ancho aunque el
    // inline width lleve !important: hay que quitar los topes para medir la caja del framebuffer.
    lienzo.style.setProperty("max-width", "none", "important");
    lienzo.style.setProperty("max-height", "none", "important");
    lienzo.style.setProperty("border", "0", "important");
    lienzo.style.setProperty("z-index", "2147483647", "important");
    const r = lienzo.getBoundingClientRect();
    return { izquierda: r.left, arriba: r.top, ancho: r.width, alto: r.height,
      clienteAncho: lienzo.clientWidth, clienteAlto: lienzo.clientHeight };
  `);
}

async function centroDe(id) {
  return evaluar(`
    const vp = await import("/vista-previa.js");
    const modelo = PREVIA_PANEL.modeloVivo();
    const lienzo = document.getElementById("previa-vivo-canvas");
    if (!modelo) return { error: "no hay modelo en vivo" };
    const caja = lienzo.getBoundingClientRect();
    const rects = vp.rectsEscalados(modelo, lienzo.clientWidth, lienzo.clientHeight);
    const encontrado = rects.find((r) => r.id === ${JSON.stringify(id)});
    if (!encontrado) return { error: "sin rect de ${id} en data-nodos", datos: lienzo.dataset.nodos || "" };
    return { x: caja.left + encontrado.x + encontrado.ancho / 2,
      y: caja.top + encontrado.y + encontrado.alto / 2,
      rect: { x: encontrado.x, y: encontrado.y, ancho: encontrado.ancho, alto: encontrado.alto },
      dentro: caja.left < caja.left + encontrado.x + encontrado.ancho / 2 &&
        caja.top < caja.top + encontrado.y + encontrado.alto / 2 &&
        caja.left + encontrado.x + encontrado.ancho / 2 < caja.right &&
        caja.top + encontrado.y + encontrado.alto / 2 < caja.bottom,
      datos: lienzo.dataset.nodos || "", ruta: (() => {
        const buscar = (n, p) => {
          if (n.id === ${JSON.stringify(id)}) return p;
          const hijos = Array.isArray(n.hijos) ? n.hijos : [];
          for (let i = 0; i < hijos.length; i++) {
            const q = buscar(hijos[i], p.concat(i));
            if (q) return q;
          }
          return null;
        };
        return JSON.stringify(buscar(modelo.raiz, []));
      })() };
  `);
}

async function antesDeMirar() {
  return evaluar(`
    const claves = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).sort();
    return { codigo: document.getElementById("codigo").value,
      ultimo: document.getElementById("ultimo-codigo") ? document.getElementById("ultimo-codigo").textContent : "",
      localStorage: JSON.stringify(claves.map((k) => [k, localStorage.getItem(k)])),
      ruta: estadoPestana.ruta, textoEditor: EDITOR.texto().length,
      documento: DOCUMENTOS.activa };
  `);
}

async function despuesDeMirar() {
  return evaluar(`
    const claves = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).sort();
    const campo = document.querySelector('#previa-propiedades-campos [data-propiedad="android:id"]');
    const ficha = document.getElementById("previa-propiedades");
    return { codigo: document.getElementById("codigo").value,
      ultimo: document.getElementById("ultimo-codigo") ? document.getElementById("ultimo-codigo").textContent : "",
      localStorage: JSON.stringify(claves.map((k) => [k, localStorage.getItem(k)])),
      titulo: document.getElementById("previa-propiedades-titulo").textContent,
      id: campo ? campo.value : null,
      fichaOculta: !!(ficha && ficha.hidden),
      seleccion: JSON.stringify(PREVIA_PANEL.estado().seleccion) };
  `);
}

async function clicar(punto) {
  await exec("Input.dispatchMouseEvent", {
    type: "mousePressed", x: punto.x, y: punto.y, button: "left", clickCount: 1,
  });
  await exec("Input.dispatchMouseEvent", {
    type: "mouseReleased", x: punto.x, y: punto.y, button: "left", clickCount: 1,
  });
  await esperar(120);
}

function resultado(nombre, pasa, motivo, medidas) {
  console.log("[" + nombre + "] " + (pasa ? "PASS" : "FAIL") + " — " + motivo);
  if (medidas) console.log("  medidas: " + JSON.stringify(medidas));
  return { nombre, pasa, motivo, medidas };
}

async function casoTexto() {
  await recargar();
  const sembrado = await sembrar(XML.texto);
  const caja = await fijarCanvas();
  // La causa confirmada no es el factor de escala de la fuente (descartado), sino medir con
  // `textBaseline="top"` y aplicar esas métricas al pintar en "alphabetic". Se falsifica aquí:
  // medir desde "top" debe devolver las métricas alfabéticas y restaurar la línea base original.
  const datos = await evaluar(`
    const vp = await import("/vista-previa.js");
    const modelo = PREVIA_PANEL.modeloVivo();
    const lienzo = document.getElementById("previa-vivo-canvas");
    const pintado = vp.pintarModelo(lienzo, modelo);
    const escala = vp.escalaPara(modelo, 960, 640);
    const rect = vp.rectsEscalados(modelo, 960, 640).find((r) => r.id === "id/titulo");
    const ctx = lienzo.getContext("2d");
    ctx.textBaseline = "top";
    const medido = vp.medirTexto(ctx, "Hola", 20, 400, "sans-serif");
    const restaurada = ctx.textBaseline;
    ctx.textBaseline = "alphabetic";
    const alfab = vp.medirTexto(ctx, "Hola", 20, 400, "sans-serif");
    return { escala: escala.escala, escalaY: escala.escalaY, valida: escala.valida,
      rect: rect ? { x: rect.x, y: rect.y, ancho: rect.ancho, alto: rect.alto } : null,
      medido, alfab, restaurada,
      metricas: pintado ? pintado.texto : null, datos: lienzo.dataset.nodos || "" };
  `);
  const captura = await capturar("texto-960x640.png");
  if (!datos.rect || !datos.valida || !datos.medido || !datos.alfab) {
    return resultado("texto", false, "no se pudo medir el TextView de 30dp", { sembrado, datos, captura });
  }
  const esAlfabetica = datos.medido.sube === datos.alfab.sube &&
    datos.medido.baja === datos.alfab.baja && datos.medido.sube > datos.medido.baja;
  const restaura = datos.restaurada === "top";
  const recortado = !!datos.metricas && datos.metricas.recortados > 0;
  const reparto = await evaluar(`
    const vp = await import("/vista-previa.js");
    const medidor = { font: "", measureText(t) {
      const px = Number(/(\\d+(?:\\.\\d+)?)px/.exec(this.font)[1]);
      return { width: t.length * px * 0.6, fontBoundingBoxAscent: px * 0.8,
        fontBoundingBoxDescent: px * 0.2 };
    } };
    const natural = vp.partirTextoEnLineas(medidor, "PULSAR", 18, 48, 400, "Roboto", {});
    const elipsis = vp.partirTextoEnLineas(medidor, "PULSAR", 18, 48, 400, "Roboto",
      { singleLine: true });
    return { natural: natural.lineas.map(l => l.texto), partido: natural.partido,
      elipsis: elipsis.lineas.map(l => l.texto), elipsizado: elipsis.elipsizado };
  `);
  const parteComoArt = JSON.stringify(reparto.natural) === JSON.stringify(["PULS", "AR"]) &&
    reparto.partido && reparto.elipsis.length === 1 &&
    /[.]{3}$/.test(reparto.elipsis[0]) && reparto.elipsizado;
  const motivo = esAlfabetica && restaura && !recortado && parteComoArt
    ? "la métrica se mide en alphabetic, se restaura top, la tinta no se recorta y ART parte PULSAR en PULS/AR"
    : "sube/baja medidas=" + JSON.stringify(datos.medido) + " frente a alphabetic=" +
      JSON.stringify(datos.alfab) + ", línea base tras medir=" + datos.restaurada +
      (recortado ? ", tinta recortada" : "") + ", reparto=" + JSON.stringify(reparto);
  return resultado("texto", esAlfabetica && restaura && !recortado && parteComoArt, motivo,
    { sembrado, caja, escala: datos.escala, escalaY: datos.escalaY, rect: datos.rect,
      medido: datos.medido, alfab: datos.alfab, restaurada: datos.restaurada,
      metricas: datos.metricas, reparto, datos: datos.datos, captura });
}

async function casoSeleccion() {
  await recargar();
  const sembrado = await sembrar(XML.seleccion);
  await evaluar(`document.getElementById("previa-modo-editar").click(); return PREVIA_PANEL.estado().editando;`);
  await fijarCanvas();
  await evaluar(`
    const vp = await import("/vista-previa.js");
    vp.pintarModelo(document.getElementById("previa-vivo-canvas"), PREVIA_PANEL.modeloVivo());
    return true;
  `);
  const punto = await centroDe("id/titulo");
  if (punto.error || !punto.dentro) {
    return resultado("seleccion", false, punto.error || "el centro cae fuera del canvas", { sembrado, punto });
  }
  const antes = await antesDeMirar();
  await clicar(punto);
  const despues = await despuesDeMirar();
  const captura = await capturar("seleccion-960x640.png");
  // La ficha muestra el id canónico `id/titulo` en el título y el atributo XML crudo
  // `@+id/titulo` en el campo (layout-editor.js:36). Se exigen los dos, no solo que aparezca.
  const idExacto = despues.id === "@+id/titulo" && despues.titulo.includes("id/titulo") &&
    despues.seleccion === punto.ruta;
  const intacto = antes.codigo === despues.codigo && antes.ultimo === despues.ultimo &&
    antes.localStorage === despues.localStorage;
  const motivo = !idExacto
    ? "el clic entregó " + JSON.stringify({ id: despues.id, titulo: despues.titulo,
      seleccion: despues.seleccion }) + " y se esperaba id/titulo con ruta " + punto.ruta
    : (!intacto ? "mirar mutó #codigo o localStorage" : "id exacto en la ficha y nada mutó por mirar");
  return resultado("seleccion", idExacto && intacto, motivo,
    { caja: punto.rect, centro: { x: punto.x, y: punto.y }, datos: punto.datos,
      antes: { codigo: antes.codigo.length, ultimo: antes.ultimo.length,
        localStorage: antes.localStorage.length, ruta: antes.ruta,
        textoEditor: antes.textoEditor, documento: antes.documento },
      despues: { id: despues.id, titulo: despues.titulo, seleccion: despues.seleccion,
        codigo: despues.codigo.length, localStorage: despues.localStorage.length },
      captura });
}

async function casoOcultos() {
  await recargar();
  // vista-xml.js no traduce android:visibility, así que el nodo oculto se inyecta en el modelo en
  // vivo con la forma que publica apkc preview (`visible: false`). Es datos de prueba, no código de
  // producción, y permite falsificar golpeEn (previa-panel.js:5374-5392), que no filtra ocultos.
  const sembrado = await sembrar(XML.ocultos);
  await evaluar(`document.getElementById("previa-modo-editar").click(); return PREVIA_PANEL.estado().editando;`);
  const caja = await fijarCanvas();
  // La inyección va DESPUÉS de entrar en modo editar: cambiar de modo reconstruye el modelo y, si
  // se hiciera antes, el oculto volvería a estar visible al golpear.
  const inyeccion = await evaluar(`
    const vp = await import("/vista-previa.js");
    const modelo = PREVIA_PANEL.modeloVivo();
    if (!modelo) return { error: "no hay modelo en vivo al inyectar" };
    const oculto = modelo.raiz.hijos.find((n) => n.id === "id/oculto");
    if (!oculto) return { error: "no está el nodo id/oculto" };
    oculto.visible = false;
    vp.pintarModelo(document.getElementById("previa-vivo-canvas"), modelo);
    return { visibleTrasInyectar: PREVIA_PANEL.modeloVivo().raiz.hijos[1].visible,
      datos: document.getElementById("previa-vivo-canvas").dataset.nodos || "" };
  `);
  if (inyeccion.error) {
    return resultado("ocultos", false, inyeccion.error, { sembrado, caja });
  }
  const punto = await centroDe("id/visible");
  if (punto.error || !punto.dentro) {
    return resultado("ocultos", false, punto.error || "el centro cae fuera del canvas",
      { sembrado, punto });
  }
  await clicar(punto);
  // La ficha de propiedades se pinta en el mismo turno del clic; una lectura inmediata podía
  // encontrar el campo todavía vacío aunque la selección ya fuera la correcta. Son relecturas de
  // la sonda, no reintentos del clic: la aserción sigue exigiendo el id del botón visible.
  let despues = await despuesDeMirar();
  for (let i = 0; i < 4 && !despues.id; i++) {
    await esperar(60);
    despues = await despuesDeMirar();
  }
  const captura = await capturar("ocultos-960x640.png");
  const idVisible = String(despues.id || "").replace(/^@\+?id\//, "id/");
  const correcto = idVisible === "id/visible" && despues.seleccion === punto.ruta &&
    !inyeccion.datos.includes("id/oculto");
  const motivo = correcto
    ? "el clic selecciona el botón visible; el oculto no se pintó ni se seleccionó"
    : "selección " + JSON.stringify({ id: despues.id, ruta: despues.seleccion }) +
      " frente a id/visible con ruta " + punto.ruta + "; data-nodos=" + inyeccion.datos;
  return resultado("ocultos", correcto, motivo,
    { caja, sembrado, inyeccion, centro: { x: punto.x, y: punto.y }, datos: punto.datos,
      despues: { id: despues.id, titulo: despues.titulo, seleccion: despues.seleccion }, captura });
}

// La decisión de «Usar última APK» debe viajar en la PRIMERA orden, no llegar después con el modelo.
// Se siembra una ficha de copia estable con su hash, una decisión bajo la identidad canónica y un
// hospedador espejo que captura el argv; se dispara el botón real y se comprueban las banderas.
const HASH_ULTIMA = "9".repeat(64);
const PERMISOS_ULTIMA = ["android.permission.CAMERA", "android.permission.INTERNET"];

async function casoUltima() {
  await recargar();
  const sembrado = await evaluar(`
    const pp = await import("/previa-panel.js");
    const permisos = await import("/permisos.js");
    const meta = { ruta: "/sdk/ultimo.apk", origen: "build/app.apk", bytes: 4,
      sha256: ${JSON.stringify(HASH_ULTIMA)}, fecha: new Date().toISOString() };
    const identidad = pp.identidadPermisos("", meta.sha256);
    const clave = permisos.clavePermisos(identidad);
    localStorage.setItem(clave, JSON.stringify({ concedidos: ${JSON.stringify(PERMISOS_ULTIMA)},
      fecha: new Date().toISOString() }));
    window.__sondaArgv = null;
    const hospedador = window.hospedador;
    hospedador.leer = async (ruta) => String(ruta).endsWith("ultimo.json")
      ? { tipo: "ok", bytes: new TextEncoder().encode(JSON.stringify(meta)) }
      : { tipo: "ok", bytes: new Uint8Array(0) };
    hospedador.bytes = async (ruta) => String(ruta).endsWith("ultimo.apk")
      ? new Uint8Array([1, 2, 3, 4]) : new Uint8Array(0);
    hospedador.cwd = async () => ({ tipo: "ok" });
    hospedador.ejecutar = async (argv) => {
      window.__sondaArgv = argv.slice();
      return { tipo: "terminado", codigo: 0, consola: "" };
    };
    const boton = document.getElementById("previa-usar-ultima");
    if (boton) boton.click();
    return { identidad, clave, boton: !!boton };
  `);
  let argv = null;
  for (let i = 0; i < 60 && !argv; i++) {
    argv = await evaluar("return window.__sondaArgv;");
    if (!argv) await esperar(100);
  }
  const estado = await evaluar(`
    const permisos = await import("/permisos.js");
    const identidad = PREVIA_PANEL.identidadPermisos();
    return { identidad, concedidos: PREVIA_PANEL.permisosConcedidos(),
      decision: permisos.leerDecision(identidad) };
  `);
  const banderas = [];
  for (let i = 1; i < (argv || []).length; i++) {
    if (argv[i - 1] === "--permiso") banderas.push(argv[i]);
  }
  const correcto = sembrado.boton && !!argv && argv[0] === "preview" &&
    argv[argv.length - 1] === "/sdk/ultimo.apk" &&
    banderas.length === PERMISOS_ULTIMA.length &&
    PERMISOS_ULTIMA.every((p) => banderas.includes(p)) &&
    estado.identidad === sembrado.identidad &&
    estado.concedidos.length === PERMISOS_ULTIMA.length &&
    !!estado.decision;
  const motivo = correcto
    ? "«Usar última APK» arranca con --permiso en la primera orden, con la identidad paquete|hash"
    : "orden " + JSON.stringify(argv) + ", banderas " + JSON.stringify(banderas) +
      ", identidad " + JSON.stringify({ esperada: sembrado.identidad, vista: estado.identidad }) +
      ", concedidos " + JSON.stringify(estado.concedidos);
  return resultado("ultima", correcto, motivo,
    { sembrado, argv, banderas, concedidos: estado.concedidos, decision: !!estado.decision });
}

async function casoSuperficies() {
  await recargar();
  const sembrado = await sembrar(XML.superficies);
  // Las DOS superficies reales del layout dibujado son `#previa-vivo-canvas` (vista dividida) y
  // `#vista-layout-canvas` (Pantalla): pintarVivo (previa-panel.js:3984) pinta las dos con el MISMO
  // modelo. Comparar pintarModelo contra pintarVistaPrevia era comparar dos caminos distintos, no
  // dos superficies. `pintarVistaPrevia` pertenece al modelo del emulador y queda fuera de este caso.
  const datos = await evaluar(`
    const vp = await import("/vista-previa.js");
    PREVIA_PANEL.repintar();
    const a = document.getElementById("previa-vivo-canvas");
    const b = document.getElementById("vista-layout-canvas");
    if (!a || !b) return { error: "no están las dos superficies del layout dibujado" };
    const modelo = PREVIA_PANEL.modeloVivo();
    if (!modelo) return { error: "no hay modelo en vivo" };
    // Una superficie puede estar oculta (0x0): la geometría se compara con el modelo, no con el
    // tamaño del canvas. Las dos pinturas salen de pintarVivo con el mismo modelo.
    const rect = vp.rectsEscalados(modelo, 960, 640).find((r) => r.id === "id/chico");
    return { datosA: a.dataset.nodos || "", datosB: b.dataset.nodos || "",
      rect: rect ? { x: rect.x, y: rect.y, ancho: rect.ancho, alto: rect.alto } : null };
  `);
  const captura = await capturar("superficies-960x640.png");
  if (datos.error || !datos.rect) {
    return resultado("superficies", false, datos.error || "no se pudo medir el Button", { sembrado, datos, captura });
  }
  const d = datos.rect;
  const geometrica = [d.x, d.y, d.ancho, d.alto].every((n) => Number.isFinite(n) && n > 0);
  const iguales = datos.datosA === datos.datosB && !!datos.datosA && geometrica;
  const motivo = iguales
    ? "las dos superficies pintan el mismo modelo y el Button mide " +
      d.ancho.toFixed(1) + "x" + d.alto.toFixed(1) + " px sobre el mismo rect"
    : "superficies o geometría dispares: '" + datos.datosA + "' frente a '" + datos.datosB +
      "', rect=" + JSON.stringify(d);
  return resultado("superficies", iguales, motivo, { sembrado, ...datos, captura });
}

async function casoVistas() {
  const medidas = [];
  let todoBien = true;
  const motivos = [];
  const CANONICAS = ["crear", "pestana", "vista", "apps", "deps"];
  for (const [ancho, alto] of [[360, 640], [390, 844]]) {
    await exec("Emulation.setDeviceMetricsOverride", {
      width: ancho, height: alto, deviceScaleFactor: 2, mobile: true,
      screenWidth: ancho, screenHeight: alto,
    });
    await exec("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
    await marcarYRecargar();
    if (!(await paginaLista())) {
      todoBien = false;
      motivos.push("la página no cargó a " + ancho + "x" + alto);
      continue;
    }
    for (const vista of CANONICAS) {
      await evaluar(`
        const boton = document.querySelector('.pestana-vista[data-vista="${vista}"]');
        if (boton) boton.click();
        return document.body.dataset.vista;
      `);
      await esperar(120);
      const m = await evaluar(`
        const visibles = [...document.querySelectorAll("button, input, select, textarea, a, canvas")];
        const fuera = visibles.filter((n) => {
          const estilo = getComputedStyle(n);
          if (estilo.display === "none" || estilo.visibility === "hidden" || n.hidden) return false;
          const r = n.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return false;
          return r.left < -1 || r.right > window.innerWidth + 1;
        }).map((n) => ({ id: n.id || null, etiqueta: n.tagName.toLowerCase(),
          izquierda: Math.round(n.getBoundingClientRect().left),
          derecha: Math.round(n.getBoundingClientRect().right) }));
        return { innerWidth: window.innerWidth, innerHeight: window.innerHeight,
          scrollWidth: document.documentElement.scrollWidth,
          scrollHeight: document.documentElement.scrollHeight,
          vista: document.body.dataset.vista,
          secciones: [...document.querySelectorAll("#vistas > .vista")].map((s) => s.id),
          activas: [...document.querySelectorAll("#vistas > .vista.activa")].map((s) => s.id),
          fuera, fueraTotal: fuera.length };
      `);
      m.tamano = ancho + "x" + alto;
      m.vistaPedida = vista;
      medidas.push(m);
      if (m.scrollWidth !== m.innerWidth) {
        todoBien = false;
        motivos.push(vista + " @ " + ancho + "x" + alto + ": scrollWidth " + m.scrollWidth +
          " != innerWidth " + m.innerWidth);
      }
      if (m.scrollHeight > m.innerHeight + 2) {
        todoBien = false;
        motivos.push(vista + " @ " + ancho + "x" + alto + ": scrollHeight " + m.scrollHeight +
          " > innerHeight " + m.innerHeight);
      }
      if (m.vista !== vista || m.activas.length !== 1 || m.activas[0] !== vista ||
          JSON.stringify(m.secciones) !== JSON.stringify(CANONICAS)) {
        todoBien = false;
        motivos.push(vista + " @ " + ancho + "x" + alto + ": navegación " + JSON.stringify({
          vista: m.vista, activas: m.activas, secciones: m.secciones }));
      }
      if (m.fueraTotal) {
        todoBien = false;
        motivos.push(vista + " @ " + ancho + "x" + alto + ": " + m.fueraTotal +
          " controles fuera del viewport " + JSON.stringify(m.fuera.slice(0, 4)));
      }
    }
    await evaluar(`
      const boton = document.querySelector('.pestana-vista[data-vista="vista"]');
      if (boton) boton.click();
      return true;
    `);
    const captura = await capturar("vistas-" + ancho + "x" + alto + ".png");
    medidas.push({ tamano: ancho + "x" + alto, captura, vista: "vista" });
  }
  await exec("Emulation.clearDeviceMetricsOverride");
  await exec("Emulation.setTouchEmulationEnabled", { enabled: false });
  const capturas = medidas.filter((m) => m.captura).map((m) => m.captura);
  const resumen = medidas.filter((m) => m.vistaPedida).map((m) => ({
    tamano: m.tamano, vista: m.vistaPedida, ancho: m.innerWidth, scrollWidth: m.scrollWidth,
    alto: m.innerHeight, scrollHeight: m.scrollHeight, fuera: m.fueraTotal,
  }));
  return resultado("vistas", todoBien, todoBien
    ? "las cinco vistas caben en 360x640 y 390x844 y conservan #vistas > .vista"
    : motivos.slice(0, 8).join("; "), { vistas: resumen, capturas });
}

// El `<details>` de apps nace plegado también en escritorio (index.html:1157), así que medir la
// vista `apps` sin abrirlo deja sin ejercitar `flex: 0 0 240px` (style.css:495-496). Aquí se abre
// de verdad y se espera el evento `toggle`, que es el que sincroniza `apps-abiertas` (main.js:56-60).
// El canvas del emulador no debe moverse ni un píxel al desplegar el panel: es la causa que el
// comentario de style.css:491-494 prohíbe y lo que este caso falsifica.
async function casoApps() {
  await exec("Emulation.setDeviceMetricsOverride", {
    width: 1280, height: 800, deviceScaleFactor: 1, mobile: false,
  });
  await exec("Emulation.setTouchEmulationEnabled", { enabled: false });
  await marcarYRecargar();
  if (!(await paginaLista())) {
    return resultado("apps", false, "la página no cargó a 1280x800");
  }
  // `#lado-apps` vive dentro de la vista Pantalla (index.html:1157), no dentro de la vista
  // Aplicaciones: hay que entrar en `vista` para que el `<details>` tenga caja y medirlo abierto.
  await evaluar(`
    const boton = document.querySelector('.pestana-vista[data-vista="vista"]');
    if (boton) boton.click();
    return document.body.dataset.vista;
  `);
  await esperar(150);
  const medida = () => evaluar(`
    const panel = document.getElementById("lado-apps");
    const resumen = panel.querySelector("summary");
    const r = panel.getBoundingClientRect();
    const canvases = {};
    for (const id of ["vista-previa", "vista-layout-canvas", "previa-lateral-canvas"]) {
      const c = document.getElementById(id);
      const q = c ? c.getBoundingClientRect() : null;
      canvases[id] = q ? { x: q.x, y: q.y, ancho: q.width, alto: q.height } : null;
    }
    return {
      abierto: panel.open, clase: document.documentElement.classList.contains("apps-abiertas"),
      anchoPanel: r.width, visible: getComputedStyle(panel).display !== "none",
      resumen: { scrollWidth: resumen.scrollWidth, clientWidth: resumen.clientWidth },
      vista: document.body.dataset.vista, canvases,
      desborde: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  `);
  const cerrada = await medida();
  const apertura = await evaluar(`
    const panel = document.getElementById("lado-apps");
    await new Promise((ok) => {
      panel.addEventListener("toggle", ok, { once: true });
      panel.open = true;
    });
    await new Promise((ok) => requestAnimationFrame(() => ok()));
    return panel.open;
  `);
  await esperar(120);
  const abierta = await medida();
  const captura = await capturar("apps-1280x800.png");
  const cierre = await evaluar(`
    const panel = document.getElementById("lado-apps");
    await new Promise((ok) => {
      panel.addEventListener("toggle", ok, { once: true });
      panel.open = false;
    });
    await new Promise((ok) => requestAnimationFrame(() => ok()));
    return panel.open;
  `);
  await esperar(120);
  const vuelta = await medida();
  const motivos = [];
  if (!apertura || !abierta.abierto || !abierta.visible) {
    motivos.push("el panel no se abrió de verdad");
  }
  if (Math.abs(abierta.anchoPanel - 240) > 0.5) {
    motivos.push("panel abierto de " + abierta.anchoPanel + " px en vez de 240 px");
  }
  if (abierta.resumen.scrollWidth > abierta.resumen.clientWidth) {
    motivos.push("el sumario desborda: " + JSON.stringify(abierta.resumen));
  }
  if (!abierta.clase || cerrada.clase || vuelta.clase) {
    motivos.push("apps-abiertas mal sincronizado: " + JSON.stringify({
      cerrada: cerrada.clase, abierta: abierta.clase, vuelta: vuelta.clase }));
  }
  if (abierta.vista !== "vista" || abierta.desborde !== 0) {
    motivos.push("vista o desborde: " + JSON.stringify({ vista: abierta.vista,
      desborde: abierta.desborde }));
  }
  for (const id of Object.keys(cerrada.canvases)) {
    const antes = JSON.stringify(cerrada.canvases[id]);
    if (antes !== JSON.stringify(abierta.canvases[id]) || antes !== JSON.stringify(vuelta.canvases[id])) {
      motivos.push("el canvas " + id + " se movió al abrir: " + antes + " -> " +
        JSON.stringify(abierta.canvases[id]) + " -> " + JSON.stringify(vuelta.canvases[id]));
    }
  }
  if (cierre) motivos.push("el panel no se cerró al pedirlo");
  const correcto = motivos.length === 0;
  return resultado("apps", correcto, correcto
    ? "el panel abierto mide 240 px, el sumario cabe y los tres canvas quedan en el mismo sitio"
    : motivos.slice(0, 6).join("; "),
  { cerrada, abierta, vuelta, captura });
}

const ejecutadas = [];
for (const nombre of CASOS_A_CORRER) {
  try {
    const fn = {
      texto: casoTexto, seleccion: casoSeleccion, ocultos: casoOcultos,
      superficies: casoSuperficies, vistas: casoVistas, apps: casoApps, ultima: casoUltima,
    }[nombre];
    ejecutadas.push(await fn());
  } catch (error) {
    ejecutadas.push(resultado(nombre, false, "error de la sonda: " + String(error && error.message || error)));
  }
}

const origenLimpio = detectorOrigen.informar();
console.log("[sonda] " + ejecutadas.filter((r) => r.pasa).length + "/" + ejecutadas.length +
  " casos en PASS; capturas en " + CACHE);
process.exitCode = ejecutadas.every((r) => r.pasa) && origenLimpio ? 0 : 1;
// Sin cerrar el WebSocket y el servidor, node se queda vivo con el debugger abierto aunque ya
// haya impreso el veredicto: el Done parecía colgado cuando el caso había terminado.
cerrar();
if (typeof servidor.closeAllConnections === "function") servidor.closeAllConnections();
servidor.close();
apagar();
// El debugger y el hijo de chromium pueden conservar referencias incluso tras cerrar; terminar
// aquí evita que el Done parezca colgado cuando el veredicto ya está impreso. El callback se
// ejecuta cuando stdout ha volcado, así que no se pierde ninguna línea.
process.stdout.write("", () => process.exit(process.exitCode || 0));
