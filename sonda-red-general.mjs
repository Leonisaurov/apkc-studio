// Sonda local del botón de red general: falsifica el diálogo, el WebSocket y el núcleo para medir
// cuántos sockets se abren en cada camino. Sin red externa, sin CDP y sin publicación.
//   node sonda-red-general.mjs
// Contadores esperados, en orden: rechazo / aceptado / IP y puerto 80 / escalada.

import { crearEleccion, crearPanelWisp, CLAVE_ELECCION_GENERAL, URL_RELAY_GENERAL } from "./wisp.js";
import { CAS_WISP_PEM, CAS_WISP_SHA256 } from "./cas-wisp.js";
import { crearNucleoGeneral, pedirRedGeneral, urlGeneralValida } from "./red-general.js";

const URL_PEDIDA = "https://ejemplo.org/recurso";
const CUERPO = "apkc-red-general: cuerpo real de la fixture\n";
const LONGITUD = String(Buffer.byteLength(CUERPO, "utf8"));
const CABECERAS = { "Content-Length": LONGITUD, "Content-Type": "text/plain; charset=utf-8" };

let fallos = 0;
const mal = (motivo) => { fallos++; console.log("  FALLO:", motivo); };
const nodo = (extra = {}) => Object.assign({
  textContent: "", value: "", hidden: false, disabled: false, children: [], checked: false,
  classList: { toggle() {}, remove() {}, add() {} },
  addEventListener() {}, appendChild(hijo) { this.children.push(hijo); },
}, extra);

// Un panel con diálogo de verdad: los botones capturan sus clics, así que aceptar o rechazar es
// exactamente lo que haría la persona en la pestaña. Cada panel arranca sin decisión guardada.
function panelConDialogo() {
  const porId = {};
  const escuchas = {};
  const ids = ["wisp-estado", "wisp-activar", "wisp-desactivar", "wisp-selector", "wisp-relay",
    "wisp-url", "wisp-url-estado", "wisp-aviso", "wisp-recordar", "wisp-cas", "wisp-cas-huella",
    "wisp-cas-estado", "wisp-general-activar", "wisp-general-cancelar", "wisp-general-recordar",
    "wisp-general-estado"];
  for (const id of ids) porId[id] = nodo();
  porId["wisp-general-aviso"] = nodo({
    open: false,
    showModal() { this.open = true; },
    close() { this.open = false; },
    addEventListener(nombre, fn) { escuchas[nombre] = fn; },
  });
  porId["wisp-general-activar"] = nodo({ addEventListener(n, fn) { escuchas.activar = fn; } });
  porId["wisp-general-cancelar"] = nodo({ addEventListener(n, fn) { escuchas.cancelar = fn; } });
  const documento = {
    getElementById: (id) => porId[id] || null,
    createElement: () => nodo(),
    addEventListener() {}, dispatchEvent() { return true; },
  };
  const panel = crearPanelWisp({
    documento, almacen: null,
    fetchImpl: async () => ({
      ok: true, status: 200, headers: { get: () => "application/json" },
      text: async () => JSON.stringify({
        version: 1, generado: "sonda", note: "", spec: "v1.2",
        relays: [{ url: "wss://wisp.example/wisp/", verified: true, protocol: "v1", latencyMs: 1 }],
      }),
    }),
  });
  return { panel, porId, escuchas, documento };
}

// El núcleo falso abre el WebSocket al relay declarado (lo que hace ConectarWISP en Go) y devuelve
// la respuesta real de la fixture: cabeceras con Content-Length y cuerpo byte a byte.
function nucleoFalso(sockets, { abrirSocket = true } = {}) {
  return {
    async obtenerGeneral(peticion) {
      if (!abrirSocket) throw new Error("el núcleo no abrió el relay");
      if (peticion.nivel !== "general" || peticion.relay !== URL_RELAY_GENERAL) {
        throw new Error("petición general con relay equivocado: " + JSON.stringify(peticion.relay));
      }
      const claves = Object.keys(peticion).sort().join(",");
      if (claves !== "nivel,relay,url,version") {
        throw new Error("petición general con forma inesperada (¿PEM en el objeto?): " + claves);
      }
      sockets.push(peticion.relay);
      return {
        url: peticion.url, estado: "OK", codigo: 200, cabeceras: CABECERAS, cuerpo: CUERPO,
      };
    },
  };
}

async function main() {
  const sockets = [];
  const WebSocketOriginal = globalThis.WebSocket;
  globalThis.WebSocket = class {
    constructor(url) { sockets.push("socket:" + url); }
  };
  try {
    // 1. rechazo por diálogo: cero sockets y payload de fallo con código 0.
    const rechazo = panelConDialogo();
    const promesaRechazo = pedirRedGeneral({
      url: URL_PEDIDA, wisp: rechazo.panel, nucleo: nucleoFalso(sockets),
    });
    if (rechazo.porId["wisp-general-aviso"].open !== true) {
      mal("rechazo: el diálogo general no se abrió antes del socket");
    }
    rechazo.escuchas.cancelar({ preventDefault() {} });
    const sin = await promesaRechazo;
    const socketsTrasRechazo = sockets.length;
    if (socketsTrasRechazo !== 0) mal("rechazo abrió " + socketsTrasRechazo + " socket(s)");
    if (sin.codigo !== 0 || !/^red-sin-respuesta:/.test(sin.estado)) {
      mal("rechazo no devolvió red-sin-respuesta con código 0: " + JSON.stringify(sin));
    }
    if (sin.url !== URL_PEDIDA) mal("la entrada de rechazo no lleva la URL exacta pedida");
    console.log("JSON rechazo: " + JSON.stringify(sin));

    // 2. aceptación por diálogo: un socket al relay declarado y cuerpo real con Content-Length.
    const aceptado = panelConDialogo();
    const promesaAceptacion = pedirRedGeneral({
      url: URL_PEDIDA, wisp: aceptado.panel, nucleo: nucleoFalso(sockets),
    });
    if (aceptado.porId["wisp-general-aviso"].open !== true) {
      mal("aceptación: el diálogo general no se abrió antes del socket");
    }
    aceptado.escuchas.activar({ preventDefault() {} });
    const respuesta = await promesaAceptacion;
    const socketsTrasAceptar = sockets.length - socketsTrasRechazo;
    if (socketsTrasAceptar !== 1) mal("aceptación abrió " + socketsTrasAceptar + " socket(s)");
    if (sockets[sockets.length - 1] !== URL_RELAY_GENERAL) {
      mal("el socket no se abrió en el relay declarado: " + sockets[sockets.length - 1]);
    }
    if (respuesta.codigo !== 200 || respuesta.cuerpo !== CUERPO ||
        respuesta.cabeceras["Content-Length"] !== LONGITUD || respuesta.url !== URL_PEDIDA) {
      mal("la respuesta no trae el cuerpo real con Content-Length y la URL exacta: " +
        JSON.stringify(respuesta));
    }
    console.log("JSON aceptado: " + JSON.stringify(respuesta));

    // 3. IP literal y puerto 80 se rechazan en local, sin diálogo y sin socket.
    const antesLocales = sockets.length;
    for (const url of ["https://127.0.0.1/recurso", "https://[::1]/recurso", "https://ejemplo.org:80/recurso"]) {
      let motivo = "";
      try { await pedirRedGeneral({ url, wisp: aceptado.panel, nucleo: nucleoFalso(sockets) }); }
      catch (e) { motivo = String(e && e.message ? e.message : e); }
      if (!motivo) mal("la URL local/puerto 80 se aceptó: " + url);
      if (!/IP literales|puerto tiene que ser 443/.test(motivo)) {
        mal("motivo de rechazo local inesperado para " + url + ": " + motivo);
      }
    }
    const socketsTrasLocales = sockets.length - antesLocales;
    if (socketsTrasLocales !== 0) mal("los rechazos locales abrieron " + socketsTrasLocales + " socket(s)");
    if (urlGeneralValida("https://ejemplo.org:443/x") !== "") {
      mal("el puerto 443 explícito se rechazó");
    }

    // 4. escalada: la clave no se fija sin el testigo del diálogo y el panel no expone la vía.
    const antesEscalada = sockets.length;
    const almacen = { datos: new Map(), getItem(k) { return this.datos.get(k) ?? null; },
      setItem(k, v) { this.datos.set(k, v); }, removeItem(k) { this.datos.delete(k); } };
    let escalada = "";
    try { crearEleccion({ almacen }).decidirGeneral(true, { recordar: true }); }
    catch (e) { escalada = String(e && e.message ? e.message : e); }
    if (!/sin escalada de permiso/.test(escalada)) mal("la escalada directa no lanzó: " + escalada);
    if (almacen.datos.has(CLAVE_ELECCION_GENERAL)) mal("la escalada escribió la clave general");
    if (aceptado.panel.decidirGeneral !== undefined || aceptado.panel.eleccion !== undefined) {
      mal("el panel expone decidirGeneral o eleccion");
    }
    const socketsTrasEscalada = sockets.length - antesEscalada;
    if (socketsTrasEscalada !== 0) mal("la escalada abrió " + socketsTrasEscalada + " socket(s)");

    // 5. el puente de un solo disparo escribe el bundle en OPFS y manda solo su ruta en el env.
    const escritos = [];
    const ejecutados = [];
    const hospedadorFalso = {
      escribir: async (ruta, datos) => { escritos.push({ ruta, datos }); return { tipo: "montado" }; },
      ejecutar: async (argv, env) => {
        ejecutados.push({ argv, env });
        const salida = JSON.stringify({
          url: URL_PEDIDA, estado: "OK", codigo: 200, cabeceras: CABECERAS, cuerpo: CUERPO,
        });
        return { tipo: "salida", codigo: 0, consola: "APKC_WISP_GET:" + salida + "\n" };
      },
    };
    const puente = crearNucleoGeneral(hospedadorFalso);
    const puesta = await puente.obtenerGeneral({
      version: "apkc-wisp/1", nivel: "general", relay: URL_RELAY_GENERAL, url: URL_PEDIDA,
    });
    let salidaPuente = null;
    try {
      const texto = String(puesta || "").trim();
      const plano = texto.startsWith("APKC_WISP_GET:") ? texto.slice("APKC_WISP_GET:".length) : texto;
      salidaPuente = JSON.parse(plano);
    } catch (e) { mal("el puente no devolvió una línea JSON con marca: " + e.message); }
    if (!salidaPuente || salidaPuente.codigo !== 200 || salidaPuente.cuerpo !== CUERPO) {
      mal("el puente no devolvió la respuesta de la fixture: " + JSON.stringify(puesta));
    }
    if (escritos.length !== 1 || escritos[0].ruta !== "/sdk/cas-wisp.pem") {
      mal("el bundle no se escribió una sola vez en /sdk/cas-wisp.pem: " +
        JSON.stringify(escritos.map((e) => e.ruta)));
    } else if (Buffer.from(escritos[0].datos).toString("utf8") !== CAS_WISP_PEM) {
      mal("los bytes escritos en OPFS no son el bundle oficial");
    }
    const env = ejecutados[0] && ejecutados[0].env;
    const bytesEnv = env ? Buffer.byteLength(JSON.stringify(env), "utf8") : 0;
    let payload = null;
    try { payload = JSON.parse(env.APKC_WISP_REQ); } catch (e) { mal("APKC_WISP_REQ no es JSON: " + e.message); }
    if (!payload) { /* ya se contó el fallo */ }
    else {
      const claves = Object.keys(payload).sort().join(",");
      if (claves !== "huella,nivel,relay,ruta_cas,url,version") {
        mal("el payload de go.env no tiene el contrato nuevo: " + claves);
      }
      if (payload.ruta_cas !== "/sdk/cas-wisp.pem" || payload.huella !== CAS_WISP_SHA256) {
        mal("el payload no lleva la ruta OPFS y la huella oficial: " + JSON.stringify(payload));
      }
      if (JSON.stringify(payload).includes("BEGIN CERTIFICATE")) {
        mal("el payload lleva el PEM por go.env");
      }
      if (bytesEnv >= 4096) mal("el env ocupa " + bytesEnv + " bytes (tope 4096)");
    }
    console.log(`env ${bytesEnv} bytes, OPFS ${escritos.length} escritura(s)`);

    console.log(`contadores ${socketsTrasRechazo}/${socketsTrasAceptar}/${socketsTrasLocales}/${socketsTrasEscalada}`);
    console.log(fallos === 0 ? "sonda: todo en orden" : `sonda: ${fallos} fallo(s)`);
    process.exitCode = fallos === 0 ? 0 : 1;
  } finally {
    globalThis.WebSocket = WebSocketOriginal;
  }
}

await main();
