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
const FIXTURE_SHARE_A = process.env.APK_FIXTURE_SHARE_A || "";
const FIXTURE_SHARE_B = process.env.APK_FIXTURE_SHARE_B || "";
const PUERTO = Number(process.env.SITIO_SERVIDOR_PORT || 8796);
const DRIVER_PORT = Number(process.env.GECKODRIVER_PORT || 4455);
const BASE = `http://127.0.0.1:${DRIVER_PORT}`;
const URL_PAGINA = `http://127.0.0.1:${PUERTO}/index.html`;
// El fallback es disco: /tmp es tmpfs con cuota y falla aunque df muestre espacio libre.
const TMP = process.env.PREFIX ? process.env.PREFIX + "/tmp"
  : path.join(process.env.HOME || os.homedir(), ".cache", "apkc-web", "firefox");
fs.mkdirSync(TMP, { recursive: true });
const DOWNLOADS=path.join(TMP,"firefox-downloads");fs.rmSync(DOWNLOADS,{recursive:true,force:true});fs.mkdirSync(DOWNLOADS,{recursive:true});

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
if (!FIXTURE_SHARE_A || !fs.existsSync(FIXTURE_SHARE_A)) falta("APK_FIXTURE_SHARE_A con la APK sintética alpha FileProvider");
if (!FIXTURE_SHARE_B || !fs.existsSync(FIXTURE_SHARE_B)) falta("APK_FIXTURE_SHARE_B con la APK sintética beta FileProvider");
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
        "moz:firefoxOptions": { binary: FIREFOX, args: ["-headless"], prefs: {
          "browser.download.folderList":2,"browser.download.dir":DOWNLOADS,
          "browser.helperApps.neverAsk.saveToDisk":"application/vnd.android.package-archive,application/octet-stream",
          "browser.download.manager.showWhenStarting":false,"browser.download.alwaysOpenPanel":false,
        } },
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

  const wisp = await js(`return (() => {
    const campo = document.getElementById("vista-red-url");
    const dialogo = document.getElementById("wisp-general-aviso");
    const cancelar = document.getElementById("wisp-general-cancelar");
    const host = window.hospedador;
    if (!campo || !dialogo || !cancelar || !host) return { disponible: false };
    const clave = "apkc-studio/wisp/general";
    const decisionAntes = localStorage.getItem(clave);
    const urlAntes = campo.value;
    const ejecutarAntes = host.ejecutar;
    const wispAntes = host.wispLlamar;
    const reposoAntes = host.wispEnReposo;
    let llamadas = 0;
    try {
      localStorage.removeItem(clave);
      host.ejecutar = function(argv, ...args) {
        if (Array.isArray(argv) && String(argv[0] || "").startsWith("wisp")) llamadas++;
        return ejecutarAntes.call(this, argv, ...args);
      };
      host.wispLlamar = function(...args) { llamadas++; return wispAntes.apply(this, args); };
      host.wispEnReposo = function(...args) { llamadas++; return reposoAntes.apply(this, args); };
      document.getElementById("previa-abrir-wisp")?.click();
      campo.value = "https://example.com/";
      document.getElementById("vista-pedir-red")?.click();
      const pideConsentimiento = dialogo.open && /Antes de dar acceso general a internet/.test(
        document.getElementById("wisp-general-titulo")?.textContent || "");
      const antesAceptar = llamadas;
      if (dialogo.open) cancelar.click();
      return { disponible: true, pideConsentimiento, antesAceptar, despuesCancelar: llamadas,
        dialogoCerrado: !dialogo.open };
    } finally {
      host.ejecutar = ejecutarAntes; host.wispLlamar = wispAntes; host.wispEnReposo = reposoAntes;
      if (decisionAntes === null) localStorage.removeItem(clave);
      else localStorage.setItem(clave, decisionAntes);
      campo.value = urlAntes;
      if (dialogo.open) cancelar.click();
      document.querySelector('button[data-vista="pestana"]')?.click();
    }
  })()`);
  comprueba("Firefox muestra el consentimiento WISP sin iniciar una petición ni comando antes de aceptar",
    wisp.disponible && wisp.pideConsentimiento && wisp.antesAceptar === 0 &&
      wisp.despuesCancelar === 0 && wisp.dialogoCerrado, JSON.stringify(wisp));

  // La aceptación del inventario usa APKs first-party de este mismo gate. Cada una entra por el
  // selector normal (FileList + change); no llama al helper de registro ni a refrescos manuales.
  const selfBytes = fs.readFileSync(FIXTURE_SELF);
  const twinBytes = fs.readFileSync(FIXTURE_TWIN);
  const shareABytes=fs.readFileSync(FIXTURE_SHARE_A),shareBBytes=fs.readFileSync(FIXTURE_SHARE_B);
  const sha = (b) => {
    const h = createHash("sha256").update(b).digest("hex");
    return h;
  };
  const selfSha = sha(selfBytes), twinSha = sha(twinBytes),shareASha=sha(shareABytes),shareBSha=sha(shareBBytes);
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

  const importedShareA=await importThroughSelector(shareABytes,"synthetic-share-alpha.apk");
  let shareManifestA=await readInventory();
  for(let i=0;i<120&&!shareManifestA?.apps?.some(x=>x.paquete==="org.apkc.synthetic.alpha"&&x.sha256===shareASha);i++){
    await esperar(100);shareManifestA=await readInventory();
  }
  const importedShareB=await importThroughSelector(shareBBytes,"synthetic-share-beta.apk");
  let shareInventory=await readInventory();
  for(let i=0;i<120&&!(shareInventory?.apps?.some(x=>x.paquete==="org.apkc.synthetic.alpha"&&x.sha256===shareASha)&&
      shareInventory?.apps?.some(x=>x.paquete==="org.apkc.synthetic.beta"&&x.sha256===shareBSha));i++){await esperar(100);shareInventory=await readInventory()}
  const shareRows=await waitRows(["com.ejemplo.notas","com.hola.apkcstudio","org.apkc.synthetic.alpha","org.apkc.synthetic.beta"]);
  const shareRecordA=shareInventory?.apps?.find(x=>x.paquete==="org.apkc.synthetic.alpha");
  const shareRecordB=shareInventory?.apps?.find(x=>x.paquete==="org.apkc.synthetic.beta");
  const sharesInstalled=importedShareA&&importedShareB&&shareRecordA?.sha256===shareASha&&shareRecordB?.sha256===shareBSha&&
    shareRecordA?.nombre==="Synthetic APK Share"&&shareRecordB?.nombre==="Synthetic APK Share"&&shareASha!==shareBSha&&
    [shareRows.editor,shareRows.pantalla,shareRows.apps].every(x=>JSON.stringify(x)===JSON.stringify([
      "com.ejemplo.notas","com.hola.apkcstudio","org.apkc.synthetic.alpha","org.apkc.synthetic.beta"].sort()));
  comprueba("Firefox imports two equal-label FileProvider APKs sequentially as distinct exact package bytes",
    !!sharesInstalled&&shareManifestA?.apps?.some(x=>x.paquete==="org.apkc.synthetic.alpha"&&x.sha256===shareASha),
    JSON.stringify({shareASha,shareBSha,shareManifestA,shareRecordA,shareRecordB,rows:shareRows}));

  const waitPackage=async p=>{let m;for(let i=0;i<120;i++){m=await js("return PREVIA_PANEL.modeloCrudo()?.paquete||''");if(m===p)return true;await esperar(100)}return false};
  const openPackage=async p=>{
    await js(`return document.querySelector('.actividad [data-vista="apps"]')?.click()`);
    const opened=await js(`return (()=>{const b=[...document.querySelectorAll('#apps-lista button[data-paquete]')].find(x=>x.dataset.paquete===arguments[0]);if(!b)return false;b.click();return true})()`,[p]);
    return !!opened&&await waitPackage(p);
  };
  // A package's model identity becomes visible before its first Activity has
  // finished inflating and painting. Wait for the actual FileProvider control
  // in both authoritative and painted trees; do not mistake a too-early test
  // lookup for a delivered guest tap.
  const waitGuestControl=async(packageName,text)=>{
    let state;
    for(let i=0;i<120;i++){
      state=await js(`return (()=>{const m=PREVIA_PANEL.modeloCrudo(),s=PREVIA_PANEL.estado(),c=document.getElementById('vista-previa');
        const has=(root)=>{const seen=new Set();let found=false;const walk=n=>{if(!n||typeof n!=='object'||seen.has(n))return;seen.add(n);
          if((n.textoDinamico??n.texto)===arguments[0])found=true;for(const h of n.hijos||[])walk(h)};walk(root?.raiz||root);return found};
        const painted=c?.__modeloPintado;
        return {package:m?.paquete||'',phase:s?.fase||'',visible:!!s?.visible,occupied:!!s?.ocupada,
          raw:has(m),painted:has(painted),sameModel:!!m&&s?.modelo===m,canvasVisible:!!c&&!c.hidden&&!!c.getClientRects().length}})()`,[text]);
      if(state.package===packageName&&state.phase==='lista'&&state.visible&&!state.occupied&&state.raw&&state.painted&&state.sameModel&&state.canvasVisible)
        return {...state,ready:true};
      await esperar(100);
    }
    return {...(state||{}),ready:false};
  };
  const clickGuestText=async text=>{
    const position=await js(`return (async s=>{const m=PREVIA_PANEL.modeloCrudo();if(!m)return null;
      const seen=new Set();let target=null;const walk=n=>{if(!n||seen.has(n))return;seen.add(n);if((n.textoDinamico??n.texto)===s)target=n;for(const h of n.hijos||[])walk(h)};walk(m.raiz);
      if(!target)return null;const v=await import('./vista-previa.js'),candidates=[];
      for(const id of ['vista-previa','previa-lateral-canvas']){const c=document.getElementById(id),e=c?.__espacio,b=c?.getBoundingClientRect();
        if(!c||!e||!b||!c.getClientRects().length||!(b.width>0&&b.height>0)||getComputedStyle(c).visibility==='hidden'||getComputedStyle(c).pointerEvents==='none')continue;
        const r=v.rectsEscalados(c.__modeloPintado||m,e.ancho,e.alto).find(x=>x.id===target.id);if(!r)continue;
        const x=b.left+(r.x+r.ancho/2)*b.width/e.ancho,y=b.top+(r.y+r.alto/2+(c.__bajada||0))*b.height/e.alto,top=document.elementFromPoint(x,y);
        candidates.push({x:Math.round(x),y:Math.round(y),canvas:id,topmost:top===c,hit:top?.id||top?.className||top?.tagName||null});}
      return candidates.find(x=>x.topmost)||candidates[0]||null})(arguments[0])`,[text]);
    if(!position)return false;
    const before=await js(`return PREVIA_PANEL.estado().pulsos.length`);
    await wd("POST",S+"/actions",{actions:[{type:"pointer",id:"share-pointer",parameters:{pointerType:"mouse"},actions:[
      {type:"pointerMove",x:position.x,y:position.y,duration:0},{type:"pointerDown",button:0},{type:"pointerUp",button:0}]}]});
    let after=before;for(let i=0;i<40;i++){after=await js(`return PREVIA_PANEL.estado().pulsos.length`);if(after>before)break;await esperar(100)}
    return {accepted:after>before,position,before,after,package:await js(`return PREVIA_PANEL.modeloCrudo()?.paquete||''`)};
  };
  const waitSharePanel=async name=>{let panel;for(let i=0;i<120;i++){
    panel=await js(`return (()=>{const p=document.querySelector('[data-apkc-archivo-compartido]');return p&&!p.hidden?
      {name:p.querySelector('bdi')?.textContent||'',status:p.querySelector('[role=status]')?.textContent||'',buttons:[...p.querySelectorAll('button')].map(b=>b.textContent)}:null})()`);
    if(panel)return panel;await esperar(100)}return panel};
  const clickCss=async selector=>{const el=await wd("POST",S+"/element",{using:"css selector",value:selector});
    await wd("POST",S+"/element/"+el["element-6066-11e4-a52e-4f735466cecf"]+"/click",{});};
  const waitPanelClosed=async()=>{for(let i=0;i<100;i++){const closed=await js(`return (()=>{const p=document.querySelector('[data-apkc-archivo-compartido]');return !p||p.hidden})()`);if(closed)return true;await esperar(100)}return false};
  const downloadShare=async(expectedName,expectedHash,expectedSize)=>{
    await clickCss('[data-apkc-archivo-compartido] button:first-of-type');
    let prepared=null;for(let i=0;i<100;i++){prepared=await js(`return (()=>{const p=document.querySelector('[data-apkc-archivo-compartido]');return p&&!p.hidden?
      {buttons:[...p.querySelectorAll('button')].map(b=>b.textContent),status:p.querySelector('[role=status]')?.textContent||''}:null})()`);
      if(prepared?.buttons.includes('Guardar archivo'))break;await esperar(100)}
    if(!prepared?.buttons.includes('Guardar archivo'))return {ok:false,stage:"prepare",prepared};
    for(const f of fs.readdirSync(DOWNLOADS))fs.rmSync(path.join(DOWNLOADS,f),{recursive:true,force:true});
    await clickCss('[data-apkc-archivo-compartido] button:first-of-type');
    let files=[],filename="",bytes=Buffer.alloc(0),actualHash="";
    for(let i=0;i<180;i++){
      files=fs.readdirSync(DOWNLOADS).filter(x=>!x.endsWith('.part')&&!x.endsWith('.tmp'));
      if(files.length===1){filename=files[0];bytes=fs.readFileSync(path.join(DOWNLOADS,filename));actualHash=sha(bytes);
        if(filename===expectedName&&bytes.length===expectedSize&&actualHash===expectedHash)break;}
      await esperar(100);
    }
    const exact=files.length===1&&filename===expectedName&&bytes.length===expectedSize&&actualHash===expectedHash;
    await clickCss('[data-apkc-archivo-compartido] button:last-of-type');await waitPanelClosed();
    return {ok:exact,filename,bytes:bytes.length,sha256:actualHash};
  };
  let openedA=await openPackage("org.apkc.synthetic.alpha");
  const readyA=openedA&&await waitGuestControl("org.apkc.synthetic.alpha","Share installed APK");
  let tappedA=readyA?.ready&&await clickGuestText("Share installed APK");
  let cancelledOffer=await waitSharePanel("alpha offer before cancel");
  const cancelReady=cancelledOffer?.name==="alpha.apk";
  const noAutoTransfer=fs.readdirSync(DOWNLOADS).length===0;
  if(cancelReady){await clickCss('[data-apkc-archivo-compartido] button:last-of-type');await waitPanelClosed();}
  const reopened=tappedA?.accepted&&await clickGuestText("Share installed APK");
  const reopenedOffer=await waitSharePanel("alpha offer after cancel/reopen");
  const alphaDownload=reopenedOffer?.name==="alpha.apk"?await downloadShare("alpha.apk",shareASha,shareABytes.length):{ok:false,stage:"offer",reopenedOffer};
  comprueba("Firefox FileProvider chooser cancel/reopen downloads exact APK A bytes only after consent",!!sharesInstalled&&openedA&&readyA?.ready&&tappedA?.accepted&&cancelReady&&
    noAutoTransfer&&reopened?.accepted&&alphaDownload.ok,JSON.stringify({openedA,readyA,tappedA,cancelReady,noAutoTransfer,reopened,reopenedOffer,alphaDownload}));
  const openedB=await openPackage("org.apkc.synthetic.beta"),readyB=openedB&&await waitGuestControl("org.apkc.synthetic.beta","Share installed APK"),
    tappedB=readyB?.ready&&await clickGuestText("Share installed APK");
  const offerB=tappedB?.accepted&&await waitSharePanel("beta offer");
  const betaDownload=offerB?.name==="beta.apk"?await downloadShare("beta.apk",shareBSha,shareBBytes.length):{ok:false,stage:"offer",offerB};
  comprueba("Firefox A→B chooser transition downloads exact B bytes without cross-package data",!!openedB&&readyB?.ready&&tappedB?.accepted&&
    offerB?.name==="beta.apk"&&betaDownload.ok,JSON.stringify({openedB,readyB,tappedB,offerB,betaDownload}));
  const reopenedA=await openPackage("org.apkc.synthetic.alpha"),tappedAgain=reopenedA&&await clickGuestText("Share installed APK");
  const offerAgain=tappedAgain?.accepted&&await waitSharePanel("alpha after beta");
  const alphaAgain=offerAgain?.name==="alpha.apk"?await downloadShare("alpha.apk",shareASha,shareABytes.length):{ok:false,stage:"offer",offerAgain};
  comprueba("Firefox A→B→A chooser order preserves each package's exact signed bytes",!!reopenedA&&tappedAgain?.accepted&&
    offerAgain?.name==="alpha.apk"&&alphaAgain.ok,JSON.stringify({reopenedA,tappedAgain,offerAgain,alphaAgain}));

  const stableHash = await js(`return (async()=>{const b=await window.hospedador.bytes("/sdk/ultimo.apk");const m=await window.hospedador.bytes("/sdk/ultimo.json");
    const h=b&&await crypto.subtle.digest("SHA-256",b);return {sha:h&&[...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,"0")).join(""),meta:m&&JSON.parse(new TextDecoder().decode(m)),bytes:b?.byteLength||b?.length||0}})()`);
  comprueba("Firefox last APK is the exact imported beta share APK",stableHash.sha===shareBSha&&stableHash.meta?.sha256===shareBSha&&stableHash.bytes===shareBBytes.length,
    JSON.stringify(stableHash));

  const beforeUse=await js(`return window.PREVIA_PANEL.estado().instanciasWasm`);
  await js(`return document.getElementById("previa-usar-ultima")?.click()`);
  await waitGuest("org.apkc.synthetic.beta");
  const waitInstances=async previous=>{let n=Number(await js(`return window.PREVIA_PANEL.estado().instanciasWasm`))||0;
    for(let i=0;i<80&&n<=previous;i++){await esperar(100);n=Number(await js(`return window.PREVIA_PANEL.estado().instanciasWasm`))||0}return n};
  const afterUse=await waitInstances(beforeUse);
  await js(`return document.getElementById("previa-energia")?.click()`);
  const poweredOff=await js(`return document.getElementById("previa-energia")?.getAttribute("aria-pressed")`);
  await esperar(100);
  const beforePowerOn=Number(await js(`return window.PREVIA_PANEL.estado().instanciasWasm`))||0;
  await js(`return document.getElementById("previa-energia")?.click()`);
  await waitGuest("org.apkc.synthetic.beta");
  const afterPowerOn=await waitInstances(beforePowerOn);
  const beforeRestart=afterPowerOn;
  await js(`return document.getElementById("previa-reiniciar")?.click()`);
  await waitGuest("org.apkc.synthetic.beta");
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
  comprueba("Firefox reload keeps exact bytes, four rows and normal service worker, then Use last works",
    readyAfterReload?.controlled&&afterReloadStable.sha===shareBSha&&afterReloadStable.meta?.sha256===shareBSha&&
      afterReloadStable.bytes===shareBBytes.length&&afterReloadModel?.package==="org.apkc.synthetic.beta"&&
      [rowsAfterReload.editor,rowsAfterReload.pantalla,rowsAfterReload.apps].every(x=>JSON.stringify(x)===JSON.stringify([
        "com.ejemplo.notas","com.hola.apkcstudio","org.apkc.synthetic.alpha","org.apkc.synthetic.beta"].sort())),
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

  // HotSwap de código y recursos sobre un contador nuevo. Cada edición entra por el editor,
  // cada build por el botón real y cada incremento por un click W3C sobre el canvas visible.
  // No se llama a PREVIA_PANEL.intercambiar* ni a compilarDebug como atajo de prueba.
  await js(`return (()=>{window.__hsOrders=[];const original=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(m,...rest){if(m?.tipo==='ejecutar'&&m.argv?.[0]==='preview')
      window.__hsOrders.push(m.argv.filter(x=>typeof x==='string'&&(x.startsWith('--')||x.startsWith('previa-'))));
      return original.call(this,m,...rest)};return true})()`);
  await js(`return document.querySelector('.pestana-vista[data-vista="crear"]')?.click()`);
  const abrirHotSwap = await js(`return (()=>{
    const f=document.querySelector('#form [name="name"]');
    const p=document.querySelector('#form [name="package"]');
    const t=document.getElementById('plantilla');
    const b=document.getElementById('crear-proyecto');
    if(!f||!p||!t||!b)return false;
    f.value='HotSwap Firefox';p.value='com.clayton.hotswap';t.value='contador';b.click();return true;
  })()`);
  let creada=false;
  for(let i=0;i<100;i++){
    creada=await js(`return document.body.dataset.vista==='pestana'&&!!document.getElementById('codigo')`);
    if(creada)break;await esperar(100);
  }
  comprueba("Firefox creates the HotSwap counter through the project form",!!abrirHotSwap&&creada);
  const javaHot="/proyecto/src/com/clayton/hotswap/MainActivity.java";
  const xmlHot="/proyecto/res/layout/main.xml";
  const abrirEditor=async ruta=>{
    // El clic del emulador cambia la pestaña visible a Vista. Volver a Editor por su control
    // real antes de abrir el fichero evita leer el buffer oculto/anterior de `#codigo`.
    await js(`return document.querySelector('.pestana-vista[data-vista="pestana"]')?.click()`);
    await js(`return (async p=>{await window.abrir(p);return true})(arguments[0])`,[ruta]);
    for(let i=0;i<100;i++){
      const visible=await js(`return document.getElementById('codigo')?.offsetParent!==null`);
      if(visible)break;await esperar(100);
    }
    const value=await js(`return document.getElementById('codigo')?.value||''`);
    return value;
  };
  const editarYGuardar=async(ruta,antes,despues)=>{
    const old=await abrirEditor(ruta);
    if(!old.includes(antes))return {ok:false,old:old.slice(0,240)};
    const nuevo=old.replace(antes,despues);
    // WebDriver coloca el texto en `arguments[0]`; invocar la flecha sin ese argumento asignaba
    // el literal "undefined" al textarea y pisaba la fuente pese a que guardar() terminaba bien.
    await js(`return (s=>{const e=document.getElementById('codigo');e.value=s;e.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:null}));document.getElementById('guardar-fichero').click();return true})(arguments[0])`,[nuevo]);
    let guardado="",persistido=false;
    for(let i=0;i<100;i++){
      guardado=await js(`return document.getElementById('codigo')?.value||''`);
      persistido=await js(`return (async (p,esperado)=>{const b=await window.hospedador.bytes(p);return !!b&&new TextDecoder().decode(b)===esperado})(arguments[0],arguments[1])`,[ruta,nuevo]);
      if(persistido)break;await esperar(100);
    }
    return {ok:guardado===nuevo&&persistido,old,nuevo,persistido};
  };
  const stateHot=()=>js(`return ({sesion:PREVIA_PANEL.idSesion(),instancias:PREVIA_PANEL.estado().instanciasSesion,
    wasm:PREVIA_PANEL.estado().instanciasWasm,guion:PREVIA_PANEL.estado().guion})`);
  const waitHotText=async n=>{
    let result=null;
    for(let i=0;i<160;i++){
      result=await js(`return (()=>{const m=PREVIA_PANEL.modeloCrudo();let hit=false;const go=x=>{if(!x||hit)return;if(x.id==='id/total'&&(x.textoDinamico??x.texto)==='Pulsos: ${n}')hit=true;for(const h of x.hijos||[])go(h)};go(m?.raiz);return {hit,package:m?.paquete||''}})()`);
      if(result.hit&&result.package==='com.clayton.hotswap')return result;
      await esperar(100);
    }
    return result;
  };
  const actualCanvasClick=async expected=>{
    await js(`return document.querySelector('.pestana-vista[data-vista="vista"]')?.click()`);
    await js(`return document.getElementById('vista-modo-emulador')?.click()`);
    let pos=null;
    for(let i=0;i<100;i++){
      pos=await js(`return (async()=>{const c=document.getElementById('vista-previa');if(!c?.__espacio)return null;
        const b=c.getBoundingClientRect(),e=c.__espacio,v=await import('./vista-previa.js');
        const r=v.rectsEscalados(c.__modeloPintado||PREVIA_PANEL.modeloCrudo(),e.ancho,e.alto).find(x=>x.id==='id/pulsar');
        return r?{x:b.left+(r.x+r.ancho/2)*b.width/e.ancho,y:b.top+(r.y+r.alto/2+(c.__bajada||0))*b.height/e.alto}:null})()`);
      if(pos)break;await esperar(100);
    }
    if(!pos)return false;
    await wd("POST",S+"/actions",{actions:[{type:"pointer",id:"hotswap-pointer",parameters:{pointerType:"mouse"},actions:[
      {type:"pointerMove",x:Math.round(pos.x),y:Math.round(pos.y),duration:0},{type:"pointerDown",button:0},{type:"pointerUp",button:0}]}]});
    const got=await waitHotText(expected);
    return got?.hit===true;
  };
  const clickControl = async id => {
    const el = await wd("POST", S+"/element", {using:"css selector",value:"#"+id});
    await wd("POST", S+"/element/"+el["element-6066-11e4-a52e-4f735466cecf"]+"/click", {});
  };
  const compilarHot=async(hot,recursos=false)=>{
    if(hot&&!recursos){
      // Geometry is sampled in the actual visible emulator view. Establish the documented
      // default console policy and a closed-panel baseline before starting the timer.
      await js(`return document.querySelector('.pestana-vista[data-vista="vista"]')?.click()`);
      await js(`return (()=>{const s=document.getElementById('vista-hotswap-consola');if(s){s.value='solo-errores';s.dispatchEvent(new Event('change',{bubbles:true}));}
        const p=document.getElementById('panel-inferior');if(p&&!p.hidden)document.getElementById('vista-hotswap-consola-toggle')?.click();return true})()`);
      await js(`return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
      const baseline=await js(`return (()=>{const c=document.getElementById('vista-previa'),p=document.getElementById('panel-inferior'),r=c?.getBoundingClientRect();
        return {visible:document.body.dataset.vista==='vista',hidden:!!p?.hidden,width:r?.width||0,height:r?.height||0}})()`);
      if(!baseline.visible||!baseline.hidden||baseline.width<1||baseline.height<1)throw new Error('HotSwap Firefox baseline is not a visible emulator with a collapsed console: '+JSON.stringify(baseline));
    }else{
      await js(`return document.querySelector('.pestana-vista[data-vista="pestana"]')?.click()`);
      const panelAbierto=await js(`return !!document.getElementById('panel-tab-compilar')?.offsetParent`);
      if(!panelAbierto)await js(`return document.getElementById('alternar-panel')?.click()`);
      await js(`return document.getElementById('panel-tab-compilar')?.click()`);
    }
    const before=await stateHot();
    if(hot&&!recursos)await js(`return (()=>{
      window.__firefoxHotGeometry=[];
      const medir=()=>{const canvas=document.getElementById("vista-previa");const panel=document.getElementById("panel-inferior");
        const button=document.getElementById("vista-compilar-debug"),toolbar=document.getElementById("vista-emulador-controles"),
          progress=document.getElementById("vista-hotswap-progreso"),cancel=document.getElementById("vista-hotswap-cancelar");
        const r=canvas?.getBoundingClientRect(),p=panel?.getBoundingClientRect(),b=button?.getBoundingClientRect(),t=toolbar?.getBoundingClientRect();
        const pr=progress?.getBoundingClientRect(),cr=cancel?.getBoundingClientRect(),ts=toolbar?getComputedStyle(toolbar):null;
        if(!r||r.width<1||r.height<1)return;const v=window.visualViewport;
        window.__firefoxHotGeometry.push({
          stage:document.getElementById("previa-hotswap-estado")?.textContent||"",
          visible:document.body.dataset.vista==="vista",hidden:!!panel?.hidden,
          x:r.x,y:r.y,width:r.width,height:r.height,
          viewport:{innerWidth:innerWidth,innerHeight:innerHeight,outerWidth:outerWidth,outerHeight:outerHeight,
            scrollX:scrollX,scrollY:scrollY,visualPageLeft:v?.pageLeft??null,visualPageTop:v?.pageTop??null,
            visualWidth:v?.width??null,visualHeight:v?.height??null,dpr:devicePixelRatio,
            documentHeight:document.documentElement.scrollHeight,documentWidth:document.documentElement.scrollWidth},
          panel:{x:p?.x??null,y:p?.y??null,width:p?.width??null,height:p?.height??null,
            display:panel?getComputedStyle(panel).display:null},
          htmlClasses:document.documentElement.className,
          toolbar:{x:t?.x??null,y:t?.y??null,width:t?.width??null,height:t?.height??null,
            display:ts?.display??null,flexWrap:ts?.flexWrap??null,maxHeight:ts?.maxHeight??null,
            overflowX:ts?.overflowX??null,overflowY:ts?.overflowY??null},
          progress:{hidden:!!progress?.hidden,x:pr?.x??null,y:pr?.y??null,width:pr?.width??null,height:pr?.height??null},
          cancel:{hidden:!!cancel?.hidden,x:cr?.x??null,y:cr?.y??null,width:cr?.width??null,height:cr?.height??null},
          compileButton:{x:b?.x??null,y:b?.y??null,width:b?.width??null,height:b?.height??null,
            disabled:!!button?.disabled,activeElement:document.activeElement?.id||""}});};
      medir();window.__firefoxHotMeasure=medir;
      window.__firefoxHotObserver=new MutationObserver(medir);
      for(const id of ["previa-hotswap-estado","vista-hotswap-estado"]){const e=document.getElementById(id);
        if(e)window.__firefoxHotObserver.observe(e,{childList:true,characterData:true,subtree:true});}
      window.__firefoxHotTimer=setInterval(medir,30);return true;
    })()`);
    let selected;
    if(hot&&!recursos){
      // Real user-visible controls, not a hidden panel or synthetic value change.
      if(!await js(`return document.getElementById('vista-hotswap-compilar').checked`))
        await clickControl("vista-hotswap-compilar");
      selected=await js(`return ['hotswap-compilar','previa-hotswap-compilar','vista-hotswap-compilar'].every(id=>document.getElementById(id).checked)`);
      await clickControl("vista-compilar-debug");
    }else{
      selected=await js(`return (()=>{const c=document.getElementById('hotswap-compilar');if(!c)return false;c.checked=${hot?'true':'false'};c.dispatchEvent(new Event('change',{bubbles:true}));return c.checked})()`);
      await js(`return document.getElementById('${recursos ? "hotswap-recursos" : "compilar-debug"}')?.click()`);
    }
    let done=false,reason="timeout";
    for(let i=0;i<180;i++){
      const now=await stateHot();
      const swapped=now.guion.filter(x=>String(x).startsWith('intercambiar:')).length>
        before.guion.filter(x=>String(x).startsWith('intercambiar:')).length;
      const terminal=hot&&!recursos?await js(`return (()=>{const p=document.getElementById('vista-hotswap-progreso'),s=document.getElementById('vista-hotswap-estado')?.textContent||'';
        return {done:!!p?.hidden&&/^HotSwap terminado;/.test(s),status:s,progressHidden:!!p?.hidden}})()`):null;
      const model=await js(`return PREVIA_PANEL.modeloCrudo()?.paquete||''`);
      const xmlReady=recursos&&await js(`return (()=>{const m=PREVIA_PANEL.modeloCrudo();let hit=false;const go=x=>{if(!x||hit)return;if(x.id==='id/pulsar'&&(x.textoDinamico??x.texto)==='HOTSWAP XML')hit=true;for(const h of x.hijos||[])go(h)};go(m?.raiz);return hit})()`);
      if((hot&&!recursos&&swapped&&terminal?.done)||(recursos&&xmlReady)||(!hot&&model==='com.clayton.hotswap'&&now.sesion!==before.sesion)){done=true;reason=recursos?'resource-swap':hot?'code-swap':'full';break;}
      const error=await js(`return document.getElementById('ultimo-codigo')?.textContent||''`);
      if(error&&error!=='0'&&/compilaci[oó]n fall[oó]|fall[oó]/i.test(await js(`return document.getElementById('estado-pestana')?.textContent||''`))){reason=error;break;}
      if(hot&&!recursos&&swapped&&terminal&&!terminal.done)reason='awaiting terminal HotSwap state: '+terminal.status;
      await esperar(250);
    }
    const geometry=hot&&!recursos?await js(`return (()=>{clearInterval(window.__firefoxHotTimer);window.__firefoxHotObserver?.disconnect();
      return window.__firefoxHotGeometry||[]})()`):[];
    return {selected,done,reason,before,after:await stateHot(),
      code:await js(`return document.getElementById('ultimo-codigo')?.textContent||''`),geometry};
  };
  const modos=await js(`return (()=>{const ids=['hotswap-compilar','previa-hotswap-compilar','vista-hotswap-compilar'];const cs=ids.map(id=>document.getElementById(id)); const a=document.getElementById('tipo-artefacto-compilar');const cambio=c=>c.dispatchEvent(new Event('change',{bubbles:true}));cs[1].checked=true;cambio(cs[1]);const desdeEditor=cs.every(c=>c.checked);cs[0].checked=false;cambio(cs[0]);const desdeCompilar=cs.every(c=>!c.checked);cs[2].checked=true;cambio(cs[2]);const desdePantalla=cs.every(c=>c.checked);a.value='aab';cambio(a);const aab=cs.every(c=>c.disabled&&!c.checked)&&document.getElementById('vista-compilar-debug').disabled&&document.getElementById('previa-compilar-debug').disabled;a.value='apk';cambio(a);return {desdeEditor,desdeCompilar,desdePantalla,aab,apk:cs.every(c=>!c.disabled&&!c.checked)};})()`);
  comprueba("Firefox synchronizes HotSwap controls in both emulator toolbars and build panel, AAB disables them",Object.values(modos).every(Boolean),JSON.stringify(modos));
  const hotInitial=await compilarHot(false);
  const hotZero=await waitHotText(0);
  let clicksOk=true;
  for(let i=1;i<=5;i++)clicksOk=await actualCanvasClick(i)&&clicksOk;
  const hotBase=await stateHot();
  comprueba("Firefox first full counter build and five real canvas clicks",hotInitial.done&&hotZero?.hit&&clicksOk&&hotBase.instancias===1,
    JSON.stringify({build:hotInitial.done,zero:hotZero,clicksOk,state:hotBase}));
  const editTwo=await editarYGuardar(javaHot,"pulsos + 1;","pulsos + 2;");
  const swapTwo=await compilarHot(true);
  const fiveStill=await waitHotText(5);
  const seven=await actualCanvasClick(7);
  const stateTwo=await stateHot();
  const geometryTwo=swapTwo.geometry||[];
  const geometryTwoStable=geometryTwo.length>3&&geometryTwo.every(m=>m.hidden&&
    m.toolbar?.flexWrap==="nowrap"&&m.toolbar?.overflowX==="auto"&&
    Math.abs(m.x-geometryTwo[0].x)<=1&&Math.abs(m.y-geometryTwo[0].y)<=1&&
    Math.abs(m.width-geometryTwo[0].width)<=1&&Math.abs(m.height-geometryTwo[0].height)<=1);
  const geometrySummary=xs=>{const first=xs[0]||null,last=xs[xs.length-1]||null;
    const different=first?xs.find(x=>x.hidden!==first.hidden||x.visible!==first.visible||Math.abs(x.x-first.x)>1||Math.abs(x.y-first.y)>1||Math.abs(x.width-first.width)>1||Math.abs(x.height-first.height)>1)||null:null;
    const viewportDifferent=first?xs.find(x=>JSON.stringify(x.viewport)!==JSON.stringify(first.viewport))||null:null;
    return {samples:xs.length,first,last,firstDifferent:different,firstViewportDifferent:viewportDifferent};};
  comprueba("Firefox actual UI source +2 HotSwap preserves count 5, instance, then click reaches 7",
    editTwo.ok&&swapTwo.done&&fiveStill?.hit&&seven&&stateTwo.sesion===hotBase.sesion&&stateTwo.instancias===hotBase.instancias&&geometryTwoStable,
    JSON.stringify({edit:editTwo,build:swapTwo.done,priorCount:fiveStill,click:seven,state:stateTwo,
      geometryStable:geometryTwoStable,geometry:geometrySummary(geometryTwo)}));
  const editSeven=await editarYGuardar(javaHot,"pulsos + 2;","pulsos + 7;");
  const swapSeven=await compilarHot(true);
  const sevenStill=await waitHotText(7);
  const fourteen=await actualCanvasClick(14);
  const stateSeven=await stateHot();
  const geometrySeven=swapSeven.geometry||[];
  const geometrySevenStable=geometrySeven.length>3&&geometrySeven.every(m=>m.hidden&&
    m.toolbar?.flexWrap==="nowrap"&&m.toolbar?.overflowX==="auto"&&
    Math.abs(m.x-geometrySeven[0].x)<=1&&Math.abs(m.y-geometrySeven[0].y)<=1&&
    Math.abs(m.width-geometrySeven[0].width)<=1&&Math.abs(m.height-geometrySeven[0].height)<=1);
  comprueba("Firefox actual UI source +7 HotSwap preserves count 7, instance, then click reaches 14",
    editSeven.ok&&swapSeven.done&&sevenStill?.hit&&fourteen&&stateSeven.sesion===hotBase.sesion&&stateSeven.instancias===hotBase.instancias&&geometrySevenStable,
    JSON.stringify({edit:editSeven,build:swapSeven.done,priorCount:sevenStill,click:fourteen,state:stateSeven,
      geometryStable:geometrySevenStable,geometry:geometrySummary(geometrySeven)}));

  const verifyCancelStart=await js(`return (async()=>{
    const bytes=await window.hospedador.bytes("/sdk/ultimo.apk");
    window.__verifyCancelHash=bytes&&[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))]
      .map(x=>x.toString(16).padStart(2,"0")).join("");
    window.__verifyCancelState=PREVIA_PANEL.estado();window.__verifyCancelPreviews=0;
    window.__verifyCancelExecute=window.hospedador.ejecutar;
    window.hospedador.ejecutar=function(argv,...args){if(Array.isArray(argv)&&argv[0]==="preview")window.__verifyCancelPreviews++;
      return window.__verifyCancelExecute.call(this,argv,...args);};
    window.__verifyCancelFinish=null;window.__verifyCancelResult=null;
    window.__verifyCancelPromise=window.compilarCon(window.DEBUG_KEY,"debug",{hotswap:true,incremental:true,
      validar:()=>new Promise(resolve=>{window.__verifyCancelFinish=resolve;})})
      .then(result=>{window.__verifyCancelResult=result;});return true;
  })()`);
  let verifyPending=false;
  for(let i=0;i<180;i++){
    verifyPending=await js(`return /Verificando el APK firmado/.test(document.getElementById("previa-hotswap-estado")?.textContent||"")&&
      typeof window.__verifyCancelFinish==="function"`);
    if(verifyPending)break;
    await esperar(100);
  }
  const visibleCancel=await js(`return !document.getElementById("vista-hotswap-cancelar")?.hidden&&
    document.getElementById("vista-hotswap-cancelar")?.offsetParent?"vista-hotswap-cancelar":"previa-hotswap-cancelar"`);
  if(verifyPending)await clickControl(visibleCancel);
  await js(`return window.__verifyCancelFinish?.({tipo:"terminado",codigo:0,consola:"",verificacion:"verificada"})`);
  let verifyResultReady=false;
  for(let i=0;i<120;i++){
    verifyResultReady=await js(`return !!window.__verifyCancelResult`);if(verifyResultReady)break;await esperar(100);
  }
  const verifyCancelResult=await js(`return (async()=>{const bytes=await window.hospedador.bytes("/sdk/ultimo.apk");
    const hash=bytes&&[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))].map(x=>x.toString(16).padStart(2,"0")).join("");
    const after=PREVIA_PANEL.estado();window.hospedador.ejecutar=window.__verifyCancelExecute;
    return {cancelled:!!window.__verifyCancelResult?.canceladaPorUsuario,phase:window.__verifyCancelResult?.faseCancelacion||"",
      verification:window.__verifyCancelResult?.verificacion||"",lastApkUnchanged:!!window.__verifyCancelHash&&hash===window.__verifyCancelHash,
      noPreview:window.__verifyCancelPreviews===0,sameSession:after.sesion===window.__verifyCancelState?.sesion,
      sameGuion:after.guion.length===window.__verifyCancelState?.guion.length,
      status:document.getElementById("previa-hotswap-estado")?.textContent||""};})()`);
  comprueba("Firefox UI cancela entre build y verify sin publicar ni aplicar el APK",
    verifyCancelStart&&verifyPending&&verifyResultReady&&verifyCancelResult.cancelled&&
      verifyCancelResult.phase==="verificacion"&&verifyCancelResult.verification==="cancelada"&&
      verifyCancelResult.lastApkUnchanged&&verifyCancelResult.noPreview&&verifyCancelResult.sameSession&&
      verifyCancelResult.sameGuion&&/cancelado/i.test(verifyCancelResult.status),JSON.stringify(verifyCancelResult));
  const editXml=await editarYGuardar(xmlHot,'android:text="Pulsar"','android:text="HOTSWAP XML"');
  const swapXml=await compilarHot(true,true);
  const fourteenStill=await waitHotText(14);
  const twentyOne=await actualCanvasClick(21);
  const finalHot=await stateHot();
  const paintedHotButton=await js(`return (()=>{const c=document.getElementById('vista-previa'),m=c?.__modeloPintado;let found=null;
    const go=n=>{if(!n||found)return;if(n.id==='id/pulsar')found=n;for(const h of n.hijos||[])go(h)};go(m?.raiz);
    return found?{text:found.textoDinamico??found.texto,rect:found.rect,lines:found.lineas||[],measure:found.medidaTexto||null}:null})()`);
  const hotOrders=await js(`return window.__hsOrders||[]`);
  comprueba("Firefox actual UI XML HotSwap changes label, preserves count 14 and same guest, then click reaches 21",
    editXml.ok&&swapXml.done&&fourteenStill?.hit&&twentyOne&&finalHot.sesion===hotBase.sesion&&finalHot.instancias===hotBase.instancias&&
      paintedHotButton?.text==='HOTSWAP XML',
    JSON.stringify({edit:editXml,build:swapXml,priorCount:fourteenStill,click:twentyOne,state:finalHot,button:paintedHotButton,notice:await js(`return document.getElementById("estado-pestana")?.textContent`)}));

  // A real UI cancel between the build and verify worker commands must stop publication and
  // application. The verifier is held open only to make this boundary deterministic; the
  // Cancel button itself is clicked through WebDriver, and the build/OPFS/service worker are real.
  const verifyCancelStarted = await js(`return (async()=>{
    const before=await window.hospedador.bytes("/sdk/ultimo.apk");
    const digest=async bytes=>[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))]
      .map(x=>x.toString(16).padStart(2,"0")).join("");
    window.__verifyCancelBefore={hash:before&&await digest(before),state:PREVIA_PANEL.estado(),previews:0};
    const original=window.hospedador.ejecutar;
    window.__verifyCancelOriginal=original;
    window.hospedador.ejecutar=function(argv,...args){
      if(Array.isArray(argv)&&argv[0]==="preview")window.__verifyCancelBefore.previews++;
      return original.call(this,argv,...args);
    };
    window.__verifyCancelFinish=null;
    window.__verifyCancelResult=null;
    window.__verifyCancelPromise=window.compilarCon(window.DEBUG_KEY,"debug",{
      hotswap:true,incremental:true,
      validar:()=>new Promise(resolve=>{window.__verifyCancelFinish=resolve;})
    }).then(result=>{window.__verifyCancelResult=result;});
    return true;
  })()`);
  let waitingForVerify=false;
  for(let i=0;i<180;i++){
    waitingForVerify=await js(`return /Verificando el APK firmado/.test(
      document.getElementById("previa-hotswap-estado")?.textContent||"") &&
      typeof window.__verifyCancelFinish==="function"`);
    if(waitingForVerify)break;
    await esperar(100);
  }
  const cancelId=await js(`return !document.getElementById("vista-hotswap-cancelar")?.hidden &&
    document.getElementById("vista-hotswap-cancelar")?.offsetParent ? "vista-hotswap-cancelar" : "previa-hotswap-cancelar"`);
  if(waitingForVerify)await clickControl(cancelId);
  await js(`return window.__verifyCancelFinish?.({tipo:"terminado",codigo:0,consola:"",verificacion:"verificada"})`);
  for(let i=0;i<120;i++){
    if(await js(`return !!window.__verifyCancelResult`))break;
    await esperar(100);
  }
  const verifyCancel = await js(`return (async()=>{
    const bytes=await window.hospedador.bytes("/sdk/ultimo.apk");
    const hash=bytes&&[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))]
      .map(x=>x.toString(16).padStart(2,"0")).join("");
    const after=PREVIA_PANEL.estado();
    window.hospedador.ejecutar=window.__verifyCancelOriginal;
    return {started:!!window.__verifyCancelResult,cancelled:!!window.__verifyCancelResult?.canceladaPorUsuario,
      phase:window.__verifyCancelResult?.faseCancelacion||"",verified:window.__verifyCancelResult?.verificacion||"",
      oldApkUnchanged:!!window.__verifyCancelBefore?.hash&&window.__verifyCancelBefore.hash===hash,
      previews:window.__verifyCancelBefore?.previews??-1,
      sameSession:window.__verifyCancelBefore?.state.sesion===after.sesion,
      sameGuion:window.__verifyCancelBefore?.state.guion.length===after.guion.length,
      status:document.getElementById("previa-hotswap-estado")?.textContent||""};
  })()`);
  comprueba("Firefox real Cancelar durante verificación conserva la última APK y no aplica el build",
    verifyCancelStarted && waitingForVerify && verifyCancel.cancelled && verifyCancel.phase==="verificacion" &&
      verifyCancel.verified==="cancelada" && verifyCancel.oldApkUnchanged && verifyCancel.previews===0 &&
      verifyCancel.sameSession && verifyCancel.sameGuion && /cancelado/i.test(verifyCancel.status),
    JSON.stringify(verifyCancel));
  // Two code builds deliberately replace code + resources. The third operation
  // is explicit resource-only HotSwap; require ordered commands and no DEX swap.
  const hotClick=["--sesion",hotBase.sesion,"--pulsar"];
  const hotSwap=["--sesion",hotBase.sesion,"--intercambiar","--intercambiar-recursos"];
  const xmlSwap=["--sesion",hotBase.sesion,"--intercambiar-recursos"];
  const hotExpected=[[],hotClick,hotClick,hotClick,hotClick,hotClick,
    hotSwap,hotClick,hotSwap,hotClick,xmlSwap,hotClick];
  const hotswapOrdersValid=JSON.stringify(hotOrders)===JSON.stringify(hotExpected);
  comprueba("Firefox HotSwap dispatches exactly two code/resource swaps and one XML-only swap in the same guest",
    hotswapOrdersValid,JSON.stringify(hotOrders));

  // Reuse the real running counter, not the static pencil or a synthetic click.
  await js(`return document.querySelector('.pestana-vista[data-vista="pestana"]')?.click()`);
  await js(`return window.abrir(${JSON.stringify(xmlHot)})`);
  await js(`return (()=>{if(!document.getElementById('previa-lateral')?.offsetParent)document.getElementById('previa-alternar')?.click();
    document.getElementById('previa-modo-emulador')?.click();document.getElementById('previa-editar-ejecucion')?.click();return true})()`);
  const lateralPos=async (id)=>js(`return (async()=>{const c=document.getElementById('previa-lateral-canvas'),b=c.getBoundingClientRect(),e=c.__espacio;
    if(!e||!b.width||!b.height)return null;const mod=await import('./vista-previa.js');const r=mod.rectsEscalados(c.__modeloPintado,e.ancho,e.alto).find(x=>x.id===${JSON.stringify(id)});
    return r?{x:b.left+(r.x+r.ancho/2)*b.width/e.ancho,y:b.top+(r.y+r.alto/2+(c.__bajada||0))*b.height/e.alto,top:b.top+(r.y+(c.__bajada||0))*b.height/e.alto}:null})()`);
  await esperar(250);
  const livePos=await lateralPos("id/pulsar");
  if(!livePos)throw Error("Firefox live editor has no visible guest button");
  await wd("POST",S+"/actions",{actions:[{type:"pointer",id:"hotswap-pointer",parameters:{pointerType:"mouse"},actions:[
    {type:"pointerMove",x:Math.round(livePos.x),y:Math.round(livePos.y),duration:0},{type:"pointerDown",button:0},{type:"pointerUp",button:0}]}]});
  const visualBefore=await stateHot();
  const visualEdited=await js(`return (()=>{const s=document.getElementById('previa-editar-ejecucion-propiedad'),v=document.getElementById('previa-editar-ejecucion-valor'),b=document.getElementById('previa-editar-ejecucion-cambiar');
    if(b.disabled)return false;s.value='android:text';s.dispatchEvent(new Event('change',{bubbles:true}));v.value='VISUAL XML';b.click();return document.getElementById('codigo').value.includes('VISUAL XML')})()`);
  await js(`return document.getElementById('guardar-fichero')?.click()`);
  await js(`return document.getElementById('previa-aplicar-recursos')?.click()`);
  let visualLabel=false;
  for(let i=0;i<150;i++){visualLabel=await js(`return (()=>{let n=PREVIA_PANEL.modeloCrudo()?.raiz?.hijos?.find(x=>x.id==='id/pulsar');return (n?.textoDinamico??n?.texto)==='VISUAL XML'})()`);if(visualLabel)break;await esperar(100)}
  const visualAfter=await stateHot();
  comprueba("Firefox visual XML property edit targets the running guest without delivering a click",
    visualEdited&&visualLabel&&JSON.stringify(visualBefore.guion)===JSON.stringify(finalHot.guion)&&visualAfter.sesion===hotBase.sesion&&
    visualAfter.instancias===hotBase.instancias&&(await waitHotText(21))?.hit&&visualAfter.guion.at(-1)==="intercambiar-recursos",
    JSON.stringify({visualEdited,visualLabel,before:visualBefore,after:visualAfter}));
  const from=await lateralPos("id/pulsar"),to=await lateralPos("id/total");
  if(!from||!to)throw Error("Firefox live editor drag targets missing");
  const dragStart=()=>wd("POST",S+"/actions",{actions:[{type:"pointer",id:"hotswap-pointer",parameters:{pointerType:"mouse"},actions:[
    {type:"pointerMove",x:Math.round(from.x),y:Math.round(from.y),duration:0},{type:"pointerDown",button:0},
    {type:"pointerMove",x:Math.round(from.x),y:Math.round(to.top-4),duration:350}]}]});
  const dragEnd=()=>wd("POST",S+"/actions",{actions:[{type:"pointer",id:"hotswap-pointer",parameters:{pointerType:"mouse"},actions:[{type:"pointerUp",button:0}]}]});
  const xmlBeforeDrag=await js(`return document.getElementById('codigo').value`);
  const marker=async()=>js(`return (()=>{const c=document.getElementById('previa-lateral-canvas'),m=c.__destinoArrastreEjecucion,e=c.__espacio;if(!m)return null;const x=Math.min(c.width-1,Math.max(0,Math.round((m.x+m.ancho/2)*c.width/e.ancho))),y=Math.min(c.height-1,Math.max(0,Math.round((m.y+m.alto/2+(c.__bajada||0))*c.height/e.alto)));return {indice:m.indice,x,y,pix:Array.from(c.getContext('2d').getImageData(x,y,1,1).data)};})()`);
  await dragStart(); await esperar(150);
  const preview=await marker();
  const sinMutar=await js(`return document.getElementById('codigo').value`)===xmlBeforeDrag;
  await wd("POST",S+"/actions",{actions:[{type:"key",id:"hotswap-key",actions:[{type:"keyDown",value:"\ue00c"},{type:"keyUp",value:"\ue00c"}]}]});
  await dragEnd(); await esperar(150);
  const cancelado=!(await marker())&&(await js(`return document.getElementById('codigo').value`))===xmlBeforeDrag;
  const pixelSinMarca=preview?await js(`return Array.from(document.getElementById('previa-lateral-canvas').getContext('2d').getImageData(${preview.x},${preview.y},1,1).data)`):null;
  comprueba("Firefox draws insertion marker before drop, leaves XML unchanged and Escape cancels",
    preview?.indice===0&&sinMutar&&cancelado&&JSON.stringify(preview.pix)!==JSON.stringify(pixelSinMarca),
    JSON.stringify({preview,sinMutar,cancelado,pixelSinMarca}));
  await dragStart(); await esperar(150);
  const previewFinal=await marker();
  await dragEnd(); await esperar(150);
  const reordered=await js(`return (()=>{const t=document.getElementById('codigo').value;return t.indexOf('<Button')>=0&&t.indexOf('<Button')<t.indexOf('<TextView')})()`);
  const noClick=JSON.stringify((await stateHot()).guion)===JSON.stringify(visualAfter.guion);
  await js(`return document.getElementById('guardar-fichero')?.click()`);
  await js(`return document.getElementById('previa-aplicar-recursos')?.click()`);
  let moved=false;
  for(let i=0;i<150;i++){moved=await js(`return PREVIA_PANEL.modeloCrudo()?.raiz?.hijos?.[0]?.id==='id/pulsar'`);if(moved)break;await esperar(100)}
  const afterDrag=await stateHot();
  await js(`return document.getElementById('previa-editar-ejecucion')?.click()`);
  const click28=await actualCanvasClick(28);
  const fullOrders=await js(`return window.__hsOrders||[]`);
  comprueba("Firefox dragging reorders the XML and preserves the current guest, then normal click adds seven",
    previewFinal?.indice===0&&!(await marker())&&reordered&&noClick&&moved&&afterDrag.sesion===hotBase.sesion&&afterDrag.instancias===hotBase.instancias&&click28&&
    JSON.stringify(fullOrders)===JSON.stringify([...hotExpected,xmlSwap,xmlSwap,hotClick]),
    JSON.stringify({reordered,noClick,moved,afterDrag,click28,fullOrders}));

  // Actual compiled guest at the exact small lateral geometry that exposed
  // the old Chromium click oracle, and a real EditText whitespace round trip.
  const editHeader=await editarYGuardar(xmlHot,'android:gravity="center">','android:gravity="top">\n<LinearLayout android:id="@+id/toolbar" android:orientation="vertical" android:layout_width="match_parent" android:layout_height="48dp"><TextView android:id="@+id/header_title" android:layout_width="match_parent" android:layout_height="24dp" android:text="Header"/></LinearLayout>');
  const editWhitespace=await editarYGuardar(xmlHot,"</LinearLayout>",'<EditText android:id="@+id/busqueda" android:layout_width="match_parent" android:layout_height="48dp" android:hint="Search"/>\n</LinearLayout>');
  const editBuild=await compilarHot(false);
  const freshZero=await waitHotText(0);
  await js(`return (()=>{document.querySelector('.pestana-vista[data-vista="pestana"]')?.click();if(!document.getElementById('previa-lateral')?.offsetParent)document.getElementById('previa-alternar')?.click();document.getElementById('previa-modo-emulador').click();const c=document.getElementById('previa-lateral-canvas');c.style.setProperty('width','85px','important');c.style.setProperty('height','152px','important');PREVIA_PANEL.repintar();return true})()`);
  await esperar(300);
  const small=await js(`return (()=>{const c=document.getElementById('previa-lateral-canvas');return {w:c.__espacio?.ancho,h:c.__espacio?.alto,bajada:c.__bajada,visible:!!c.offsetParent}})()`);
  const smallPoint=await lateralPos("id/pulsar");
  if(smallPoint)await wd("POST",S+"/actions",{actions:[{type:"pointer",id:"hotswap-pointer",parameters:{pointerType:"mouse"},actions:[
    {type:"pointerMove",x:Math.round(smallPoint.x),y:Math.round(smallPoint.y),duration:0},{type:"pointerDown",button:0},{type:"pointerUp",button:0}]}]});
  const smallClick=await waitHotText(7);
  const clickedSmall=await stateHot();
  comprueba("Firefox real click on painted 83×150 lateral guest uses system-bar offset",
    editHeader.ok&&editWhitespace.ok&&editBuild.done&&freshZero?.hit&&small.w===83&&small.h===150&&small.bajada>0&&small.visible&&smallClick?.hit&&clickedSmall.guion.length===1,
    JSON.stringify({small,smallPoint,click:smallClick,state:clickedSmall}));
  await js(`return (()=>{const c=document.getElementById('previa-lateral-canvas');c.style.removeProperty('width');c.style.removeProperty('height');PREVIA_PANEL.repintar();return true})()`);
  await esperar(300);
  const textPoint=await lateralPos("id/busqueda");
  if(textPoint)await wd("POST",S+"/actions",{actions:[{type:"pointer",id:"hotswap-pointer",parameters:{pointerType:"mouse"},actions:[
    {type:"pointerMove",x:Math.round(textPoint.x),y:Math.round(textPoint.y),duration:0},{type:"pointerDown",button:0},{type:"pointerUp",button:0}]}]});
  const input=await wd("POST",S+"/element",{using:"css selector",value:".previa-campo-texto"});
  await wd("POST",S+"/element/"+input["element-6066-11e4-a52e-4f735466cecf"]+"/value",{text:"  hola  "});
  let whitespaceResult;
  for(let i=0;i<150;i++){
    whitespaceResult=await js(`return (()=>{const m=PREVIA_PANEL.modeloCrudo();let n=null;const ids=[];const go=h=>{if(!h)return;ids.push({id:h.id,tipo:h.tipo});if(h.id==='id/busqueda')n=h;for(const c of h.hijos||[])go(c)};go(m?.raiz);return {texto:n?.textoDinamico??null,ids,guion:PREVIA_PANEL.estado().guion,valor:document.querySelector('.previa-campo-texto')?.value}})()`);
    if(whitespaceResult.texto==="  hola  ")break;
    await esperar(100);
  }
  comprueba("Firefox real guest EditText preserves leading and trailing spaces in model and wire",
    whitespaceResult?.texto==="  hola  "&&whitespaceResult?.valor==="  hola  "&&whitespaceResult?.guion?.some(x=>/^escribir:.*\/  hola  $/.test(x)),
    JSON.stringify(whitespaceResult));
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
