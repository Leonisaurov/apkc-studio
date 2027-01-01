import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const site = process.env.SITIO_DIR;
const fixtureSelf = process.env.APK_FIXTURE_INSTALLED_SELF;
const fixtureTwin = process.env.APK_FIXTURE_DUPLICATE_LABEL;
const fixtureShareA = process.env.APK_FIXTURE_SHARE_A;
const fixtureShareB = process.env.APK_FIXTURE_SHARE_B;
const chromeBin = process.env.CHROME_BIN || "chromium";
if (!site || !fixtureSelf || !fixtureTwin || !fixtureShareA || !fixtureShareB)
  throw new Error("SITIO_DIR, APK_FIXTURE_INSTALLED_SELF, APK_FIXTURE_DUPLICATE_LABEL y ambos APK_FIXTURE_SHARE_* son obligatorios");

const [selfBytes, twinBytes, shareABytes, shareBBytes] = await Promise.all([
  readFile(fixtureSelf), readFile(fixtureTwin), readFile(fixtureShareA), readFile(fixtureShareB),
]);
const selfSha = createHash("sha256").update(selfBytes).digest("hex");
const twinSha = createHash("sha256").update(twinBytes).digest("hex");
const shareASha = createHash("sha256").update(shareABytes).digest("hex");
const shareBSha = createHash("sha256").update(shareBBytes).digest("hex");
const work = await mkdtemp(path.join(tmpdir(), "apkc-inventory-lifecycle-"));
const port = 24000 + (process.pid % 15000);
const cdpPort = port + 1;
const origin = `http://127.0.0.1:${port}`;
const profile = path.join(work, "chrome-profile");
const downloads = path.join(work, "downloads");
await import("node:fs/promises").then(({mkdir})=>mkdir(downloads,{recursive:true}));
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
  constructor(url) { this.url = url; this.id = 0; this.pending = new Map(); this.events = new Map(); }
  async connect() {
    this.ws = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", ({ data }) => {
      const m = JSON.parse(data);
      if (m.method) for (const fn of this.events.get(m.method) || []) fn(m.params || {});
      if (!m.id || !this.pending.has(m.id)) return;
      const p = this.pending.get(m.id); this.pending.delete(m.id); clearTimeout(p.timer); p.resolve(m);
    });
    return this;
  }
  on(method, fn) {
    const listeners = this.events.get(method) || new Set();
    listeners.add(fn); this.events.set(method, listeners);
    return () => { listeners.delete(fn); if (!listeners.size) this.events.delete(method); };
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
const stable = () => cdp.eval(`(async()=>{const b=await window.hospedador.bytes("/sdk/ultimo.apk");
  const m=await window.hospedador.bytes("/sdk/ultimo.json");const h=b&&await crypto.subtle.digest("SHA-256",b);
  return {bytes:b?.byteLength||b?.length||0,sha:h&&[...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,"0")).join(""),meta:m&&JSON.parse(new TextDecoder().decode(m))}})()`);
const rows = () => cdp.eval(`(()=>{const packages=s=>Array.from(document.querySelectorAll(s+" button[data-paquete]"),b=>b.dataset.paquete).sort();
  return {editor:packages("#editor-apps-lista"),pantalla:packages("#lado-apps-lista"),apps:packages("#apps-lista")}})()`);
async function waitRows(expected) {
  const sorted = [...expected].sort(); let last;
  for (let i = 0; i < 60; i++) {
    last = await rows();
    if ([last.editor, last.pantalla, last.apps].every((actual) => JSON.stringify(actual) === JSON.stringify(sorted))) return last;
    await sleep(100);
  }
  throw new Error(`Editor/Pantalla/Aplicaciones row mismatch: ${JSON.stringify({ expected: sorted, last })}`);
}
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
  return cdp.eval(`(()=>{const b=new Uint8Array(${JSON.stringify([...bytes])});const input=document.getElementById("abrir-paquete-emulador");
    if(!input)return {dispatched:false,error:"missing normal APK file input"};const files=new DataTransfer();
    files.items.add(new File([b],${JSON.stringify(name)},{type:"application/vnd.android.package-archive"}));
    input.files=files.files;input.dispatchEvent(new Event("change",{bubbles:true}));
    return {dispatched:true,via:"#abrir-paquete-emulador change"}})()`);
}
async function trustedClick(selector) {
  const box = await cdp.eval(`(()=>{const n=document.querySelector(${JSON.stringify(selector)});if(!n||n.hidden||!n.getClientRects().length)return null;
    const r=n.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
  if (!box) throw new Error(`no visible trusted-click target: ${selector}`);
  await cdp.send("Input.dispatchMouseEvent", {type:"mouseMoved",x:box.x,y:box.y,button:"none"});
  await cdp.send("Input.dispatchMouseEvent", {type:"mousePressed",x:box.x,y:box.y,button:"left",clickCount:1});
  await cdp.send("Input.dispatchMouseEvent", {type:"mouseReleased",x:box.x,y:box.y,button:"left",clickCount:1});
}
async function waitBrowserValue(label, expression, predicate) {
  let last;
  for (let i=0;i<120;i++) {
    last=await cdp.eval(expression);
    if(predicate(last))return last;
    await sleep(100);
  }
  throw new Error(`${label}: ${JSON.stringify(last)}`);
}
async function openInstalledPackage(packageName) {
  await cdp.eval(`document.querySelector('.actividad [data-vista="apps"]')?.click()`);
  const opened=await cdp.eval(`(()=>{const b=Array.from(document.querySelectorAll('#apps-lista button[data-paquete]'))
    .find(x=>x.dataset.paquete===${JSON.stringify(packageName)});if(!b)return false;b.click();return true})()`);
  if(!opened)throw new Error(`installed package row missing: ${packageName}`);
  await waitBrowserValue(`launch ${packageName}`,
    `(()=>({package:PREVIA_PANEL.modeloCrudo()?.paquete||'',status:document.getElementById('vista-previa-estado')?.textContent||''}))()`,
    x=>x.package===packageName);
}
async function tapGuestButton(label) {
  const click=await waitBrowserValue(`guest button ${label}`,
    `(async()=>{const m=PREVIA_PANEL.modeloCrudo();if(!m)return null;
      const v=await import('./vista-previa.js');let target=null;const seen=new Set();const walk=n=>{if(!n||seen.has(n))return;seen.add(n);
        if((n.textoDinamico??n.texto)===${JSON.stringify(label)})target=n;for(const h of n.hijos||[])walk(h)};walk(m.raiz);
      if(!target)return null;
      const candidates=[];
      for(const id of ['vista-previa','previa-lateral-canvas']){
        const c=document.getElementById(id),e=c?.__espacio,b=c?.getBoundingClientRect();
        if(!c||!e||!b||!c.getClientRects().length||!(b.width>0&&b.height>0)||getComputedStyle(c).visibility==='hidden'||getComputedStyle(c).pointerEvents==='none')continue;
        const painted=c.__modeloPintado||m;
        const r=v.rectsEscalados(painted,e.ancho,e.alto).find(x=>x.id===target.id);
        if(!r)continue;
        const x=b.left+(r.x+r.ancho/2)*b.width/e.ancho;
        const y=b.top+(r.y+r.alto/2+(c.__bajada||0))*b.height/e.alto;
        const top=document.elementFromPoint(x,y);
        candidates.push({x,y,
          before:PREVIA_PANEL.estado().pulsos.length,package:m.paquete,id:target.id,canvas:id,
          rect:{x:r.x,y:r.y,width:r.ancho,height:r.alto},box:{x:b.left,y:b.top,width:b.width,height:b.height},
          hit:top?.id||top?.className||top?.tagName||null,topmost:top===c});
      }
      return candidates.find(x=>x.topmost)||candidates[0]||null})()`,x=>!!x);
  await cdp.send("Input.dispatchMouseEvent",{type:"mouseMoved",x:click.x,y:click.y,button:"none"});
  await cdp.send("Input.dispatchMouseEvent",{type:"mousePressed",x:click.x,y:click.y,button:"left",clickCount:1});
  await cdp.send("Input.dispatchMouseEvent",{type:"mouseReleased",x:click.x,y:click.y,button:"left",clickCount:1});
  let after;
  try {
    after=await waitBrowserValue(`guest click ${label} accepted`,
      `(()=>{const s=PREVIA_PANEL.estado();return {pulsos:s.pulsos.length,guion:s.guion,modelo:PREVIA_PANEL.modeloCrudo()?.ejecucion||null,
        estado:document.getElementById('vista-previa-estado')?.textContent||''}})()`,x=>x.pulsos>click.before);
  } catch(error) { throw new Error(`${error.message}; trusted click target: ${JSON.stringify(click)}`); }
  return {before:click.before,after,package:click.package,id:click.id};
}
async function waitChooser(label) {
  try {
    return await waitBrowserValue(label,`(()=>{const p=document.querySelector('[data-apkc-archivo-compartido]');return p&&!p.hidden
      ?{name:p.querySelector('bdi')?.textContent||'',status:p.querySelector('[role=status]')?.textContent||'',buttons:[...p.querySelectorAll('button')].map(x=>x.textContent)}:null})()`,x=>!!x);
  } catch (error) {
    const actual=await cdp.eval(`(()=>({package:PREVIA_PANEL.modeloCrudo()?.paquete||'',ejecucion:PREVIA_PANEL.modeloCrudo()?.ejecucion||null,
      estado:PREVIA_PANEL.estado(),status:document.getElementById('vista-previa-estado')?.textContent||''}))()`);
    throw new Error(`${error.message}; guest state: ${JSON.stringify(actual)}`);
  }
}
async function downloadOfferedApk(expectedName, expectedSha, expectedBytes) {
  const panel='[data-apkc-archivo-compartido]';
  await trustedClick(`${panel} button`);
  await waitBrowserValue("prepare offered APK",`(()=>{const p=document.querySelector('[data-apkc-archivo-compartido]');return p&&!p.hidden
    ?{status:p.querySelector('[role=status]')?.textContent||'',buttons:[...p.querySelectorAll('button')].map(x=>x.textContent)}:null})()`,
    x=>x?.buttons.includes('Guardar archivo'));
  await import('node:fs/promises').then(({readdir,rm})=>readdir(downloads).then(xs=>Promise.all(xs.map(x=>rm(path.join(downloads,x),{force:true})))));
  const events=[];
  const offStart=cdp.on('Page.downloadWillBegin',p=>events.push({kind:'start',...p}));
  const offDone=cdp.on('Page.downloadProgress',p=>events.push({kind:'progress',...p}));
  await trustedClick(`${panel} button`);
  let finished;
  for(let i=0;i<200;i++){
    finished=events.find(x=>x.kind==='progress'&&x.state==='completed');
    if(finished)break;await sleep(100);
  }
  offStart();offDone();
  if(!finished)throw new Error(`browser download did not complete: ${JSON.stringify(events)}`);
  const starts=events.find(x=>x.kind==='start');
  const filename=starts?.suggestedFilename||expectedName;
  if(filename!==expectedName)throw new Error(`offered filename crossed packages: expected=${expectedName} got=${filename}`);
  const file=finished.filePath||path.join(downloads,filename);
  const bytes=await readFile(file);
  const sha=createHash('sha256').update(bytes).digest('hex');
  if(bytes.length!==expectedBytes||sha!==expectedSha)
    throw new Error(`cross-package or truncated chooser result: expected=${expectedName}/${expectedBytes}/${expectedSha} got=${path.basename(file)}/${bytes.length}/${sha}`);
  await trustedClick(`${panel} button:last-of-type`);
  await waitBrowserValue("close completed chooser",`(()=>{const p=document.querySelector('[data-apkc-archivo-compartido]');return !p||p.hidden})()`,Boolean);
  return {filename:path.basename(file),bytes:bytes.length,sha256:sha};
}
async function modelPackage(packageName) {
  let last;
  for (let i = 0; i < 60; i++) {
    last = await readTexts(); if (last.package === packageName) return last; await sleep(100);
  }
  throw new Error(`expected preview package ${packageName}; got ${JSON.stringify(last)}`);
}
async function defaultAppIcon() {
  return cdp.eval(`(()=>{const m=window.PREVIA_PANEL.modeloCrudo();const found=[];const seen=new Set();
    const images=[];const walk=n=>{if(!n||typeof n!=="object"||seen.has(n))return;seen.add(n);
      if(n.imagen)images.push({tipo:n.tipo,id:n.id,nombreImagen:n.nombreImagen,keys:Object.keys(n.imagen),nombre:n.imagen.nombre,
        ancho:n.imagen.ancho,alto:n.imagen.alto,pixels:n.imagen.pixeles?.length||0});
      if(n.imagen?.nombre==="android:mipmap/sym_def_app_icon")found.push(n.imagen);
      for(const v of Object.values(n))if(v&&typeof v==="object")walk(v)};walk(m);
    const i=found[0];if(!i)return {found:found.length,package:m?.paquete||"",keys:Object.keys(m||{}),nodosType:typeof m?.nodos,
      nodosArray:Array.isArray(m?.nodos),images:images.slice(0,8)};
    const alpha=(x,y)=>parseInt(i.pixeles[y*i.muestraAncho+x].slice(-2),16);
    return {found:found.length,package:m?.paquete||"",ancho:i.ancho,alto:i.alto,muestraAncho:i.muestraAncho,
      muestraAlto:i.muestraAlto,pixels:i.pixeles.length,corner:alpha(0,0),center:alpha(32,32),unique:new Set(i.pixeles).size}})()`);
}
async function waitWasmInstancesAfter(previous, label) {
  let current = Number(await cdp.eval(`window.PREVIA_PANEL.estado().instanciasWasm`)) || 0;
  for (let i = 0; i < 80 && current <= previous; i++) {
    await sleep(100);
    current = Number(await cdp.eval(`window.PREVIA_PANEL.estado().instanciasWasm`)) || 0;
  }
  if (current <= previous) throw new Error(`${label} did not create a new WASM instance: ${previous} -> ${current}`);
  return current;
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
  await cdp.send("Page.enable");
  await cdp.send("Page.setDownloadBehavior", {behavior:"allow", downloadPath:downloads, eventsEnabled:true});
  const sw = await waitReady("initial");
  const before = await manifest();
  if (before && before.apps?.length) throw new Error(`fresh origin was not empty: ${JSON.stringify(before.apps)}`);
  const noLastBefore = await stable();
  if (noLastBefore.bytes || noLastBefore.meta) throw new Error(`fresh origin had a seeded last APK: ${JSON.stringify(noLastBefore)}`);
  console.log(`PASS fresh profile: installed registry has ${before?.apps?.length || 0} rows; production SW active=${sw.controlled}, isolated=${sw.isolated}`);

  const first = await importApk(selfBytes, "inventory-self.apk");
  const one = await waitForCount(1, "com.ejemplo.notas");
  const oneMeta = await manifest();
  const oneRows = await waitRows(["com.ejemplo.notas"]);
  if (!first.dispatched || oneMeta?.apps?.length !== 1 || oneMeta.apps[0].sha256 !== selfSha ||
      !one.texts.some((x) => x.includes("COUNT=1|com.ejemplo.notas:Notas"))) {
    throw new Error(`first onCreate did not see its verified registration: ${JSON.stringify({ first, one, oneMeta, oneRows })}`);
  }
  console.log(`PASS normal selector import/first onCreate: COUNT=1 self=${oneMeta.apps[0].paquete} sha256=${oneMeta.apps[0].sha256}`);
  let icon = await defaultAppIcon();
  for (let i = 0; i < 60 && !icon.found; i++) { await sleep(100); icon = await defaultAppIcon(); }
  if (icon.package !== "com.ejemplo.notas" || icon.found < 1 || icon.ancho !== 108 || icon.alto !== 108 ||
      icon.muestraAncho !== 64 || icon.muestraAlto !== 64 || icon.pixels !== 4096 || icon.corner !== 0 ||
      icon.center !== 255 || icon.unique < 100) {
    throw new Error(`API 34 adaptive default icon lost its central viewport, mask, or area-filtered detail: ${JSON.stringify(icon)}`);
  }
  console.log(`PASS first app uses AOSP API 34 adaptive fallback viewport/mask with filtered detail: ${JSON.stringify(icon)}`);
  if ([oneRows.editor, oneRows.pantalla, oneRows.apps].some((actual) => JSON.stringify(actual) !== JSON.stringify(["com.ejemplo.notas"]))) {
    throw new Error(`first package did not appear exactly once in both surfaces: ${JSON.stringify(oneRows)}`);
  }
  console.log(`PASS one exact package row in Editor, Pantalla and Aplicaciones: ${JSON.stringify(oneRows)}`);

  const second = await importApk(twinBytes, "inventory-twin.apk");
  await waitForCount(2, "com.hola.apkcstudio");
  const all = await manifest();
  const twoRows = await waitRows(["com.ejemplo.notas", "com.hola.apkcstudio"]);
  const firstFicha = all?.apps?.find((x) => x.paquete === "com.ejemplo.notas");
  const secondFicha = all?.apps?.find((x) => x.paquete === "com.hola.apkcstudio");
  if (!second.dispatched || all?.apps?.length !== 2 || secondFicha?.sha256 !== twinSha || !firstFicha || !secondFicha) {
    throw new Error(`two package records were not persisted: ${JSON.stringify({ second, apps: all?.apps })}`);
  }
  await cdp.eval(`document.querySelector('.actividad [data-vista="apps"]')?.click()`);
  await sleep(100);
  const firstOpen = await cdp.eval(`(()=>{const b=Array.from(document.querySelectorAll("#apps-lista button[data-paquete]"))
    .find(x=>x.dataset.paquete==="com.ejemplo.notas");if(!b)return false;b.click();return true})()`);
  const two = await waitForCount(2, "com.ejemplo.notas");
  const countLine = two.texts.find((x) => x.includes("COUNT=2|")) || "";
  const rows = countLine.split("|").slice(1);
  if (!firstOpen || rows.length !== 2 || !rows.includes("com.ejemplo.notas:Notas") || !rows.includes("com.hola.apkcstudio:Notas") ||
      [twoRows.editor, twoRows.pantalla, twoRows.apps].some((actual) => JSON.stringify(actual) !== JSON.stringify(["com.ejemplo.notas", "com.hola.apkcstudio"]))) {
    throw new Error(`duplicate-label rows were collapsed or fabricated: ${JSON.stringify({ firstOpen, rows, two, twoRows })}`);
  }
  console.log(`PASS PackageManager two-row/duplicate-label case, one row per package in Editor/Pantalla: ${JSON.stringify({ rows, twoRows })}`);

  const shareA = await importApk(shareABytes, "synthetic-share-alpha.apk");
  const readShareManifest=`(async()=>{const b=await window.hospedador.bytes('/sdk/instaladas/compartido/manifiesto.json');return b?JSON.parse(new TextDecoder().decode(b)):null})()`;
  const shareManifestA=await waitBrowserValue("synthetic alpha exact APK persisted before next import",readShareManifest,
    x=>x?.apps?.some(a=>a.paquete==="org.apkc.synthetic.alpha"&&a.sha256===shareASha));
  const shareB = await importApk(shareBBytes, "synthetic-share-beta.apk");
  const shareManifest = await waitBrowserValue("two synthetic APK-share packages persisted",readShareManifest,
    x=>x?.apps?.some(a=>a.paquete==="org.apkc.synthetic.alpha"&&a.sha256===shareASha)&&
      x?.apps?.some(a=>a.paquete==="org.apkc.synthetic.beta"&&a.sha256===shareBSha));
  const shareRows = await waitRows(["com.ejemplo.notas","com.hola.apkcstudio","org.apkc.synthetic.alpha","org.apkc.synthetic.beta"]);
  const fichaA=shareManifest.apps.find(a=>a.paquete==="org.apkc.synthetic.alpha");
  const fichaB=shareManifest.apps.find(a=>a.paquete==="org.apkc.synthetic.beta");
  if(!shareA.dispatched||!shareB.dispatched||fichaA.sha256!==shareASha||fichaB.sha256!==shareBSha||
      fichaA.nombre!=="Synthetic APK Share"||fichaB.nombre!=="Synthetic APK Share"||shareASha===shareBSha||
      [shareRows.editor,shareRows.pantalla,shareRows.apps].some(actual=>
        JSON.stringify(actual)!==JSON.stringify(["com.ejemplo.notas","com.hola.apkcstudio","org.apkc.synthetic.alpha","org.apkc.synthetic.beta"])))
    throw new Error(`same-label synthetic APKs were not installed as distinct exact bytes: ${JSON.stringify({shareManifestA,shareManifest,shareRows})}`);
  console.log(`PASS duplicate-label synthetic APK imports: alpha=${shareASha} beta=${shareBSha}; separate package rows`);

  await openInstalledPackage("org.apkc.synthetic.alpha");
  await tapGuestButton("Share installed APK");
  const cancelled=await waitChooser("alpha chooser first offer");
  if(cancelled.name!=="alpha.apk")throw new Error(`alpha offered unexpected name: ${JSON.stringify(cancelled)}`);
  const noAutoTransfer=(await import('node:fs/promises').then(({readdir})=>readdir(downloads))).length===0;
  await trustedClick('[data-apkc-archivo-compartido] button:last-of-type');
  await waitBrowserValue("cancel closes alpha chooser",`(()=>{const p=document.querySelector('[data-apkc-archivo-compartido]');return !p||p.hidden})()`,Boolean);
  await tapGuestButton("Share installed APK");
  const alphaReopened=await waitChooser("alpha chooser after cancel/reopen");
  const alphaDownload=await downloadOfferedApk("alpha.apk",shareASha,shareABytes.length);
  if(alphaReopened.name!=="alpha.apk"||!noAutoTransfer)throw new Error(`reopened alpha chooser changed source or transferred before consent: ${JSON.stringify({alphaReopened,noAutoTransfer})}`);
  console.log(`PASS real FileProvider chooser cancel/reopen A download: ${JSON.stringify(alphaDownload)}`);

  await openInstalledPackage("org.apkc.synthetic.beta");
  await tapGuestButton("Share installed APK");
  const betaOffer=await waitChooser("beta chooser");
  const betaDownload=await downloadOfferedApk("beta.apk",shareBSha,shareBBytes.length);
  if(betaOffer.name!=="beta.apk")throw new Error(`beta chooser changed source: ${JSON.stringify(betaOffer)}`);
  console.log(`PASS real FileProvider chooser B download, no alpha bytes: ${JSON.stringify(betaDownload)}`);

  await openInstalledPackage("org.apkc.synthetic.alpha");
  await tapGuestButton("Share installed APK");
  const alphaAgain=await waitChooser("alpha chooser after beta");
  const alphaAgainDownload=await downloadOfferedApk("alpha.apk",shareASha,shareABytes.length);
  if(alphaAgain.name!=="alpha.apk")throw new Error(`A→B→A chooser order was crossed: ${JSON.stringify(alphaAgain)}`);
  console.log(`PASS real FileProvider chooser A→B→A exact-byte downloads: A=${alphaAgainDownload.sha256} B=${betaDownload.sha256}`);

  const stableBefore = await stable();
  if (stableBefore.sha !== shareBSha || stableBefore.meta?.sha256 !== shareBSha || stableBefore.bytes !== shareBBytes.length) throw new Error(`latest APK digest mismatch after beta import: ${JSON.stringify(stableBefore)}`);

  const badImport = await importApk(Uint8Array.from([0x50, 0x4b, 0x03, 0x04]), "invalid.apk");
  let invalidStatus = "";
  for (let i = 0; i < 60; i++) {
    invalidStatus = await cdp.eval(`(()=>document.getElementById("vista-previa-estado")?.textContent||document.getElementById("previa-render-estado")?.textContent||"")()`);
    if (/no se (?:cargó|registró) invalid\.apk/.test(invalidStatus)) break;
    await sleep(100);
  }
  const afterBad = await manifest();
  const afterBadDigests = new Map((afterBad?.apps || []).map(x=>[x.paquete,x.sha256]));
  if (!badImport.dispatched || !/no se (?:cargó|registró) invalid\.apk/.test(invalidStatus) || afterBad?.apps?.length !== 4 ||
      afterBadDigests.get("com.ejemplo.notas") !== selfSha || afterBadDigests.get("com.hola.apkcstudio") !== twinSha ||
      afterBadDigests.get("org.apkc.synthetic.alpha") !== shareASha || afterBadDigests.get("org.apkc.synthetic.beta") !== shareBSha) {
    throw new Error(`invalid import mutated installed inventory or was not rejected in UI: ${JSON.stringify({ badImport, invalidStatus, apps: afterBad?.apps })}`);
  }
  console.log("PASS invalid APK import rejected without changing any of four registered package digests");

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

  const beforeUse = await cdp.eval(`window.PREVIA_PANEL.estado().instanciasWasm`);
  await cdp.eval(`document.getElementById("previa-usar-ultima")?.click()`);
  let lastModel = await modelPackage("org.apkc.synthetic.beta");
  let afterUse = await waitWasmInstancesAfter(beforeUse, "Use last");
  await cdp.eval(`document.getElementById("previa-energia")?.click()`);
  const off = await cdp.eval(`document.getElementById("previa-energia")?.getAttribute("aria-pressed")`);
  if (off !== "false") throw new Error(`power off state failed: ${off}`);
  await sleep(100);
  const beforePowerOn = await cdp.eval(`window.PREVIA_PANEL.estado().instanciasWasm`);
  await cdp.eval(`document.getElementById("previa-energia")?.click()`);
  lastModel = await modelPackage("org.apkc.synthetic.beta");
  const afterPowerOn = await waitWasmInstancesAfter(beforePowerOn, "power on");
  const beforeRestart = afterPowerOn;
  await cdp.eval(`document.getElementById("previa-reiniciar")?.click()`);
  lastModel = await modelPackage("org.apkc.synthetic.beta");
  const afterRestart = await waitWasmInstancesAfter(beforeRestart, "restart");
  console.log(`PASS exact latest imported beta APK reused for Use last/power/restart; WASM instances ${beforeUse} -> ${afterUse} -> ${afterPowerOn} -> ${afterRestart}: ${lastModel.package}`);

  await cdp.eval(`setTimeout(()=>location.reload(),0)`);
  cdp.close();
  await sleep(150);
  await connectPage();
  const reloaded = await waitReady("reload");
  const afterReload = await stable();
  if (afterReload.sha !== shareBSha || afterReload.meta?.sha256 !== shareBSha || afterReload.bytes !== shareBBytes.length || !reloaded.controlled) {
    throw new Error(`reload lost service worker or exact last APK: ${JSON.stringify({ afterReload, reloaded })}`);
  }
  await cdp.eval(`document.getElementById("previa-usar-ultima")?.click()`);
  const reloadedModel = await modelPackage("org.apkc.synthetic.beta");
  const reloadRows = await waitRows(["com.ejemplo.notas", "com.hola.apkcstudio", "org.apkc.synthetic.alpha", "org.apkc.synthetic.beta"]);
  const reloadInstances = await cdp.eval(`window.PREVIA_PANEL.estado().instanciasWasm`);
  const expectedReloadRows=["com.ejemplo.notas", "com.hola.apkcstudio", "org.apkc.synthetic.alpha", "org.apkc.synthetic.beta"];
  if (!reloadInstances || [reloadRows.editor, reloadRows.pantalla, reloadRows.apps].some((actual) => JSON.stringify(actual) !== JSON.stringify(expectedReloadRows))) {
    throw new Error(`reload lost package rows or did not instantiate WASM: ${JSON.stringify({ reloadRows, reloadInstances })}`);
  }
  console.log(`PASS controlled cold reload + Use last: sha256=${afterReload.sha}, preview=${reloadedModel.package}, Editor/Pantalla=${JSON.stringify(reloadRows)}`);
  console.log("inventory lifecycle acceptance: todo en orden");
} catch (e) {
  console.error("inventory lifecycle acceptance failed: " + String(e.stack || e));
  process.exitCode = 1;
} finally {
  cdp?.close();
  await Promise.all([stop(chrome), stop(server)]);
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
