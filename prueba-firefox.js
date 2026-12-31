// Segundo navegador: comprueba en Firefox lo que en Chromium cubre prueba-sitio.js. Firefox no
// entiende los flag de CDP, así que se conduce por WebDriver (geckodriver) con la API W3C de HTTP.
// El servidor es el estático sin cabeceras: la página tiene que aislarse sola con el service worker.
//
// uso: GECKODRIVER=/ruta/geckodriver CHROME_BIN=/ruta/firefox \
//   SITIO_DIR=../sitio ANDROID_JAR=/.../android.jar node prueba-firefox.js
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DRIVER = process.env.GECKODRIVER || "geckodriver";
const FIREFOX = process.env.FIREFOX_BIN || process.env.CHROME_BIN || "firefox";
const JAR = process.env.ANDROID_JAR || "";
const FIXTURE_SELF = process.env.APK_FIXTURE_INSTALLED_SELF || "";
const FIXTURE_TWIN = process.env.APK_FIXTURE_DUPLICATE_LABEL || "";
const PUERTO = Number(process.env.SITIO_SERVIDOR_PORT || 8796);
const DRIVER_PORT = Number(process.env.GECKODRIVER_PORT || 4455);
const BASE = `http://127.0.0.1:${DRIVER_PORT}`;
const URL_PAGINA = `http://127.0.0.1:${PUERTO}/index.html`;
// El fallback es disco: /tmp es tmpfs con cuota y falla aunque df muestre espacio libre.
const TMP = process.env.PREFIX ? process.env.PREFIX + "/tmp"
  : path.join(process.env.HOME || os.homedir(), ".cache", "apkc-web", "firefox");
fs.mkdirSync(TMP, { recursive: true });

let hechos = 0, fallos = 0;
function comprueba(nombre, cond, detalle) {
  if (cond) { hechos++; console.log("  ok   " + nombre + (detalle ? " — " + detalle : "")); }
  else { fallos++; console.log("  FALLA " + nombre + (detalle ? " — " + detalle : "")); }
}
function falta(que) {
  console.error("falta " + que);
  process.exit(2);
}
if (!fs.existsSync(DRIVER)) falta("GECKODRIVER con el binario de geckodriver");
if (!JAR) falta("ANDROID_JAR con la ruta al android.jar del SDK");
if (!fs.existsSync(JAR)) falta("ANDROID_JAR: no existe " + JAR);
if (!FIXTURE_SELF || !fs.existsSync(FIXTURE_SELF)) falta("APK_FIXTURE_INSTALLED_SELF con la APK sintética PackageManager");
if (!FIXTURE_TWIN || !fs.existsSync(FIXTURE_TWIN)) falta("APK_FIXTURE_DUPLICATE_LABEL con la segunda APK sintética");
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// Este arnés jura la compilación completa, así que el jar es requisito y no un aviso que deja
// la prueba en verde. La comprobación de red cubre lo que en Chromium mira prueba-sitio.js.
const ORIGEN = new URL(URL_PAGINA);
const esAjena = (url) => {
  try {
    const u = new URL(String(url), URL_PAGINA);
    return ["http:", "https:", "ws:", "wss:"].includes(u.protocol) && u.host !== ORIGEN.host;
  } catch (e) { return true; }
};
// W3C no ofrece un "script de inicio" como CDP: se inyecta en cuanto el documento definitivo
// (tras la recarga del service worker) está listo, antes de cualquier acción que toque red.
// Las peticiones HTTP de la carga inicial se cubren al final con Resource Timing.
const INSTRUMENTAR_RED = `return (() => {
  if (window.__redInstrumentada) return true;
  window.__redInstrumentada = true;
  window.__redAjena = [];
  const Nativa = window.WebSocket;
  window.WebSocket = class extends Nativa {
    constructor(url, protocolos) {
      window.__redAjena.push(String(url));
      super(url, protocolos);
    }
  };
  const fetchNativo = window.fetch;
  window.fetch = function (entrada, opciones) {
    const url = (typeof entrada === "string" || entrada instanceof URL) ? String(entrada)
      : (entrada && entrada.url) || "";
    if (url) window.__redAjena.push(url);
    return fetchNativo.call(window, entrada, opciones);
  };
  return true;
})();`;

const sitio = path.resolve(process.env.SITIO_DIR || path.join(__dirname, "..", "sitio"));
const servidor = spawn(process.execPath, [path.join(__dirname, "servidor-estatico.js"), String(PUERTO)], {
  cwd: __dirname, env: { ...process.env, SITIO_DIR: sitio, ANDROID_JAR: JAR }, stdio: "ignore",
});
const driver = spawn(DRIVER, ["--port", String(DRIVER_PORT)], { stdio: "ignore" });
function apagar() {
  try { driver.kill("SIGKILL"); } catch (e) { /* */ }
  try { servidor.kill("SIGKILL"); } catch (e) { /* */ }
}
process.on("exit", apagar);

async function wd(method, ruta, cuerpo) {
  const respuesta = await fetch(BASE + ruta, {
    method, headers: { "Content-Type": "application/json" },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const datos = await respuesta.json().catch(() => ({}));
  if (!respuesta.ok) throw new Error(method + " " + ruta + ": " + JSON.stringify(datos).slice(0, 300));
  return datos.value !== undefined ? datos.value : datos;
}

(async () => {
  for (let i = 0; i < 60; i++) {
    try { await wd("GET", "/status"); break; } catch (e) { await esperar(250); }
  }
  const sesion = await wd("POST", "/session", {
    capabilities: {
      alwaysMatch: {
        browserName: "firefox",
        webSocketUrl: true,
        "moz:firefoxOptions": { binary: FIREFOX, args: ["-headless"] },
      },
    },
  });
  const id = sesion.sessionId || (sesion.session && sesion.session.sessionId) || sesion.value?.sessionId;
  if (!id) throw new Error("geckodriver no devolvió sessionId: " + JSON.stringify(sesion).slice(0, 300));
  const S = "/session/" + id;
  await wd("POST", S + "/timeouts", { script: 180000, "page load": 180000 });
  const js = async (expresion, args = []) =>
    wd("POST", S + "/execute/sync", { script: expresion, args });

  // WebDriver BiDi conserva los errores de consola de módulos durante la carga inicial, antes de
  // que el arnés pueda ejecutar window.onerror. Son diagnósticos; no cambian la página ni
  // convierten una carga rota en una aprobación.
  const logsFirefox = [];
  const bidiUrl = sesion.capabilities && sesion.capabilities.webSocketUrl;
  let bidi = null;
  if (bidiUrl && typeof WebSocket === "function") {
    bidi = new WebSocket(bidiUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("WebDriver BiDi no abrió")), 5000);
      bidi.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
      bidi.addEventListener("error", () => { clearTimeout(timer); reject(new Error("WebDriver BiDi falló al abrir")); }, { once: true });
    });
    let respuestaSuscripcion;
    const recibida = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("WebDriver BiDi no confirmó la suscripción")), 5000);
      bidi.addEventListener("message", function esperarConfirmacion(evento) {
        let mensaje;
        try { mensaje = JSON.parse(evento.data); } catch (e) { return; }
        if (mensaje.id !== 1) return;
        bidi.removeEventListener("message", esperarConfirmacion);
        clearTimeout(timer);
        if (mensaje.error) reject(new Error(mensaje.message || mensaje.error));
        else resolve(mensaje);
      });
    });
    bidi.addEventListener("message", (evento) => {
      let mensaje;
      try { mensaje = JSON.parse(evento.data); } catch (e) { return; }
      if (mensaje.method === "log.entryAdded") {
        const detalle = mensaje.params || {};
        logsFirefox.push({ method: mensaje.method, text: detalle.text || detalle.exception?.text || "",
          level: detalle.level || "", source: detalle.source?.realm || detalle.source?.context || "" });
      }
    });
    bidi.send(JSON.stringify({ id: 1, method: "session.subscribe",
      params: { events: ["log.entryAdded"] } }));
    respuestaSuscripcion = await recibida;
    void respuestaSuscripcion;
  }

  await wd("POST", S + "/url", { url: URL_PAGINA });
  let estado = null;
  for (let i = 0; i < 80; i++) {
    try {
      estado = await js(`return {
        // WebDriver ejecuta el cuerpo en su propio wrapper. Firefox no siempre resuelve las
        // propiedades de Window como identificadores léxicos (correr, hospedador); usa
        // explícitamente la superficie pública que pestana.js instala en window.
        listo: !!document.getElementById("codigo") && typeof window.correr === "function" &&
          !!window.hospedador,
        aislada: crossOriginIsolated,
        controlado: !!navigator.serviceWorker.controller,
        recarga: sessionStorage.getItem("apkc-coi-reintento")
      }`);
      if (estado.listo && estado.aislada) break;
    } catch (e) { /* aún carga o se está recargando */ }
    await esperar(500);
  }
  comprueba("Firefox se recargó sola y el SW le dio crossOriginIsolated",
    estado && estado.listo && estado.aislada && estado.controlado && estado.recarga === "1",
    JSON.stringify(estado));
  if (!estado || !estado.listo) {
    console.error("Firefox no expuso la API de inicio; errores del navegador: " +
      JSON.stringify(logsFirefox).slice(0, 4000));
    throw new Error("el módulo principal no terminó de instalar window.correr/window.hospedador");
  }
  comprueba("el arnés instrumenta WebSocket y fetch en Firefox", await js(INSTRUMENTAR_RED) === true);

  const opfs = await js(`return (async () => {
    const h = window.hospedador;
    if (!h) throw new Error("window.hospedador aún no está disponible");
    const a = new Uint8Array([7, 8, 9]);
    const r = await h.escribir("/sdk/prueba-firefox.bin", a);
    const leido = await h.leer("/sdk/prueba-firefox.bin");
    await h.limpiar("/sdk/prueba-firefox.bin");
    return { escrito: r.tipo, bytes: leido.bytes ? leido.bytes.length : 0 };
  })()`);
  comprueba("el worker escribe y lee OPFS en Firefox", opfs.bytes === 3, JSON.stringify(opfs));

  // La aceptación del inventario usa APKs first-party de este mismo gate. Cada una entra por el
  // selector normal (FileList + change); no llama al helper de registro ni a refrescos manuales.
  const selfBytes = fs.readFileSync(FIXTURE_SELF);
  const twinBytes = fs.readFileSync(FIXTURE_TWIN);
  const sha = (b) => {
    const h = createHash("sha256").update(b).digest("hex");
    return h;
  };
  const selfSha = sha(selfBytes), twinSha = sha(twinBytes);
  const readGuest = () => js(`return (()=>{const m=window.PREVIA_PANEL.modeloCrudo();const texts=[],seen=new Set();
    const walk=n=>{if(!n||seen.has(n))return;seen.add(n);for(const t of [n.texto,n.textoDinamico])if(typeof t==="string"&&t)texts.push(t);
    for(const h of n.hijos||[])walk(h)};walk(m?.raiz);return {package:m?.paquete||"",texts}})()`);
  const waitGuest = async (packageName, count) => {
    let last;
    for (let i=0;i<100;i++) {
      last=await readGuest();
      if(last.package===packageName&&last.texts.some(t=>t.includes(`COUNT=${count}|`))) return last;
      await esperar(100);
    }
    return last;
  };
  const defaultAppIcon = () => js(`return (()=>{const m=window.PREVIA_PANEL.modeloCrudo();const found=[];const seen=new Set();
    const walk=n=>{if(!n||typeof n!=="object"||seen.has(n))return;seen.add(n);
      if(n.imagen?.nombre==="android:mipmap/sym_def_app_icon")found.push(n.imagen);
      for(const v of Object.values(n))if(v&&typeof v==="object")walk(v)};walk(m);
    const i=found[0];if(!i)return {found:found.length,package:m?.paquete||""};
    const alpha=(x,y)=>parseInt(i.pixeles[y*i.muestraAncho+x].slice(-2),16);
    return {found:found.length,package:m?.paquete||"",ancho:i.ancho,alto:i.alto,muestraAncho:i.muestraAncho,
      muestraAlto:i.muestraAlto,pixels:i.pixeles.length,corner:alpha(0,0),center:alpha(32,32),unique:new Set(i.pixeles).size}})()`);
  const waitDefaultAppIcon = async () => {
    let icon;
    for(let i=0;i<60;i++){icon=await defaultAppIcon();if(icon.found)return icon;await esperar(100)}
    return icon;
  };
  const readInventory = () => js(`return (async()=>{const b=await window.hospedador.bytes("/sdk/instaladas/compartido/manifiesto.json");
    return b?JSON.parse(new TextDecoder().decode(b)):null})()`);
  const getRows = () => js(`return (()=>{const p=s=>Array.from(document.querySelectorAll(s+" button[data-paquete]"),b=>b.dataset.paquete).sort();
    return {editor:p("#editor-apps-lista"),pantalla:p("#lado-apps-lista"),apps:p("#apps-lista")}})()`);
  const waitRows = async (expected) => {
    const target=[...expected].sort();let current;
    for(let i=0;i<80;i++){current=await getRows();if([current.editor,current.pantalla,current.apps].every(x=>JSON.stringify(x)===JSON.stringify(target)))return current;await esperar(100)}
    return current;
  };
  const importThroughSelector = async (bytes, name) => js(`return (()=>{const input=document.getElementById("abrir-paquete-emulador");
    if(!input)return false;const data=new DataTransfer();data.items.add(new File([new Uint8Array(${JSON.stringify([...bytes])})],${JSON.stringify(name)},
    {type:"application/vnd.android.package-archive"}));input.files=data.files;input.dispatchEvent(new Event("change",{bubbles:true}));return true})()`);
  const initialInventory = await readInventory();
  const initialStable = await js(`return (async()=>{const b=await window.hospedador.bytes("/sdk/ultimo.apk");const m=await window.hospedador.bytes("/sdk/ultimo.json");return {bytes:b?.byteLength||b?.length||0,meta:!!m}})()`);
  const clean = (!initialInventory || initialInventory.apps?.length===0) && initialStable.bytes===0 && !initialStable.meta;
  comprueba("Firefox inventory starts empty without a seeded last APK", clean,
    JSON.stringify({ apps:initialInventory?.apps?.length||0, last:initialStable }));
  const importedSelf = await importThroughSelector(selfBytes,"inventory-self.apk");
  const selfModel = await waitGuest("com.ejemplo.notas",1);
  const selfInventory = await readInventory();
  const selfRows = await waitRows(["com.ejemplo.notas"]);
  const selfRecord = selfInventory?.apps?.find(x=>x.paquete==="com.ejemplo.notas");
  const selfAccepted = importedSelf && selfRecord?.sha256===selfSha && selfRecord?.bytes===selfBytes.length &&
    selfModel?.texts.some(t=>t.includes("COUNT=1|com.ejemplo.notas:Notas")) &&
    [selfRows.editor,selfRows.pantalla,selfRows.apps].every(x=>JSON.stringify(x)===JSON.stringify(["com.ejemplo.notas"]));
  comprueba("Firefox normal selector import registers exact bytes before first onCreate and shows one row on both surfaces",
    !!selfAccepted,JSON.stringify({ importedSelf,selfSha,selfRecord,model:selfModel,rows:selfRows }));
  const icon=await waitDefaultAppIcon();
  comprueba("Firefox renders the API 34 adaptive default app icon through PackageManager.loadIcon",
    icon.package==="com.ejemplo.notas"&&icon.found>=1&&icon.ancho===108&&icon.alto===108&&
      icon.muestraAncho===64&&icon.muestraAlto===64&&icon.pixels===4096&&icon.corner===0&&icon.center===255&&icon.unique>=100,
    JSON.stringify(icon));

  const importedTwin = await importThroughSelector(twinBytes,"inventory-twin.apk");
  const twinModel = await waitGuest("com.hola.apkcstudio",2);
  const bothInventory = await readInventory();
  const bothRows = await waitRows(["com.ejemplo.notas","com.hola.apkcstudio"]);
  const twoLine = twinModel?.texts.find(t=>t.includes("COUNT=2|")) || "";
  const packageManagerRows = twoLine.split("|").slice(1).sort();
  const bothAccepted = importedTwin && bothInventory?.apps?.length===2 &&
    bothInventory.apps.find(x=>x.paquete==="com.hola.apkcstudio")?.sha256===twinSha &&
    JSON.stringify(packageManagerRows)===JSON.stringify(["com.ejemplo.notas:Notas","com.hola.apkcstudio:Notas"]) &&
    [bothRows.editor,bothRows.pantalla,bothRows.apps].every(x=>JSON.stringify(x)===JSON.stringify(["com.ejemplo.notas","com.hola.apkcstudio"]));
  comprueba("Firefox two-package inventory preserves equal labels and one row per package",
    !!bothAccepted,JSON.stringify({ twinSha,packageManagerRows,model:twinModel,rows:bothRows,apps:bothInventory?.apps?.map(x=>x.paquete) }));

  const stableHash = await js(`return (async()=>{const b=await window.hospedador.bytes("/sdk/ultimo.apk");const m=await window.hospedador.bytes("/sdk/ultimo.json");
    const h=b&&await crypto.subtle.digest("SHA-256",b);return {sha:h&&[...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,"0")).join(""),meta:m&&JSON.parse(new TextDecoder().decode(m)),bytes:b?.byteLength||b?.length||0}})()`);
  comprueba("Firefox last APK is the exact imported twin",stableHash.sha===twinSha&&stableHash.meta?.sha256===twinSha&&stableHash.bytes===twinBytes.length,
    JSON.stringify(stableHash));

  const beforeUse=await js(`return window.PREVIA_PANEL.estado().instanciasWasm`);
  await js(`return document.getElementById("previa-usar-ultima")?.click()`);
  await waitGuest("com.hola.apkcstudio",2);
  const waitInstances=async previous=>{let n=Number(await js(`return window.PREVIA_PANEL.estado().instanciasWasm`))||0;
    for(let i=0;i<80&&n<=previous;i++){await esperar(100);n=Number(await js(`return window.PREVIA_PANEL.estado().instanciasWasm`))||0}return n};
  const afterUse=await waitInstances(beforeUse);
  await js(`return document.getElementById("previa-energia")?.click()`);
  const poweredOff=await js(`return document.getElementById("previa-energia")?.getAttribute("aria-pressed")`);
  await esperar(100);
  const beforePowerOn=Number(await js(`return window.PREVIA_PANEL.estado().instanciasWasm`))||0;
  await js(`return document.getElementById("previa-energia")?.click()`);
  await waitGuest("com.hola.apkcstudio",2);
  const afterPowerOn=await waitInstances(beforePowerOn);
  const beforeRestart=afterPowerOn;
  await js(`return document.getElementById("previa-reiniciar")?.click()`);
  await waitGuest("com.hola.apkcstudio",2);
  const afterRestart=await waitInstances(beforeRestart);
  comprueba("Firefox Use last/power/restart each instantiate the exact imported latest APK",
    poweredOff==="false"&&afterUse>beforeUse&&afterPowerOn>beforePowerOn&&afterRestart>beforeRestart,
    JSON.stringify({poweredOff,instances:[beforeUse,afterUse,afterPowerOn,afterRestart],sha:stableHash.sha}));

  await js(`return setTimeout(()=>location.reload(),0)`);
  await esperar(250);
  let readyAfterReload=null;
  for(let i=0;i<80;i++){try{readyAfterReload=await js(`return {app:!!(window.PREVIA_PANEL&&window.hospedador),isolated:crossOriginIsolated,controlled:!!navigator.serviceWorker.controller}`);
    if(readyAfterReload.app&&readyAfterReload.isolated&&readyAfterReload.controlled)break}catch{}await esperar(250)}
  const afterReloadStable=await js(`return (async()=>{const b=await window.hospedador.bytes("/sdk/ultimo.apk");const m=await window.hospedador.bytes("/sdk/ultimo.json");
    const h=b&&await crypto.subtle.digest("SHA-256",b);return {sha:h&&[...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,"0")).join(""),meta:m&&JSON.parse(new TextDecoder().decode(m)),bytes:b?.byteLength||b?.length||0}})()`);
  await js(`return document.getElementById("previa-usar-ultima")?.click()`);
  const afterReloadModel=await waitGuest("com.hola.apkcstudio",2);
  const rowsAfterReload=await waitRows(["com.ejemplo.notas","com.hola.apkcstudio"]);
  comprueba("Firefox reload keeps exact bytes, rows and normal service worker, then Use last works",
    readyAfterReload?.controlled&&afterReloadStable.sha===twinSha&&afterReloadStable.meta?.sha256===twinSha&&
      afterReloadStable.bytes===twinBytes.length&&afterReloadModel?.package==="com.hola.apkcstudio"&&
      [rowsAfterReload.editor,rowsAfterReload.pantalla].every(x=>JSON.stringify(x)===JSON.stringify(["com.ejemplo.notas","com.hola.apkcstudio"])),
    JSON.stringify({readyAfterReload,afterReloadStable,model:afterReloadModel,rows:rowsAfterReload}));

  // El servidor de desarrollo sirve el jar en /android-jar del mismo origen; así no hay que
  // meter 26 MB en base64 por el protocolo de WebDriver, que se ahoga con ese cuerpo.
  const Jur = await js(`return (async () => {
    await window.ponerJarDeUrl("/android-jar");
    const aviso = document.getElementById("estado-jar");
    for (let i = 0; i < 120; i++) {
      if (/android\\.jar listo/.test(aviso.textContent)) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    const bytes = await window.hospedador.bytes("/sdk/android.jar");
    return { bytes: bytes ? bytes.length : 0 };
  })()`);
  comprueba("el android.jar entra en OPFS en Firefox", Jur.bytes > 1000000, JSON.stringify(Jur));

  const compilado = await js(`return (async () => {
    const h = window.hospedador;
    await h.limpiar("/proyecto");
    await window.correr(["create", "/proyecto"]);
    await window.compilarDebug();
    const apk = await h.bytes("/proyecto/build/app.apk");
    return { bytes: apk ? apk.length : 0,
      veredicto: document.getElementById("estado-verificacion").textContent };
  })()`);
  comprueba("compila y firma entero en Firefox",
    compilado.bytes > 5000 && /v1 \(JAR signing\): ok/.test(compilado.veredicto),
    JSON.stringify(compilado).slice(0, 240));

  // `__redAjena` ve los sockets y los fetch que hicimos en las acciones anteriores; Resource
  // Timing cubre las peticiones HTTP de la carga inicial, que ocurrieron antes de inyectar.
  const red = await js(`return {
    ajena: window.__redAjena || [],
    cargas: performance.getEntriesByType("resource").map((e) => e.name)
  }`);
  const fuera = [...(red.ajena || []), ...(red.cargas || [])].filter(esAjena);
  comprueba("Firefox no pide nada fuera del origen", fuera.length === 0,
    JSON.stringify([...new Set(fuera)].slice(0, 4)));

  await wd("DELETE", S);
  try { if (bidi) bidi.close(); } catch (e) { /* sesión ya cerrada */ }
  console.log(hechos + " comprobaciones bien, " + fallos + " mal");
  process.exit(fallos ? 1 : 0);
})().catch((e) => {
  console.error("la prueba no terminó: " + (e && e.message ? e.message : String(e)));
  process.exit(1);
});
