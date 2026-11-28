// Sonda CDP de la Fase G: pinta con el pintor REAL servido en 8791 el JSON de
// `apkc preview` de F-Droid generado desde el pin del emulador, y comprueba que
// ninguna petición sale del origen. No corre gates, no escribe en OPFS y no
// toca los ficheros de producción; solo añade un lienzo a la página.
//
// Uso:
//   node sonda-compose-g.mjs
// Salida: `~/.cache/apkc-web/compose-g/resultado-cdp.json`, el PNG del lienzo
// (`lienzo-compose-g.png`) y la foto de la página (`pagina-compose-g.png`).
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { crearDetectorOrigen } from "./origen-seguro.js";

const ORIGEN = "http://127.0.0.1:8791";
const CACHE = path.join(process.env.HOME || "/home/leonisauro", ".cache", "apkc-web", "compose-g");
const JSON_PREVIA = path.join(CACHE, "fdroid.json");
const PERFIL = path.join(CACHE, "perfil-cdp-" + process.pid);
const CHROME = process.env.CHROME_BIN || "/usr/bin/chromium";
const esperar = (ms) => new Promise((resuelve) => setTimeout(resuelve, ms));

fs.mkdirSync(CACHE, { recursive: true });
if (!fs.existsSync(JSON_PREVIA)) throw new Error("falta " + JSON_PREVIA);

// El mismo shim de libsimdutf que usa `sonda-layout.js`: el chromium del sistema
// lo pide y no está en ldconfig. No se toca la configuración de nadie.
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

const navegador = spawn(CHROME, [
  "--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu",
  "--disable-dev-shm-usage", "--remote-allow-origins=*",
  "--no-first-run", "--disable-extensions", "--disable-sync",
  "--window-size=1200,900", "--user-data-dir=" + PERFIL,
  "--remote-debugging-port=0", ORIGEN + "/",
], { stdio: ["ignore", "pipe", "pipe"], env: ENTORNO_NAVEGADOR });
let salidaNavegador = "";
navegador.stderr.on("data", (d) => { salidaNavegador += d.toString(); });

function apagar() {
  try { navegador.kill("SIGKILL"); } catch (e) { /* ya murió */ }
  try { fs.rmSync(PERFIL, { recursive: true, force: true, maxRetries: 5 }); } catch (e) { /* en uso */ }
}
process.on("exit", apagar);

async function objetivo() {
  for (let i = 0; i < 120; i++) {
    if (navegador.exitCode !== null) {
      throw new Error("chromium cerró antes del debugger:\n" + salidaNavegador.slice(0, 800));
    }
    try {
      const puerto = Number(fs.readFileSync(path.join(PERFIL, "DevToolsActivePort"), "utf8").split("\n")[0]);
      const lista = await (await fetch("http://127.0.0.1:" + puerto + "/json/list")).json();
      const pagina = lista.find((t) => t.type === "page" && t.url.startsWith(ORIGEN));
      if (pagina) return pagina;
    } catch (e) { /* aún no escucha */ }
    await esperar(250);
  }
  throw new Error("chromium no abrió la página:\n" + salidaNavegador.slice(0, 800));
}

const objetivoPagina = await objetivo();
const detector = crearDetectorOrigen(ORIGEN);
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
  const respuesta = await exec("Runtime.evaluate", {
    expression: "(async () => {" + cuerpo + "})()",
    awaitPromise: true, returnByValue: true,
  });
  const excepcion = respuesta.result && respuesta.result.exceptionDetails;
  if (excepcion) {
    throw new Error(String((excepcion.exception && excepcion.exception.description) ||
      excepcion.text || "excepción en la página").slice(0, 600));
  }
  return respuesta.result.result.value;
};

await exec("Page.enable");
await exec("Network.enable");
await exec("Runtime.enable");
// Recarga SIN ignoreCache: el service worker servido por 8791 decide qué versión
// del pintor corre. Lo que se mide es exactamente esa versión.
await exec("Page.reload", {});

let listo = false;
for (let i = 0; i < 120; i++) {
  try {
    listo = await evaluar(`
      return document.readyState === "complete" && typeof PREVIA_PANEL !== "undefined" &&
        typeof window.__sondaComposeG === "undefined";
    `);
    if (listo) break;
  } catch (e) { /* la recarga cambió el contexto */ }
  await esperar(300);
}
if (!listo) throw new Error("la página de 8791 no quedó lista tras Page.reload");
await evaluar("window.__sondaComposeG = 1; return true;");

const crudo = fs.readFileSync(JSON_PREVIA, "utf8");
const modulo = await evaluar(`
  const pv = await import("/vista-previa.js");
  const pp = await import("/previa-panel.js");
  window.__sondaModulos = {
    vistaPrevia: "/vista-previa.js",
    previaPanel: "/previa-panel.js",
    exportaTextoDelModelo: typeof pv.textoDelModelo === "function",
    exportaColorParaPintar: typeof pv.colorParaPintar === "function",
    exportaModeloParaEmulador: typeof pp.modeloParaEmulador === "function",
    textoCompose: pv.textoDelModelo({ layout: "compose:org.fdroid.MainActivity",
      nodos: 5, pantalla: { ancho: 360, alto: 640 } }),
  };
  window.__sondaModelo = ${JSON.stringify(crudo)};
  return window.__sondaModulos;
`);
if (!modulo.exportaTextoDelModelo || !modulo.exportaColorParaPintar ||
    !modulo.exportaModeloParaEmulador) {
  throw new Error("el pintor servido no expone las funciones contratadas: " + JSON.stringify(modulo));
}

const pintado = await evaluar(`
  const pv = await import("/vista-previa.js");
  const pp = await import("/previa-panel.js");
  const modelo = JSON.parse(window.__sondaModelo);
  let lienzo = document.getElementById("compose-g-lienzo");
  if (!lienzo) {
    lienzo = document.createElement("canvas");
    lienzo.id = "compose-g-lienzo";
    lienzo.style.cssText = "position:fixed;left:0;bottom:0;width:360px;height:640px;z-index:99999;background:#222";
    document.body.appendChild(lienzo);
  }
  const escalado = pp.modeloParaEmulador(modelo, modelo.pantalla.ancho, modelo.pantalla.alto);
  const resumen = pv.pintarModelo(lienzo, escalado,
    { ancho: modelo.pantalla.ancho, alto: modelo.pantalla.alto });
  return {
    resumen,
    textoDelModelo: pv.textoDelModelo(escalado),
    dataUrl: lienzo.toDataURL("image/png"),
    ancho: lienzo.width, alto: lienzo.height,
    crossOriginIsolated,
    href: location.href,
  };
`);
fs.writeFileSync(path.join(CACHE, "lienzo-compose-g.png"),
  Buffer.from(String(pintado.dataUrl).split(",")[1], "base64"));
const foto = await exec("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
if (foto.result && foto.result.data) {
  fs.writeFileSync(path.join(CACHE, "pagina-compose-g.png"),
    Buffer.from(foto.result.data, "base64"));
}
delete pintado.dataUrl;
const informeOrigen = detector.informe();
const resultado = {
  origen: ORIGEN,
  json: JSON_PREVIA,
  modulo,
  pintado,
  origenRed: informeOrigen,
  png: path.join(CACHE, "lienzo-compose-g.png"),
  pagina: path.join(CACHE, "pagina-compose-g.png"),
};
fs.writeFileSync(path.join(CACHE, "resultado-cdp.json"), JSON.stringify(resultado, null, 2));
console.log("módulos: " + JSON.stringify(modulo));
console.log("pintado: " + JSON.stringify(pintado));
console.log("[origen] " + (informeOrigen.limpio ? "PASS" : "FAIL") + " — " +
  JSON.stringify(informeOrigen));
console.log("PNG: " + resultado.png);
conexion.close();
if (!informeOrigen.limpio) process.exitCode = 1;
