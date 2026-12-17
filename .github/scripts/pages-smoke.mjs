import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const root = await realpath(process.argv[2]);
const rutaAtras = process.argv.find(arg => arg.startsWith("--back-fixture="))?.slice("--back-fixture=".length);
const apkAtras = rutaAtras ? (await readFile(rutaAtras)).toString("base64") : null;
const perfil = await mkdtemp(path.join(tmpdir(), "studio-pages-chrome-"));
const prefijo = "/apkc-studio/";
const extensiones = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json", ".png": "image/png" };
const rutas = [];
const servidor = http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, "http://127.0.0.1");
    rutas.push(pathname);
    if (pathname === "/ajeno/sentinela.txt") { res.end("otro proyecto"); return; }
    if (!pathname.startsWith(prefijo)) throw Error();
    const local = path.resolve(root, decodeURIComponent(pathname.slice(prefijo.length)) || "index.html");
    if (!local.startsWith(root + path.sep)) throw Error();
    const bytes = await readFile(local);
    res.writeHead(200, { "Content-Type": extensiones[path.extname(local)] || "application/octet-stream" });
    res.end(bytes);
  } catch { res.writeHead(404).end(); }
});
await new Promise((resolve) => servidor.listen(0, "127.0.0.1", resolve));
const origen = "http://127.0.0.1:" + servidor.address().port;
const chrome = spawn(process.env.CHROME_BIN || "google-chrome", [
  "--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--disable-background-networking",
  "--no-first-run", "--remote-debugging-port=0", "--user-data-dir=" + perfil, "about:blank",
], { stdio: "ignore" });
let ws, errorChrome;
chrome.on("error", (e) => { errorChrome = e; });

async function esperar(f, milisegundos = 45000) {
  const tope = Date.now() + milisegundos;
  while (Date.now() < tope) {
    if (errorChrome) throw errorChrome;
    try { const r = await f(); if (r) return r; } catch {}
    await delay(150);
  }
  throw Error("Timed out waiting for Chromium");
}
try {
  const puerto = (await esperar(() => readFile(path.join(perfil, "DevToolsActivePort"), "utf8"))).split("\n")[0];
  const [pagina] = await (await fetch("http://127.0.0.1:" + puerto + "/json/list")).json();
  ws = new WebSocket(pagina.webSocketDebuggerUrl);
  let id = 0;
  const operaciones = new Map();
  const paginas = [];
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === "Network.requestWillBeSent") paginas.push(m.params.request.url);
    const op = operaciones.get(m.id);
    if (!op) return;
    operaciones.delete(m.id);
    if (m.error) op.reject(Error(m.error.message)); else op.resolve(m.result);
  });
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    const n = ++id;
    operaciones.set(n, { resolve, reject });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  const evaluar = async (expression) => {
    const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  await cdp("Network.enable");
  await cdp("Page.enable");
  // Seed a neighboring project's cache using a completely fresh disposable profile.
  await cdp("Page.navigate", { url: origen + "/ajeno/sentinela.txt" });
  await esperar(() => evaluar('location.pathname === "/ajeno/sentinela.txt"'));
  await evaluar('caches.open("apkc-studio-%2Fajeno%2F-neighbor").then(c => c.put(location.href, new Response("no borrar")))');
  await cdp("Page.navigate", { url: origen + prefijo });
  await esperar(() => evaluar('crossOriginIsolated && Boolean(navigator.serviceWorker.controller) && Boolean(document.querySelector("#codigo"))'));
  const medicion = await evaluar(`(async () => {
    const scope = (await navigator.serviceWorker.ready).scope;
    const manifest = await (await fetch("./manifest.webmanifest")).json();
    const iconos = await Promise.all(manifest.icons.map(i => fetch(new URL(i.src, location.href)).then(r => r.ok)));
    const ajeno = await fetch("/ajeno/sentinela.txt", {cache: "no-store"});
    const claves = await caches.keys();
    const { hospedador, correr } = await import("./pestana.js");
    await correr(["create", "/proyecto-pages-smoke"]);
    const bytes = await hospedador.bytes("/proyecto-pages-smoke/AndroidManifest.xml");
    return { scope, manifest, iconos, claves, ajeno: await ajeno.text(), ajenoCoep: ajeno.headers.get("Cross-Origin-Embedder-Policy"),
      codigo: document.getElementById("ultimo-codigo").textContent,
      xml: bytes && new TextDecoder().decode(bytes),
      sdk: (await fetch("./android-jar")).status,
      controles: typeof (await import("./shared-emulator.mjs")).mountEmulatorControls };
  })()`);
  assert.equal(medicion.scope, origen + prefijo);
  assert.equal(medicion.manifest.start_url, "./");
  assert.equal(medicion.manifest.scope, "./");
  assert.ok(medicion.iconos.length > 0 && medicion.iconos.every(Boolean));
  assert.ok(medicion.claves.some(k => k.startsWith("apkc-studio-%2Fapkc-studio%2F-")));
  assert.ok(medicion.claves.includes("apkc-studio-%2Fajeno%2F-neighbor"));
  assert.equal(medicion.ajenoCoep, null);
  assert.equal(medicion.ajeno, "otro proyecto");
  assert.equal(medicion.codigo, "0");
  assert.match(medicion.xml || "", /<manifest\b/);
  assert.equal(medicion.sdk, 404);
  if (process.argv.includes("--shared-controls")) assert.equal(medicion.controles, "function");
  assert.ok(rutas.includes(prefijo + "shared-emulator.mjs"));
  assert.ok(rutas.includes(prefijo + "wasm_exec.js"));
  assert.ok(rutas.some(r => r === prefijo + "apkc.wasm.gz" || r === prefijo + "apkc.wasm"));
  assert.deepEqual(rutas.filter(r => r !== "/ajeno/sentinela.txt" && !r.startsWith(prefijo) && r !== "/favicon.ico"), []);
  assert.deepEqual(paginas.filter(u => !u.startsWith(origen + "/") && !u.startsWith("data:")), []);
  if (apkAtras) {
    await cdp("Emulation.setDeviceMetricsOverride", {
      width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false,
    });
    // Same scoped Pages artifact and actual WASM. Only file selection uses a
    // synthesized drop; the Android canvas and Back button get trusted input.
    await esperar(() => evaluar('Boolean(window.LAUNCHER)'));
    console.log("Studio Back: workspace ready");
    await evaluar(`(() => {
      document.querySelector("#plantilla").value = "contador";
      document.querySelector("#crear-proyecto").click();
    })()`);
    await esperar(() => evaluar('/proyecto creado/i.test(document.querySelector("#estado-crear").textContent)'));
    console.log("Studio Back: project created");
    await evaluar(`(() => {
      [...document.querySelectorAll('button[data-vista="vista"]')].find(b => b.getClientRects().length).click();
      if (document.querySelector("#vista-modo-emulador, #vista-layout-canvas, #vista-seleccionar-en-emulador")) throw Error("La vista Emulador conserva herramientas del editor");
    })()`);
    assert.equal(await evaluar(`(() => {
      const bloques=[...document.querySelectorAll('[data-apkc-reproductor="android"]')];
      return bloques.length===2 && ["previa-lateral-canvas","vista-previa"].every(id=>{
        const c=document.getElementById(id), raiz=c?.closest('[data-apkc-reproductor="android"]');
        return c?.dataset.apkcPantalla==="android" && raiz && bloques.includes(raiz);
      });
    })()`),true,"both Studio emulator surfaces must mount the owner component");
    assert.equal(await evaluar('document.querySelector("#vista-atras").disabled'), true);
    assert.equal(await evaluar('document.querySelectorAll("iframe").length'), 0);
    await evaluar(`(async () => {
      window.__smokeModeloAndroid = (await import("./vista-previa.js")).modeloActual;
      window.__smokePanelAndroid = (await import("./pestana.js")).PREVIA_PANEL;
      const bytes = Uint8Array.from(atob(${JSON.stringify(apkAtras)}), c => c.charCodeAt(0));
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([bytes], "callback.apk", {type:"application/vnd.android.package-archive"}));
      document.querySelector("#vista-previa").dispatchEvent(new DragEvent("drop", {bubbles:true,cancelable:true,dataTransfer}));
    })()`);
    await esperar(() => evaluar('window.__smokeModeloAndroid()?.actividad?.endsWith("MainActivity") && !document.querySelector("#vista-atras").disabled'));
    console.log("Studio Back: synthetic Activity started");
    const punto = await evaluar(`(async () => {
      const pp = await import("./previa-panel.js"), vp = await import("./vista-previa.js");
      const c = document.querySelector("#vista-previa"); c.scrollIntoView({block:"center"});
      const caja = c.getBoundingClientRect(), ctx = document.createElement("canvas").getContext("2d"), e = c.__espacio;
      const base = pp.modeloParaFramebuffer(vp.modeloActual(),360,640);
      const modelo = vp.modeloConLineas(ctx,vp.modeloConEjecucion(base),e.ancho,e.alto);
      const r = vp.rectsEscalados(modelo,e.ancho,e.alto,null,Number(c.dataset.desplazamiento||0))
        .find(r => r.id === "id/abrir" || r.idRef === "0x7f010000");
      if (!r) throw Error("No se encontró el botón de la APK sintética");
      const x = caja.left + (r.x+r.ancho/2)*caja.width/e.ancho,
        y = caja.top + (r.y+r.alto/2+(c.__bajada||0))*caja.height/e.alto;
      return {x,y,hit:document.elementFromPoint(x,y)?.id};
    })()`);
    async function clicar({x,y,hit}, id) {
      assert.equal(hit,id);
      await cdp("Input.dispatchMouseEvent",{type:"mousePressed",x,y,button:"left",buttons:1,clickCount:1});
      await cdp("Input.dispatchMouseEvent",{type:"mouseReleased",x,y,button:"left",buttons:0,clickCount:1});
    }
    async function pulsarAtras() {
      const punto = await evaluar(`(() => {
        const b = document.querySelector("#vista-atras");
        b.scrollIntoView({block:"center"});
        const r=b.getBoundingClientRect(), x=r.left+r.width/2, y=r.top+r.height/2;
        return {x,y,hit:document.elementFromPoint(x,y)?.closest("button")?.id};
      })()`);
      await clicar(punto,"vista-atras");
    }
    await clicar(punto,"vista-previa");
    await esperar(() => evaluar('window.__smokeModeloAndroid()?.actividad?.endsWith("SegundaActivity")'));
    const instantanea = () => evaluar('[location.href, history.length, history.state, window.__smokePanelAndroid.idSesion()]');
    const antes = await instantanea();
    await pulsarAtras();
    await esperar(() => evaluar('window.__smokeModeloAndroid()?.actividad?.endsWith("SegundaActivity") && JSON.stringify(window.__smokeModeloAndroid()).includes("Android recibió Atrás")'));
    await pulsarAtras();
    await esperar(() => evaluar('window.__smokeModeloAndroid()?.actividad?.endsWith("MainActivity") && JSON.stringify(window.__smokeModeloAndroid()).includes("Pulsos: 1")'));
    assert.deepEqual(await instantanea(),antes);
    console.log("APKC_STUDIO_PAGES_SHARED_ANDROID_BACK_RUNTIME_OK");
  }
  // The user's explicit cache-repair control must not delete neighbors.
  const ejecucion = await evaluar(`(() => {
    window.confirm = () => true;
    document.getElementById("reparar-cache").click();
    return true;
  })()`);
  assert.equal(ejecucion, true);
  await esperar(() => evaluar(`(async () => {
    if (!crossOriginIsolated || !navigator.serviceWorker.controller) return false;
    const c = await caches.open("apkc-studio-%2Fajeno%2F-neighbor");
    const r = await c.match("/ajeno/sentinela.txt");
    return r && (await r.text()) === "no borrar";
  })()`));
  console.log("APKC_STUDIO_PAGES_SCOPE_OPFS_WASM_CREATE_OK");
} finally {
  ws?.close();
  chrome.kill("SIGKILL");
  servidor.close();
  await rm(perfil, { recursive: true, force: true, maxRetries: 5 });
}
