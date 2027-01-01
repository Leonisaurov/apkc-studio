// Opt-in adapter: el controlador compartido nunca recibe el Worker, el
// almacenamiento de Studio ni una concesión que pueda reutilizar.
const aperturasRechazadas = new Set([
  "epoca-obsoleta", "sesion-ocupada", "apertura-invalida", "apk-rechazada", "sesion-no-lista",
]);

export function crearTransporteAndroidStudio({enviar, modeloDeSalida, relojGatt=false, radioCooperativa=false} = {}) {
  if (typeof enviar !== "function" || typeof modeloDeSalida !== "function")
    throw new TypeError("Falta el transporte de Studio o el lector Android.");
  const sesiones = new Map();

  async function rpc(tipo, datos = {}) {
    const respuesta = await enviar({tipo, ...datos});
    if (respuesta?.tipo !== "android-sesion-v1")
      throw Error("El hospedador no confirmó el protocolo Android v1.");
    return respuesta;
  }
  const error = r => Error("El hospedador rechazó la sesión Android: " + (r?.motivo || "respuesta-invalida"));
  function modelo(r) {
    if (r?.ok !== true || r.codigo !== 0) throw error(r);
    const m = modeloDeSalida(r.consola);
    if (!m?.paquete || !m?.actividad) throw Error("El hospedador no devolvió una actividad Android.");
    return m;
  }

  return Object.freeze({
    async abrir({sesion, referencia, signal}) {
      signal.throwIfAborted();
      if (typeof sesion !== "string" || sesiones.has(sesion))
        throw Error("Sesión inválida o ya reservada.");
      const f = {lease: null, cierre: null, enviada: false, rechazada: false};
      sesiones.set(sesion, f);
      f.apertura = (async () => {
        const c = await rpc("android-sesion-capacidad");
        if (c.ok !== true || c.version !== 1 || typeof c.epoca !== "string" || !c.epoca) throw error(c);
        signal.throwIfAborted();
        f.enviada = true;
        // Aunque la vista cierre, esperamos la respuesta de apertura: solo el
        // Worker conoce la concesión exacta que hay que devolver.
        const r = await rpc("android-sesion-abrir", {epoca: c.epoca, sesion, apk: referencia?.ruta});
        const l = r.lease;
        if (r.ok === true && l?.epoca === c.epoca && l?.sesion === sesion &&
            Number.isSafeInteger(l.instancia) && l.instancia > 0) {
          f.lease = Object.freeze({epoca: c.epoca, sesion, instancia: l.instancia});
        } else if (r.ok === false && aperturasRechazadas.has(r.motivo)) {
          f.rechazada = true;
        } else {
          throw error(r);
        }
        return modelo(r);
      })();
      return f.apertura;
    },

    async orden({sesion, accion, datos, signal}) {
      signal.throwIfAborted();
      const f = sesiones.get(sesion);
      if (!f?.lease || f.cierre) throw Error("La sesión Android ya no está activa.");
      const peticion = {lease: f.lease, accion};
      if (accion === "pulsar") peticion.vista = datos?.vista;
      else if (accion === "escribir") {
        const {vista,texto}=datos??{};
        if (typeof vista!=="string" || !/^(?:0x[0-9a-fA-F]{8}|id\/[A-Za-z0-9_]{1,128})$/.test(vista) ||
            typeof texto!=="string" || texto.length>4096 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]|[\ud800-\udfff]/u.test(texto))
          throw new TypeError("Entrada de texto Android inválida.");
        peticion.vista=vista;peticion.texto=texto;
      }
      else if (accion === "intercambiar") {
        if (typeof datos?.firma !== "string" || !datos.firma || datos.firma.length>1600 ||
            !(datos.dex instanceof Uint8Array) || datos.dex.length<112 || datos.dex.length>2*1024*1024 ||
            !(datos.apk instanceof Uint8Array) || !datos.apk.length || datos.apk.length>64*1024*1024)
          throw new TypeError("El DEX o APK para HotSwap no es válido.");
        peticion.firma=datos.firma;peticion.dex=datos.dex;peticion.apk=datos.apk;
      }
      else if (accion === "avanzar-gatt" && relojGatt === true) {
        if (!Number.isSafeInteger(datos?.ms) || datos.ms < 1 || datos.ms > 250)
          throw new TypeError("Avance de reloj GATT inválido.");
        peticion.ms=datos.ms;
      }
      else if (radioCooperativa===true && (accion==="paso-radio"||accion==="cerrar-radio")) {}
      else if (accion !== "atras" && accion !== "modelo") throw TypeError("Acción Android no admitida por Studio.");
      return modelo(await rpc("android-sesion-orden", peticion));
    },

    async cerrar({sesion}) {
      const f = sesiones.get(sesion);
      if (!f) return;
      if (!f.cierre) f.cierre = (async () => {
        try { await f.apertura; } catch { /* Una apertura sin modelo puede haber concedido la sesión. */ }
        if (f.lease) {
          const r = await rpc("android-sesion-cerrar", {lease: f.lease});
          if (!(r.ok === true && r.cerrada === true) && !(r.ok === false && r.motivo === "sesion-obsoleta"))
            throw error(r);
        } else if (f.enviada && !f.rechazada) {
          throw Error("No se pudo comprobar el cierre de la sesión Android.");
        }
        sesiones.delete(sesion);
      })();
      return f.cierre;
    },
  });
}
