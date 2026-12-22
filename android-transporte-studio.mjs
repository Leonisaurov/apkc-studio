import {perfilInvitadoValido,modeloConfirmaPerfil} from "./perfil-invitado.mjs";
import {localeAppValido} from "./locale-app.js";
import {ordenPermisoVirtualGuardado} from "./permisos-simulados.mjs";
// Opt-in adapter: el controlador compartido nunca recibe el Worker, el
// almacenamiento de Studio ni una concesión que pueda reutilizar.
const aperturasRechazadas = new Set([
  "epoca-obsoleta", "sesion-ocupada", "apertura-invalida", "apk-rechazada", "sesion-no-lista",
]);

export function crearTransporteAndroidStudio({enviar, modeloDeSalida} = {}) {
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
      const locale=referencia?.locale,perfil=referencia?.perfil??"";
      if(!perfilInvitadoValido(perfil)||perfil&&locale)throw Error("Perfil Android no admitido.");
      if(locale!==undefined&&!localeAppValido(locale))
        throw Error("Idioma de la APK no admitido.");
      const f = {lease: null, cierre: null, enviada: false, rechazada: false};
      sesiones.set(sesion, f);
      f.apertura = (async () => {
        const c = await rpc("android-sesion-capacidad");
        if (c.ok !== true || c.version !== 1 || typeof c.epoca !== "string" || !c.epoca) throw error(c);
        signal.throwIfAborted();
        f.enviada = true;
        // Aunque la vista cierre, esperamos la respuesta de apertura: solo el
        // Worker conoce la concesión exacta que hay que devolver.
        const r = await rpc("android-sesion-abrir", {epoca: c.epoca, sesion, apk: referencia?.ruta, ...(locale!==undefined?{locale}:{}),...(perfil?{perfil}:{})});
        const l = r.lease;
        if (r.ok === true && l?.epoca === c.epoca && l?.sesion === sesion &&
            Number.isSafeInteger(l.instancia) && l.instancia > 0) {
          f.lease = Object.freeze({epoca: c.epoca, sesion, instancia: l.instancia});
        } else if (r.ok === false && aperturasRechazadas.has(r.motivo)) {
          f.rechazada = true;
        } else {
          throw error(r);
        }
        f.modelo=modelo(r);
        if(locale!==undefined&&f.modelo?.configuracion?.locale!==(locale||"default"))
          throw Error("El invitado no confirmó el idioma.");
        if(perfil&&!modeloConfirmaPerfil(f.modelo,perfil))throw Error("El invitado no confirmó el perfil.");
        f.revisionCampo=r.revisionCampo;return f.modelo;
      })();
      return f.apertura;
    },

    async orden({sesion, accion, datos, signal}) {
      signal.throwIfAborted();
      const f = sesiones.get(sesion);
      if (!f?.lease || f.cierre) throw Error("La sesión Android ya no está activa.");
      const peticion = {lease: f.lease, accion};
      if (accion === "pulsar"||accion==="menu-item") peticion.vista = datos?.vista;
      else if(accion==="pulsar-fila"){
        if(!Number.isSafeInteger(f.revisionCampo)||f.revisionCampo<=0||datos?.modelo!==f.modelo)
          throw Error("La fila Android ya no corresponde al modelo visible.");
        Object.assign(peticion,{revisionCampo:f.revisionCampo,vista:datos?.vista,
          paquete:datos?.paquete,actividad:datos?.actividad});
      }
      else if(accion==="dialogo"){
        if(!Number.isSafeInteger(f.revisionCampo)||f.revisionCampo<=0)
          throw Error("El hospedador no admite diálogo guardado.");
        Object.assign(peticion,{revisionCampo:f.revisionCampo,vista:datos?.vista,
          paquete:datos?.paquete,actividad:datos?.actividad});
      }
      else if(accion==="permiso-virtual"){
        const nombre=datos?.nombre,conceder=datos?.conceder,paquete=f.modelo?.paquete;
        const esperado=f.modelo?.ejecucion?.permisosSimulados?.declarados?.find?.(p=>p?.nombre===nombre)?.explicito;
        const decision={paquete,nombre,conceder,esperado};
        if(!Number.isSafeInteger(f.revisionCampo)||f.revisionCampo<=0||
           !ordenPermisoVirtualGuardado(f.modelo,decision))
          throw Error("La decisión de almacenamiento virtual no corresponde a la APK visible.");
        Object.assign(peticion,{revisionCampo:f.revisionCampo,...decision});
      }
      else if(accion==="escribir"){
        if(!Number.isSafeInteger(f.revisionCampo)||f.revisionCampo<=0)
          throw Error("El hospedador no admite edición de texto guardada.");
        Object.assign(peticion,{revisionCampo:f.revisionCampo,vista:datos?.vista,actividad:datos?.actividad,
          campoTipo:datos?.tipo,recurso:datos?.recurso,esperado:datos?.esperado,texto:datos?.texto});
      }
      else if (accion !== "atras" && accion !== "modelo" && accion !== "menu") throw TypeError("Acción Android no admitida por Studio.");
      const r=await rpc("android-sesion-orden",peticion);
      if(accion==="menu"&&r.ok===true&&r.codigo===0&&r.sinMenu===true&&f.modelo)return f.modelo;
      f.modelo=modelo(r);f.revisionCampo=r.revisionCampo;return f.modelo;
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
