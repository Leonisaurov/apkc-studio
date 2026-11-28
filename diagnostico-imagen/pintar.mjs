// Pinta los modelos medidos con el pintor REAL servido en 8791 (/vista-previa.js) y compara
// «Emulador» (píxeles en línea del JSON de apkc preview) con «Vista previa» (ImageBitmap
// decodificado por el navegador desde los bytes del OPFS, como hace previa-panel.cargarImagenes).
// Guarda las capturas en disco y cuenta las peticiones fuera del origen.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BASE = path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web", "imagen-diag");
const CAPTURAS = path.join(BASE, "capturas");
fs.mkdirSync(CAPTURAS, { recursive: true });
const ORIGEN = "http://127.0.0.1:8791";
const PERFIL = path.join(BASE, "perfil-pintor-" + process.pid);
fs.rmSync(PERFIL, { recursive: true, force: true, maxRetries: 10 });
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const LIBS = path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web-gate-final", "shimlib");
const entorno = { ...process.env, LD_LIBRARY_PATH: LIBS
  ? (process.env.LD_LIBRARY_PATH ? process.env.LD_LIBRARY_PATH + ":" : "") + LIBS : "" };
const navegador = spawn("/usr/bin/chromium", [
  "--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu",
  "--disable-dev-shm-usage", "--remote-allow-origins=*", "--no-first-run",
  "--disable-extensions", "--disable-sync", "--window-size=900,760",
  "--user-data-dir=" + PERFIL, "--remote-debugging-port=0", ORIGEN + "/index.html",
], { stdio: ["ignore", "pipe", "pipe"], env: entorno });
let err = "";
navegador.stderr.on("data", (d) => { err += d.toString(); });
function apagar() {
  try { navegador.kill("SIGKILL"); } catch (e) {}
  try { fs.rmSync(PERFIL, { recursive: true, force: true, maxRetries: 5 }); } catch (e) {}
}
process.on("exit", apagar);
const puerto = () => { try { return Number(fs.readFileSync(path.join(PERFIL, "DevToolsActivePort"), "utf8").split("\n")[0]); } catch (e) { return 0; } };
let objetivo;
for (let i = 0; i < 80; i++) {
  if (navegador.exitCode !== null) throw new Error("chromium cerró: " + err.slice(0, 500));
  const p = puerto();
  if (p) { try {
    const lista = await (await fetch("http://127.0.0.1:" + p + "/json/list")).json();
    objetivo = lista.find((t) => t.type === "page" && t.url.startsWith(ORIGEN));
    if (objetivo) break;
  } catch (e) {} }
  await esperar(250);
}
if (!objetivo) throw new Error("sin objetivo CDP");
const ws = new WebSocket(objetivo.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("websocket")); });
let id = 0;
const pend = new Map();
const fueraDeOrigen = [];
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  if (m.method === "Network.requestWillBeSent") {
    const u = m.params && m.params.request && m.params.request.url || "";
    if (!u.startsWith(ORIGEN + "/") && !u.startsWith("data:") && !u.startsWith("blob:")) fueraDeOrigen.push(u);
  }
});
const cmd = (method, params = {}) => new Promise((res) => {
  const n = ++id; pend.set(n, res);
  ws.send(JSON.stringify({ id: n, method, params }));
});
const evaluar = async (cuerpo) => {
  const r = await cmd("Runtime.evaluate", { expression: "(async () => {" + cuerpo + "})()",
    awaitPromise: true, returnByValue: true });
  if (r.result && r.result.exceptionDetails) throw new Error((r.result.exceptionDetails.text || "excepción") + " " + (r.result.exceptionDetails.exception?.description || ""));
  return r.result && r.result.result && r.result.result.value;
};
await cmd("Page.enable"); await cmd("Network.enable"); await cmd("Runtime.enable");
for (let i = 0; i < 120; i++) {
  try { if (await evaluar(`return document.readyState === "complete" && location.origin === ${JSON.stringify(ORIGEN)};`)) break; } catch (e) {}
  await esperar(150);
}

// Mide dentro del rect del ImageView: cuántos colores distintos hay y la desviación de luminancia.
// Una foto real da muchos colores; un rect sin imagen da el fondo plano del tema.
async function pintar(modelo, bytesJpg, modo, nombre) {
  const datos = { modelo, bytes: bytesJpg, modo };
  const medido = await evaluar(`
    const vp = await import("/vista-previa.js");
    const datos = ${JSON.stringify(datos)};
    const modelo = structuredClone(datos.modelo);
    if (datos.modo === "vista-previa") {
      const bytes = new Uint8Array(datos.bytes);
      const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
      const asignar = (n) => {
        if (!n || typeof n !== "object") return;
        if (n.id === "id/foto") n.imagen = bitmap;
        for (const h of (n.hijos || [])) asignar(h);
      };
      asignar(modelo.raiz);
    }
    document.body.innerHTML = "";
    document.body.style.cssText = "margin:0;background:#fff";
    const lienzo = document.createElement("canvas");
    lienzo.id = "lienzo";
    lienzo.style.cssText = "display:block;width:360px;height:640px;background:#fff";
    document.body.appendChild(lienzo);
    const pintado = vp.pintarModelo(lienzo, modelo, { ancho: 360, alto: 640 });
    const rect = vp.rectsEscalados(modelo, 360, 640).find((r) => r.id === "id/foto");
    if (!rect) return { error: "sin rect" };
    const ctx = lienzo.getContext("2d");
    const d = ctx.getImageData(Math.round(rect.x), Math.round(rect.y),
      Math.round(rect.ancho), Math.round(rect.alto)).data;
    const colores = new Set();
    let suma = 0, suma2 = 0, n = 0, transparentes = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i+1], b = d[i+2], a = d[i+3];
      if (a < 250) transparentes++;
      colores.add(((r>>3)<<10) | ((g>>3)<<5) | (b>>3));
      const l = 0.299*r + 0.587*g + 0.114*b;
      suma += l; suma2 += l*l; n++;
    }
    const media = suma / n;
    return { rect: { x: rect.x, y: rect.y, ancho: rect.ancho, alto: rect.alto },
      colores: colores.size, desviacion: Math.sqrt(suma2/n - media*media),
      media: Math.round(media), transparentes, pintado: !!pintado,
      lienzo: { ancho: lienzo.width, alto: lienzo.height } };
  `);
  const captura = path.join(CAPTURAS, nombre + ".png");
  const shot = await cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  if (shot.result && shot.result.data) fs.writeFileSync(captura, Buffer.from(shot.result.data, "base64"));
  return { medido, captura };
}

const casos = ["jpg-real", "png-real", "png-alpha", "webp-real", "sin-recompilar"];
const jpg = Array.from(fs.readFileSync(path.join(BASE, "foto-real.jpg")));
for (const caso of casos) {
  const modelo = JSON.parse(fs.readFileSync(path.join(BASE, "modelo-" + caso + ".json"), "utf8"));
  const emulador = await pintar(modelo, [], "emulador", caso + "-emulador");
  const vista = await pintar(modelo, jpg, "vista-previa", caso + "-vista-previa");
  console.log(caso.padEnd(15) +
    " emulador(colores=" + emulador.medido.colores + " desv=" + Math.round(emulador.medido.desviacion) +
    " media=" + emulador.medido.media + ")" +
    "  vista-previa(colores=" + vista.medido.colores + " desv=" + Math.round(vista.medido.desviacion) +
    " media=" + vista.medido.media + ")" +
    "  capturas=" + path.basename(emulador.captura) + "," + path.basename(vista.captura));
}
console.log("[origen] " + (fueraDeOrigen.length === 0 ? "PASS — 0 peticiones fuera del origen"
  : "FAIL — " + JSON.stringify(fueraDeOrigen.slice(0, 5))));
try { ws.close(); } catch (e) {}
process.exit(fueraDeOrigen.length === 0 ? 0 : 1);
