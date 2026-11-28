// Sonda CDP de O8: diagnóstico de las hipótesis sobre `findViewById` y verificación del prefijo
// suelto, del receptor `this.` y del orden por prefijo del nombre completo. No es el gate: no corre
// e2e.sh, no compila y no firma nada.
//
// Levanta un servidor ESTÁTICO PROPIO con COOP/COEP sobre una copia del directorio indicado y
// conduce chromium headless por CDP, con el patrón de sonda-layout.js: ayudas `comprueba`,
// `evaluar`, `conPlazo`, servidor y perfil propios. El android.jar real se sirve desde el propio
// origen en `/android-jar` y la página lo guarda en OPFS con `ponerJarDeUrl`, igual que en la
// prueba de la pestaña. El tecleo llega por `Input.insertText`, no por un evento fabricado.
//
// Uso: node sonda-autocompletado.js [--directorio=<ruta>] [--jar=<ruta>]
// Sale 0 solo si todos los casos están en PASS y ninguna petición sale del origen. Capturas,
// perfil y copia del sitio viven bajo ~/.cache/apkc-web/xml-f/, nunca en /tmp.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import { crearDetectorOrigen } from "./origen-seguro.js";
import {
  buscarFinDirectorio, leerEntradasDirectorio, clasesDelJar, offsetDeDatosLocales,
  infoDeClase, contextoDeCompletado,
} from "./autocompletado-datos.js";

function opcion(nombre, defecto) {
  const buscado = "--" + nombre + "=";
  const encontrado = process.argv.find((a) => a.startsWith(buscado));
  return encontrado ? encontrado.slice(buscado.length) : defecto;
}

const DIRECTORIO = path.resolve(opcion("directorio", "."));
const JAR = opcion("jar", process.env.ANDROID_JAR ||
  "/home/leonisauro/opt/android-sdk/platforms/android-34/android.jar");
if (!fs.existsSync(path.join(DIRECTORIO, "index.html"))) {
  console.error("no hay index.html en " + DIRECTORIO);
  process.exit(2);
}
if (!fs.existsSync(JAR)) {
  console.error("no hay android.jar en " + JAR);
  process.exit(2);
}

const HOME = process.env.HOME || "/home/leonisauro";
const CACHE = path.join(HOME, ".cache", "apkc-web", "xml-f");
fs.mkdirSync(CACHE, { recursive: true });
const SITIO = path.join(CACHE, "sitio-" + process.pid);
const PERFIL = path.join(CACHE, "perfil-" + process.pid);
fs.rmSync(SITIO, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
fs.rmSync(PERFIL, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
fs.cpSync(DIRECTORIO, SITIO, {
  recursive: true,
  filter: (origen) => !/(^|\/)\.git(\/|$)/.test(origen),
});

const esperar = (ms) => new Promise((resuelve) => setTimeout(resuelve, ms));
const CHROME = process.env.CHROME_BIN || "/usr/bin/chromium";
const LIBS = "/home/leonisauro/.cache/apkc-web/chromium-libs";
const ENTORNO_NAVEGADOR = {
  ...process.env,
  LD_LIBRARY_PATH: LIBS + (process.env.LD_LIBRARY_PATH ? ":" + process.env.LD_LIBRARY_PATH : ""),
};
const MIMOS = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json",
  ".xml": "text/xml; charset=utf-8", ".txt": "text/plain; charset=utf-8",
  ".jar": "application/java-archive",
};
const WASM_EXEC = "globalThis.Go = globalThis.Go || function Go() {};\n";
const SW_INERTE = "self.addEventListener('install', function (e) { self.skipWaiting(); });\n" +
  "self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });\n";

// Servidor mínimo, solo estáticos del propio origen. `/android-jar` sale del SDK local, no de un
// CDN; el detector de origen cuenta esa petición como propia.
const servidor = http.createServer((peticion, respuesta) => {
  const url = (peticion.url || "/").split("?")[0];
  const relativa = decodeURIComponent(url === "/" ? "/index.html" : url);
  respuesta.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  respuesta.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
  respuesta.setHeader("X-Content-Type-Options", "nosniff");
  respuesta.setHeader("Referrer-Policy", "no-referrer");
  respuesta.setHeader("Cache-Control", "no-store");
  if (relativa === "/android-jar") {
    respuesta.writeHead(200, { "Content-Type": MIMOS[".jar"] });
    return void respuesta.end(fs.readFileSync(JAR));
  }
  if (relativa === "/wasm_exec.js") {
    respuesta.writeHead(200, { "Content-Type": MIMOS[".js"] });
    return void respuesta.end(WASM_EXEC);
  }
  if (relativa === "/sw.js") {
    respuesta.writeHead(200, { "Content-Type": MIMOS[".js"] });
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
const detectorOrigen = crearDetectorOrigen(() => ORIGEN);

const navegador = spawn(CHROME, [
  "--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu",
  "--disable-dev-shm-usage", "--remote-allow-origins=*",
  "--no-first-run", "--disable-extensions", "--disable-sync",
  "--window-size=1440,900",
  "--user-data-dir=" + PERFIL, "--remote-debugging-port=0", ORIGEN + "/index.html",
], { stdio: ["ignore", "pipe", "pipe"], env: ENTORNO_NAVEGADOR });
let salidaNavegador = "";
navegador.stderr.on("data", (d) => { salidaNavegador += d.toString(); });

function apagar() {
  try { navegador.kill("SIGKILL"); } catch (e) { /* ya murió */ }
  try { servidor.close(); } catch (e) { /* ya cerró */ }
  try { fs.rmSync(PERFIL, { recursive: true, force: true, maxRetries: 5 }); } catch (e) { /* en uso */ }
  try { fs.rmSync(SITIO, { recursive: true, force: true, maxRetries: 5 }); } catch (e) { /* en uso */ }
}
process.on("exit", apagar);

let fallos = 0;
function comprueba(nombre, bien, detalle) {
  console.log("[" + (bien ? "PASS" : "FAIL") + "] " + nombre + " — " + detalle);
  if (!bien) fallos++;
}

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
  const cerrar = () => { try { conexion.close(); } catch (e) { /* ya cerró */ } };
  return { exec, evaluar, cerrar };
}

const { exec, evaluar, cerrar } = await conductor();

async function paginaLista() {
  for (let i = 0; i < 120; i++) {
    try {
      const listo = await evaluar(`
        return !!document.getElementById("codigo") && typeof window.AUTOCOMPLETADO !== "undefined" &&
          typeof EDITOR !== "undefined" && typeof estadoPestana !== "undefined" &&
          typeof hospedador !== "undefined" && document.readyState === "complete";
      `);
      if (listo) {
        // iniciarPestana puede restaurar la ruta y vaciar el editor después de que el módulo ya
        // exista: esperar a que el documento deje de cambiar evita sembrar sobre un buffer viejo.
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

// ---- diagnóstico en node sobre el jar real ------------------------------------------------
const bytesJar = new Uint8Array(fs.readFileSync(JAR));
const fin = buscarFinDirectorio(bytesJar.subarray(Math.max(0, bytesJar.length - 65557)));
const entradas = leerEntradasDirectorio(bytesJar.subarray(
  fin.inicioDirectorio, fin.inicioDirectorio + fin.tamanoDirectorio));
const clases = clasesDelJar(entradas);
const rutas = new Map();
const porSimple = new Map();
for (const c of clases) {
  const entrada = Object.assign({}, c.entrada, { ruta: c.ruta });
  rutas.set(c.ruta, entrada);
  if (!porSimple.has(c.simple)) porSimple.set(c.simple, []);
  porSimple.get(c.simple).push(entrada);
}
function leerClase(entrada) {
  const desde = offsetDeDatosLocales(bytesJar.subarray(entrada.local, entrada.local + 30));
  const crudos = bytesJar.subarray(entrada.local + desde, entrada.local + desde + entrada.comprimido);
  return infoDeClase(entrada.metodo === 8 ? zlib.inflateRawSync(crudos) : crudos);
}
// Replica metodosDe (autocompletado.js:202-229) para medir la cadena real sin tocar la página.
function metodosDe(entrada) {
  const vistos = new Set();
  const recorridas = new Set();
  const cadena = [];
  const lista = [];
  let actual = entrada;
  while (actual && !recorridas.has(actual.local)) {
    recorridas.add(actual.local);
    const info = leerClase(actual);
    if (!info) break;
    cadena.push(info.nombre);
    for (const m of info.metodos) {
      if (!m.publico || m.nombre.startsWith("<") || vistos.has(m.nombre)) continue;
      vistos.add(m.nombre);
      lista.push({ texto: m.nombre, pista: (m.estatico ? "static " : "") + m.descriptor });
    }
    if (!info.superclase) break;
    const simple = info.superclase.slice(info.superclase.lastIndexOf(".") + 1);
    actual = rutas.get(info.superclase) || (porSimple.get(simple) || [])[0] || null;
  }
  return { cadena, lista };
}
const desdeActividad = metodosDe(rutas.get("android.app.Activity"));
const desdeVista = metodosDe(rutas.get("android.view.View"));
const metodoActividad = desdeActividad.lista.find((m) => m.texto === "findViewById");
const metodoVista = desdeVista.lista.find((m) => m.texto === "findViewById");
comprueba("(a) metodosDe recorre la cadena de superclases del jar real",
  desdeActividad.cadena.length >= 4 && !!metodoActividad &&
    metodoActividad.pista === "(I)Landroid/view/View;",
  JSON.stringify({ cadena: desdeActividad.cadena, findViewById: metodoActividad }));
comprueba("(c) el prefijo find coteja contra el nombre del método, no contra su descriptor",
  !!metodoVista && metodoVista.texto.startsWith("find"),
  JSON.stringify({ enView: metodoVista, prefijo: "find" }));

const PLANTILLA = `package com.myapp;
import android.app.Activity;
import android.os.Bundle;
import android.view.View;
public class MainActivity extends Activity {
  @Override protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    setContentView(R.layout.main);
    View v = findViewById(R.id.titulo);
    __TECLEO__
  }
}`;
const BASE_JAVA = PLANTILLA.slice(0, PLANTILLA.indexOf("__TECLEO__"));
const ctxDe = (tecleo) => contextoDeCompletado(BASE_JAVA + tecleo, BASE_JAVA.length + tecleo.length);
const ctxVariable = ctxDe("v.find");
const ctxSuelto = ctxDe("find");
const ctxThis = ctxDe("this.find");
comprueba("(b) el tipo de la variable declarada en onCreate se reconoce",
  !!ctxVariable && ctxVariable.modo === "metodos" && ctxVariable.clase === "View" &&
    ctxVariable.prefijo === "find",
  JSON.stringify(ctxVariable));
comprueba("(d) el prefijo suelto find resuelve al tipo en curso declarado",
  !!ctxSuelto && ctxSuelto.modo === "metodos" && ctxSuelto.clase === "Activity" &&
    ctxSuelto.prefijo === "find",
  JSON.stringify(ctxSuelto));
comprueba("(e) this.find resuelve al tipo en curso y deja el this. intacto",
  !!ctxThis && ctxThis.modo === "metodos" && ctxThis.clase === "Activity" &&
    ctxThis.prefijo === "find" && ctxThis.desde === BASE_JAVA.length + 5,
  JSON.stringify(ctxThis));

// ---- preparación de la página -------------------------------------------------------------
comprueba("la página carga con el puente de autocompletado", await paginaLista(),
  "AUTOCOMPLETADO, EDITOR, estadoPestana y hospedador presentes");
const preparado = await evaluar(`
  const n = await ponerJarDeUrl("/android-jar");
  AUTOCOMPLETADO.olvidarJar();
  const indice = await AUTOCOMPLETADO.cargarJar();
  document.querySelector('[data-vista="pestana"]').click();
  return { bytes: n, clases: indice.clases };
`);
comprueba("el android.jar real entra en OPFS desde el propio origen",
  preparado.bytes > 1000000 && preparado.clases > 1000,
  JSON.stringify(preparado));

async function teclear(ruta, base, tecleo) {
  await evaluar(`
    window.estadoPestana.ruta = ${JSON.stringify(ruta)};
    const area = document.getElementById("codigo");
    EDITOR.poner(${JSON.stringify(base)});
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
    return area.value.length;
  `);
  await exec("Input.insertText", { text: tecleo });
  await esperar(1600);
  return evaluar(`
    const caja = document.getElementById("autocompletado");
    const opciones = [...document.querySelectorAll("#autocompletado-lista .autocompletado-opcion")].map((b) => ({
      texto: b.querySelector("code") ? b.querySelector("code").textContent : b.textContent,
      pista: b.querySelector(".autocompletado-pista") ? b.querySelector(".autocompletado-pista").textContent : ""
    }));
    return { visible: !caja.hidden, estado: document.getElementById("autocompletado-estado").textContent,
      opciones, primera: opciones[0] || null,
      findViewById: opciones.find((o) => o.texto === "findViewById") || null,
      medida: window.AUTOCOMPLETADO ? AUTOCOMPLETADO.medida() : null };
  `);
}

const RUTA_JAVA = "/proyecto/src/com/myapp/MainActivity.java";
const RUTA_XML = "/proyecto/res/layout/main.xml";
const XML_BASE = `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android" android:orientation="vertical">
  <TextView android:text="Hola" />
  `;

// ---- oráculo CDP --------------------------------------------------------------------------
const conReceptor = await teclear(RUTA_JAVA, BASE_JAVA, "v.find");
comprueba("v.find abre la lista con findViewById y su descriptor en la pista",
  conReceptor.visible === true && !!conReceptor.findViewById &&
    conReceptor.findViewById.pista === "(I)Landroid/view/View;" &&
    /métodos de android\.view\.View/.test(conReceptor.estado),
  JSON.stringify({ visible: conReceptor.visible, primera: conReceptor.primera,
    findViewById: conReceptor.findViewById, estado: conReceptor.estado,
    medida: conReceptor.medida && conReceptor.medida.metodos }).slice(0, 420));

// El prefijo `find` compartía alfabeto con `findFocus`; la coincidencia por el prefijo del nombre
// completo (la familia `findView*`) tiene que ganar sin una lista de nombres preferidos.
const indiceFind = conReceptor.opciones.findIndex((o) => o.texto === "findViewById");
const indiceFocus = conReceptor.opciones.findIndex((o) => o.texto === "findFocus");
comprueba("v.find pone findViewById primero por prefijo de nombre completo",
  indiceFind === 0 && indiceFocus > indiceFind,
  JSON.stringify({ opciones: conReceptor.opciones.map((o) => o.texto).slice(0, 8) }).slice(0, 340));

// Un prefijo que aísla el nombre buscado comprueba que la primera opción es la esperada; con
// `find` suelto la primera opción depende del orden alfabético de `conPrefijo` y se mide aparte.
const conReceptorPreciso = await teclear(RUTA_JAVA, BASE_JAVA, "v.findV");
comprueba("v.findV pone findViewById primero con su descriptor en la pista",
  conReceptorPreciso.visible === true && !!conReceptorPreciso.primera &&
    conReceptorPreciso.primera.texto === "findViewById" &&
    conReceptorPreciso.primera.pista === "(I)Landroid/view/View;",
  JSON.stringify({ primera: conReceptorPreciso.primera, estado: conReceptorPreciso.estado }).slice(0, 300));

const conThis = await teclear(RUTA_JAVA, BASE_JAVA, "this.find");
comprueba("this.find ofrece findViewById de la actividad en curso con su descriptor",
  conThis.visible === true && !!conThis.primera && conThis.primera.texto === "findViewById" &&
    conThis.primera.pista === "(I)Landroid/view/View;" &&
    /métodos de android\.app\.Activity/.test(conThis.estado),
  JSON.stringify({ visible: conThis.visible, primera: conThis.primera,
    estado: conThis.estado }).slice(0, 340));

const suelto = await teclear(RUTA_JAVA, BASE_JAVA, "find");
comprueba("find sin receptor ofrece métodos del tipo en curso, con findViewById primero",
  suelto.visible === true && !!suelto.primera && suelto.primera.texto === "findViewById" &&
    suelto.primera.pista === "(I)Landroid/view/View;" &&
    /métodos de android\.app\.Activity/.test(suelto.estado),
  JSON.stringify({ visible: suelto.visible, primera: suelto.primera, estado: suelto.estado }).slice(0, 340));

const enXml = await teclear(RUTA_XML, XML_BASE, "find");
const nombresJava = enXml.opciones.filter((o) =>
  o.texto === "findViewById" || /\([A-Z]\)L[^;]+;/.test(o.pista));
comprueba("en .xml el mismo prefijo no ofrece ningún método Java",
  nombresJava.length === 0 && (!enXml.visible || /^xml ·/.test(String(enXml.estado))),
  JSON.stringify({ visible: enXml.visible, estado: enXml.estado,
    opciones: enXml.opciones.slice(0, 5) }).slice(0, 340));

// Con un prefijo que sí abre la lista en XML se comprueba la otra dirección del contrato: el
// estado dice `xml · …` y la lista no trae ni un método del jar.
const enXmlVisible = await teclear(RUTA_XML, XML_BASE, "<TextVie");
comprueba("la lista XML dice su lenguaje y no cruza métodos Java",
  enXmlVisible.visible === true && /^xml ·/.test(String(enXmlVisible.estado)) &&
    enXmlVisible.opciones.every((o) => o.texto !== "findViewById" && !/\([A-Z]\)L[^;]+;/.test(o.pista)),
  JSON.stringify({ visible: enXmlVisible.visible, estado: enXmlVisible.estado,
    opciones: enXmlVisible.opciones.slice(0, 5) }).slice(0, 340));

const origen = detectorOrigen.informe();
comprueba("cero peticiones fuera del origen", origen.limpio === true,
  JSON.stringify({ observadas: origen.observadas, ajenas: origen.ajenas }));

const total = 15;
cerrar();
console.log(origen.limpio ? "[origen] PASS" : "[origen] FAIL");
console.log(fallos === 0 ? "[sonda] " + total + "/" + total + " casos en PASS" :
  "[sonda] " + fallos + " caso(s) en FAIL");
// el socket de CDP y el servidor pueden conservar referencias tras el último caso: el veredicto
// ya está impreso, así que el cierre es explícito y no depende de que el event loop se vacíe.
process.exit(fallos === 0 && origen.limpio ? 0 : 1);
