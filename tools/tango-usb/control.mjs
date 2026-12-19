import { instalacionUsb } from "../../tango-instalacion.mjs";

export function crearControlInstalacionUsb({ conexion, verificar, activacion }) {
  if (typeof activacion !== "function") throw new TypeError("Falta el control de activación.");
  const usb = instalacionUsb({ abrir: conexion.abrirInstalacion, verificar });
  const gestos = new WeakSet();
  let revision = {};
  let seleccion = null;
  let instalando = null;

  const estado = valor => Object.freeze({ estado: valor });
  function gesto(evento) {
    if (evento?.type !== "click" || evento.isTrusted !== true || !activacion(evento) || gestos.has(evento)) return false;
    gestos.add(evento);
    return true;
  }
  function cerrar() {
    revision = {};
    if (seleccion) usb.revocar(seleccion);
    seleccion = null;
    conexion.cerrar();
  }

  return Object.freeze({
    async seleccionar(evento) {
      if (seleccion || instalando) return estado("ocupado");
      if (!gesto(evento)) return estado("requiere-gesto");
      const vigente = revision;
      const salida = await conexion.seleccionar(evento);
      if (vigente !== revision) return estado("cancelado");
      if (salida.estado !== "seleccionado") return salida;
      const info = conexion.estadoSesion(salida.token);
      if (!info) { cerrar(); return estado("error-usb"); }
      const actual = usb.elegir(salida.token, info.etiqueta);
      seleccion = actual;
      void info.perdida.then(() => { if (seleccion === actual) cerrar(); });
      return Object.freeze({ estado: "seleccionado", dispositivo: info.etiqueta, perdida: info.perdida });
    },
    preparar(apkVerificada) {
      if (instalando) throw new Error("Ya hay una instalación en curso.");
      // Preparing a new build always retires the previous dialog/pin, even on failure.
      usb.invalidarConfirmaciones();
      return usb.preparar(apkVerificada);
    },
    invalidarConfirmaciones: usb.invalidarConfirmaciones,
    async confirmar(evento, propuesta) {
      if (instalando) return estado("ocupado");
      if (!gesto(evento)) return estado("requiere-gesto");
      const permiso = usb.autorizar(propuesta);
      if (!permiso) return estado("sin-confirmacion");
      const actual = seleccion;
      instalando = actual;
      try { return await usb.instalar(permiso); }
      finally {
        instalando = null;
        if (seleccion === actual) cerrar();
      }
    },
    cerrar,
  });
}
