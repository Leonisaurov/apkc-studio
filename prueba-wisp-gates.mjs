// Falsificación de los dos gates del módulo WISP, sin red y sin navegador: usa la misma regla que
// `prueba-pestana.js` (`wisp-gates.js`) y comprueba que **falla** cuando debe fallar.
//
// uso: node studio/prueba-wisp-gates.mjs
// sale 0 si las dos falsificaciones se comportan como se espera; 1 si alguna deja pasar lo que
// tenía que rechazar.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as gates from "./wisp-gates.js";
import { hostsPermitidos, consentimientoDelEscenario } from "./wisp-gate-propia.js";
import {
  resolverPorWisp, nucleoDisponible, CONTRATO_NUCLEO, crearEleccion, crearPanelWisp,
  cargarRelays, leerBytesAcotado, validarRespuestaNucleo, MAX_RELAYS_BYTES, prepararCAS,
  prepararCASOficial, MAX_CAS_GO_ENV,
} from "./wisp.js";
import {
  validarEntrada, leerIndice, resolverDependencia, sha256Hex, MAX_ARTEFACTO, MAX_INDICE_BYTES,
} from "./deps.js";
import { instalarPuenteWisp } from "./wisp-puente.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUERTO = 8791;
let fallos = 0;
let responderWispRouter = null;
let jsonWispGetRouter = null;
function comprueba(nombre, cond, detalle) {
  if (cond) console.log("  ok   " + nombre + (detalle ? " — " + detalle : ""));
  else { fallos++; console.log("  FALLA " + nombre + (detalle ? " — " + detalle : "")); }
}
if (typeof WebSocket !== "function") {
  // `sondearRelay` admite un doble, pero si el propio node no trae WebSocket el handshake real
  // tampoco podría correr en el modo externo: se avisa en vez de fingir que el gate está listo.
  console.log("  aviso: este node no trae WebSocket global; el handshake real del modo externo no podría ejecutarse");
}

// --- el paquete WISP de mentira: [tipo u8][streamID u32 LE][carga...] ---------------------------
function paqueteWisp(tipo, flujo, bufferPackets) {
  const b = new Uint8Array(9);
  const vista = new DataView(b.buffer);
  b[0] = tipo;
  vista.setUint32(1, flujo, true);
  vista.setUint32(5, bufferPackets == null ? 0 : bufferPackets, true);
  return b;
}

// Un WebSocket de mentira que no sale a la red: dispara `open` y luego un `message` con el paquete
// indicado. Sirve para ejercitar el framing del handshake sin tocar un relay de terceros.
function socketFalso({ tipo = gates.TIPO_CONTINUE, flujo = 0, bufferPackets = 128 } = {}) {
  return class WebSocketFalso {
    constructor(url) {
      this.url = url;
      this.oyentes = new Map();
      setTimeout(() => this.dispara("open", {}), 0);
      setTimeout(() => this.dispara("message", { data: paqueteWisp(tipo, flujo, bufferPackets) }), 5);
    }
    addEventListener(nombre, fn) {
      if (!this.oyentes.has(nombre)) this.oyentes.set(nombre, []);
      this.oyentes.get(nombre).push(fn);
    }
    dispara(nombre, evento) { for (const fn of this.oyentes.get(nombre) || []) fn(evento); }
    close() { this.dispara("close", { code: 1000 }); }
  };
}

const datosRelays = JSON.parse(fs.readFileSync(path.join(__dirname, "wisp-relays.json"), "utf8"));
const leidos = gates.revisarRelays(datosRelays);
const hosts = gates.hostsDeRelays(leidos.relays);

// --- gate por defecto ---------------------------------------------------------------------------
{
  const locales = [
    "http://127.0.0.1:" + PUERTO + "/index.html",
    "http://127.0.0.1:" + PUERTO + "/wisp-relays.json",
    "data:text/plain,hola",
    "blob:http://127.0.0.1:" + PUERTO + "/descarga",
  ];
  const limpio = gates.clasificarUrls(locales, { puerto: PUERTO });
  comprueba("gate por defecto: las URLs del propio origen, data: y blob: pasan",
    limpio.ajenas.length === 0, limpio.locales.length + " locales, cero ajenas");

  // el puerto vecino no se cuela aunque comparta prefijo de texto
  const vecino = gates.clasificarUrls(["http://127.0.0.1:87910/apkc.wasm"], { puerto: PUERTO });
  comprueba("gate por defecto: un puerto que empieza igual no cuenta como el origen",
    vecino.ajenas.length === 1, vecino.ajenas[0]);

  // falsificación 1: un wss:// ajeno tiene que hacer fallar el gate por defecto
  const conAjeno = gates.clasificarUrls(
    locales.concat(["wss://relay-ajeno.example/wisp/"]), { puerto: PUERTO });
  comprueba("falsificación 1: un wss:// ajeno rompe el gate por defecto",
    conAjeno.ajenas.length === 1 && conAjeno.ajenas[0] === "wss://relay-ajeno.example/wisp/",
    "ajenas: " + conAjeno.ajenas.join(", "));
  console.log("  salida falsificación 1: gate por defecto -> " +
    (conAjeno.ajenas.length ? "FALLA con " + conAjeno.ajenas.length + " URL ajena (" + conAjeno.ajenas[0] + ")"
      : "PASA (mal: no detectó el wss://)"));

  // falsificación 3: `data:` y `blob:` no se aceptan por el esquema, sino por el origen que
  // incrustan. Un host ajeno dentro del texto opaco tiene que romper el gate igual que un `wss://`
  for (const [que, url, local] of [
    ["blob: con origin ajeno incrustado", "blob:https://relay-ajeno.example/uuid", false],
    ["data: con wss:// ajeno incrustado", "data:text/html,wss://relay-ajeno.example/wisp/", false],
    ["blob: con origin local incrustado", "blob:http://127.0.0.1:" + PUERTO + "/uuid", true],
    ["data: sin contenido externo", "data:text/html,<b>hola</b>", true],
  ]) {
    const r = gates.clasificarUrls([url], { puerto: PUERTO });
    comprueba("gate por defecto: " + que + " se clasifica como " + (local ? "local" : "ajena"),
      local ? (r.locales.length === 1 && r.ajenas.length === 0) : (r.locales.length === 0 && r.ajenas.length === 1),
      "locales: [" + r.locales.join(", ") + "] ajenas: [" + r.ajenas.join(", ") + "]");
  }

  // la regla anterior (aceptar `data:`/`blob:` por el mero esquema) es la que dejaba pasar el host
  // ajeno; se reproduce aquí para dejar escrito qué es lo que el filtro nuevo impide
  const filtroAnterior = (texto) => /^(?:data|blob):/i.test(String(texto));
  comprueba("falsificación 3: sin el filtro de origen incrustado, el blob: ajeno sería local",
    filtroAnterior("blob:https://relay-ajeno.example/uuid") === true &&
    gates.clasificarUrls(["blob:https://relay-ajeno.example/uuid"], { puerto: PUERTO }).ajenas.length === 1,
    "regla anterior: local; regla actual: ajena");
  console.log("  salida falsificación 3: regla anterior -> " +
    (filtroAnterior("blob:https://relay-ajeno.example/uuid") ? "local (mal)" : "ajena") +
    " | regla actual -> " +
    (gates.clasificarUrls(["blob:https://relay-ajeno.example/uuid"], { puerto: PUERTO }).ajenas.length
      ? "ajena (bien)" : "local (mal)"));
}

// --- el relay propio: fijar la URL no abre el gate sin consentimiento ---------------------------
// Se falsifica el entorno de cada escenario sin tocar `process.env` y sin abrir socket: la URL se
// clasifica con la misma regla que usan `prueba-pestana.js` y `prueba-sitio.js`.
{
  const URL_PROPIA = "wss://wisp.dolci-vita.link/wisp/";
  const listaPara = (entorno) => hostsPermitidos({
    hosts: [],
    urlPropia: entorno.APKC_WISP_URL_PROPIA || "",
    consentimiento: consentimientoDelEscenario(entorno),
  });
  const clasifica = (entorno, url = URL_PROPIA) => gates.clasificarUrls([url],
    { puerto: PUERTO, hostsPermitidos: listaPara(entorno) });

  const sinVariable = clasifica({});
  comprueba("relay propio: sin APKC_WISP_URL_PROPIA, wss://wisp.dolci-vita.link/wisp/ es ajeno",
    sinVariable.ajenas.length === 1 && sinVariable.ajenas[0] === URL_PROPIA,
    "ajenas: " + sinVariable.ajenas.join(", "));

  const sinConsent = clasifica({ APKC_WISP_URL_PROPIA: URL_PROPIA });
  comprueba("relay propio: con la URL pero sin consentimiento sigue siendo ajeno",
    sinConsent.ajenas.length === 1 && sinConsent.ajenas[0] === URL_PROPIA,
    "ajenas: " + sinConsent.ajenas.join(", "));

  const conConsent = clasifica({ APKC_WISP_URL_PROPIA: URL_PROPIA, APKC_WISP_CONSENTIMIENTO: "1" });
  comprueba("relay propio: con URL y consentimiento se clasifica como permitido",
    conConsent.locales.length === 1 && conConsent.ajenas.length === 0,
    "locales: " + conConsent.locales.join(", "));

  // Hallazgo CONFIRMADO (crítico modo B): la entrada consentida se emitía como host suelto y
  // `clasificarUrls` aceptaba otro esquema sobre ese mismo host. Se falsifica el input exacto.
  const propio = hostsPermitidos({ urlPropia: URL_PROPIA, consentimiento: true });
  const degrade = gates.clasificarUrls(["http://wisp.dolci-vita.link/x"],
    { puerto: PUERTO, hostsPermitidos: propio });
  comprueba("relay propio: la entrada consentida lleva esquema wss://",
    propio.length === 1 && propio[0] === "wss://wisp.dolci-vita.link", JSON.stringify(propio));
  comprueba("relay propio: http:// al host consentido para wss:// sigue siendo ajeno",
    degrade.locales.length === 0 && degrade.ajenas.length === 1 &&
      degrade.ajenas[0] === "http://wisp.dolci-vita.link/x", JSON.stringify(degrade));
  console.log("  salida falsificación esquema: propio=" + JSON.stringify(propio) +
    " | http-con-propio=" + JSON.stringify(degrade));

  // Un host parecido y una URL http:// no se cuelan en la lista del host declarado.
  const parecido = clasifica({ APKC_WISP_URL_PROPIA: URL_PROPIA, APKC_WISP_CONSENTIMIENTO: "1" },
    "wss://wisp.dolci-vita.link.ejemplo.invalid/wisp/");
  const http = clasifica({ APKC_WISP_URL_PROPIA: "http://wisp.dolci-vita.link/wisp/",
    APKC_WISP_CONSENTIMIENTO: "1" });
  comprueba("relay propio: un host parecido y una URL http:// siguen siendo ajenos",
    parecido.ajenas.length === 1 && http.ajenas.length === 1,
    [...parecido.ajenas, ...http.ajenas].join(", "));

  // El evento que antes escapaba: `webSocketCreated` entra en el registro y se clasifica igual.
  const registro = { peticiones: [], webSockets: [] };
  const contado = gates.acumularRed(registro,
    { method: "Network.webSocketCreated", params: { url: URL_PROPIA, requestId: "sock-1" } });
  const { ajenas: delSocket } = gates.clasificarUrls(registro.webSockets,
    { puerto: PUERTO, hostsPermitidos: listaPara({ APKC_WISP_URL_PROPIA: URL_PROPIA }) });
  comprueba("relay propio: el webSocketCreated se cuenta y sin consentimiento sigue siendo ajeno",
    contado === true && registro.webSockets.length === 1 && delSocket.length === 1,
    registro.webSockets.join(", "));
}

// --- gate de red: toda sesión cuenta ------------------------------------------------------------
// El registro del gate se llena con los mensajes de CDP de la sesión de la página **y** de la de
// cada worker. Un evento de un worker llega con su `sessionId`; filtrar por sesión —lo que hacía
// el gate cuando la conexión solo enganchaba `page`— deja el `wss://` del worker fuera de las dos
// listas y el gate lo da por bueno. Aquí se prueba la regla con mensajes de mentira.
{
  const registro = { peticiones: [], webSockets: [] };
  const eventos = [
    { method: "Network.requestWillBeSent",
      params: { request: { url: "http://127.0.0.1:" + PUERTO + "/index.html" } } },
    { method: "Network.webSocketCreated",
      params: { url: "blob:http://127.0.0.1:" + PUERTO + "/descarga" } },
    { method: "Network.webSocketCreated", params: { url: "wss://relay-ajeno.example/wisp/" },
      sessionId: "sesion-de-worker" },
    { method: "Network.requestWillBeSent",
      params: { request: { url: "http://127.0.0.1:" + PUERTO + "/apkc.wasm" } },
      sessionId: "sesion-de-worker" },
    { method: "Runtime.consoleAPICalled", params: {} },
    { method: "Network.webSocketCreated", params: {} }, // sin URL: no suma y no revienta
  ];
  let sumados = 0;
  for (const evento of eventos) if (gates.acumularRed(registro, evento)) sumados++;
  comprueba("gate de red: los eventos de la sesión de un worker entran en el mismo registro",
    sumados === 4 && registro.peticiones.length === 2 && registro.webSockets.length === 2,
    sumados + " sumados, " + registro.peticiones.length + " peticiones, " +
      registro.webSockets.length + " websockets");

  const { ajenas: delWorker } = gates.clasificarUrls(registro.webSockets, { puerto: PUERTO });
  comprueba("gate de red: el wss:// abierto en un worker se clasifica como ajeno",
    delWorker.length === 1 && delWorker[0] === "wss://relay-ajeno.example/wisp/",
    delWorker.join(", ") || "no se vio ningún wss:// ajeno");

  // falsificación 4: la regla vieja, la que solo miraba los mensajes de la sesión de la página
  const soloPagina = { peticiones: [], webSockets: [] };
  for (const evento of eventos) if (!evento.sessionId) gates.acumularRed(soloPagina, evento);
  const { ajenas: conSoloPagina } = gates.clasificarUrls(soloPagina.webSockets, { puerto: PUERTO });
  comprueba("falsificación 4: mirando solo la sesión de la página, el wss:// del worker escapa",
    conSoloPagina.length === 0 && soloPagina.webSockets.length === 1,
    soloPagina.webSockets.length + " websocket(s) vistos y " + conSoloPagina.length + " ajenos");
  console.log("  salida falsificación 4: solo la sesión de la página -> PASA (mal: el wss:// del " +
    "worker no se vio)");
}

// --- gate del modo externo ----------------------------------------------------------------------
{
  // la lista versionada pasa sus exigencias
  comprueba("modo externo: la lista versionada tiene 6 relays verificados, con latencia y v1",
    leidos.relays.length === gates.RELAYS_ESPERADOS && hosts.length > 0,
    leidos.relays.length + " relays, " + hosts.length + " hosts");

  // sin núcleo no se abre ni un socket y el motivo es el acordado
  let llamadas = 0;
  const sinNucleo = await gates.ejecutarGateExterno({
    datos: datosRelays, nucleo: false, puerto: PUERTO,
    abrir: () => { llamadas++; return Promise.resolve({ ok: true, url: "wss://x/" }); },
  });
  comprueba("modo externo: sin núcleo falla con el motivo y sin abrir socket",
    sinNucleo.ok === false && sinNucleo.motivo === gates.MOTIVO_SIN_NUCLEO &&
    sinNucleo.sockets === 0 && llamadas === 0,
    JSON.stringify({ motivo: sinNucleo.motivo, sockets: sinNucleo.sockets, llamadas }).slice(0, 240));

  // la lista se rechaza si pierde un relay, si uno no está verificado o si habla v2
  const incompleta = { ...datosRelays, relays: datosRelays.relays.slice(0, 3) };
  let motivoCinco = "";
  try { gates.revisarRelays(incompleta); } catch (e) { motivoCinco = String(e.message); }
  comprueba("modo externo: una lista incompleta de relays se rechaza",
    /exige 4/.test(motivoCinco), motivoCinco);

  for (const [que, roto] of [
    ["no verificado", { ...datosRelays.relays[0], verified: false }],
    ["sin latencia", { ...datosRelays.relays[0], latencyMs: null }],
    ["protocolo v2", { ...datosRelays.relays[0], protocol: "v2" }],
  ]) {
    let motivo = "";
    try {
      gates.revisarRelays({ ...datosRelays, relays: [roto, ...datosRelays.relays.slice(1)] });
    } catch (e) { motivo = String(e.message); }
    comprueba("modo externo: un relay " + que + " se rechaza", motivo.length > 0, motivo.slice(0, 180));
  }

  // con núcleo y todos los hosts en la lista, el gate pasa
  const bueno = await gates.ejecutarGateExterno({
    datos: datosRelays, nucleo: true, puerto: PUERTO,
    abrir: (url) => Promise.resolve({ ok: true, url, protocol: "v1", bufferPackets: 128 }),
  });
  comprueba("modo externo: con núcleo y los 6 hosts declarados, el gate pasa",
    bueno.ok === true && bueno.sockets === gates.RELAYS_ESPERADOS,
    JSON.stringify({ ok: bueno.ok, sockets: bueno.sockets }).slice(0, 160));

  // falsificación 2: una conexión a un host que no está en la lista rompe el modo externo
  const fuera = await gates.ejecutarGateExterno({
    datos: datosRelays, nucleo: true, puerto: PUERTO,
    abrir: () => Promise.resolve({ ok: true, url: "wss://relay-ajeno.example/wisp/", protocol: "v1" }),
  });
  comprueba("falsificación 2: un relay fuera de la lista rompe el modo externo",
    fuera.ok === false && /fuera de la lista de relays/.test(fuera.motivo),
    fuera.motivo.slice(0, 240));
  console.log("  salida falsificación 2: modo externo -> " +
    (fuera.ok === false ? "FALLA: " + fuera.motivo : "PASA (mal: no detectó el host ajeno)"));

  // el handshake: solo CONTINUE con streamID 0; DATA, otro stream o un cierre se rechazan
  const handshake = await gates.sondearRelay("wss://wisp.local/wisp/",
    { WebSocketImpl: socketFalso({ tipo: gates.TIPO_CONTINUE, flujo: 0, bufferPackets: 2147483647 }) });
  comprueba("handshake: CONTINUE con streamID 0 se acepta y devuelve bufferPackets",
    handshake.ok === true && handshake.bufferPackets === 2147483647,
    JSON.stringify(handshake).slice(0, 200));

  for (const [que, doble] of [
    ["DATA como primer paquete", socketFalso({ tipo: gates.TIPO_DATA, flujo: 0 })],
    ["CONTINUE de otro flujo", socketFalso({ tipo: gates.TIPO_CONTINUE, flujo: 7 })],
  ]) {
    let motivo = "";
    try {
      await gates.sondearRelay("wss://wisp.local/wisp/", { WebSocketImpl: doble, plazoMs: 1000 });
    } catch (e) { motivo = String(e.message); }
    comprueba("handshake: " + que + " se rechaza", motivo.length > 0, motivo.slice(0, 180));
  }
}

// --- el puente del núcleo: la página solo ve apkcWisp cuando el wasm lo anuncia ------------------
// Sin red y sin navegador: el doble de `enviar` contesta con bytes enlatados y un sha256 calculado
// aquí, que es lo que `validarRespuestaNucleo` (wisp.js:294-323) exige antes de pintar el artefacto.
{
  const bytes = new TextEncoder().encode("artefacto enlatado para el puente WISP\n");
  const resumen = await crypto.subtle.digest("SHA-256", bytes);
  const huella = [...new Uint8Array(resumen)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const pagina = {};
  const escritos = [];
  let llamadas = 0;
  let rutaNucleo = "/deps/com/example/prueba/1.0/prueba-1.0.jar";
  const puente = instalarPuenteWisp({
    global: pagina, contrato: CONTRATO_NUCLEO,
    enviar: (mensaje) => {
      if (mensaje.metodo === "obtener") llamadas++;
      if (mensaje.tipo !== "wisp") throw new Error("el puente envió " + mensaje.tipo + ", no wisp");
      return Promise.resolve({
        id: llamadas, tipo: "wisp",
        respuesta: {
          ok: true, bytes: buffer, sha256: huella, ruta: rutaNucleo,
        },
      });
    },
  });
  const consultar = () => resolverPorWisp({
    relay: "wss://wisp.local/wisp/", coordenada: "com.example:prueba:1.0",
    hospedador: {
      escribir: async (ruta, datos) => {
        escritos.push({ ruta, datos });
        return { tipo: "escrito" };
      },
    },
    global: pagina,
  });

  comprueba("puente WISP: al instalarlo, la página no ve ningún núcleo",
    nucleoDisponible(pagina) === false && puente.estaActivo() === false);

  let motivo = "";
  try { await consultar(); } catch (e) { motivo = String(e.message); }
  comprueba("puente WISP: sin activar falla con el error del contrato y sin hablar con el worker",
    /núcleo WISP no disponible/.test(motivo) && llamadas === 0,
    motivo.slice(0, 130) + " — llamadas " + llamadas);

  let contratoAjeno = "";
  try { puente.activar({ contrato: "apkc-wisp/2", activo: true }); }
  catch (e) { contratoAjeno = String(e.message); }
  comprueba("puente WISP: un contrato ajeno no activa el núcleo",
    contratoAjeno.length > 0 && nucleoDisponible(pagina) === false && llamadas === 0,
    contratoAjeno.slice(0, 130));

  puente.activar({ contrato: CONTRATO_NUCLEO, activo: true });
  comprueba("puente WISP: activar con el contrato expone los dos globales del contrato",
    nucleoDisponible(pagina) === true &&
    typeof pagina.apkcWispCargarCAs === "function" && puente.estaActivo() === true);

  const recibido = await consultar();
  comprueba("puente WISP: un mensaje obtener devuelve bytes, sha256 y ruta validados",
    llamadas === 1 && recibido.bytes instanceof Uint8Array &&
    recibido.sha256 === huella && recibido.ruta.startsWith("/deps/"),
    JSON.stringify({ llamadas, sha256: recibido.sha256 === huella, ruta: recibido.ruta }).slice(0, 160));
  // El puente entrega una copia (`new Uint8Array(buffer)`), así que se comparan los bytes, no
  // la identidad del objeto.
  const escrito = escritos[0];
  comprueba("puente WISP: los bytes validados se escriben en la ruta devuelta",
    escritos.length === 1 && escrito.ruta === recibido.ruta &&
    escrito.datos instanceof Uint8Array && escrito.datos.length === recibido.bytes.length &&
    escrito.datos.every((b, i) => b === recibido.bytes[i]),
    JSON.stringify(escritos.map((e) => e.ruta)).slice(0, 160));

  // El destino no es decoración: si el núcleo contesta con una ruta de otra carpeta, se rechaza
  // antes de escribir aunque el sha256 cuadre con esos bytes.
  const destinoAjeno = await resolverPorWisp({
    relay: "wss://wisp.local/wisp/", coordenada: "com.example:prueba:1.0",
    destino: "/deps/otro/1.0/",
    hospedador: { escribir: async () => { escritos.push({ ruta: "AJENA" }); return { tipo: "escrito" }; } },
    global: pagina,
  }).then(() => "escribió", (e) => String(e.message));
  comprueba("destino: un núcleo que devuelve otra carpeta se rechaza",
    /no está bajo el destino pedido/.test(destinoAjeno) && escritos.length === 1,
    destinoAjeno.slice(0, 160));

  // Y sin pasar `destino`: la coordenada pide /deps/com/example/prueba/1.0/, así que el prefijo
  // se deriva de `peticion.destino`. Un núcleo que devuelva /deps/otro/... no se pinta ni se escribe.
  rutaNucleo = "/deps/otro/1.0/otro.jar";
  const destinoDerivado = await resolverPorWisp({
    relay: "wss://wisp.local/wisp/", coordenada: "com.example:prueba:1.0",
    hospedador: { escribir: async () => { escritos.push({ ruta: "AJENA" }); return { tipo: "escrito" }; } },
    global: pagina,
  }).then(() => "escribió", (e) => String(e.message));
  comprueba("destino: sin argumento se deriva de la coordenada y se rechaza /deps/otro/",
    /no está bajo el destino pedido/.test(destinoDerivado) && escritos.length === 1,
    destinoDerivado.slice(0, 160));
  rutaNucleo = "/deps/com/example/prueba/1.0/prueba-1.0.jar";

  puente.desactivar();
  let sinNucleoDespues = "";
  try { await consultar(); } catch (e) { sinNucleoDespues = String(e.message); }
  comprueba("puente WISP: desactivar retira el núcleo y vuelve al error de sin núcleo",
    nucleoDisponible(pagina) === false && !pagina.apkcWispCargarCAs &&
    /núcleo WISP no disponible/.test(sinNucleoDespues) && llamadas === 3,
    sinNucleoDespues.slice(0, 130) + " — llamadas " + llamadas);
}

// --- falsificación 5: revocar cierra el relay que el panel había consentido ----------------------
// Sin diálogo real (`showModal` ausente) el panel es un doble de prueba: `decidir` solo existe ahí
// y sirve para consentir un relay ajeno sin abrir socket. Después, `desactivar` y `olvidar` tienen
// que hacer que `resolverPorWisp` vuelva a rechazar exactamente ese relay sin panel.
{
  const nodo = (extra) => Object.assign({
    textContent: "", value: "", hidden: false, children: [],
    classList: { toggle() {}, remove() {}, add() {} },
    addEventListener() {}, appendChild() {},
  }, extra || {});
  const porId = {};
  for (const id of ["wisp-estado", "wisp-activar", "wisp-desactivar", "wisp-selector",
    "wisp-relay", "wisp-url", "wisp-url-estado", "wisp-aviso", "wisp-recordar",
    "wisp-cas", "wisp-cas-huella", "wisp-cas-estado", "wisp-general-aviso",
    "wisp-general-activar", "wisp-general-cancelar", "wisp-general-recordar",
    "wisp-general-estado"]) porId[id] = nodo();
  const relay = "wss://relay-consentido.example/wisp/";
  porId["wisp-url"].value = relay;
  porId["wisp-aviso"].open = false;
  porId["wisp-general-aviso"].open = false;
  const documento = { getElementById: (id) => porId[id] || null, createElement: () => nodo() };
  const panel = crearPanelWisp({
    documento, almacen: null,
    fetchImpl: async () => { throw new Error("sin red en la falsificación"); },
  });
  comprueba("revocación: sin diálogo real, el panel expone el enganche de prueba",
    typeof panel.decidir === "function");
  panel.decidir(true);
  comprueba("revocación: el doble de prueba entrega el relay consentido",
    panel.relayActual() === relay, relay);

  const consultar = () => resolverPorWisp({
    relay, coordenada: "com.example:prueba:1.0",
    hospedador: { escribir: async () => ({ tipo: "escrito" }) },
  }).then(() => "pasó", (e) => String(e.message));

  const conConsentimiento = await consultar();
  comprueba("revocación: con consentimiento el relay pasa la puerta (y solo falla por sin núcleo)",
    /núcleo WISP no disponible/.test(conConsentimiento), conConsentimiento.slice(0, 140));

  panel.desactivar();
  const trasDesactivar = await consultar();
  comprueba("revocación: tras desactivar, el relay consentido ya no pasa la puerta",
    /relay WISP no autorizado sin consentimiento/.test(trasDesactivar),
    trasDesactivar.slice(0, 140));

  porId["wisp-url"].value = relay;
  panel.decidir(true);
  panel.relayActual();
  crearEleccion({ almacen: null }).olvidar();
  const trasOlvidar = await consultar();
  comprueba("revocación: tras olvidar, el relay consentido ya no pasa la puerta",
    /relay WISP no autorizado sin consentimiento/.test(trasOlvidar),
    trasOlvidar.slice(0, 140));

  // Rechazar el aviso (`decidir(false)`) también revoca: un «no» tardío no deja el relay vivo.
  porId["wisp-url"].value = relay;
  panel.decidir(true);
  panel.relayActual();
  panel.decidir(false);
  const trasRechazar = await consultar();
  comprueba("revocación: tras rechazar, el relay consentido ya no pasa la puerta",
    /relay WISP no autorizado sin consentimiento/.test(trasRechazar),
    trasRechazar.slice(0, 140));
}

// --- falsificación 6: cotas del índice, del relay y de los bytes declarados ----------------------
{
  const bytes = new TextEncoder().encode("PK\u0003\u0004artefacto de prueba\n");
  const hash = await sha256Hex(bytes);
  const fichero = "deps/com.example/prueba/1.0/prueba-1.0.jar";
  const entrada = {
    coordenada: "com.example:prueba:1.0", grupo: "com.example", artefacto: "prueba",
    version: "1.0", extension: "jar", fichero, bytes: 2 * 1024 * 1024 * 1024, sha256: hash,
  };
  const motivoBytes = validarEntrada(entrada);
  comprueba("cota de bytes: una entrada no puede declarar 2 GiB",
    /bytes por encima del tope/.test(motivoBytes), motivoBytes);
  comprueba("cota de bytes: la misma entrada con tamaño real sí pasa",
    validarEntrada({ ...entrada, bytes: bytes.length }) === "", bytes.length + " bytes");

  const respuesta = (cuerpo, tipo) => ({
    ok: true, status: 200,
    headers: { get: (n) => (String(n).toLowerCase() === "content-type" ? tipo : null) },
    text: async () => cuerpo,
  });
  const indice = { version: 1, generado: "", artefactos: [] };
  const indiceGrande = JSON.stringify(indice) + " ".repeat(MAX_INDICE_BYTES);
  let falloIndice = "";
  let opcionesIndice = null;
  try {
    await leerIndice({ fetchImpl: async (_u, opciones) => {
      opcionesIndice = opciones;
      return respuesta(indiceGrande, "application/json");
    } });
  } catch (e) { falloIndice = String(e.message); }
  comprueba("cota de bytes: un deps-index.json de más de 1 MiB se rechaza entero",
    falloIndice.includes("pasa de " + MAX_INDICE_BYTES + " bytes"), falloIndice.slice(0, 140));
  comprueba("fetch del índice: redirect error",
    !!opcionesIndice && opcionesIndice.redirect === "error", JSON.stringify(opcionesIndice));

  const relaysGrandes = JSON.stringify(datosRelays) + " ".repeat(MAX_RELAYS_BYTES);
  let falloRelays = "";
  let opcionesRelays = null;
  try {
    await cargarRelays({ fetchImpl: async (_u, opciones) => {
      opcionesRelays = opciones;
      return respuesta(relaysGrandes, "application/json");
    } });
  } catch (e) { falloRelays = String(e.message); }
  comprueba("cota de bytes: un wisp-relays.json de más de 64 KiB se rechaza entero",
    falloRelays.includes("pasa de " + MAX_RELAYS_BYTES + " bytes"), falloRelays.slice(0, 140));
  comprueba("fetch de relays: redirect error",
    !!opcionesRelays && opcionesRelays.redirect === "error", JSON.stringify(opcionesRelays));

  const indiceBueno = { version: 1, generado: "", artefactos: [{ ...entrada, bytes: bytes.length }] };
  let opcionesArtefacto = null;
  await resolverDependencia({
    coord: "com.example:prueba:1.0",
    hospedador: { escribir: async () => ({ tipo: "escrito" }) },
    fetchImpl: async (url, opciones) => {
      if (url === "./deps-index.json") return respuesta(JSON.stringify(indiceBueno), "application/json");
      opcionesArtefacto = opciones;
      return {
        ok: true, status: 200, headers: { get: () => "application/java-archive" },
        arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      };
    },
  });
  comprueba("fetch del artefacto: redirect error",
    !!opcionesArtefacto && opcionesArtefacto.redirect === "error", JSON.stringify(opcionesArtefacto));
}

// --- falsificación 7: la cota binaria se aplica antes de asignar memoria ------------------------
{
  const indice = { version: 1, generado: "", artefactos: [{
    coordenada: "com.example:prueba:1.0", grupo: "com.example", artefacto: "prueba", version: "1.0",
    extension: "jar", fichero: "deps/com.example/prueba/1.0/prueba-1.0.jar",
    bytes: 4, sha256: "0".repeat(64),
  }] };
  const respuestaIndice = {
    ok: true, status: 200, headers: { get: () => "application/json" },
    text: async () => JSON.stringify(indice),
  };
  let escritos = 0;
  const resolverCon = (cuerpo) => resolverDependencia({
    coord: "com.example:prueba:1.0",
    hospedador: { escribir: async () => { escritos++; return { tipo: "escrito" }; } },
    fetchImpl: async (url) => {
      if (url === "./deps-index.json") return respuestaIndice;
      return {
        ok: true, status: 200, headers: { get: () => "application/java-archive" },
        arrayBuffer: async () => cuerpo,
      };
    },
  });

  let falloDeclarado = "";
  try { await resolverCon(new Uint8Array([1, 2, 3, 4, 5]).buffer); }
  catch (e) { falloDeclarado = String(e.message); }
  comprueba("cota de bytes: cuerpo mayor al declarado se rechaza antes de escribir",
    /tamaño no coincide con el índice/.test(falloDeclarado) && escritos === 0,
    falloDeclarado.slice(0, 140));

  // Un `ArrayBuffer` fingido con byteLength gigante no se convierte en Uint8Array: el tope se
  // mira antes de la asignación.
  let falloTope = "";
  try { await resolverCon({ byteLength: MAX_ARTEFACTO + 1 }); }
  catch (e) { falloTope = String(e.message); }
  comprueba("cota de bytes: cuerpo mayor al tope se rechaza antes de asignar memoria",
    falloTope.includes("pasa de " + MAX_ARTEFACTO + " bytes") && escritos === 0,
    falloTope.slice(0, 140));

  // Con `body.getReader`, el primer trozo ya anuncia más del tope: se cancela el lector y no se
  // llega a llamar a `arrayBuffer` ni a reservar el búfer grande.
  let cancelado = 0;
  let enteroLeido = false;
  const cuerpoStream = {
    body: { getReader: () => ({
      async read() { return { done: false, value: { byteLength: MAX_ARTEFACTO + 1, length: 0 } }; },
      async cancel() { cancelado++; },
      releaseLock() {},
    }) },
    arrayBuffer: async () => { enteroLeido = true; return new ArrayBuffer(0); },
  };
  let falloStream = "";
  try { await leerBytesAcotado(cuerpoStream, MAX_ARTEFACTO); }
  catch (e) { falloStream = String(e.message); }
  comprueba("cota de bytes: el stream se cancela antes de asignar el búfer gigante",
    falloStream.includes("pasa de " + MAX_ARTEFACTO + " bytes") &&
    cancelado === 1 && enteroLeido === false, falloStream.slice(0, 140));
}

// --- falsificación 8: un `read()` que lanza también cancela el stream ---------------------------
{
  let cancel = 0;
  let release = 0;
  const cuerpoRoto = {
    body: { getReader: () => ({
      read() { throw "boom-read"; },
      async cancel() { cancel++; },
      releaseLock() { release++; },
    }) },
    arrayBuffer: async () => { throw new Error("no se debe leer entero"); },
  };
  let motivo = "";
  try { await leerBytesAcotado(cuerpoRoto, MAX_ARTEFACTO); }
  catch (e) { motivo = String((e && e.message) || e); }
  comprueba("cota de bytes: error de read cancela una sola vez y libera el lector",
    motivo === "boom-read" && cancel === 1 && release === 1,
    JSON.stringify({ motivo, cancel, release }));
}

// --- falsificación 8b: un stream HTTP truncado no se confunde con un cuerpo completo ------------
{
  const bytes = new TextEncoder().encode("PK\u0003\u0004artefacto completo esperado\n");
  const indice = { version: 1, generado: "", artefactos: [{
    coordenada: "com.example:prueba:1.0", grupo: "com.example", artefacto: "prueba", version: "1.0",
    extension: "jar", fichero: "deps/com.example/prueba/1.0/prueba-1.0.jar",
    bytes: bytes.length, sha256: await sha256Hex(bytes),
  }] };
  const respIndice = { ok: true, status: 200, headers: { get: () => "application/json" },
    text: async () => JSON.stringify(indice) };
  const streamRoto = (trozo) => {
    let fase = 0, liberado = 0;
    return { body: { getReader: () => ({
      async read() {
        if (fase++ === 0) return { done: false, value: trozo };
        throw new Error("net::ERR_ABORTED: cuerpo interrumpido antes de EOF");
      },
      releaseLock() { liberado++; },
    }) }, arrayBuffer: async () => { throw new Error("no debe saltarse el stream"); },
    liberaciones: () => liberado };
  };

  let lecturasArtefacto = 0, escriturasIndiceRoto = 0, falloIndiceRoto = "";
  try {
    await resolverDependencia({ coord: "com.example:prueba:1.0",
      hospedador: { escribir: async () => { escriturasIndiceRoto++; return { tipo: "escrito" }; } },
      fetchImpl: async (url) => {
        if (url === "./deps-index.json") {
          return { ...streamRoto(new TextEncoder().encode(JSON.stringify(indice).slice(0, -3))),
            ok: true, status: 200, headers: { get: () => "application/json" },
            text: async () => { throw new Error("no debe saltarse el stream"); } };
        }
        lecturasArtefacto++;
        return respIndice;
      } });
  } catch (e) { falloIndiceRoto = String(e && e.message || e); }
  comprueba("índice truncado: el error de lectura falla antes de pedir artefactos o escribir OPFS",
    /cuerpo interrumpido antes de EOF/.test(falloIndiceRoto) &&
    lecturasArtefacto === 0 && escriturasIndiceRoto === 0,
    JSON.stringify({ fallo: falloIndiceRoto, lecturasArtefacto, escriturasIndiceRoto }));

  let escriturasArtefactoRoto = 0, falloArtefactoRoto = "", liberadoArtefacto = 0;
  try {
    await resolverDependencia({ coord: "com.example:prueba:1.0",
      hospedador: { escribir: async () => { escriturasArtefactoRoto++; return { tipo: "escrito" }; } },
      fetchImpl: async (url) => {
        if (url === "./deps-index.json") return respIndice;
        const s = streamRoto(bytes.subarray(0, 3));
        const getReader = s.body.getReader.bind(s.body);
        s.body.getReader = () => {
          const reader = getReader();
          const releaseLock = reader.releaseLock;
          reader.releaseLock = () => { releaseLock(); liberadoArtefacto++; };
          return reader;
        };
        return { ok: true, status: 200, headers: { get: () => "application/java-archive" }, ...s };
      },
    });
  } catch (e) { falloArtefactoRoto = String(e && e.message || e); }
  comprueba("artefacto truncado: error de lectura aborta antes de escribir OPFS",
    /cuerpo interrumpido antes de EOF/.test(falloArtefactoRoto) &&
    escriturasArtefactoRoto === 0 && liberadoArtefacto === 1,
    JSON.stringify({ fallo: falloArtefactoRoto, escriturasArtefactoRoto, liberadoArtefacto }));
}

// --- persistencia 8c: un descriptor fallido no convierte una escritura parcial en éxito --------
{
  const bytes = new TextEncoder().encode("JAR nuevo con digest verificado");
  const indice = { version: 1, generado: "fixture", artefactos: [{
    coordenada: "com.example:prueba:1.0", grupo: "com.example", artefacto: "prueba", version: "1.0",
    extension: "jar", fichero: "deps/com.example/prueba/1.0/prueba-1.0.jar",
    bytes: bytes.length, sha256: await sha256Hex(bytes),
  }] };
  const fetchImpl = async (url) => url === "./deps-index.json"
    ? { ok: true, status: 200, headers: { get: () => "application/json" },
      text: async () => JSON.stringify(indice) }
    : { ok: true, status: 200, headers: { get: () => "application/java-archive" },
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };

  for (const [caso, falloDescriptor] of [
    ["resultado tipo error", async () => ({ tipo: "error", error: "fixture OPFS quota" })],
    ["promesa rechazada", async () => { throw new Error("fixture OPFS descriptor rechazado"); }],
  ]) {
    const descriptorAnterior = new TextEncoder().encode("descriptor previo conservado");
    let llamadas = 0, bytesArtefacto = null, descriptorPersistido = descriptorAnterior;
    let fallo = "", devuelto = null;
    try {
      devuelto = await resolverDependencia({ coord: "com.example:prueba:1.0", fetchImpl,
        hospedador: { escribir: async (ruta, contenido) => {
          llamadas++;
          if (ruta.endsWith("deps.json")) return falloDescriptor();
          bytesArtefacto = contenido.slice();
          return { tipo: "escrito" };
        } },
      });
    } catch (e) { fallo = String(e && e.message || e); }
    const digestDeBytesEscritos = bytesArtefacto && await sha256Hex(bytesArtefacto);
    comprueba("deps.json " + caso + ": no indica listo, identifica estado parcial y conserva el descriptor anterior",
      devuelto === null && llamadas === 2 && bytesArtefacto !== null &&
      digestDeBytesEscritos === indice.artefactos[0].sha256 &&
      fallo.includes("deps.json") && fallo.includes("artefacto se guardó") &&
      (caso === "resultado tipo error" ? fallo.includes("fixture OPFS quota")
        : fallo.includes("fixture OPFS descriptor rechazado")) &&
      new TextDecoder().decode(descriptorPersistido) === "descriptor previo conservado",
      JSON.stringify({ caso, fallo, llamadas, digestDeBytesEscritos,
        descriptorAnteriorConservado: new TextDecoder().decode(descriptorPersistido) }));
  }
}

// --- falsificación 9: la ruta se normaliza antes de comparar el prefijo -------------------------
// Cuatro rutas con el mismo sha256 válido: las tres primeras se rechazan y solo `sub/x.jar`,
// que sí está bajo el destino pedido, se devuelve.
{
  const bytes = new TextEncoder().encode("ruta validada");
  const hash = await sha256Hex(bytes);
  const destino = "/deps/com/example/prueba/1.0/";
  for (const [ruta, motivoEsperado, valida] of [
    [destino + "../otro.jar", /lleva «\.\.»/, false],
    ["/deps/com/example/prueba/1.0evil/x.jar", /no está bajo el destino pedido/, false],
    [destino + "%2e%2e/otro.jar", /lleva «%» codificado/, false],
    [destino + "sub/x.jar", null, true],
  ]) {
    let motivo = "";
    let devuelto = null;
    try {
      devuelto = await validarRespuestaNucleo({ bytes, sha256: hash, ruta }, 64 * 1024 * 1024, destino);
    } catch (e) { motivo = String((e && e.message) || e); }
    comprueba("ruta " + (valida ? "válida" : "ajena") + ": " + ruta,
      valida
        ? (devuelto && devuelto.ruta === ruta && motivo === "")
        : (devuelto === null && motivoEsperado.test(motivo)),
      valida ? (devuelto ? devuelto.ruta : "sin devolución") : motivo.slice(0, 140));
  }
}

// --- falsificación 10: el núcleo recibe la decisión y la revocación la invalida -----------------
// Doble de `apkcWispDecision` con la forma de `apkc/puente_wisp_js.go`: `autorizar({relay})`
// devuelve un uint64 y `revocar({relay})` retira la generación. El doble de `wisp-get` falsifica
// `ErrDecisionRevocada` de `depswisp.go` y solo cuenta un socket cuando la decisión era vigente.
{
  const relay = "wss://decision.wisp.local/wisp/";
  const bytes = new TextEncoder().encode("artefacto con decision\n");
  const hash = await sha256Hex(bytes);
  const destino = "/deps/com/example/prueba/1.0/";
  let secuencia = 0;
  let sockets = 0;
  let autorizaciones = 0;
  let revocaciones = 0;
  const vigente = new Map();
  const revocados = new Set();
  const peticiones = [];
  const globalNucleo = {
    apkcWispDecision: {
      autorizar({ relay: autorizado }) {
        autorizaciones++;
        secuencia++;
        const token = String(secuencia);
        vigente.set(autorizado, token);
        return token;
      },
      revocar({ relay: revocado }) {
        revocaciones++;
        vigente.delete(revocado);
        revocados.add(revocado);
      },
    },
    apkcWispEnReposo: {
      obtener: async (peticion) => {
        peticiones.push(peticion);
        if (revocados.has(peticion.relay) || vigente.get(peticion.relay) !== peticion.decision) {
          throw new Error("ErrDecisionRevocada: la decisión no está vigente para " + peticion.relay);
        }
        sockets++;
        return { bytes, sha256: hash, ruta: peticion.destino + "prueba-1.0.jar" };
      },
    },
  };
  const nodo = (extra) => Object.assign({
    textContent: "", value: "", hidden: false, children: [],
    classList: { toggle() {}, remove() {}, add() {} },
    addEventListener() {}, appendChild() {},
  }, extra || {});
  const url = nodo({ value: relay });
  const aviso = nodo({ open: false });
  const documento = {
    getElementById: (id) => (id === "wisp-url" ? url : id === "wisp-aviso" ? aviso : null),
    createElement: () => nodo(),
  };
  const panel = crearPanelWisp({
    documento, global: globalNucleo,
    almacen: { getItem() { return null; }, setItem() {}, removeItem() {} },
    fetchImpl: async () => { throw new Error("sin red en la falsificación"); },
  });
  panel.decidir(true);
  comprueba("decisión: el panel autoriza el relay en el núcleo",
    panel.relayActual() === relay && autorizaciones === 1,
    "autorizaciones " + autorizaciones);

  const hospedador = { escribir: async () => ({ tipo: "escrito" }) };
  // En reposo el PEM viaja en go.env: solo cabe un PEM local pequeño. El bundle oficial de
  // 178255 bytes no entra en los 8 KiB de wasm_exec.js (se falsifica justo después).
  const casLocal = await prepararCAS({
    nombre: "ca-prueba.pem",
    bytes: new TextEncoder().encode("-----BEGIN CERTIFICATE-----\nQUJD\n-----END CERTIFICATE-----\n"),
  });
  const resuelta = await resolverPorWisp({
    relay, coordenada: "com.example:prueba:1.0", hospedador, global: globalNucleo, wisp: panel,
    cas: casLocal,
  });
  comprueba("decisión: la petición envía el token y el núcleo abre un socket",
    peticiones.length === 1 && typeof peticiones[0].decision === "string" &&
    peticiones[0].decision === "1" && peticiones[0].pem === casLocal.pem &&
    peticiones[0].huella === casLocal.huella && sockets === 1 &&
    resuelta.ruta === destino + "prueba-1.0.jar",
    JSON.stringify({ decision: peticiones[0] && peticiones[0].decision, sockets }));

  // Sin PEM local, el bundle oficial no se mete en go.env: se falla cerrado antes de disparar
  // `wisp-get`, con el mismo motivo que acepta el gate de la pestaña y con cero peticiones.
  let sinCAS = "";
  try {
    await resolverPorWisp({
      relay, coordenada: "com.example:prueba:1.0", hospedador, global: globalNucleo, wisp: panel,
    });
  } catch (e) { sinCAS = String((e && e.message) || e); }
  comprueba("reposo sin PEM local: falla cerrado y no dispara wisp-get con el bundle de 178 KiB",
    /^núcleo WISP no disponible en esta compilación/.test(sinCAS) &&
    peticiones.length === 1 && sockets === 1,
    JSON.stringify({ motivo: sinCAS.slice(0, 120), peticiones: peticiones.length }));

  // El parámetro `cas` del llamador también se mide: el bundle oficial exacto (178255 bytes,
  // cas-wisp.js:5) tiene huella válida y aun así debe rechazarse antes de construir la petición.
  // `prepararCASOficial()` lo valida con su huella fija, así que lo único que puede detenerlo es
  // la guardia de go.env; sin ella se dispararía `wisp-get` y `wasm_exec.js` daría E2BIG.
  const casGrande = await prepararCASOficial();
  let motivoGrande = "";
  let falloCAsGrande = "";
  try {
    await resolverPorWisp({
      relay, coordenada: "com.example:prueba:1.0", hospedador, global: globalNucleo, wisp: panel,
      cas: casGrande, alFalloCAS: (motivo) => { falloCAsGrande = String(motivo); },
    });
  } catch (e) { motivoGrande = String((e && e.message) || e); }
  comprueba("reposo con bundle de 178255 bytes: error explícito, aviso de CAs y cero wisp-get",
    casGrande.bytes === 178255 && casGrande.bytes + 512 > MAX_CAS_GO_ENV &&
    /no cabe en go\.env/.test(motivoGrande) && /178255/.test(motivoGrande) &&
    /no cabe en go\.env/.test(falloCAsGrande) && peticiones.length === 1 && sockets === 1,
    JSON.stringify({ bytes: casGrande.bytes, motivo: motivoGrande.slice(0, 140),
      aviso: falloCAsGrande.slice(0, 80), peticiones: peticiones.length }));

  // El PEM pequeño que sí pasa la puerta: la guardia no puede romper el flujo legítimo.
  comprueba("reposo con PEM pequeño: sigue entregando pem/huella y abre el núcleo",
    casLocal.bytes + 512 <= MAX_CAS_GO_ENV && peticiones.length === 1 &&
    peticiones[0].pem === casLocal.pem && peticiones[0].huella === casLocal.huella &&
    sockets === 1,
    JSON.stringify({ bytes: casLocal.bytes, sockets }));

  const tokenViejo = peticiones[0].decision;
  panel.desactivar();
  let trasRevocar = "";
  try {
    await resolverPorWisp({
      relay, coordenada: "com.example:prueba:1.0", hospedador, global: globalNucleo,
      decision: tokenViejo, cas: casLocal,
    });
  } catch (e) { trasRevocar = String((e && e.message) || e); }
  comprueba("decisión: revocar cierra la puerta en el núcleo con el token viejo",
    revocaciones === 1 && /ErrDecisionRevocada/.test(trasRevocar) && sockets === 1,
    JSON.stringify({ revocaciones, sockets, motivo: trasRevocar.slice(0, 90) }));
}

// --- falsificación 11: el puente publica el global y delega en el worker -------------------------
// Aquí NO se inyecta `apkcWispDecision` en la página: solo existe en el "worker" del doble, con la
// forma de `puente_wisp_js.go:72-93`. `instalarPuenteWisp` debe crear el global de la página y
// `wisp.js` debe usarlo para enviar `decision` y para revocar, todo mediante mensajes al worker.
{
  const relay = "wss://puente.wisp.local/wisp/";
  const bytes = new TextEncoder().encode("artefacto por puente\n");
  const hash = await sha256Hex(bytes);
  const destino = "/deps/com/example/prueba/1.0/";
  let secuencia = 0;
  let sockets = 0;
  let peticionObtener = null;
  const vigente = new Map();
  const revocados = new Set();
  const mensajes = [];
  // Lado worker: las dos funciones que el wasm registra en su global.
  const worker = {
    apkcWispDecision: {
      autorizar({ relay: autorizado }) {
        secuencia++;
        const token = String(secuencia);
        vigente.set(autorizado, token);
        return token;
      },
      revocar({ relay: revocado }) {
        vigente.delete(revocado);
        revocados.add(revocado);
      },
    },
  };
  // Doble de la cola `pedir` del hospedador: traduce los mensajes del puente a llamadas del worker.
  const enviar = async (mensaje) => {
    mensajes.push(mensaje);
    if (mensaje.tipo !== "wisp") throw new Error("tipo inesperado: " + mensaje.tipo);
    if (mensaje.metodo === "autorizar") {
      return { tipo: "wisp", respuesta: { decision: worker.apkcWispDecision.autorizar(mensaje.payload) } };
    }
    if (mensaje.metodo === "revocar") {
      worker.apkcWispDecision.revocar(mensaje.payload);
      return { tipo: "wisp", respuesta: { ok: true } };
    }
    if (mensaje.metodo === "cargarCAs") return { tipo: "wisp", respuesta: { ok: true } };
    if (mensaje.metodo === "obtener") {
      peticionObtener = mensaje.payload;
      if (revocados.has(mensaje.payload.relay) ||
          vigente.get(mensaje.payload.relay) !== mensaje.payload.decision) {
        throw new Error("ErrDecisionRevocada: el worker no abre el socket");
      }
      sockets++;
      return { tipo: "wisp", respuesta: {
        bytes, sha256: hash, ruta: mensaje.payload.destino + "prueba-1.0.jar",
      } };
    }
    throw new Error("método WISP desconocido: " + mensaje.metodo);
  };
  const pagina = {};
  const puente = instalarPuenteWisp({ global: pagina, enviar, contrato: CONTRATO_NUCLEO });
  puente.activar({ contrato: CONTRATO_NUCLEO, activo: true });
  comprueba("puente: publica apkcWispDecision sin inyección manual en la página",
    typeof pagina.apkcWispDecision === "function" ||
    (pagina.apkcWispDecision && typeof pagina.apkcWispDecision.autorizar === "function" &&
      typeof pagina.apkcWispDecision.revocar === "function"),
    Object.keys(pagina).join(", "));

  const nodo = (extra) => Object.assign({
    textContent: "", value: "", hidden: false, children: [],
    classList: { toggle() {}, remove() {}, add() {} },
    addEventListener() {}, appendChild() {},
  }, extra || {});
  const url = nodo({ value: relay });
  const aviso = nodo({ open: false });
  const documento = {
    getElementById: (id) => (id === "wisp-url" ? url : id === "wisp-aviso" ? aviso : null),
    createElement: () => nodo(),
  };
  const panel = crearPanelWisp({
    documento, global: pagina,
    almacen: { getItem() { return null; }, setItem() {}, removeItem() {} },
    fetchImpl: async () => { throw new Error("sin red en la falsificación"); },
  });
  panel.decidir(true);
  panel.relayActual();
  const respuesta = await resolverPorWisp({
    relay, coordenada: "com.example:prueba:1.0", global: pagina, wisp: panel,
    hospedador: { escribir: async () => ({ tipo: "escrito" }) },
  });
  comprueba("puente: wisp.js envía la decisión que autorizó el worker",
    mensajes.some((m) => m.metodo === "autorizar") &&
    peticionObtener && typeof peticionObtener.decision === "string" &&
    peticionObtener.decision === "1" && sockets === 1 && respuesta.ruta === destino + "prueba-1.0.jar",
    JSON.stringify({ decision: peticionObtener && peticionObtener.decision, sockets }));

  panel.desactivar();
  const revocoPorPuente = mensajes.some((m) => m.metodo === "revocar");
  let trasRevocarPuente = "";
  try {
    await resolverPorWisp({
      relay, coordenada: "com.example:prueba:1.0", global: pagina, decision: 1,
      hospedador: { escribir: async () => ({ tipo: "escrito" }) },
    });
  } catch (e) { trasRevocarPuente = String((e && e.message) || e); }
  comprueba("puente: la revocación del panel llega al worker y cierra el socket",
    revocoPorPuente && /ErrDecisionRevocada/.test(trasRevocarPuente) && sockets === 1,
    JSON.stringify({ revocoPorPuente, sockets, motivo: trasRevocarPuente.slice(0, 90) }));
}

// El router del worker se importa con dos globales mínimos: `hospedador.js` solo asigna
// `self.onmessage` y avisa `listo` al cargarse; las pruebas llaman a `responderWisp` en directo.
{
  const selfAnterior = globalThis.self;
  const postAnterior = globalThis.postMessage;
  globalThis.self = {};
  globalThis.postMessage = () => {};
  try {
    ({ responderWisp: responderWispRouter, jsonWispGet: jsonWispGetRouter } = await import("./hospedador.js"));
  } finally {
    globalThis.self = selfAnterior;
    globalThis.postMessage = postAnterior;
  }
}

// --- falsificación 12: token mayor que 2^53 llega intacto al mensaje ----------------------------
{
  const TOKEN = "9007199254740993";
  const relay = "wss://big.wisp.local/wisp/";
  const bytes = new TextEncoder().encode("token exacto\n");
  const hash = await sha256Hex(bytes);
  let peticionObtener = null;
  const nucleo = {
    version: CONTRATO_NUCLEO,
    obtener: async (peticion) => {
      peticionObtener = peticion;
      return { bytes, sha256: hash, ruta: peticion.destino + "prueba-1.0.jar" };
    },
    cargarCAs: async () => ({ ok: true }),
  };
  const decisionWorker = { autorizar: () => TOKEN, revocar() {} };
  const enviar = async (mensaje) => {
    let salida = null;
    await responderWispRouter(mensaje, (r) => { salida = r; },
      { nucleo, decision: decisionWorker, activo: true });
    if (!salida) throw new Error("el worker no respondió");
    return salida;
  };
  const pagina = {};
  const puente = instalarPuenteWisp({ global: pagina, enviar, contrato: CONTRATO_NUCLEO });
  puente.activar({ contrato: CONTRATO_NUCLEO, activo: true });
  const nodo = (extra) => Object.assign({
    textContent: "", value: "", hidden: false, children: [],
    classList: { toggle() {}, remove() {}, add() {} },
    addEventListener() {}, appendChild() {},
  }, extra || {});
  const aviso = nodo({ open: false });
  const documento = {
    getElementById: (id) => (id === "wisp-url" ? nodo({ value: relay }) : id === "wisp-aviso" ? aviso : null),
    createElement: () => nodo(),
  };
  const panel = crearPanelWisp({
    documento, global: pagina,
    almacen: { getItem() { return null; }, setItem() {}, removeItem() {} },
    fetchImpl: async () => { throw new Error("sin red en la falsificación"); },
  });
  panel.decidir(true);
  panel.relayActual();
  await resolverPorWisp({
    relay, coordenada: "com.example:prueba:1.0", global: pagina, wisp: panel,
    hospedador: { escribir: async () => ({ tipo: "escrito" }) },
  });
  comprueba("token grande: la decisión llega intacta al mensaje del núcleo",
    peticionObtener && peticionObtener.decision === TOKEN &&
    typeof peticionObtener.decision === "string",
    JSON.stringify({ decision: peticionObtener && peticionObtener.decision }));
  const jsonReposo = jsonWispGetRouter({ decision: TOKEN, version: CONTRATO_NUCLEO });
  comprueba("token grande: el JSON de wisp-get mantiene el uint64 sin redondear",
    jsonReposo.includes('"decision":' + TOKEN) && !jsonReposo.includes('"' + TOKEN + '"'),
    jsonReposo.slice(0, 160));
}

// --- falsificación 13: el router falla con id correlacionado y no cuelga la cola ----------------
{
  const posts = [];
  const post = (respuesta) => posts.push(respuesta);
  await responderWispRouter({ id: 701, tipo: "wisp", metodo: "autorizar", payload: {} }, post,
    { decision: null, activo: true });
  await responderWispRouter({ id: 702, tipo: "wisp", metodo: "autorizar",
    payload: { relay: "wss://sin-decision.example/wisp/" } }, post,
  { decision: null, activo: true });
  await responderWispRouter({ id: 703, tipo: "wisp", metodo: "autorizar",
    payload: { relay: "wss://con-decision.example/wisp/" } }, post,
  { decision: { autorizar: () => "5", revocar() {} }, activo: true });
  comprueba("router: sin relay y sin decisión devuelve error con id; la cola sigue viva",
    posts.length === 3 &&
    posts[0].id === 701 && posts[0].tipo === "error" && /relay/.test(posts[0].error) &&
    posts[1].id === 702 && posts[1].tipo === "error" &&
    posts[2].id === 703 && posts[2].tipo === "wisp" && posts[2].respuesta.decision === "5",
    JSON.stringify(posts.map((p) => [p.id, p.tipo])));
}

// --- falsificación 14: un autorizar que lanza no deja decision:0 silencioso ---------------------
{
  const relay = "wss://roto.example/wisp/";
  const peticiones = [];
  const globalRoto = {
    apkcWispDecision: {
      autorizar() { throw new Error("boom-autorizar"); },
      revocar() {},
    },
    apkcWispEnReposo: {
      obtener: async (peticion) => {
        peticiones.push(peticion);
        throw new Error("no se abre socket en la falsificación");
      },
    },
  };
  const nodo = (extra) => Object.assign({
    textContent: "", value: "", hidden: false, children: [],
    classList: { toggle() {}, remove() {}, add() {} },
    addEventListener() {}, appendChild() {},
  }, extra || {});
  const aviso = nodo({ open: false });
  const documento = {
    getElementById: (id) => (id === "wisp-url" ? nodo({ value: relay }) : id === "wisp-aviso" ? aviso : null),
    createElement: () => nodo(),
  };
  const panel = crearPanelWisp({
    documento, global: globalRoto,
    almacen: { getItem() { return null; }, setItem() {}, removeItem() {} },
    fetchImpl: async () => { throw new Error("sin red en la falsificación"); },
  });
  panel.decidir(true);
  let falloRelay = "";
  try { panel.relayActual(); } catch (e) { falloRelay = String((e && e.message) || e); }
  let falloResolver = "";
  try {
    await resolverPorWisp({
      relay, coordenada: "com.example:prueba:1.0", global: globalRoto, wisp: panel,
      hospedador: { escribir: async () => ({ tipo: "escrito" }) },
    });
  } catch (e) { falloResolver = String((e && e.message) || e); }
  let sinConsentimiento = "";
  try {
    await resolverPorWisp({
      relay, coordenada: "com.example:prueba:1.0", global: globalRoto,
      hospedador: { escribir: async () => ({ tipo: "escrito" }) },
    });
  } catch (e) { sinConsentimiento = String((e && e.message) || e); }
  comprueba("sync: autorizar que lanza aborta sin socket ni decision:0",
    /boom-autorizar/.test(falloRelay) && /boom-autorizar/.test(falloResolver) &&
    /relay WISP no autorizado sin consentimiento/.test(sinConsentimiento) &&
    peticiones.length === 0,
    JSON.stringify({ peticiones: peticiones.length, falloResolver: falloResolver.slice(0, 60) }));
}

// --- falsificación 15: dos instancias del puente sobre el mismo global --------------------------
{
  const globalDos = {};
  let envios = 0;
  const enviar = async () => {
    envios++;
    return { tipo: "wisp", respuesta: { decision: "1", ok: true } };
  };
  const uno = instalarPuenteWisp({ global: globalDos, enviar, contrato: CONTRATO_NUCLEO });
  const dos = instalarPuenteWisp({ global: globalDos, enviar, contrato: CONTRATO_NUCLEO });
  uno.activar({ contrato: CONTRATO_NUCLEO, activo: true });
  dos.activar({ contrato: CONTRATO_NUCLEO, activo: true });
  await globalDos.apkcWispDecision.autorizar({ relay: "wss://dos.example/wisp/" });
  const trasUna = envios;
  uno.desactivar();
  dos.desactivar();
  comprueba("puentes: dos instancias no duplican llamadas y no dejan globales",
    trasUna === 1 && !globalDos.apkcWisp && !globalDos.apkcWispCargarCAs &&
    !globalDos.apkcWispDecision,
    JSON.stringify({ envios: trasUna, globales: Object.keys(globalDos) }));
  dos.activar({ contrato: CONTRATO_NUCLEO, activo: true });
  await globalDos.apkcWispDecision.autorizar({ relay: "wss://dos.example/wisp/" });
  dos.desactivar();
  comprueba("puentes: reactivar tras la retirada no duplica ni deja colgante",
    envios === trasUna + 1 && !globalDos.apkcWispDecision &&
    !globalDos.apkcWisp && !globalDos.apkcWispCargarCAs,
    JSON.stringify({ envios, globales: Object.keys(globalDos) }));
}

// --- falsificación 16: el puente REAL revoca con token decimal y cierra la generación ----------
// Aquí `enviar` clona el mensaje con `structuredClone`, igual que `postMessage` en la página. Con
// el puente real, `autorizar` devuelve Promise: si el token sin resolver llegara a `revocar`, el
// clon lanzaría DataCloneError y el núcleo seguiría con la generación viva (el auditor lo midió).
{
  // El consentimiento es estado de módulo: las falsificaciones anteriores dejaron relays vivos.
  // Se cierran con un núcleo que acepta todo para que esta prueba mida solo su propio relay.
  await crearEleccion({ almacen: null, global: {
    apkcWispDecision: { autorizar: () => "0", revocar() {} },
  } }).desactivar();
  const relay = "wss://revocar.wisp.local/wisp/";
  const bytes = new TextEncoder().encode("artefacto tras revocar\n");
  const hash = await sha256Hex(bytes);
  const mensajes = [];
  const vigente = new Map();
  let secuencia = 0;
  let sockets = 0;
  const decisionWorker = {
    autorizar({ relay: autorizado }) {
      secuencia++;
      const token = String(secuencia);
      vigente.set(autorizado, token);
      return token;
    },
    revocar({ relay: revocado, decision }) {
      if (vigente.get(revocado) !== decision) throw new Error("revocar con token que no es el vigente");
      vigente.delete(revocado);
    },
  };
  const nucleo = {
    version: CONTRATO_NUCLEO,
    cargarCAs: async () => ({ ok: true }),
    obtener: async (peticion) => {
      if (vigente.get(peticion.relay) !== peticion.decision) {
        throw new Error("ErrDecisionRevocada: el núcleo no abre socket con el token viejo");
      }
      sockets++;
      return { bytes, sha256: hash, ruta: peticion.destino + "prueba-1.0.jar" };
    },
  };
  const enviar = async (mensaje) => {
    const clon = structuredClone({ ...mensaje, id: 1 });
    mensajes.push(clon);
    let salida = null;
    await responderWispRouter(clon, (r) => { salida = r; },
      { nucleo, decision: decisionWorker, activo: true });
    if (!salida) throw new Error("el worker no respondió");
    return salida;
  };
  const pagina = {};
  const puente = instalarPuenteWisp({ global: pagina, enviar, contrato: CONTRATO_NUCLEO });
  puente.activar({ contrato: CONTRATO_NUCLEO, activo: true });
  const nodo = (extra) => Object.assign({
    textContent: "", value: "", hidden: false, children: [],
    classList: { toggle() {}, remove() {}, add() {} },
    addEventListener() {}, appendChild() {},
  }, extra || {});
  const documento = {
    getElementById: (id) => id === "wisp-url" ? nodo({ value: relay })
      : id === "wisp-estado" ? nodo() : null,
    createElement: () => nodo(),
  };
  const panel = crearPanelWisp({
    documento, global: pagina,
    almacen: { getItem() { return null; }, setItem() {}, removeItem() {} },
    fetchImpl: async () => { throw new Error("sin red en la falsificación"); },
  });
  panel.decidir(true);
  panel.relayActual();
  const cas = await prepararCAS({
    nombre: "ca-prueba.pem",
    bytes: new TextEncoder().encode("-----BEGIN CERTIFICATE-----\nQUJD\n-----END CERTIFICATE-----\n"),
  });
  const hospedador = { escribir: async () => ({ tipo: "escrito" }) };
  await resolverPorWisp({
    relay, coordenada: "com.example:prueba:1.0", global: pagina, wisp: panel, hospedador, cas,
  });
  const obtener = mensajes.find((m) => m.metodo === "obtener");
  const tokenViejo = obtener && obtener.payload.decision;
  await panel.desactivar();
  const revocar = mensajes.filter((m) => m.metodo === "revocar");
  comprueba("puente real: revocar envía el token decimal y retira la generación del núcleo",
    revocar.length === 1 && typeof revocar[0].payload.decision === "string" &&
    revocar[0].payload.decision === tokenViejo && vigente.size === 0,
    JSON.stringify({ token: tokenViejo, revocaciones: revocar.length,
      decision: revocar[0] && revocar[0].payload.decision, vigentes: vigente.size }));
  let trasRevocar = "";
  try {
    await resolverPorWisp({
      relay, coordenada: "com.example:prueba:1.0", global: pagina, decision: tokenViejo, hospedador, cas,
    });
  } catch (e) { trasRevocar = String((e && e.message) || e); }
  comprueba("puente real: tras revocar, el token viejo no abre socket",
    /ErrDecisionRevocada/.test(trasRevocar) && sockets === 1,
    JSON.stringify({ sockets, motivo: trasRevocar.slice(0, 100) }));
  console.log("  salida falsificación 16: puente real -> " + JSON.stringify({
    metodos: mensajes.map((m) => m.metodo), tokenViejo, sockets, vigentes: vigente.size,
  }));
}

// --- falsificación 17: una huella gigante no llega a APKC_WISP_REQ ------------------------------
// La cota del PEM no alcanza: `huella` viaja en el mismo JSON y puede reventar los 8 KiB de
// `wasm_exec.js`. Se exige que la página no mande el mensaje y que el hospedador no construya
// la variable de entorno aunque un llamador directo se la pase.
{
  const relay = "wss://huella.wisp.local/wisp/";
  const cas = await prepararCAS({
    nombre: "ca-prueba.pem",
    bytes: new TextEncoder().encode("-----BEGIN CERTIFICATE-----\nQUJD\n-----END CERTIFICATE-----\n"),
  });
  const huellaGrande = "a".repeat(20000);
  let mensajes = 0;
  const globalReposo = {
    apkcWispEnReposo: { obtener: async () => { mensajes++; throw new Error("no debió llamarse"); } },
  };
  let motivo = "";
  let aviso = "";
  try {
    await resolverPorWisp({
      relay, coordenada: "com.example:prueba:1.0", global: globalReposo,
      hospedador: { escribir: async () => ({ tipo: "escrito" }) },
      cas: { ...cas, huella: huellaGrande },
      alFalloCAS: (m) => { aviso = String(m); },
    });
  } catch (e) { motivo = String((e && e.message) || e); }
  comprueba("huella grande: se rechaza antes de mandar el mensaje al worker",
    /no cabe en go\.env/.test(motivo) && /20\d{3} bytes/.test(String(motivo)) && mensajes === 0,
    JSON.stringify({ motivo: motivo.slice(0, 140), mensajes, aviso }));
  let motivoHost = "";
  try {
    jsonWispGetRouter({ version: CONTRATO_NUCLEO, relay, coordenada: "com.example:prueba:1.0",
      destino: "/deps/com/example/prueba/1.0/", decision: "1", pem: cas.pem, huella: huellaGrande });
  } catch (e) { motivoHost = String((e && e.message) || e); }
  comprueba("huella grande: el hospedador no construye APKC_WISP_REQ",
    /no se construye APKC_WISP_REQ/.test(motivoHost) && /20\d{3} bytes/.test(motivoHost),
    motivoHost.slice(0, 140));
  console.log("  salida falsificación 17: huella 20000 B -> " + JSON.stringify({
    mensajes, motivo: motivo.slice(0, 90), host: motivoHost.slice(0, 90),
  }));
}

console.log(fallos ? "\nfalsificación FALLA: " + fallos + " problemas" :
  "\nfalsificación: los dos gates rechazan lo que tienen que rechazar");
process.exit(fallos ? 1 : 0);
