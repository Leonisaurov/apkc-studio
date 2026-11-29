// Puente del contrato WISP entre el worker y la página. El núcleo (`apkcWisp`) se registra dentro
// del wasm de Go, en el worker, y `wisp.js` lo busca en `globalThis` de la página: sin este módulo
// la persona ve «núcleo WISP no disponible» aunque la compilación sí lo traiga.
//
// Es un módulo puro: no toca el DOM ni instala nada al importarse. `activar()` escribe los globales
// del núcleo vivo con el contrato que el worker anunció por mensaje: `apkcWisp`,
// `apkcWispCargarCAs` y `apkcWispDecision`, este último con la misma forma que el núcleo registra
// en el worker (`autorizar({relay})` y `revocar({relay})`). `instalarPuenteEnReposo()` instala
// `apkcWispEnReposo`, que dispara `wisp-get` cuando no hay núcleo vivo. `tipoGo` y `bytesWasm`
// del sondeo no activan nada (son del cargador, no del núcleo).
import { CONTRATO_NUCLEO } from "./wisp.js";

// La forma de respuesta es la misma para las dos vías. El worker transfiere un
// ArrayBuffer para no copiar el artefacto; el contrato de la página exige
// Uint8Array, que es lo que `wisp.js` contrasta antes de darlo por bueno.
function interpretarRespuesta(r) {
  if (!r || r.tipo === "error") {
    throw new Error((r && r.error) || "el núcleo WISP no respondió");
  }
  if (r.tipo !== "wisp") {
    throw new Error("respuesta WISP inesperada: " + String(r.tipo));
  }
  const respuesta = r.respuesta || {};
  const bytes = respuesta.bytes == null ? respuesta.bytes : new Uint8Array(respuesta.bytes);
  return { ...respuesta, bytes };
}

function comprobarContrato(global, enviar, contrato) {
  if (!global || typeof enviar !== "function") {
    throw new Error("el puente WISP necesita un global donde instalarse y una función enviar");
  }
  // El contrato no se negocia: otra versión obligaría a cambiar el núcleo y la página a la vez.
  if (contrato !== CONTRATO_NUCLEO) {
    throw new Error("contrato WISP desconocido: " + contrato + "; se esperaba " + CONTRATO_NUCLEO);
  }
}

// `apkcWispEnReposo` es el mismo contrato para cuando no hay núcleo vivo: en
// vez de hablar con el global de Go, dispara `apkc wisp-get` en el hospedador
// con la petición (incluidas las CAs) en go.env. Es un comando de un solo
// disparo, no un demonio; se instala aparte y sobrevive a `desactivar()`.
export function instalarPuenteEnReposo({ global, enviar, contrato } = {}) {
  comprobarContrato(global, enviar, contrato);
  if (global.apkcWispEnReposo) return global.apkcWispEnReposo;
  global.apkcWispEnReposo = {
    version: contrato,
    obtener: async (payload) => interpretarRespuesta(await enviar({ tipo: "wisp-get", payload })),
  };
  return global.apkcWispEnReposo;
}

export function instalarPuenteWisp({ global, enviar, contrato } = {}) {
  comprobarContrato(global, enviar, contrato);
  let activo = false;
  let instalados = null;

  const llamar = async (metodo, payload) => interpretarRespuesta(await enviar({ tipo: "wisp", metodo, payload }));

  const activar = (mensaje) => {
    if (mensaje != null && (mensaje.contrato !== CONTRATO_NUCLEO || mensaje.activo === false)) {
      throw new Error("el worker no anunció el contrato WISP " + CONTRATO_NUCLEO);
    }
    // Otra instancia sobre el mismo `global` podría haber retirado los objetos al desactivarse;
    // si faltan, se vuelven a instalar aunque esta instancia se considerara activa.
    if (activo && global.apkcWisp && global.apkcWispCargarCAs && global.apkcWispDecision) return;
    const nucleo = {
      version: contrato,
      obtener: (payload) => llamar("obtener", payload),
    };
    const cargarCAs = (payload) => llamar("cargarCAs", payload);
    // La página llama a `autorizar` de forma síncrona desde `relayActual`; aquí la llamada al
    // worker es asíncrona, así que se devuelve la Promise y `wisp.js` la espera antes de enviar
    // `decision`. `revocar` también devuelve su Promise: `wisp.js` la espera antes de dar la
    // puerta por cerrada y deja ver el error si el worker no la acepta.
    const decision = {
      autorizar: (payload) => llamar("autorizar", payload)
        .then((r) => (r && r.decision == null ? "0" : String(r.decision))),
      revocar: (payload) => llamar("revocar", payload).then(() => undefined),
    };
    global.apkcWisp = nucleo;
    global.apkcWispCargarCAs = cargarCAs;
    global.apkcWispDecision = decision;
    instalados = { nucleo, cargarCAs, decision };
    activo = true;
  };

  const desactivar = () => {
    if (!activo) return;
    const propios = instalados;
    // Retirar solo lo que puso este puente: un núcleo de pruebas instalado sobre el mismo global
    // no puede desaparecer porque llegue tarde el `activo:false` de un comando anterior.
    const retirar = (clave, objeto) => {
      if (propios && global[clave] === objeto) {
        try { delete global[clave]; } catch (e) { /* global de solo lectura: no se puede retirar */ }
      }
    };
    retirar("apkcWisp", propios && propios.nucleo);
    retirar("apkcWispCargarCAs", propios && propios.cargarCAs);
    retirar("apkcWispDecision", propios && propios.decision);
    instalados = null;
    activo = false;
  };

  return { activar, desactivar, estaActivo: () => activo };
}
