import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const site = process.env.SITIO_DIR;
const fixtureSelf = process.env.APK_FIXTURE_INSTALLED_SELF;
const fixtureTwin = process.env.APK_FIXTURE_DUPLICATE_LABEL;
const chromeBin = process.env.CHROME_BIN || "chromium";
if (!site || !fixtureSelf || !fixtureTwin) throw new Error("SITIO_DIR, APK_FIXTURE_INSTALLED_SELF y APK_FIXTURE_DUPLICATE_LABEL son obligatorios");

const [selfBytes, twinBytes] = await Promise.all([readFile(fixtureSelf), readFile(fixtureTwin)]);
const selfSha = createHash("sha256").update(selfBytes).digest("hex");
const twinSha = createHash("sha256").update(twinBytes).digest("hex");
const work = await mkdtemp(path.join(tmpdir(), "apkc-inventory-lifecycle-"));
const port = 24000 + (process.pid % 15000);
const cdpPort = port + 1;
const origin = `http://127.0.0.1:${port}`;
const profile = path.join(work, "chrome-profile");
const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".gz": "application/gzip", ".wasm": "application/wasm", ".webmanifest": "application/manifest+json" };
const staticServer = `import http from "node:http";import fs from "node:fs";import path from "node:path";const root=process.env.SITIO_DIR;const mime=${JSON.stringify(mime)};http.createServer((q,s)=>{let rel;try{rel=decodeURIComponent(new URL(q.url,"http://localhost").pathname).replace(/^\\/+/,"")||"index.html"}catch{s.writeHead(400);return s.end()}const f=path.resolve(root,rel);if(f!==root&&!f.startsWith(root+path.sep)){s.writeHead(403);return s.end()}fs.readFile(f,(e,b)=>{if(e){s.writeHead(e.code==="ENOENT"?404:500);return s.end()}s.writeHead(200,{"Content-Type":mime[path.extname(f)]||"application/octet-stream"});s.end(b)})}).listen(Number(process.env.LIFECYCLE_PORT),"127.0.0.1")`;
const server = spawn(process.execPath, ["--input-type=module", "-e", staticServer],
  { env: { ...process.env, SITIO_DIR: site, LIFECYCLE_PORT: String(port) }, stdio: "ignore" });
const chrome = spawn(chromeBin, ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
  "--remote-allow-origins=*", "--no-first-run", "--disable-extensions", `--user-data-dir=${profile}`,
  `--remote-debugging-port=${cdpPort}`, `${origin}/index.html`], { stdio: "ignore" });

class Cdp {
  constructor(url) { this.url = url; this.id = 0; this.pending = new Map(); }
  async connect() {
    this.ws = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", ({ data }) => {
      const m = JSON.parse(data);
      if (!m.id || !this.pending.has(m.id)) return;
      const p = this.pending.get(m.id); this.pending.delete(m.id); clearTimeout(p.timer); p.resolve(m);
    });
    return this;
  }
  send(method, params = {}, timeout = 5000) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP ${method} timed out after ${timeout}ms`)); }, timeout);
      this.pending.set(id, { resolve, reject, timer }); this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, timeout = 10000) {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, timeout);
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.text || "browser evaluation failed");
    return r.result?.result?.value;
  }
  close() { try { this.ws.close(); } catch {} }
}

let cdp;
async function pageTarget() {
  for (let i = 0; i < 80; i++) {
    try {
      const rows = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
      const page = rows.find((x) => x.type === "page" && x.url.startsWith(origin));
      if (page) return page;
    } catch {}
    await sleep(100);
  }
  throw new Error("Chromium page target did not appear");
}
async function connectPage() {
  cdp = await new Cdp((await pageTarget()).webSocketDebuggerUrl).connect();
  await cdp.send("Runtime.enable");
  return cdp;
}
async function waitReady(label) {
  let last;
  for (let i = 0; i < 80; i++) {
    try {
      last = await cdp.eval(`(async()=>({app:!!(window.PREVIA_PANEL&&window.hospedador),isolated:crossOriginIsolated,
        controlled:!!navigator.serviceWorker?.controller,registrations:(await navigator.serviceWorker?.getRegistrations?.()||[]).map(r=>r.active?.state)}))()`);
      if (last.app && last.isolated && last.controlled) return last;
    } catch (e) { last = { error: String(e.message || e) }; }
    await sleep(100);
  }
  throw new Error(`${label}: production service worker/isolated origin not ready: ${JSON.stringify(last)}`);
}
const manifest = () => cdp.eval(`(async()=>{const b=await window.hospedador.bytes("/sdk/instaladas/compartido/manifiesto.json");
  return b?JSON.parse(new TextDecoder().decode(b)):null})()`);
const readTexts = () => cdp.eval(`(()=>{const m=window.PREVIA_PANEL.modeloCrudo();const out=[],seen=new Set();
  const walk=n=>{if(!n||seen.has(n))return;seen.add(n);for(const t of [n.texto,n.textoDinamico])if(typeof t==="string"&&t)out.push(t);
  for(const h of n.hijos||[])walk(h)};walk(m?.raiz);for(const c of m?.ejecucion?.capturas||[])if(typeof c.texto==="string")out.push(c.texto);
  return {package:m?.paquete||"",texts:out,status:document.getElementById("vista-previa-estado")?.textContent||""}})()`);
async function waitForCount(n, packageName) {
  let last;
  for (let i = 0; i < 60; i++) {
    last = await readTexts();
    if (last.package === packageName && last.texts.some((x) => x.includes(`COUNT=${n}|`))) return last;
    await sleep(100);
  }
  throw new Error(`expected PackageManager COUNT=${n} for ${packageName}; got ${JSON.stringify(last)}`);
}
async function importApk(bytes, name) {
  return cdp.eval(`(async()=>{const b=new Uint8Array(${JSON.stringify([...bytes])});const r=await window.PREVIA_PANEL.abrirApkSoltada(
    new File([b],${JSON.stringify(name)},{type:"application/vnd.android.package-archive"}));return {ok:!!r,status:document.getElementById("vista-previa-estado")?.textContent||""}})()`, 20000);
}
async function modelPackage(packageName) {
  let last;
  for (let i = 0; i < 60; i++) {
    last = await readTexts(); if (last.package === packageName) return last; await sleep(100);
  }
  throw new Error(`expected preview package ${packageName}; got ${JSON.stringify(last)}`);
}
async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 3000);
    child.once("exit", () => { clearTimeout(timer); resolve(); });
    child.kill("SIGTERM");
  });
}

try {
  await connectPage();
  const sw = await waitReady("initial");
  const before = await manifest();
  if (before && before.apps?.length) throw new Error(`fresh origin was not empty: ${JSON.stringify(before.apps)}`);
  console.log(`PASS fresh profile: installed registry has ${before?.apps?.length || 0} rows; production SW active=${sw.controlled}, isolated=${sw.isolated}`);

  const first = await importApk(selfBytes, "inventory-self.apk");
  const one = await waitForCount(1, "com.ejemplo.notas");
  const oneMeta = await manifest();
  if (!first.ok || oneMeta?.apps?.length !== 1 || oneMeta.apps[0].sha256 !== selfSha ||
      !one.texts.some((x) => x.includes("COUNT=1|com.ejemplo.notas:Notas"))) {
    throw new Error(`first onCreate did not see its verified registration: ${JSON.stringify({ first, one, oneMeta })}`);
  }
  console.log(`PASS first onCreate: COUNT=1 self=${oneMeta.apps[0].paquete} sha256=${oneMeta.apps[0].sha256}`);

  const second = await importApk(twinBytes, "inventory-twin.apk");
  const all = await manifest();
  const firstFicha = all?.apps?.find((x) => x.paquete === "com.ejemplo.notas");
  const secondFicha = all?.apps?.find((x) => x.paquete === "com.hola.apkcstudio");
  if (!second.ok || all?.apps?.length !== 2 || secondFicha?.sha256 !== twinSha || !firstFicha || !secondFicha) {
    throw new Error(`two package records were not persisted: ${JSON.stringify({ second, apps: all?.apps })}`);
  }
  const firstOpen = await cdp.eval(`window.PREVIA_PANEL.abrirFicha(${JSON.stringify(firstFicha)})`, 20000);
  const two = await waitForCount(2, "com.ejemplo.notas");
  const countLine = two.texts.find((x) => x.includes("COUNT=2|")) || "";
  const rows = countLine.split("|").slice(1);
  if (!firstOpen || rows.length !== 2 || !rows.includes("com.ejemplo.notas:Notas") || !rows.includes("com.hola.apkcstudio:Notas")) {
    throw new Error(`duplicate-label rows were collapsed or fabricated: ${JSON.stringify({ firstOpen, rows, two })}`);
  }
  console.log(`PASS PackageManager two-row/duplicate-label case: ${JSON.stringify(rows)}`);

  const stableBefore = await cdp.eval(`(async()=>{const b=await window.hospedador.bytes("/sdk/ultimo.apk");const m=await window.hospedador.bytes("/sdk/ultimo.json");
    const h=b&&await crypto.subtle.digest("SHA-256",b);return {sha:h&&[...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,"0")).join(""),meta:m&&JSON.parse(new TextDecoder().decode(m))}})()`);
  if (stableBefore.sha !== twinSha || stableBefore.meta?.sha256 !== twinSha) throw new Error(`latest APK digest mismatch: ${JSON.stringify(stableBefore)}`);

  const badImport = await importApk(Uint8Array.from([0x50, 0x4b, 0x03, 0x04]), "invalid.apk");
  const afterBad = await manifest();
  if (badImport.ok || afterBad?.apps?.length !== 2 || afterBad.apps.find((x) => x.paquete === "com.hola.apkcstudio")?.sha256 !== twinSha) {
    throw new Error(`invalid import mutated installed inventory: ${JSON.stringify({ badImport, apps: afterBad?.apps })}`);
  }
  console.log("PASS invalid APK import rejected without changing either registered package");

  const storageControls = await cdp.eval(`(async()=>{const ruta=${JSON.stringify(secondFicha.ruta)};
    const raw=await window.hospedador.bytes(ruta);if(!raw)return {present:false};
    const saved=raw instanceof Uint8Array?raw.slice():new Uint8Array(raw).slice();const corrupt=saved.slice();corrupt[0]^=1;
    await window.hospedador.escribir(ruta,corrupt);const corruptOpened=!!(await window.PREVIA_PANEL.abrirFicha(${JSON.stringify(secondFicha)}));
    await window.hospedador.limpiar(ruta);const missingOpened=!!(await window.PREVIA_PANEL.abrirFicha(${JSON.stringify(secondFicha)}));
    await window.hospedador.escribir(ruta,saved);const restored=await window.hospedador.bytes(ruta);
    return {present:true,corruptOpened,missingOpened,restoredBytes:restored?.byteLength||restored?.length||0,
      restoredFirst:!!restored&&restored[0]===saved[0]};})()`, 20000);
  if (!storageControls.present || storageControls.corruptOpened || storageControls.missingOpened ||
      storageControls.restoredBytes !== twinBytes.length || !storageControls.restoredFirst) {
    throw new Error(`corrupt/missing stored APK control failed: ${JSON.stringify(storageControls)}`);
  }
  console.log("PASS corrupt and missing registered APK bytes rejected; exact verified bytes restored for lifecycle checks");

  await cdp.eval(`document.getElementById("previa-usar-ultima")?.click()`);
  let lastModel = await modelPackage("com.hola.apkcstudio");
  const energy = await cdp.eval(`(()=>{const b=document.getElementById("previa-energia");if(!b)return null;b.click();const off=b.getAttribute("aria-pressed");b.click();return {off,on:b.getAttribute("aria-pressed")}})()`);
  if (energy?.off !== "false" || energy?.on !== "true") throw new Error(`power off/on state failed: ${JSON.stringify(energy)}`);
  await cdp.eval(`document.getElementById("previa-reiniciar")?.click()`);
  lastModel = await modelPackage("com.hola.apkcstudio");
  console.log(`PASS imported latest APK reused for power cycle and restart: ${lastModel.package}`);

  await cdp.eval(`setTimeout(()=>location.reload(),0)`);
  cdp.close();
  await sleep(150);
  await connectPage();
  const reloaded = await waitReady("reload");
  const afterReload = await cdp.eval(`(async()=>{const b=await window.hospedador.bytes("/sdk/ultimo.apk");const m=await window.hospedador.bytes("/sdk/ultimo.json");
    const h=b&&await crypto.subtle.digest("SHA-256",b);return {sha:h&&[...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,"0")).join(""),meta:m&&JSON.parse(new TextDecoder().decode(m))}})()`);
  if (afterReload.sha !== twinSha || afterReload.meta?.sha256 !== twinSha || !reloaded.controlled) {
    throw new Error(`reload lost service worker or exact last APK: ${JSON.stringify({ afterReload, reloaded })}`);
  }
  await cdp.eval(`document.getElementById("previa-usar-ultima")?.click()`);
  const reloadedModel = await modelPackage("com.hola.apkcstudio");
  console.log(`PASS controlled cold reload + Use last: sha256=${afterReload.sha}, preview=${reloadedModel.package}`);
  console.log("inventory lifecycle acceptance: todo en orden");
} catch (e) {
  console.error("inventory lifecycle acceptance failed: " + String(e.stack || e));
  process.exitCode = 1;
} finally {
  cdp?.close();
  await Promise.all([stop(chrome), stop(server)]);
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
