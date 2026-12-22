// Módulo WISP de apkc-studio: la puerta, el aviso y la lista de relays.
//
// WISP es un proxy de sockets TCP sobre un WebSocket: un relay de terceros abre la conexión TCP
// desde su servidor, así que la respuesta de Maven llega como texto del WebSocket y el CORS deja
// de ser un muro. Eso rompe la regla 4 (nada fuera del origen) y por eso aquí no hay nada activo
// por defecto: la sección de dependencias sigue leyendo solo `./deps-index.json` del propio origen
// hasta que la persona acepta el aviso.
//
// Este fichero NO habla WISP ni TLS. El framing v1 y el `crypto/tls` viven en el núcleo de
// `apkc/`; aquí están el aviso, la elección de la persona, la lista de relays y el contrato con
// ese núcleo, que se documenta en DEPS.md.

import { CAS_WISP_PEM, CAS_WISP_SHA256 } from "./cas-wisp.js";

// El service worker precachea `./wisp-relays.json` en el shell (sw.js:83) y, sin más, serviría
// esa copia: `?directo=` es su contrato para ir a la red (sw.js:132-137). La query también distingue
// la lectura del módulo de la del precacheo, que es lo que cuenta el gate de la pestaña.
export const RUTA_RELAYS = "./wisp-relays.json?directo=1";
export const CLAVE_ELECCION = "apkc-studio/wisp";
// El consentimiento general tiene su propia clave: Maven no autoriza internet y general no autoriza
// Maven. Ninguna de las dos se escribe sin «recordar».
export const CLAVE_ELECCION_GENERAL = "apkc-studio/wisp/general";
// Testigo privado: solo el código de este módulo, con el diálogo abierto, puede fijar la decisión
// general. No se exporta: una escalada desde otra pieza de la página no puede fabricarlo.
const TESTIGO_DIALOGO = Symbol("apkc-studio/wisp/testigo-dialogo");
export const URL_RELAY_GENERAL = "wss://wisp.dolci-vita.link/wisp-general/";
export const VERSION_RELAYS = 1;
// Identificador del contrato con el núcleo. Cambiarlo obliga a cambiar el núcleo y esta página a
// la vez: no se negocia una forma a medias.
export const CONTRATO_NUCLEO = "apkc-wisp/1";

const ESQUEMA_RELAY = /^wss?:\/\//i;
const COORDENADA = /^[^:\s]+:[^:\s]+:[^:\s]+$/;
// Tope de `wisp-relays.json`. Es un fichero del propio origen, pero se lee con límite: un
// origen falso o un fichero crecido no puede ocupar memoria sin medida ni colar una lista
// enorme de relays en el selector.
export const MAX_RELAYS_BYTES = 64 * 1024;

// `wasm_exec.js` escribe argv y `go.env` entre 4096 y 12288 (wasm_exec.js:507,543-545): 8 KiB
// para TODO (el programa, las tres variables del hospedador, los punteros y el JSON de
// `APKC_WISP_REQ`). En reposo el PEM viaja dentro de ese JSON, así que se acota con margen para
// que ni un `cas` del llamador ni el bundle oficial puedan reventar el intérprete con E2BIG.
export const MAX_CAS_GO_ENV = 8 * 1024;
// Margen para `HOME`/`ANDROID_HOME`/`JAVA_HOME`, argv, punteros y el resto del JSON de la petición.
const RESERVA_GO_ENV = 512;

// Lee una respuesta hasta `limite` bytes y la decodifica como UTF-8 estricto. Si el cuerpo trae
// `getReader` se cuenta mientras llega y se cancela en cuanto pasa el tope; si es un doble de
// node sin `body`, se mide el texto ya leído. En los dos casos un exceso se lanza como Error:
// ningún JSON se analiza a medias ni se recorta para que «encaje».
export async function leerTextoAcotado(respuesta, limite, nombre) {
  if (!respuesta || typeof respuesta.text !== "function") {
    throw new Error("no se pudo leer " + nombre);
  }
  if (respuesta.body && typeof respuesta.body.getReader === "function") {
    const lector = respuesta.body.getReader();
    const trozos = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await lector.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength != null ? value.byteLength : value.length;
        if (total > limite) {
          try { if (typeof lector.cancel === "function") await lector.cancel(); } catch (e) { /* el tope manda */ }
          throw new Error(nombre + " pasa de " + limite + " bytes: se rechaza entero");
        }
        trozos.push(value);
      }
    } finally {
      try { if (typeof lector.releaseLock === "function") lector.releaseLock(); } catch (e) { /* ya cancelado */ }
    }
    const unidos = new Uint8Array(total);
    let posicion = 0;
    for (const trozo of trozos) { unidos.set(trozo, posicion); posicion += trozo.length; }
    return new TextDecoder("utf-8", { fatal: true }).decode(unidos);
  }
  const texto = await respuesta.text();
  if (new TextEncoder().encode(texto).length > limite) {
    throw new Error(nombre + " pasa de " + limite + " bytes: se rechaza entero");
  }
  return texto;
}

// La misma cota para un cuerpo binario. Con `body.getReader` se cuenta trozo a trozo y se cancela
// antes de pasar el tope —y también si `read()` lanza—, así que un artefacto gigante no se llega
// a copiar en memoria: la comprobación contra `entrada.bytes` llega después de haberlo leído, no
// antes. El camino sin `body` es solo para dobles de node que entregan un ArrayBuffer ya existente.
export async function leerBytesAcotado(respuesta, limite, nombre = "el artefacto") {
  if (!respuesta || typeof respuesta.arrayBuffer !== "function") {
    throw new Error("no se pudo leer " + nombre);
  }
  if (respuesta.body && typeof respuesta.body.getReader === "function") {
    const lector = respuesta.body.getReader();
    const trozos = [];
    let total = 0;
    let cancelado = false;
    // Un solo cancel por stream: tanto el tope como un `read()` que lanza tienen que cerrar el
    // cuerpo, pero no se llama dos veces aunque el camino del tope también pase por `catch`.
    const cancelar = async () => {
      if (cancelado) return;
      cancelado = true;
      try { if (typeof lector.cancel === "function") await lector.cancel(); } catch (e) { /* manda el error original */ }
    };
    try {
      for (;;) {
        const { done, value } = await lector.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength != null ? value.byteLength : value.length;
        if (total > limite) {
          await cancelar();
          throw new Error(nombre + " pasa de " + limite + " bytes: se rechaza antes de asignar memoria");
        }
        trozos.push(value);
      }
    } catch (e) {
      await cancelar();
      throw e;
    } finally {
      try { if (typeof lector.releaseLock === "function") lector.releaseLock(); } catch (e) { /* ya cancelado */ }
    }
    const unidos = new Uint8Array(total);
    let posicion = 0;
    for (const trozo of trozos) { unidos.set(trozo, posicion); posicion += trozo.length; }
    return unidos;
  }
  const buffer = await respuesta.arrayBuffer();
  if (buffer.byteLength > limite) {
    throw new Error(nombre + " pasa de " + limite + " bytes: se rechaza antes de asignar memoria");
  }
  return new Uint8Array(buffer);
}

// La URL de un relay tiene que acabar en «/» (spec v1.2) y no puede llevar espacios. Se admiten
// `wss://` (lo normal) y `ws://` para un WISP local en esta misma máquina.
export function urlRelayValida(url) {
  const texto = String(url == null ? "" : url).trim();
  if (!texto) return "la URL del relay está vacía";
  if (!ESQUEMA_RELAY.test(texto)) return "la URL del relay tiene que empezar por wss:// (o ws:// para uno local)";
  if (/\s/.test(texto)) return "la URL del relay lleva espacios";
  if (texto.includes("?") || texto.includes("#")) {
    return "la URL del relay no admite «#» ni «?»; recibido " + JSON.stringify(texto);
  }
  let analizada;
  try { analizada = new URL(texto); }
  catch (e) { return "la URL del relay no se puede analizar: " + texto; }
  if (!analizada.host) return "la URL del relay no lleva servidor: " + texto;
  if (/^wss?:\/\/[^/?#]*@/i.test(texto)) {
    return "la URL del relay no admite credenciales de usuario; recibido " + JSON.stringify(texto);
  }
  if (analizada.protocol === "ws:" && !/^(localhost|127\.0\.0\.1|\[?::1\]?)$/i.test(analizada.hostname)) {
    return "el relay debe usar wss:// (o ws:// en localhost); recibido " + JSON.stringify(texto);
  }
  if (!texto.endsWith("/")) return "la URL del relay tiene que acabar en «/» (spec v1.2), no en «" + texto.slice(-1) + "»";
  return "";
}

export function hostDeRelay(url) {
  try { return new URL(String(url || "")).host || ""; } catch (e) { return ""; }
}

// Una entrada de `wisp-relays.json` no se arregla: si falta la verificación por handshake, la
// latencia o el protocolo, se rechaza el fichero entero en vez de pintar un relay a ojo.
export function validarRelay(relay) {
  if (!relay || typeof relay !== "object" || Array.isArray(relay)) return "relay vacío";
  const problema = urlRelayValida(relay.url);
  if (problema) return problema;
  if (relay.verified !== true) return "el relay no consta verificado por handshake: " + relay.url;
  if (relay.protocol !== "v1") return "protocolo no admitido: " + JSON.stringify(relay.protocol);
  if (!Number.isInteger(relay.latencyMs) || relay.latencyMs < 0) {
    return "latencia no medida en " + relay.url + ": " + JSON.stringify(relay.latencyMs);
  }
  // `bufferPackets` puede ser null: el CONTINUE inicial varía de 128 a 2147483647 y solo se conoce
  // al abrir la conexión. Si viene medido, tiene que ser un entero positivo.
  if (relay.bufferPackets != null &&
      (!Number.isInteger(relay.bufferPackets) || relay.bufferPackets < 1)) {
    return "bufferPackets no válido en " + relay.url + ": " + JSON.stringify(relay.bufferPackets);
  }
  return "";
}

// Lee el JSON ya parseado. Las URLs repetidas se rechazan: dos filas iguales en el selector serían
// una elección ambigua.
export function leerRelays(datos) {
  if (!datos || typeof datos !== "object" || Array.isArray(datos)) throw new Error("wisp-relays.json está vacío");
  if (datos.version !== VERSION_RELAYS) {
    throw new Error("wisp-relays.json no tiene version " + VERSION_RELAYS);
  }
  if (!Array.isArray(datos.relays) || !datos.relays.length) {
    throw new Error("wisp-relays.json no trae relays");
  }
  const relays = [];
  const vistas = new Set();
  for (const relay of datos.relays) {
    const problema = validarRelay(relay);
    if (problema) throw new Error("wisp-relays.json no válido: " + problema);
    if (vistas.has(relay.url)) throw new Error("wisp-relays.json repite el relay " + relay.url);
    vistas.add(relay.url);
    relays.push({
      url: relay.url, verified: relay.verified, latencyMs: relay.latencyMs,
      protocol: relay.protocol, bufferPackets: relay.bufferPackets == null ? null : relay.bufferPackets,
    });
  }
  return {
    version: datos.version, generado: String(datos.generado || ""), nota: String(datos.note || ""),
    spec: String(datos.spec || ""), relays,
  };
}

// La lista se pide al propio origen y solo cuando el módulo se activa: sin opt-in no hay ni una
// petición. `ruta` existe para la prueba; la página siempre usa `./wisp-relays.json`.
export async function cargarRelays({ fetchImpl, ruta } = {}) {
  const pedir = fetchImpl || globalThis.fetch;
  const destino = ruta || RUTA_RELAYS;
  const respuesta = await pedir(destino, {
    cache: "no-store", credentials: "same-origin", redirect: "error",
  });
  if (!respuesta || !respuesta.ok) {
    throw new Error("no se pudo leer wisp-relays.json del propio origen" +
      (respuesta && respuesta.status ? " (" + respuesta.status + ")" : ""));
  }
  const tipo = String((respuesta.headers && respuesta.headers.get && respuesta.headers.get("content-type")) || "");
  if (/text\/html/i.test(tipo)) throw new Error("el origen devolvió HTML en vez de wisp-relays.json");
  const texto = await leerTextoAcotado(respuesta, MAX_RELAYS_BYTES, "wisp-relays.json");
  let datos;
  try { datos = JSON.parse(texto); }
  catch (e) { throw new Error("wisp-relays.json no es JSON válido"); }
  return leerRelays(datos);
}

// --- la elección de la persona ----------------------------------------------------------------

// Solo hay dos valores guardados por nivel, y solo si la persona marcó «recordar»: por defecto no se
// escribe nada en localStorage. Las dos claves se leen por separado: una decisión dice solo de su
// nivel y no se hereda de la otra.
export function leerEleccion(almacen, clave = CLAVE_ELECCION) {
  if (!almacen || typeof almacen.getItem !== "function") return "";
  try {
    const valor = almacen.getItem(clave);
    return valor === "activo" || valor === "inactivo" ? valor : "";
  } catch (e) { return ""; }
}

function guardarEleccion(almacen, valor, clave = CLAVE_ELECCION) {
  if (!almacen || typeof almacen.setItem !== "function") return false;
  try { almacen.setItem(clave, valor); return true; }
  catch (e) { return false; }
}

function borrarEleccion(almacen, clave = CLAVE_ELECCION) {
  if (!almacen || typeof almacen.removeItem !== "function") return false;
  try { almacen.removeItem(clave); return true; }
  catch (e) { return false; }
}

// El estado de los dos niveles en esta pestaña. `decidir`/`decidirGeneral` fijan la elección de la
// sesión y, solo si `recordar`, la dejan escrita para la próxima visita. El estado general vive en
// el mismo objeto de elección: no hay una segunda instancia que escriba nada al arrancar.
export function crearEleccion({ almacen, global = globalThis } = {}) {
  const guardada = leerEleccion(almacen);
  const guardadaGeneral = leerEleccion(almacen, CLAVE_ELECCION_GENERAL);
  const estado = {
    decidido: !!guardada,
    activo: guardada === "activo",
    origen: guardada ? "recordada en este navegador" : "sin decisión",
  };
  const estadoGeneral = {
    decidido: !!guardadaGeneral,
    activo: guardadaGeneral === "activo",
    origen: guardadaGeneral ? "recordada en este navegador" : "sin decisión",
  };
  // Maven se fija desde su propio aviso. El nivel general solo se fija desde el suyo, con el
  // testigo que este módulo guarda en privado: `fijar` escribe únicamente la clave general y
  // exige ese testigo, así que ningún llamador de fuera puede saltarse el diálogo.
  const fijar = (usar, recordar, testigo) => {
    if (testigo !== TESTIGO_DIALOGO) {
      throw new Error("el consentimiento general solo lo fija el diálogo: sin escalada de permiso");
    }
    estadoGeneral.activo = !!usar;
    estadoGeneral.decidido = true;
    estadoGeneral.origen = recordar ? "recordada en este navegador" : "solo esta sesión";
    if (recordar) guardarEleccion(almacen, estadoGeneral.activo ? "activo" : "inactivo", CLAVE_ELECCION_GENERAL);
    return estadoGeneral.activo;
  };
  return {
    estado,
    estadoGeneral,
    activo: () => estado.activo,
    decidido: () => estado.decidido,
    activoGeneral: () => estadoGeneral.activo,
    decididoGeneral: () => estadoGeneral.decidido,
    decidir(usar, { recordar = false } = {}) {
      // Rechazar el aviso también revoca los relays que el panel hubiera consentido antes: un
      // «no» tardío no puede dejar la puerta abierta para el mismo relay sin diálogo. El estado
      // local se fija ya; la promesa devuelta dice cuándo el núcleo ha cerrado la generación.
      const revocacion = usar ? Promise.resolve() : revocarRelaysConsentidos(global);
      estado.activo = !!usar;
      estado.decidido = true;
      estado.origen = recordar ? "recordada en este navegador" : "solo esta sesión";
      if (recordar) guardarEleccion(almacen, estado.activo ? "activo" : "inactivo", CLAVE_ELECCION);
      return revocacion.then(() => estado.activo);
    },
    decidirGeneral(usar, opciones, testigo) {
      return fijar(usar, !!(opciones && opciones.recordar), testigo);
    },
    // «Desactivar» apaga los dos niveles, borra lo recordado y revoca los relays que el panel
    // hubiera consentido en esta sesión: apagar no puede dejar una autorización viva para el
    // mismo relay cuando se llame al resolver sin panel.
    desactivar() {
      const revocacion = revocarRelaysConsentidos(global);
      estado.activo = false;
      estado.decidido = true;
      estado.origen = "solo esta sesión";
      estadoGeneral.activo = false;
      estadoGeneral.decidido = true;
      estadoGeneral.origen = "solo esta sesión";
      borrarEleccion(almacen);
      borrarEleccion(almacen, CLAVE_ELECCION_GENERAL);
      return revocacion.then(() => false);
    },
    olvidar() {
      const revocacion = revocarRelaysConsentidos(global);
      borrarEleccion(almacen);
      borrarEleccion(almacen, CLAVE_ELECCION_GENERAL);
      estado.decidido = false;
      estado.activo = false;
      estado.origen = "sin decisión";
      estadoGeneral.decidido = false;
      estadoGeneral.activo = false;
      estadoGeneral.origen = "sin decisión";
      return revocacion;
    },
    guardada: () => leerEleccion(almacen),
    guardadaGeneral: () => leerEleccion(almacen, CLAVE_ELECCION_GENERAL),
  };
}

// --- el contrato con el núcleo ----------------------------------------------------------------

export function nucleoDisponible(global = globalThis) {
  const nucleo = global && global.apkcWisp;
  return !!nucleo && nucleo.version === CONTRATO_NUCLEO && typeof nucleo.obtener === "function";
}

// La carpeta de OPFS donde el núcleo deja el artefacto: el grupo se trocea con barras, igual que
// hace el núcleo (`strings.ReplaceAll(grupo, ".", "/")`), no con puntos como la vía del índice.
// El nombre del fichero lo decide el núcleo, porque sin índice no se sabe si el artefacto es `.jar` o `.aar`.
export function destinoDeCoordenada(coordenada) {
  const partes = String(coordenada == null ? "" : coordenada).trim().split(":");
  if (partes.length !== 3 ||
      partes.some((p) => !/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(p) || p.includes("..")) ||
      partes[0].split(".").some((s) => !s)) {
    throw new Error("la coordenada no tiene la forma grupo:artefacto:versión: " + JSON.stringify(coordenada));
  }
  return "/deps/" + partes[0].replaceAll(".", "/") + "/" + partes[1] + "/" + partes[2] + "/";
}

// --- la autorización de relays del resolver -----------------------------------------------------

// `deps.js` pregunta por el aviso antes de llamar al núcleo, pero `resolverPorWisp` es una
// superficie pública: sin esta puerta cualquier código de la página podría entregarle un relay
// ajeno y abrir un socket sin que nadie hubiera visto el aviso. Un relay solo se recuerda cuando
// el panel lo devuelve con el módulo Maven activo; el nivel general no entra aquí, porque su túnel
// lo abre `red-general.js` con su propia clave y no con la de Maven. `desactivar` y `olvidar`
// vacían este conjunto: revocar tiene que cerrar la puerta, no solo borrar la clave guardada.
const RELAYS_CONSENTIDOS = new Set();
// Generación entregada por el núcleo para cada relay consentido. `0` es el valor de los llamadores
// sin decisión registrada; el núcleo lo acepta solo mientras el relay no se haya revocado allí.
const DECISIONES_WISP = new Map();
// Local, revocable permission for a particular consent generation. The
// core token may need to survive a failed revoke for retry, but it must
// never be treated as an active authorization by the page meanwhile.
const VIGENCIAS_WISP = new Map();
const RETIRANDO_WISP = new Set();
let revocacionEnCurso = null;
function errorRevocacion() {
  return new Error("ErrDecisionRevocada: consentimiento Maven retirado o revocación no confirmada; vuelve a desactivar antes de autorizar.");
}

// El contrato del núcleo (`apkc/puente_wisp_js.go`): `apkcWispDecision.autorizar({relay})`
// devuelve un uint64, `revocar({relay})` no devuelve nada y `obtener` lee `decision` como decimal.
// Sin núcleo WISP en esta compilación no hay nada que registrar y se sigue con el token 0.
function decisionDelNucleo(global) {
  const decision = global && global.apkcWispDecision;
  return decision && typeof decision.autorizar === "function" && typeof decision.revocar === "function"
    ? decision : null;
}

// El token viaja como decimal en texto: `campoUintPuente` lo analiza con ParseUint base 10 de 64
// bits y un `uint64` no cabe en el número de JavaScript. `BigInt` solo se usa para quitar ceros a
// la izquierda; nunca se convierte a `Number` en el camino de ida y vuelta.
function tokenDecision(valor) {
  if (valor == null || valor === "") return "0";
  const texto = String(valor).trim();
  if (!/^\d+$/.test(texto)) return "0";
  try { return BigInt(texto).toString(10); }
  catch (e) { return "0"; }
}

function autorizarRelayEnNucleo(relay, global) {
  const decision = decisionDelNucleo(global);
  if (!decision) return Promise.resolve("0");
  // En la página el global del puente devuelve una Promise (la llamada cruza al worker); en las
  // pruebas de node el doble responde decimal texto. La llamada se hace SIN await para que un
  // `autorizar` síncrono que lanza siga abortando `relayActual` antes de tocar el núcleo, pero el
  // valor nunca se guarda crudo: siempre se normaliza a decimal texto antes de viajar de vuelta.
  const valor = decision.autorizar({ relay });
  return Promise.resolve(valor).then(tokenDecision);
}

async function revocarRelayEnNucleo(relay, token, global) {
  const decision = decisionDelNucleo(global);
  if (!decision) return;
  // El token guardado puede ser la Promise del puente real. Nunca se mete en un postMessage:
  // `structuredClone` la rechaza con DataCloneError y el núcleo se queda con la generación viva.
  // Se espera, se normaliza y solo entonces se envía. El rechazo NO se traga: quien cierra la
  // puerta tiene que ver si la revocación no cuajó.
  const resuelto = token && typeof token.then === "function" ? await token : token;
  await decision.revocar({ relay, decision: tokenDecision(resuelto) });
}

function revocarRelaysConsentidos(global = globalThis) {
  if (revocacionEnCurso) return revocacionEnCurso;
  const relays = [...RELAYS_CONSENTIDOS];
  // Close local permission synchronously, before any awaited worker call.
  // An operation already reading CAs/bytes keeps the old object and sees
  // that it is no longer valid even after a subsequent fresh consent.
  for (const relay of relays) {
    const vigencia=VIGENCIAS_WISP.get(relay);
    if(vigencia)vigencia.activa=false;
    RETIRANDO_WISP.add(relay);
  }
  const confirmar=relay=>{
    RELAYS_CONSENTIDOS.delete(relay);
    DECISIONES_WISP.delete(relay);
    VIGENCIAS_WISP.delete(relay);
    RETIRANDO_WISP.delete(relay);
  };
  if (!relays.length) return Promise.resolve();
  if (!decisionDelNucleo(global)) {
    let sinConfirmar=false;
    for(const relay of relays) {
      // A bridge that disappeared after registering a decision cannot
      // attest its revocation. Keep that token blocked for a later retry.
      if(VIGENCIAS_WISP.get(relay)?.registradaNucleo)sinConfirmar=true;
      else confirmar(relay);
    }
    return sinConfirmar?Promise.reject(new Error("Puente del núcleo no disponible para confirmar la revocación WISP.")):Promise.resolve();
  }
  const tarea=(async () => {
    const motivos = [];
    for (const relay of relays) {
      try {
        await revocarRelayEnNucleo(relay, DECISIONES_WISP.get(relay) || 0, global);
        confirmar(relay);
      }
      catch (e) { motivos.push(String((e && e.message) || e)); }
    }
    // Successful revocations don't need to be retried. Failed ones keep
    // their tokens solely for a retry, while the page denies new requests.
    if (motivos.length) throw new Error("no se pudo revocar el relay en el núcleo WISP: " + motivos[0]);
  })();
  revocacionEnCurso=tarea;
  const limpiar=()=>{if(revocacionEnCurso===tarea)revocacionEnCurso=null;};
  tarea.then(limpiar,limpiar);
  return tarea;
}

function recordarRelayConsentido(relay, global = globalThis) {
  const texto = String(relay).trim();
  if(RETIRANDO_WISP.size)throw errorRevocacion();
  // No se re-autoriza en cada lectura del selector: eso cambiaría la generación vigente mientras
  // otra resolución ya viaja con el token anterior. Si no hay token guardado, se pide uno nuevo.
  // La Promise guardada SIEMPRE resuelve a decimal texto; en cuanto cuaja se sustituye por el
  // string para que ningún camino posterior pueda enviar un objeto por `postMessage`.
  if (!DECISIONES_WISP.has(texto)) {
    const pendiente = autorizarRelayEnNucleo(texto, global);
    DECISIONES_WISP.set(texto, pendiente);
    pendiente.then((token) => {
      if (DECISIONES_WISP.get(texto) === pendiente) DECISIONES_WISP.set(texto, token);
    }, () => { /* el propio resolver ya falla con el motivo de autorizar */ });
  }
  RELAYS_CONSENTIDOS.add(texto);
  if(!VIGENCIAS_WISP.has(texto))VIGENCIAS_WISP.set(texto,{activa:true,registradaNucleo:!!decisionDelNucleo(global)});
}

// Sin panel, solo se autorizan los relays locales (loopback o `.local`, que no alcanzan internet
// público; son los de las sondas y un WISP levantado en la propia máquina) y los que el panel ya
// devolvió tras consentir. Todo lo demás exige pasar por el aviso. Esta exención no llega a la
// Resolver de la página: `deps.js` entrega siempre el panel, así que allí manda `asegurarDecision`.
function relayAutorizadoSinPanel(relay) {
  const texto = String(relay == null ? "" : relay).trim();
  if (RETIRANDO_WISP.has(texto)) return false;
  if (RELAYS_CONSENTIDOS.has(texto)) return true;
  let host = "";
  try { host = new URL(texto).hostname; }
  catch (e) { return false; }
  host = host.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".local");
}

// La llamada al núcleo. Sin él, el error dice exactamente qué falta y no se abre ningún socket:
// esta página no trae cliente WISP ni cliente TLS en JavaScript (ver DEPS.md).
export async function resolverPorWisp({ relay, coordenada, destino, hospedador, cas, alFalloCAS, wisp, conBloqueo, decision, global = globalThis } = {}) {
  // El relay se reduce a texto inmutable una sola vez, al entrar: la autorización y la petición al
  // núcleo comparten esta cadena. Si se volviera a convertir al construir la petición, un objeto con
  // `toString()` mutable podría autorizar un loopback y entregar un relay ajeno sin diálogo.
  const relayTexto = String(relay == null ? "" : relay).trim();
  const problema = urlRelayValida(relayTexto);
  if (problema) throw new Error(problema);
  if(RETIRANDO_WISP.has(relayTexto))throw errorRevocacion();
  // La puerta vive también en esta ruta, no solo en `deps.js`: se ejecuta antes de cargar CAs,
  // de escribir en OPFS y de tocar el núcleo, así que un rechazo no abre ningún socket. Con panel
  // se pide la decisión Maven y se exige que el relay sea exactamente el que el panel autoriza.
  if (wisp) {
    if (typeof wisp.asegurarDecision !== "function" || typeof wisp.relayActual !== "function") {
      throw new Error("el panel WISP entregado a resolverPorWisp no puede pedir consentimiento");
    }
    const usar = await wisp.asegurarDecision("maven");
    if (!usar) throw new Error("consentimiento Maven rechazado: resolverPorWisp no abre ningún relay");
    const permitido = wisp.relayActual("maven");
    if (relayTexto !== permitido) {
      throw new Error("relay WISP no autorizado por el panel: " + JSON.stringify(relayTexto) +
        "; el panel autoriza " + JSON.stringify(permitido));
    }
  } else if (!relayAutorizadoSinPanel(relayTexto)) {
    throw new Error("relay WISP no autorizado sin consentimiento: " + JSON.stringify(relayTexto) +
      "; hay que pasar por el aviso del panel antes de abrir un relay");
  }
  const vigencia=VIGENCIAS_WISP.get(relayTexto);
  const exigirVigencia=()=>{
    if(RETIRANDO_WISP.has(relayTexto)||vigencia?.activa===false||
       (wisp&&typeof wisp.activo==="function"&&!wisp.activo()))throw errorRevocacion();
  };
  exigirVigencia();
  const coord = String(coordenada == null ? "" : coordenada).trim();
  if (!coord) throw new Error("escribe una coordenada Maven: grupo:artefacto:versión");
  if (!COORDENADA.test(coord)) throw new Error("la coordenada no tiene la forma grupo:artefacto:versión: " + JSON.stringify(coord));
  if (!hospedador || typeof hospedador.escribir !== "function") {
    throw new Error("no hay OPFS donde guardar el artefacto");
  }
  const nucleoVivo = nucleoDisponible(global);
  const reposo = !nucleoVivo && global && global.apkcWispEnReposo &&
    typeof global.apkcWispEnReposo.obtener === "function" ? global.apkcWispEnReposo : null;
  if (!nucleoVivo && !reposo) {
    throw new Error("núcleo WISP no disponible en esta compilación: el módulo no está construido en " +
      "esta página, así que no se abre ningún relay; Resolver sigue limitado a deps-index.json del propio origen");
  }
  // Las CAs se cargan antes de abrir el relay. Un `File` local gana; si no hay y hay núcleo vivo,
  // se usa el bundle oficial incrustado en el propio origen (cero peticiones). Su huella fija se
  // comprueba aquí, antes de tocar la red: si falla, es SIN_CAS, se avisa al panel y no se abre
  // ningún socket. Con núcleo vivo el payload viaja por mensaje a `apkcWispCargarCAs`, sin pasar
  // por el entorno del intérprete.
  //
  // En reposo el PEM viaja en `APKC_WISP_REQ` dentro de `go.env`, y `wasm_exec.js` solo reserva
  // 8 KiB para argv+env (offset 4096..12288; medido en §349 y en el gate de la pestaña). El bundle
  // oficial de 118 CAs mide 178255 bytes, así que pasarlo entero termina en
  // «total length of command line and environment variables exceeds limit» **antes** de correr
  // una sola línea del núcleo. Por eso en reposo solo se acepta el PEM local del dispositivo; sin
  // él se falla cerrado con el motivo acordado y no se dispara `wisp-get` (cero peticiones).
  let bundle = cas || null;
  if (!bundle && nucleoVivo) {
    try { bundle = await prepararCASOficial(); }
    catch (e) {
      if (typeof alFalloCAS === "function") alFalloCAS(String((e && e.message) || e));
      throw e;
    }
  }
  exigirVigencia();
  if (bundle && nucleoVivo) {
    try { await cargarCAsEnNucleo({ pem: bundle.pem, huella: bundle.huella, global }); }
    catch (e) {
      if (typeof alFalloCAS === "function") alFalloCAS(String((e && e.message) || e));
      throw e;
    }
  }
  if (reposo && !bundle) {
    throw new Error("núcleo WISP no disponible en esta compilación: el bundle oficial de CAs " +
      "no cabe en go.env (tope de 8 KiB de wasm_exec.js); elige tu PEM local o activa el núcleo; " +
      "no se abre ningún relay");
  }
  // La guardia se aplica al PEM que llega de verdad a `APKC_WISP_REQ`, venga del bundle oficial,
  // de un `File` local o del parámetro `cas` de otro llamador. Sin ella, un PEM grande reproducía
  // el E2BIG de `wasm_exec.js` justo antes de correr el núcleo. Se mide en UTF-8 porque es lo que
  // `strPtr` copia a la memoria lineal; el margen cubre el resto de argv/env.
  if (reposo) {
    const bytesPEM = new TextEncoder().encode(String(bundle.pem == null ? "" : bundle.pem)).length;
    if (bytesPEM + RESERVA_GO_ENV > MAX_CAS_GO_ENV) {
      if (typeof alFalloCAS === "function") alFalloCAS("el bundle de CAs no cabe en go.env");
      throw new Error("el bundle de CAs no cabe en go.env: " + bytesPEM +
        " bytes con un tope de " + (MAX_CAS_GO_ENV - RESERVA_GO_ENV) +
        " bytes para el PEM; no se dispara wisp-get ni se abre ningún relay");
    }
  }
  // El núcleo exige una decisión vigente por relay. La generación la emitió `autorizar` cuando
  // el panel entregó el relay; `0` es el valor de los llamadores que aún no la registran. Se envía
  // como número: el puente vivo lo lee como decimal y `wisp-get` lo descodifica en un uint64.
  const token = decision == null
    ? tokenDecision(await (DECISIONES_WISP.get(relayTexto) || 0))
    : tokenDecision(decision);
  const peticion = {
    version: CONTRATO_NUCLEO, relay: relayTexto, coordenada: coord,
    destino: destino || destinoDeCoordenada(coord), decision: token,
  };
  if (reposo) { peticion.pem = bundle.pem; peticion.huella = bundle.huella; }
  // La cota del PEM no basta: `huella`, `relay`, `coordenada`, `destino` y `decision` también viajan
  // dentro del mismo JSON. Medirlo TODO aquí evita que un campo ajeno al PEM reviente `go.env`
  // después de haber cruzado ya el `postMessage` al worker.
  if (reposo) {
    const bytesJSON = new TextEncoder().encode(JSON.stringify(peticion)).length;
    if (bytesJSON > MAX_CAS_GO_ENV) {
      if (typeof alFalloCAS === "function") alFalloCAS("la petición WISP no cabe en go.env");
      throw new Error("la petición wisp-get no cabe en go.env: " + bytesJSON +
        " bytes con un tope de " + MAX_CAS_GO_ENV +
        "; no se manda al worker ni se abre ningún relay");
    }
  }
  exigirVigencia();
  const respuesta = nucleoVivo
    ? await global.apkcWisp.obtener(peticion)
    : await reposo.obtener(peticion);
  // La respuesta se contrasta antes de devolverla: la página pinta `bytes`, `sha256` y `ruta`
  // sin mirarlos, así que un núcleo falso no puede colar aquí un fichero que no sea el que dice.
  // El prefijo es obligatorio: se deriva de `peticion.destino` aunque el llamador no haya pasado
  // `destino`, porque esa es la carpeta que la coordenada pidió. Sin esto un núcleo ajeno podría
  // contestar `/deps/otro/...` y esta página lo pintaría como si fuera el artefacto pedido.
  exigirVigencia();
  await validarRespuestaNucleo(respuesta, MAX_RESPUESTA_WISP, String(peticion.destino));
  exigirVigencia();
  // El aviso dice que el artefacto acaba en OPFS, así que los bytes validados se escriben aquí,
  // bajo el mismo bloqueo que el resto de escrituras: dos pestañas resolviendo a la vez no pueden
  // dejar la ruta con el contenido de la otra. Sin bloqueo (pruebas de node) corre directo.
  const bloquear = typeof conBloqueo === "function" ? conBloqueo : (tarea) => tarea();
  const escrito = await bloquear(() => {
    // The lock can have queued behind another writer. Check permission again
    // at the actual write boundary, not just when the response arrived.
    exigirVigencia();
    return hospedador.escribir(respuesta.ruta, respuesta.bytes);
  });
  if (!escrito || escrito.tipo === "error") {
    throw new Error("no se pudo guardar el artefacto WISP en OPFS: " +
      ((escrito && escrito.error) || "sin detalle"));
  }
  return respuesta;
}

// --- las CAs del núcleo: un fichero del dispositivo, nunca un bundle del relay -----------------

// En `js/wasm` no existe `x509.SystemCertPool` (`apkc/wispcerts_js.go`), así que el `RootCAs` lo
// inyecta la página. El bundle se lee del disco con un input `file`, nunca se descarga: un bundle
// que llegara por el relay convertiría al relay en una CA y le dejaría firmar el certificado de
// cualquier host. El tamaño se acota antes de mirar el contenido.
export const MAX_CAS_BYTES = 256 * 1024;
const EXTENSION_CAS = /\.(pem|crt)$/i;
const NOMBRE_CON_ESQUEMA = /^[a-z][a-z0-9+.-]*:/i;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const INICIO_CERTIFICADO = "-----BEGIN CERTIFICATE-----";
const FIN_CERTIFICADO = "-----END CERTIFICATE-----";

// El nombre del fichero tiene que ser el de un fichero local con extensión de PEM. Un nombre con
// esquema (`https://…`) o con separadores no viene del selector de ficheros y se rechaza antes de
// leer un solo byte: esta página no descarga CAs de ninguna URL.
export function nombreCASValido(nombre) {
  const texto = String(nombre == null ? "" : nombre).trim();
  if (!texto) return "el fichero de CAs no tiene nombre";
  if (NOMBRE_CON_ESQUEMA.test(texto) || /[\/\\]/.test(texto)) {
    return "el bundle de CAs tiene que venir del disco, no de una URL: " + texto;
  }
  if (!EXTENSION_CAS.test(texto)) {
    return "el fichero de CAs tiene que acabar en .pem o .crt: " + texto;
  }
  return "";
}

// La misma exigencia que `CargarCAsPEM` del núcleo (`apkc/depswisp.go:104`): solo bloques
// CERTIFICATE, base64, cero bytes fuera de bloque y al menos un certificado. Aquí no se parsea
// X.509 —eso lo hace Go, que es el oráculo—, pero la basura se rechaza antes de cruzar el puente.
export function validarCAsPEM(texto) {
  const todo = String(texto == null ? "" : texto);
  if (!todo.trim()) return "el bundle de CAs está vacío";
  let i = 0;
  let certificados = 0;
  while (i < todo.length) {
    while (i < todo.length && /\s/.test(todo[i])) i++;
    if (i >= todo.length) break;
    if (!todo.startsWith(INICIO_CERTIFICADO, i)) {
      return "hay bytes fuera de un bloque CERTIFICATE en la posición " + i;
    }
    const fin = todo.indexOf(FIN_CERTIFICADO, i + INICIO_CERTIFICADO.length);
    if (fin < 0) return "hay un bloque CERTIFICATE sin cerrar";
    const cuerpo = todo.slice(i + INICIO_CERTIFICADO.length, fin).replace(/\s+/g, "");
    if (!cuerpo) return "el bloque CERTIFICATE está vacío";
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cuerpo)) return "el bloque CERTIFICATE no es base64";
    certificados++;
    i = fin + FIN_CERTIFICADO.length;
  }
  if (!certificados) return "el bundle de CAs no trae ningún bloque CERTIFICATE";
  return "";
}

async function huellaSHA256(bytes) {
  const datos = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const resumen = await globalThis.crypto.subtle.digest("SHA-256", datos);
  return [...new Uint8Array(resumen)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Tope de la respuesta del núcleo. `tope` es un parámetro del helper para poder falsificar el
// desbordamiento en las pruebas sin asignar 64 MiB; `resolverPorWisp` siempre usa el de producción.
export const MAX_RESPUESTA_WISP = 64 * 1024 * 1024;

// Contraste de la respuesta del núcleo antes de pintarla. Puro: no escribe nada, no rellena campos
// y no admite respaldos silenciosos; cualquier campo ausente o coherente solo a medias se lanza
// como Error con un mensaje literal. El sha256 se exige en minúscula, que es lo que emite
// `huellaSHA256`, y se compara con el sha256 calculado sobre los bytes recibidos. `destino` es la
// carpeta pedida: `ruta` tiene que empezar por ella. El destino es obligatorio: `resolverPorWisp`
// lo deriva de la coordenada y lo entrega siempre, y una llamada directa sin él falla cerrado.
export async function validarRespuestaNucleo(respuesta, tope = MAX_RESPUESTA_WISP, destino) {
  const prefijo = destino == null ? "" : String(destino).trim();
  if (!prefijo) throw new Error("falta el destino esperado del núcleo WISP");
  if (!respuesta || typeof respuesta !== "object") {
    throw new Error("el núcleo WISP no devolvió una respuesta con bytes, sha256 y ruta");
  }
  if (!(respuesta.bytes instanceof Uint8Array)) {
    throw new Error("el núcleo WISP no devolvió los bytes como Uint8Array");
  }
  const bytes = respuesta.bytes;
  if (bytes.length === 0) {
    throw new Error("el núcleo WISP devolvió cero bytes");
  }
  if (bytes.length > tope) {
    throw new Error("el núcleo WISP devolvió " + bytes.length + " bytes, por encima del tope de " + tope + " bytes");
  }
  if (typeof respuesta.sha256 !== "string" || !SHA256_HEX.test(respuesta.sha256)) {
    throw new Error("el núcleo WISP no devolvió un sha256 hexadecimal de 64 dígitos: " + recorte(respuesta.sha256));
  }
  const huellaReal = await huellaSHA256(bytes);
  if (respuesta.sha256 !== huellaReal) {
    throw new Error("el sha256 del núcleo WISP no coincide con los bytes: declarado " +
      respuesta.sha256 + ", real " + huellaReal);
  }
  if (typeof respuesta.ruta !== "string" || !respuesta.ruta.startsWith("/deps/")) {
    throw new Error("la ruta del núcleo WISP no empieza por /deps/: " + recorte(respuesta.ruta));
  }
  if (respuesta.ruta.includes("..") || respuesta.ruta.includes("\\") ||
      respuesta.ruta.includes("?") || respuesta.ruta.includes("#")) {
    throw new Error("la ruta del núcleo WISP lleva «..», «\\», «?» o «#»: " + recorte(respuesta.ruta));
  }
  // `%2e%2e` no son puntos para `startsWith`, pero sí para quien interprete la ruta después. Se
  // rechaza cualquier `%` en vez de decodificar: una ruta legítima de OPFS no necesita escape y
  // así no se relaja el prefijo ni se abre un camino alterno hacia `..`.
  if (respuesta.ruta.includes("%")) {
    throw new Error("la ruta del núcleo WISP lleva «%» codificado: " + recorte(respuesta.ruta));
  }
  if (!respuesta.ruta.startsWith(prefijo)) {
    throw new Error("la ruta del núcleo WISP no está bajo el destino pedido " + JSON.stringify(prefijo) +
      ": " + recorte(respuesta.ruta));
  }
  return respuesta;
}

// La huella esperada es opcional. Si viene, se aceptan los 64 hex en minúscula o mayúscula y con
// separadores «:»; cualquier otra cosa se rechaza en vez de compararse a ojo.
export function normalizarHuella(huella) {
  const texto = String(huella == null ? "" : huella).trim().toLowerCase().replace(/:/g, "");
  if (!texto) return "";
  if (!SHA256_HEX.test(texto)) {
    throw new Error("la huella esperada no es un sha256 en hexadecimal (64 dígitos): " + recorte(huella));
  }
  return texto;
}

function recorte(valor) {
  return String(valor == null ? "" : valor).slice(0, 80);
}

// El BOM UTF-8 (`EF BB BF`) no es contenido del PEM: es una marca del editor que no viaja al
// núcleo. Se decodifica con `ignoreBOM: true` para que el decodificador no lo borre a escondidas y
// se quita exactamente un U+FEFF al principio. Un segundo BOM, o un U+FEFF en medio, es un byte
// fuera de bloque y se rechaza: el BOM no puede colar nada que no esté dentro de un `CERTIFICATE`.
const BOM_UTF8 = 0xfeff;

// Prepara el payload que espera el núcleo: `{ pem, huella }` con el sha256 del PEM **entregado**,
// como `HuellaCAsPEM` en Go. La huella se calcula sobre los bytes de `pem` (sin BOM), no sobre el
// fichero crudo: `apkcWispCargarCAs` compara su huella con el PEM que recibe y una huella tomada
// del fichero crudo no coincidiría con el texto que se le pasa. Rechaza extensión, nombre con
// esquema, tamaño, codificación y PEM.
export async function prepararCAS({ nombre, bytes, huellaEsperada } = {}) {
  const problemaNombre = nombreCASValido(nombre);
  if (problemaNombre) throw new Error(problemaNombre);
  const datos = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (!datos.length) throw new Error("el fichero de CAs está vacío: " + nombre);
  if (datos.length > MAX_CAS_BYTES) {
    throw new Error("el fichero de CAs pasa de 256 KiB (" + datos.length + " bytes): el bundle se " +
      "lee del dispositivo y no se acepta uno más grande");
  }
  let texto;
  try { texto = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(datos); }
  catch (e) { throw new Error("el fichero de CAs no es texto UTF-8: " + nombre); }
  if (texto.charCodeAt(0) === BOM_UTF8) texto = texto.slice(1);
  // `\s` de JavaScript cuenta U+FEFF como espacio, así que un BOM de más pasaría el validador y
  // llegaría al núcleo, cuyo `bytes.TrimSpace` de Go no lo traga. Se rechaza aquí, explícito.
  if (texto.includes("\ufeff")) {
    throw new Error("el fichero de CAs lleva un BOM (U+FEFF) fuera del principio: son bytes fuera " +
      "de un bloque CERTIFICATE (" + nombre + ")");
  }
  const problemaPEM = validarCAsPEM(texto);
  if (problemaPEM) throw new Error(problemaPEM + " (" + nombre + ")");
  const esperada = normalizarHuella(huellaEsperada);
  const bytesPEM = new TextEncoder().encode(texto);
  const huella = await huellaSHA256(bytesPEM);
  if (esperada && esperada !== huella) {
    throw new Error("la huella del bundle de CAs no coincide: esperada " + esperada + ", real " + huella);
  }
  // `bytes` es el tamaño del PEM entregado, no el del fichero: con BOM no coinciden, y quien lo
  // pinta («CAs aceptadas: N bytes») debe hablar de lo que viaja al núcleo.
  return { pem: texto, huella, nombre: String(nombre), bytes: bytesPEM.length };
}

// El bundle oficial de los dos repos autorizados viaja en el propio origen como texto, sin
// `fetch`, sin MIME nuevo y sin entrada en el service worker: `cas-wisp.js` es un módulo más del
// sitio. El nombre `cas-wisp.pem` es lógico y pasa `nombreCASValido`; no hay fichero ni petición.
// La huella fija se comprueba con el mismo `prepararCAS` que valida un `File` local: si alguien
// cambia el PEM, esto falla cerrado y no se abre el relay.
export async function prepararCASOficial() {
  return prepararCAS({
    nombre: "cas-wisp.pem",
    bytes: new TextEncoder().encode(CAS_WISP_PEM),
    huellaEsperada: CAS_WISP_SHA256,
  });
}

// El puente con el núcleo, congelado en DEPS.md: `globalThis.apkcWispCargarCAs({ pem, huella })`.
// Se registra aparte de `globalThis.apkcWisp` para que la carga de CAs no cambie el contrato de
// `obtener`. Devuelve la respuesta del núcleo y exige `ok: true`.
export function nucleoAceptaCAs(global = globalThis) {
  return !!global && typeof global.apkcWispCargarCAs === "function";
}

export async function cargarCAsEnNucleo({ pem, huella, global = globalThis } = {}) {
  const texto = String(pem == null ? "" : pem);
  if (!texto.trim()) throw new Error("no hay bundle de CAs que cargar en el núcleo");
  // Invariante del contrato: la huella que ve el núcleo es el sha256 exacto del PEM que se le
  // entrega (`sha256(pem) === huella`). Si un llamador trae una huella del fichero crudo —con BOM—
  // o de otro texto, se corta aquí en vez de fijar en el núcleo una huella que no valida nada.
  const huellaPedida = normalizarHuella(huella);
  if (!huellaPedida) throw new Error("el bundle de CAs no lleva huella sha256 que entregar al núcleo");
  const huellaReal = await huellaSHA256(new TextEncoder().encode(texto));
  if (huellaPedida !== huellaReal) {
    throw new Error("la huella entregada al núcleo no es el sha256 del PEM que se entrega: " +
      "huella " + huellaPedida + ", real " + huellaReal);
  }
  if (!nucleoDisponible(global)) {
    throw new Error("núcleo WISP no disponible en esta compilación: las CAs no se pueden cargar ni " +
      "se abre ningún relay; Resolver sigue limitado a deps-index.json del propio origen");
  }
  if (!nucleoAceptaCAs(global)) {
    throw new Error("núcleo WISP sin carga de CAs en esta compilación: no acepta " +
      "apkcWispCargarCAs, así que no se usa el bundle y no se abre ningún relay");
  }
  const respuesta = await global.apkcWispCargarCAs({ pem: texto, huella: String(huella || "") });
  if (!respuesta || respuesta.ok !== true) {
    const motivo = respuesta && respuesta.error ? ": " + respuesta.error : "";
    throw new Error("el núcleo WISP rechazó el bundle de CAs" + motivo);
  }
  return respuesta;
}

// --- el aviso ---------------------------------------------------------------------------------

// Lo que el aviso tiene que decir, en el orden en que importa. La prueba comprueba las ideas
// sobre el texto que se pinta en `index.html`, no sobre una copia: si alguien suaviza el aviso,
// la comprobación falla.
export const AVISO = [
  "El módulo WISP es opcional y está apagado; al activarlo, un relay abre la conexión TCP para saltarse el CORS y la respuesta llega por el WebSocket.",
  "El módulo hace peticiones TLS a los repos de dependencias repo1.maven.org y repo.maven.apache.org.",
  "El sitio incluye las CAs oficiales de esos repos en su propio origen, sin peticiones externas, y las usa para verificar el certificado del servidor.",
  "El bundle lleva una huella fijada: cualquier cambio queda en el historial de git y puedes revisarlo.",
  "Puedes aportar tu propio PEM local como override; el relay no aporta CAs.",
  "Si el núcleo TLS propio no está en esta compilación, no se abre el relay: no hay alternativa de contenido en claro y Resolver queda limitado al catálogo del origen.",
  "Los relays de la lista son de terceros y no están auditados.",
  "Este aviso autoriza solo repo1.maven.org:443 y repo.maven.apache.org:443. " +
    "El acceso general a internet queda cerrado y necesita su propio aviso. " +
    "Rechazar deja Resolver leyendo deps-index.json del propio origen.",
];

// El segundo aviso, para internet general. No deriva del de Maven: cada uno abre su propia puerta
// y se guarda en su propia clave. El destino es fijo y no se lee del selector de relays de Maven.
export const AVISO_GENERAL = [
  "Este aviso es independiente del de Maven: no deriva del permiso Maven y puede rechazarse sin consecuencias.",
  "El destino es wss://wisp.dolci-vita.link/wisp-general/, un túnel TCP sobre WebSocket.",
  "El túnel permite cualquier host público por TLS en el puerto 443.",
  "Se rechazan IP literales, loopback, rangos privados, link-local y otros puertos.",
  "El relay ve a qué host te conectas y los extremos ven el tráfico.",
  "Rechazar no tiene consecuencias: Resolver sigue leyendo deps-index.json del propio origen.",
];

// --- el panel ---------------------------------------------------------------------------------

// Engancha el bloque del panel y el diálogo del aviso. Devuelve una API pequeña para que el panel
// de dependencias decida antes de tocar la red:
//   asegurarDecision() -> Promise<boolean>   (abre el aviso solo si no hay decisión)
//   activo() / relayActual() / desactivar()
export function crearPanelWisp({ hospedador, almacen, fetchImpl, documento, global = globalThis } = {}) {
  const doc = documento || (typeof document === "undefined" ? null : document);
  const porId = (id) => (doc && typeof doc.getElementById === "function" ? doc.getElementById(id) : null);
  const eleccion = crearEleccion({
    almacen: almacen || (typeof localStorage === "undefined" ? null : localStorage), global,
  });

  const estadoTexto = porId("wisp-estado");
  const botonActivar = porId("wisp-activar");
  const botonDesactivar = porId("wisp-desactivar");
  const selector = porId("wisp-selector");
  const lista = porId("wisp-relay");
  const urlPropia = porId("wisp-url");
  const urlEstado = porId("wisp-url-estado");
  const aviso = porId("wisp-aviso");
  const recordar = porId("wisp-recordar");
  const avisoGeneral = porId("wisp-general-aviso");
  const recordarGeneral = porId("wisp-general-recordar");
  const estadoGeneral = porId("wisp-general-estado");
  const casEntrada = porId("wisp-cas");
  const casHuella = porId("wisp-cas-huella");
  const casEstado = porId("wisp-cas-estado");

  let relays = null;
  let cargando = null;
  let cargaError = "";
  let resolverAviso = null;
  let resolverAvisoGeneral = null;
  // El `File` de CAs ya validado (`{ pem, huella, nombre, bytes }`) o null. Se lee del disco al
  // elegirlo; si no hay, `resolverPorWisp` usa el bundle oficial incrustado. El payload que recibe
  // el núcleo es uno u otro.
  let cas = null;

  const decir = (texto, clase) => {
    if (!estadoTexto) return;
    estadoTexto.textContent = texto;
    estadoTexto.classList.toggle("mal", clase === "mal");
    estadoTexto.classList.toggle("bien", clase === "bien");
  };

  // La revocación ya no es silenciosa: si el worker no la acepta, la promesa devuelta se rechaza
  // y además el fallo se ve en el propio panel (y en la consola si la hay). Nadie puede creer que
  // la puerta está cerrada cuando el núcleo sigue guardando la generación anterior.
  const vigilarRevocacion = (promesa) => {
    promesa.then(()=>pintar(),(error) => {
      pintar();
      const motivo = String((error && error.message) || error);
      decir("no se pudo revocar el relay en el núcleo: " + motivo, "mal");
      if (typeof console !== "undefined" && typeof console.error === "function") console.error(error);
    });
    return promesa;
  };

  // El estado general se pinta aparte: el permiso Maven nunca lo enciende ni lo apaga.
  const pintarGeneral = () => {
    if (!estadoGeneral) return;
    estadoGeneral.textContent = eleccion.activoGeneral()
      ? "acceso general a internet autorizado por su propio aviso: el túnel usa " + URL_RELAY_GENERAL
      : "acceso general a internet cerrado: necesita su propio aviso, no deriva del permiso Maven";
  };

  const pintar = () => {
    pintarGeneral();
    const activo = eleccion.activo();
    const retirada=RETIRANDO_WISP.size>0;
    if (selector) selector.hidden = !activo||retirada;
    if (botonDesactivar) {
      botonDesactivar.hidden = !activo&&!retirada;
      botonDesactivar.disabled = !!revocacionEnCurso;
    }
    if (botonActivar) botonActivar.hidden = activo||retirada;
    if(retirada){
      decir(revocacionEnCurso?"Revocando permiso Maven; nuevas resoluciones bloqueadas.":
        "Revocación Maven no confirmada; nuevas resoluciones bloqueadas. Reintenta desactivar.", "mal");
      return;
    }
    if (!activo) {
      decir("módulo desactivado: Resolver solo lee deps-index.json del propio origen y no hace " +
        "ninguna petición fuera de él");
      return;
    }
    if (cargaError) {
      decir("módulo activo (" + eleccion.estado.origen + "), pero no se pudo leer wisp-relays.json: " +
        cargaError, "mal");
      return;
    }
    const nota = relays
      ? relays.relays.length + " relays conocidos, de terceros y sin auditar; la latencia es la de " +
        "un handshake de prueba y cambia"
      : "cargando la lista de relays del propio origen…";
    decir("módulo activo (" + eleccion.estado.origen + "): " + nota, "bien");
  };

  // La lista se pide una sola vez, al activar el módulo. Si el fichero no está, el módulo queda
  // activo y el panel lo dice: no se inventan relays.
  const cargar = () => {
    if (relays) return Promise.resolve(relays);
    if (cargando) return cargando;
    cargando = (async () => {
      try {
        const leidos = await cargarRelays({ fetchImpl });
        relays = leidos;
        cargaError = "";
        if (lista) {
          lista.textContent = "";
          if (doc && typeof doc.createElement === "function") {
            for (const relay of leidos.relays) {
              const opcion = doc.createElement("option");
              opcion.value = relay.url;
              opcion.textContent = hostDeRelay(relay.url) + " · " + relay.latencyMs + " ms · tercero";
              lista.appendChild(opcion);
            }
          }
        }
        return leidos;
      } catch (e) {
        relays = null;
        cargaError = String((e && e.message) || e);
        throw e;
      } finally {
        cargando = null;
        pintar();
      }
    })();
    return cargando;
  };

  const cerrarAviso = (usar) => {
    const persistir = !!(recordar && recordar.checked);
    vigilarRevocacion(eleccion.decidir(usar, { recordar: persistir }));
    if (aviso && typeof aviso.close === "function" && aviso.open) aviso.close();
    const pendiente = resolverAviso;
    resolverAviso = null;
    pintar();
    if (usar) cargar().catch(() => { /* el aviso ya lo dice */ });
    if (typeof pendiente === "function") pendiente(usar);
    return usar;
  };

  // Si no hay diálogo en el documento (la prueba de node, un panel suelto), la decisión segura es
  // no activar el módulo: el modo por defecto no puede romperse por un elemento que falta.
  const abrirAviso = () => {
    if (!aviso || typeof aviso.showModal !== "function") {
      return Promise.resolve(false);
    }
    if (recordar) recordar.checked = false;
    return new Promise((resolver) => {
      resolverAviso = resolver;
      try { aviso.showModal(); }
      catch (e) { resolverAviso = null; resolver(false); }
    });
  };

  // El aviso general se cierra sin tocar la lista de relays ni cargarla: aceptar internet no abre
  // ningún socket por sí mismo y no hereda ni cambia la decisión Maven.
  const cerrarAvisoGeneral = (usar) => {
    // El testigo solo se entrega cuando el diálogo está abierto de verdad: ni un clic tardío ni
    // una llamada directa pueden fijar el permiso general sin pasar por él.
    if (!avisoGeneral || avisoGeneral.open !== true) {
      throw new Error("el consentimiento general solo se cierra desde el diálogo abierto");
    }
    const persistir = !!(recordarGeneral && recordarGeneral.checked);
    eleccion.decidirGeneral(usar, { recordar: persistir }, TESTIGO_DIALOGO);
    if (avisoGeneral && typeof avisoGeneral.close === "function" && avisoGeneral.open) avisoGeneral.close();
    const pendiente = resolverAvisoGeneral;
    resolverAvisoGeneral = null;
    pintarGeneral();
    if (typeof pendiente === "function") pendiente(usar);
    return usar;
  };

  const abrirAvisoGeneral = () => {
    if (!avisoGeneral || typeof avisoGeneral.showModal !== "function") {
      return Promise.resolve(false);
    }
    if (recordarGeneral) recordarGeneral.checked = false;
    return new Promise((resolver) => {
      resolverAvisoGeneral = resolver;
      try { avisoGeneral.showModal(); }
      catch (e) { resolverAvisoGeneral = null; resolver(false); }
    });
  };

  // Sin argumento sigue siendo Maven, que es lo que llaman `deps.js` y las pruebas existentes. El
  // nivel «general» tiene su propia puerta: Maven aceptado nunca la abre.
  const asegurarDecision = async (nivel = "maven") => {
    if (nivel === "maven") {
      if(RETIRANDO_WISP.size)throw errorRevocacion();
      if (eleccion.decidido()) return eleccion.activo();
      return abrirAviso();
    }
    if (nivel === "general") {
      if (eleccion.decididoGeneral()) return eleccion.activoGeneral();
      return abrirAvisoGeneral();
    }
    throw new Error("nivel de consentimiento WISP desconocido: " + JSON.stringify(nivel));
  };

  const relayActual = (nivel = "maven") => {
    if (nivel === "general") {
      // La URL general es fija y no sale del selector de relays: el permiso Maven no la autoriza.
      if (!eleccion.activoGeneral()) {
        throw new Error("acceso general a internet desactivado: hay que pasar por asegurarDecision(\"general\") antes de leer el relay");
      }
      return URL_RELAY_GENERAL;
    }
    if (nivel !== "maven") {
      throw new Error("nivel de consentimiento WISP desconocido: " + JSON.stringify(nivel));
    }
    // Garantía del contrato, no del llamador: el campo puede estar precargado con el relay
    // propio, pero mientras el módulo esté apagado no se devuelve ninguna URL.
    if (!eleccion.activo()) throw new Error("módulo WISP desactivado: hay que pasar por asegurarDecision() antes de leer el relay");
    const propia = urlPropia && typeof urlPropia.value === "string" ? urlPropia.value.trim() : "";
    if (propia) {
      const problema = urlRelayValida(propia);
      if (problema) throw new Error(problema);
      recordarRelayConsentido(propia, global);
      return propia;
    }
    const elegida = lista && typeof lista.value === "string" ? lista.value.trim() : "";
    if (!elegida) throw new Error("elige un relay de la lista o escribe la URL de tu WISP");
    const problema = urlRelayValida(elegida);
    if (problema) throw new Error(problema);
    recordarRelayConsentido(elegida, global);
    return elegida;
  };

  const alEscribirUrl = () => {
    if (!urlEstado) return;
    const propia = urlPropia && typeof urlPropia.value === "string" ? urlPropia.value.trim() : "";
    if (!propia) {
      urlEstado.textContent = "vacío: se usa el relay elegido en la lista";
      urlEstado.classList.remove("mal", "bien");
      return;
    }
    const problema = urlRelayValida(propia);
    urlEstado.textContent = problema || "URL válida: se usará esta y no la de la lista";
    urlEstado.classList.toggle("mal", !!problema);
    urlEstado.classList.toggle("bien", !problema);
  };

  // --- las CAs: del disco al núcleo -------------------------------------------------------------

  const decirCAS = (texto, clase) => {
    if (!casEstado) return;
    casEstado.textContent = texto;
    casEstado.classList.toggle("mal", clase === "mal");
    casEstado.classList.toggle("bien", clase === "bien");
  };

  // El `File` del selector (o el doble de la prueba) se lee aquí y en ningún otro sitio: ni fetch
  // ni una URL. La validación y la huella viven en `prepararCAS`, para que la prueba de node use
  // exactamente el mismo camino que la página.
  const seleccionarCAS = async (archivo) => {
    cas = null;
    try {
      if (!archivo) throw new Error("no se eligió ningún fichero de CAs");
      let bytes;
      if (typeof archivo.arrayBuffer === "function") bytes = new Uint8Array(await archivo.arrayBuffer());
      else if (archivo.bytes instanceof Uint8Array) bytes = archivo.bytes;
      else if (archivo.bytes != null) bytes = new Uint8Array(archivo.bytes);
      else throw new Error("no se pudo leer el fichero de CAs del disco");
      const esperada = casHuella && typeof casHuella.value === "string" ? casHuella.value : "";
      const preparado = await prepararCAS({ nombre: archivo.name, bytes, huellaEsperada: esperada });
      cas = preparado;
      decirCAS("CAs aceptadas: " + preparado.bytes + " bytes, sha256 " + preparado.huella +
        "; se pasan al núcleo al resolver", "bien");
      return preparado;
    } catch (e) {
      const motivo = String((e && e.message) || e);
      decirCAS("CAs rechazadas: " + motivo, "mal");
      throw e;
    } finally {
      if (casEntrada && "value" in casEntrada) casEntrada.value = "";
    }
  };

  const quitarCAS = () => {
    cas = null;
    decirCAS("sin tu PEM local: se usan las CAs oficiales del sitio, verificadas con huella fija; " +
      "tu PEM local las sustituye", "");
  };

  // Si la huella fija del bundle oficial falla, el resolver se corta antes de abrir un socket y
  // el motivo se escribe aquí, en el estado de CAs: SIN_CAS como mensaje, nunca como solución.
  const decirFalloCAS = (motivo) => {
    decirCAS("CAs rechazadas: " + String(motivo || ""), "mal");
  };

  if (botonActivar) botonActivar.addEventListener("click", () => { abrirAviso(); });
  if (botonDesactivar) botonDesactivar.addEventListener("click", () => {
    vigilarRevocacion(eleccion.desactivar());
    cas = null;
    pintar();
  });
  if (urlPropia) urlPropia.addEventListener("input", alEscribirUrl);
  if (casEntrada) casEntrada.addEventListener("change", () => {
    const archivo = casEntrada.files && casEntrada.files[0];
    seleccionarCAS(archivo).catch(() => { /* el estado ya dice el motivo */ });
  });
  const botonAceptar = porId("wisp-aviso-activar");
  const botonCancelar = porId("wisp-aviso-cancelar");
  if (botonAceptar) botonAceptar.addEventListener("click", (evento) => { if (evento) evento.preventDefault(); cerrarAviso(true); });
  if (botonCancelar) botonCancelar.addEventListener("click", (evento) => { if (evento) evento.preventDefault(); cerrarAviso(false); });
  if (aviso) aviso.addEventListener("cancel", (evento) => { evento.preventDefault(); cerrarAviso(false); });
  const botonGeneralAceptar = porId("wisp-general-activar");
  const botonGeneralCancelar = porId("wisp-general-cancelar");
  if (botonGeneralAceptar) botonGeneralAceptar.addEventListener("click", (evento) => {
    if (evento) evento.preventDefault();
    cerrarAvisoGeneral(true);
  });
  if (botonGeneralCancelar) botonGeneralCancelar.addEventListener("click", (evento) => {
    if (evento) evento.preventDefault();
    cerrarAvisoGeneral(false);
  });
  if (avisoGeneral) avisoGeneral.addEventListener("cancel", (evento) => {
    evento.preventDefault();
    cerrarAvisoGeneral(false);
  });

  // Antes de pintar, la lista puede venir de «recordar elección»: se carga ya, y sigue siendo una
  // petición del propio origen (el módulo está activo por decisión previa de la persona).
  pintar();
  if (eleccion.activo()) cargar().catch(() => { /* el aviso ya lo dice */ });

  const api = {
    asegurarDecision, abrirAviso, abrirAvisoGeneral, relayActual, cargar,
    activo: () => eleccion.activo(),
    decidido: () => eleccion.decidido(),
    activoGeneral: () => eleccion.activoGeneral(),
    decididoGeneral: () => eleccion.decididoGeneral(),
    desactivar: () => {
      const revocacion = vigilarRevocacion(eleccion.desactivar());
      cas = null;
      pintar();
      return revocacion;
    },
    relays: () => relays,
    pintar,
    pintarGeneral,
    // El contrato de CAs: el `File` elegido (o, si no hay, el bundle oficial del propio origen)
    // se pasa al núcleo como `{pem, huella}`.
    casActual: () => cas,
    decirFalloCAS,
    seleccionarCAS,
    quitarCAS,
  };
  // `decidir` no existe en la página: si el documento trae un `<dialog>` real, la única vía es
  // el botón del aviso (que pasa por `cerrarAviso`). Sin diálogo estamos en el doble de prueba de
  // node, donde el panel se prepara a mano; ahí sí se deja el enganche.
  if (!aviso || typeof aviso.showModal !== "function") {
    api.decidir = (usar, opciones) => {
      const revocacion = vigilarRevocacion(eleccion.decidir(usar, opciones));
      pintar();
      return revocacion.then((activo) => {
        if (activo) cargar().catch(() => { /* el panel ya lo dice */ });
        return activo;
      });
    };
  }
  return api;
}
