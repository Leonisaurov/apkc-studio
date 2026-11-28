// Arnés propio: pinta el JSON de `apkc preview` con el pintor REAL servido en 8791.
// No escribe en el repo, no corre gates y solo mide pixeles del canvas y peticiones de red.
// Uso: node pintar-modelo.js
//
// Reproducción completa (todo el artefacto vive en ~/.cache/apkc-web/widgets-fieles/):
//   apkc build --linker go --compiler go --android-jar $ANDROID_JAR \
//     --sdk-version 34 --codename 14 --keystore ~/.android/debug.keystore   (dentro de fixture/)
//   apkc preview build/app.apk > modelo.json
//   droidloomctl start
//   adb -s <serial> shell cmd virtualdevice create-device widgets-fieles-28
//   adb -s <serial> shell cmd virtualdevice create-display 1
//   adb -s <serial> shell dumpsys SurfaceFlinger --display-id
//   adb -s <serial> install -r fixture/build/app.apk
//   adb -s <serial> shell am force-stop com.apkc.widgets
//   adb -s <serial> shell am start --display 2 -n com.apkc.widgets/.MainActivity
//   adb -s <serial> exec-out screencap -p -d <id-de-64-bits> > cell-widgets.png
//   node pintar-modelo.js     (pinta con el servidor ya vivo en 127.0.0.1:8791)
//   adb -s <serial> shell cmd virtualdevice close-device 1 ; droidloomctl stop
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const CACHE = "/home/leonisauro/.cache/apkc-web/widgets-fieles";
const MODELO = JSON.parse(fs.readFileSync(path.join(CACHE, "modelo.json"), "utf8"));
const ORIGEN = "http://127.0.0.1:8791";
const URL_PAGINA = ORIGEN + "/";
const CHROME = "/usr/bin/chromium";
const SHIMLIB = "/home/leonisauro/.cache/apkc-web-gate-final/shimlib";
const PERFIL = path.join(CACHE, "perfil-pintor");
fs.rmSync(PERFIL, { recursive: true, force: true, maxRetries: 5 });
let salidaNavegador = "";
const navegador = spawn(CHROME, [
  "--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu",
  "--disable-dev-shm-usage", "--remote-allow-origins=*", "--no-first-run",
  "--disable-extensions", "--disable-sync", "--window-size=1000,900",
  "--user-data-dir=" + PERFIL, "--remote-debugging-port=0", "--noerrdialogs",
  "--ozone-platform=headless", "--ozone-override-screen-size=800,600",
  "--use-angle=swiftshader-webgl", URL_PAGINA,
], { env: { ...process.env,
  LD_LIBRARY_PATH: (process.env.LD_LIBRARY_PATH ? process.env.LD_LIBRARY_PATH + ":" : "") + SHIMLIB } });
navegador.stderr.on("data", (d) => { salidaNavegador += String(d); });
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const apagar = () => { try { navegador.kill("SIGTERM"); } catch (e) { /* ya murió */ } };
process.on("exit", apagar);

function puertoDevtools() {
  try {
    const n = Number(fs.readFileSync(path.join(PERFIL, "DevToolsActivePort"), "utf8").split("\n")[0].trim());
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch (e) { return null; }
}
async function objetivo() {
  for (let i = 0; i < 80; i++) {
    if (navegador.exitCode !== null) throw new Error("chromium cerró: " + salidaNavegador.slice(0, 600));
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
  throw new Error("sin debugger: " + salidaNavegador.slice(0, 600));
}
const pagina = await objetivo();
const conexion = new WebSocket(pagina.webSocketDebuggerUrl);
await new Promise((res, rej) => { conexion.onopen = res; conexion.onerror = () => rej(new Error("CDP falló")); });
let correlativo = 0;
const pendientes = new Map();
const peticiones = [];
conexion.addEventListener("message", (evento) => {
  const m = JSON.parse(evento.data);
  if (m.id && pendientes.has(m.id)) { pendientes.get(m.id)(m); pendientes.delete(m.id); }
  if (m.method === "Network.requestWillBeSent") {
    peticiones.push({ url: m.params.request.url, tipo: m.params.type || "" });
  }
});
const exec = (method, params) => new Promise((res) => {
  const id = ++correlativo;
  pendientes.set(id, res);
  conexion.send(JSON.stringify({ id, method, params: params || {} }));
});
const evaluar = async (cuerpo) => {
  const r = await exec("Runtime.evaluate", {
    expression: "(async () => {" + cuerpo + "})()", awaitPromise: true, returnByValue: true,
  });
  if (r.result && r.result.exceptionDetails) {
    throw new Error(String((r.result.exceptionDetails.exception || {}).description || "excepción").slice(0, 600));
  }
  return r.result.result.value;
};
await exec("Page.enable");
await exec("Network.enable");
await exec("Runtime.enable");
for (let i = 0; i < 80; i++) {
  const listo = await evaluar(`return document.readyState === "complete" && location.origin === ${JSON.stringify(ORIGEN)};`);
  if (listo) break;
  await esperar(100);
}

const medidas = await evaluar(`
  const vp = await import("/vista-previa.js");
  const modelo = ${JSON.stringify(MODELO)};
  const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  function clon(n) { return JSON.parse(JSON.stringify(n)); }
  function sinMarcas(n) {
    if (Array.isArray(n)) { n.forEach(sinMarcas); return n; }
    if (n && typeof n === "object") {
      if (/^Switch/.test(String(n.tipo || ""))) delete n.marcado;
      for (const valor of Object.values(n)) {
        if (valor && typeof valor === "object") sinMarcas(valor);
      }
    }
    return n;
  }
  function lienzo(modelo, id) {
    let c = document.getElementById(id);
    if (!c) { c = document.createElement("canvas"); c.id = id; document.body.appendChild(c); }
    c.style.setProperty("position", "fixed", "important");
    c.style.setProperty("left", "8px", "important");
    c.style.setProperty("top", "8px", "important");
    c.style.setProperty("z-index", "2147483647", "important");
    c.style.width = "360px"; c.style.height = "640px";
    vp.pintarModelo(c, modelo, { ancho: 360, alto: 640 });
    return c;
  }
  const completo = lienzo(modelo, "lienzo-widgets-completo");
  const sinMarca = lienzo(sinMarcas(clon(modelo)), "lienzo-widgets-sin-marca");
  const ctx = completo.getContext("2d");
  const ctx2 = sinMarca.getContext("2d");
  const pix = (x, y) => { const d = ctx.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data; return [d[0], d[1], d[2], d[3]]; };
  const barrido = (cx, cy, ancho, alto) => {
    const columnas = [];
    for (let x = Math.max(0, Math.floor(cx)); x < Math.ceil(cx + ancho); x++) {
      let cuenta = 0, minY = null, maxY = null;
      for (let y = Math.max(0, Math.floor(cy)); y < Math.ceil(cy + alto); y++) {
        const d = ctx2.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data;
        if (d[0] < 140 && d[1] < 140 && d[2] < 140 && d[3] > 0) {
          cuenta++; if (minY === null) minY = y; maxY = y;
        }
      }
      if (cuenta) columnas.push({ x, cuenta, minY, maxY });
    }
    return columnas;
  };
  const rects = vp.rectsEscalados(modelo, 360, 640);
  const objetivo = ["id/sw_corta", "id/sw_larga", "id/cb_corta", "id/cb_larga", "id/rb_corta", "id/rb_larga", "id/tg_corta", "id/tg_larga"];
  const porId = {};
  for (const id of objetivo) {
    const r = rects.find((q) => q.id === id);
    if (!r) { porId[id] = { error: "sin rect" }; continue; }
    const columnas = barrido(r.x, r.y, r.ancho, r.alto);
    // La marca se aísla restando el render sin el campo marcado de los switches.
    const c1 = ctx.getImageData(Math.round(r.x * dpr), Math.round(r.y * dpr), Math.round(r.ancho * dpr), Math.round(r.alto * dpr)).data;
    const c2 = ctx2.getImageData(Math.round(r.x * dpr), Math.round(r.y * dpr), Math.round(r.ancho * dpr), Math.round(r.alto * dpr)).data;
    let marcaMinX = null, marcaMaxX = null, marcaMinY = null, marcaMaxY = null, pixelesMarca = 0;
    const filas = Math.round(r.alto * dpr), cols = Math.round(r.ancho * dpr);
    for (let py = 0; py < filas; py++) for (let px = 0; px < cols; px++) {
      const k = (py * cols + px) * 4;
      const dif = Math.abs(c1[k] - c2[k]) + Math.abs(c1[k + 1] - c2[k + 1]) + Math.abs(c1[k + 2] - c2[k + 2]);
      if (dif > 30) {
        pixelesMarca++;
        const x = r.x + px / dpr, y = r.y + py / dpr;
        if (marcaMinX === null || x < marcaMinX) marcaMinX = x;
        if (marcaMaxX === null || x > marcaMaxX) marcaMaxX = x;
        if (marcaMinY === null || y < marcaMinY) marcaMinY = y;
        if (marcaMaxY === null || y > marcaMaxY) marcaMaxY = y;
      }
    }
    porId[id] = {
      rect: { x: r.x, y: r.y, ancho: r.ancho, alto: r.alto },
      tinta: { columnas: columnas.length, minX: columnas.length ? columnas[0].x : null,
        maxX: columnas.length ? columnas[columnas.length - 1].x : null,
        minY: columnas.length ? Math.min(...columnas.map((c) => c.minY)) : null,
        maxY: columnas.length ? Math.max(...columnas.map((c) => c.maxY)) : null },
      marca: { pixeles: pixelesMarca, minX: marcaMinX, maxX: marcaMaxX, minY: marcaMinY, maxY: marcaMaxY },
      fondo: pix(r.x + 1, r.y + 1),
    };
  }
  let diferenciaTotal = 0;
  const todo1 = ctx.getImageData(0, 0, completo.width, completo.height).data;
  const todo2 = ctx2.getImageData(0, 0, sinMarca.width, sinMarca.height).data;
  for (let k = 0; k < todo1.length; k += 4) {
    if (Math.abs(todo1[k] - todo2[k]) + Math.abs(todo1[k + 1] - todo2[k + 1]) + Math.abs(todo1[k + 2] - todo2[k + 2]) > 30) diferenciaTotal++;
  }
  const contarMarcas = (n) => (n && n.marcado === true ? 1 : 0) +
    Object.values(n && typeof n === "object" ? n : {}).reduce((s, v) =>
      s + (v && typeof v === "object" ? contarMarcas(v) : 0), 0);
  sinMarca.style.setProperty("display", "none", "important");
  const muestra = (x, y) => ({ x, y, completo: Array.from(pix(x, y)),
    sin: Array.from((() => { const d = ctx2.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data; return d; })()) });
  return { porId, muestras: [muestra(30, 130), muestra(45, 130), muestra(340, 160), muestra(20, 130)], depuracion: { diferenciaTotal, marcasOriginal: contarMarcas(modelo),
    marcasClon: contarMarcas(sinMarcas(modelo)) }, datos: completo.dataset.nodos || "", dpr,
    lienzo: { ancho: completo.width, alto: completo.height },
    resumen: null };
`);

fs.writeFileSync(path.join(CACHE, "medidas-pintor.json"), JSON.stringify({
  medidas, peticiones,
  fueraDeOrigen: peticiones.filter((p) => !p.url.startsWith(ORIGEN) && !p.url.startsWith("data:")),
}, null, 2));
const captura = await exec("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
fs.writeFileSync(path.join(CACHE, "pintor-widgets.png"), Buffer.from(captura.result.data, "base64"));
console.log("pintor: " + path.join(CACHE, "pintor-widgets.png"));
console.log("medidas: " + path.join(CACHE, "medidas-pintor.json"));
console.log("peticiones fuera de origen: " + peticiones.filter((p) => !p.url.startsWith(ORIGEN) && !p.url.startsWith("data:")).length);
console.log(JSON.stringify(medidas.porId, null, 1));
conexion.close();
apagar();
process.exit(0);
