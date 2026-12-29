// Prueba una carpeta de GitHub Pages en un origen fresco, sin cabeceras COOP/COEP del host.
// Uso: APKC_PAGES_SITE=/ruta/sitio APKC_COMPOSE_REPRO_APK=/ruta/compose.apk node studio/prueba-pages-subruta.mjs
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { buildProject } from "./app.js";

const site = process.env.APKC_PAGES_SITE || "";
const composeApk = process.env.APKC_COMPOSE_REPRO_APK || "";
const chromeBin = process.env.CHROME_BIN || "chromium";
const base = "/apkc-web/";
if (!site || !fs.existsSync(path.join(site, "index.html"))) throw Error("APKC_PAGES_SITE debe apuntar al paquete estático");
if (!composeApk || !fs.existsSync(composeApk)) throw Error("APKC_COMPOSE_REPRO_APK debe apuntar a la fixture first-party");
const composeBytes = fs.readFileSync(composeApk);
const composeHash = createHash("sha256").update(composeBytes).digest("hex");
if (composeBytes.length !== 11140981 || composeHash !== "bb31c50b762aea3587a719abfd6aed28f4a7cb86951ce20712e04d9e51a00bb2") {
  throw Error(`fixture Compose distinta: ${composeBytes.length} bytes, sha256=${composeHash}`);
}

async function puertoLibre() {
  const s = net.createServer();
  await new Promise((ok, fail) => s.once("error", fail).listen(0, "127.0.0.1", ok));
  const { port } = s.address();
  await new Promise((ok) => s.close(ok));
  return port;
}
const port = await puertoLibre();
const cdp = await puertoLibre();
const temporal = fs.mkdtempSync(path.join(os.tmpdir(), "apkc-pages-subruta-"));
const profile = path.join(temporal, "chromium");
const requestsPath = path.join(temporal, "peticiones.log");
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json",
  ".css": "text/css; charset=utf-8", ".wasm": "application/wasm", ".gz": "application/gzip",
  ".jar": "application/java-archive", ".png": "image/png", ".svg": "image/svg+xml",
};
const serverCode = `
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto";
const site=${JSON.stringify(path.resolve(site))}, fixture=${JSON.stringify(path.resolve(composeApk))};
const base=${JSON.stringify(base)}, log=${JSON.stringify(requestsPath)};
const mime=${JSON.stringify(mime)};
http.createServer((q,r)=>{
  const u=new URL(q.url,"http://127.0.0.1"); fs.appendFileSync(log,u.pathname+"\\n");
  if(u.pathname==="/seed"){r.writeHead(200,{"Content-Type":"text/html; charset=utf-8"}).end("<!doctype html><title>seed</title>");return;}
  if(u.pathname===base+"compose-repro-ejemplo"){
    const b=fs.readFileSync(fixture),h=crypto.createHash("sha256").update(b).digest("hex");
    if(b.length!==11140981||h!=="bb31c50b762aea3587a719abfd6aed28f4a7cb86951ce20712e04d9e51a00bb2"){r.writeHead(409).end("fixture mismatch");return;}
    r.writeHead(200,{"Content-Type":"application/vnd.android.package-archive"}).end(b);return;
  }
  if(!u.pathname.startsWith(base)){r.writeHead(404).end("no root route");return;}
  let rel; try{rel=decodeURIComponent(u.pathname.slice(base.length));}catch{r.writeHead(400).end();return;}
  if(!rel)rel="index.html"; let f=path.resolve(site,rel);
  if(f!==site&&!f.startsWith(site+path.sep)){r.writeHead(403).end();return;}
  try{if(fs.statSync(f).isDirectory())f=path.join(f,"index.html");}catch{}
  fs.readFile(f,(e,b)=>{if(e){r.writeHead(404).end("not found");return;}
    r.writeHead(200,{"Content-Type":mime[path.extname(f)]||"application/octet-stream","Cache-Control":"no-cache"});
    if(q.method==="HEAD")r.end();else r.end(b);
  });
}).listen(${port},"127.0.0.1");`;
const server = spawn(process.execPath, ["--input-type=module", "-e", serverCode], { stdio: "ignore" });
const chrome = spawn(chromeBin, ["--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu",
  "--disable-dev-shm-usage", "--remote-allow-origins=*", "--no-first-run", "--disable-extensions",
  "--disable-sync", "--window-size=1440,900", "--user-data-dir=" + profile,
  "--remote-debugging-port=" + cdp, `http://127.0.0.1:${port}/seed`], { stdio: "ignore" });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let ws;
try {
  let target;
  for (let i = 0; i < 100; i++) {
    try {
      const tabs = await (await fetch(`http://127.0.0.1:${cdp}/json/list`)).json();
      target = tabs.find((tab) => tab.type === "page" && tab.url.endsWith("/seed"));
      if (target) break;
    } catch { /* Chromium todavía arranca */ }
    await wait(200);
  }
  if (!target) throw Error("no arrancó el target de Chromium");
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  let seq = 0;
  const pendientes = new Map();
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pendientes.has(msg.id)) { pendientes.get(msg.id)(msg); pendientes.delete(msg.id); }
  });
  const cdpCall = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pendientes.set(id, (msg) => msg.error ? reject(Error(msg.error.message)) : resolve(msg));
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluar = async (expression) => {
    const msg = await cdpCall("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (msg.result.exceptionDetails) throw Error(msg.result.exceptionDetails.exception?.description || msg.result.exceptionDetails.text);
    return msg.result.result.value;
  };
  await cdpCall("Page.enable"); await cdpCall("Runtime.enable");
  await evaluar(`(async()=>{const c=await caches.open("unrelated-site-cache");await c.put("/unrelated-keep",new Response("keep-me"));return true})()`);
  await cdpCall("Page.navigate", { url: `http://127.0.0.1:${port}${base}` });
  let listo;
  for (let i = 0; i < 240; i++) {
    try {
      listo = await evaluar(`({url:location.href,app:typeof compilarDebug==="function"&&typeof hospedador==="object",coi:crossOriginIsolated,controlado:!!navigator.serviceWorker?.controller})`);
      if (listo.app && listo.coi && listo.controlado) break;
    } catch { /* la navegación y la recarga de aislamiento están en curso */ }
    await wait(250);
  }
  if (!listo?.app || !listo.coi || !listo.controlado) throw Error("la app no quedó aislada/controlada en su subruta: " + JSON.stringify(listo));
  const manifest = await evaluar(`fetch(new URL("manifest.webmanifest",location.href)).then(r=>r.json())`);
  if (manifest.scope !== "./" || manifest.start_url !== "./") throw Error("PWA manifest fuera de subruta: " + JSON.stringify(manifest));
  const proyecto = buildProject({ name: "APKC Pages", package: "com.example.pages", minsdk: "21", targetsdk: "34",
    hello: "Hola Pages", template: "hola", button: false, kotlin: false, libs: false, native: false, assets: false, device: false });
  const archivos = JSON.stringify(Object.entries(proyecto.files));
  const compilacion = await evaluar(`(async()=>{
    await hospedador.limpiar("/proyecto"); for(const [p,s] of ${archivos}) await hospedador.escribir(p,new TextEncoder().encode(s));
    await hospedador.cwd("/proyecto"); const b=await compilarDebug(); const jar=await hospedador.leer(RUTA_JAR);
    const v=await correr(["verify","build/app.apk"]); const sha=async x=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",x)),b=>b.toString(16).padStart(2,"0")).join("");
    return {code:b.codigo,verify:v.codigo,jarBytes:jar.bytes.length,jarHash:await sha(jar.bytes),jarUrl:JAR_SDK.url,buildLog:String(b.consola||"").slice(-700)};
  })()`);
  if (compilacion.code !== 0 || compilacion.verify !== 0 || compilacion.jarBytes !== 3201318 ||
      compilacion.jarHash !== "747c4824e9205e64347ba7fc137e7c9b9661adc220ec03b008eb802af85d4674" ||
      !compilacion.jarUrl.startsWith(base)) throw Error("falló compilación/stub: " + JSON.stringify(compilacion));
  const caches = await evaluar(`(async()=>{const keys=await caches.keys(),f=await(await caches.open("unrelated-site-cache")).match("/unrelated-keep");return {foreignCache:keys.includes("unrelated-site-cache"),foreignValue:f?await f.text():null,scope:(await navigator.serviceWorker.ready).scope}})()`);
  if (!caches.foreignCache || caches.foreignValue !== "keep-me" || caches.scope !== `http://127.0.0.1:${port}${base}`) {
    throw Error("service worker alteró la caché/scope ajeno: " + JSON.stringify(caches));
  }
  await cdpCall("Page.navigate", { url: `http://127.0.0.1:${port}${base}` });
  let recargada;
  for (let i = 0; i < 120; i++) {
    try { recargada = await evaluar(`({app:typeof compilarDebug==="function",coi:crossOriginIsolated,controlado:!!navigator.serviceWorker.controller})`);
      if (recargada.app && recargada.coi && recargada.controlado) break; } catch { /* recargando */ }
    await wait(250);
  }
  const persistencia = await evaluar(`(async()=>{await hospedador.cwd("/proyecto");const v=await correr(["verify","build/app.apk"]);const f=await(await caches.open("unrelated-site-cache")).match("/unrelated-keep");return {verify:v.codigo,foreign:f?await f.text():null}})()`);
  if (!recargada?.app || !recargada.coi || !recargada.controlado || persistencia.verify !== 0 || persistencia.foreign !== "keep-me") {
    throw Error("no sobrevivieron recarga/OPFS/caché: " + JSON.stringify({ recargada, persistencia }));
  }
  const compose = await evaluar(`(async()=>{
    const b=await(await fetch(new URL("compose-repro-ejemplo",location.href))).arrayBuffer();
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),x=>x.toString(16).padStart(2,"0")).join("");
    const opened=await PREVIA_PANEL.abrirApkSoltada(new File([b],"compose.apk",{type:"application/vnd.android.package-archive"}));
    PREVIA_PANEL.aplicarVisible(true,false); PREVIA_PANEL.aplicarModo("render",false); PREVIA_PANEL.repintar();
    const frame=()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)));
    const texts=()=>{const a=[],s=[PREVIA_PANEL.modeloCrudo()?.raiz].filter(Boolean);while(s.length){const n=s.pop();if(n.texto)a.push(String(n.texto));if(n.textoDinamico)a.push(String(n.textoDinamico));if(n.hijos)s.push(...n.hijos)}return a};
    const snap=async id=>{if(id)await PREVIA_PANEL.pulsar(id);await frame();const c=document.getElementById("previa-lateral-canvas"),d=c.getContext("2d").getImageData(0,0,c.width,c.height).data;let ink=0;for(let i=0;i<d.length;i+=4)if(d[i+3]&&!(d[i]===0&&d[i+1]===0&&d[i+2]===0))ink++;return {text:texts(),session:PREVIA_PANEL.estado().sesion,ink}};
    await frame();return {hash,bytes:b.byteLength,valid:opened?.valida,initial:await snap(),inc:await snap("0xfd000001"),detail:await snap("0xfd000002"),back:await snap("0xfd000001")};
  })()`);
  if (compose.hash !== composeHash || compose.valid !== true || !compose.initial.text.includes("Pulsos: 0") ||
      !compose.inc.text.includes("Pulsos: 1") || !compose.detail.text.includes("Detalle 7") ||
      !compose.back.text.includes("Pulsos: 1") || compose.initial.session !== compose.back.session || compose.initial.ink === 0) {
    throw Error("Compose Back no coincide: " + JSON.stringify(compose));
  }
  const invalida = await evaluar(`(async()=>{const b=new Uint8Array(await(await fetch(new URL("compose-repro-ejemplo",location.href))).arrayBuffer());b[b.length-10]^=1;await hospedador.escribir("/proyecto/build/apkc-pages-bad.apk",b);await hospedador.cwd("/proyecto");const v=await correr(["verify","build/apkc-pages-bad.apk"]);return {code:v.codigo,text:String(v.consola||"").slice(-250)}})()`);
  if (invalida.code === 0) throw Error("verify aceptó el APK alterado");
  const requests = fs.readFileSync(requestsPath, "utf8").trim().split("\n").filter(Boolean);
  const outside = requests.filter((url) => url !== "/seed" && url !== "/favicon.ico" && !url.startsWith(base));
  if (outside.length) throw Error("peticiones fuera de /apkc-web/: " + JSON.stringify(outside.slice(0, 20)));
  console.log(JSON.stringify({ listo, manifest, compilacion, caches, recargada, persistencia, compose, invalida,
    peticiones: requests.length, fueraDeSubruta: outside }, null, 2));
} finally {
  try { ws?.close(); } catch { /* ya cerrado */ }
  chrome.kill("SIGKILL"); server.kill("SIGKILL");
  fs.rmSync(temporal, { recursive: true, force: true });
}
