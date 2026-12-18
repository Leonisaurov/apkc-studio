import { crearSeleccionUsb } from "../../tango-seleccion.mjs";
import { credencialesTangoTemporales } from "../../tango-credenciales.mjs";

// Composition boundary; the UI receives no device, daemon client or shell.
export function crearFronteraUsb({
  entorno, crearGestor, autenticar, cerrarConexion, crearPackageManager, adaptador,
  crearCredencial = credencialesTangoTemporales,
}) {
  let cerrando = null;
  const informacion = new WeakMap();
  let gestor, usbVigente;
  const selector = crearSeleccionUsb({
    permiso() {
      const capacidad = entorno();
      return {
        seguro: capacidad.seguro,
        webUsb: typeof capacidad.usb?.requestDevice === "function",
        activacion: capacidad.activacion,
      };
    },
    elegirDispositivo() {
      const { usb } = entorno();
      if (usb !== usbVigente) {
        gestor = crearGestor(usb);
        usbVigente = usb;
      }
      return gestor.requestDevice();
    },
    async abrirSesion(dispositivo, { signal }) {
      const credencial = crearCredencial();
      let conexion, transporte, vinculo, cierreConexion, cierreTransporte;
      let invalidado = false;
      const cerrarConexionUnaVez = () => {
        if (conexion) {
          cierreConexion ??= Promise.resolve().then(() => cerrarConexion(dispositivo, conexion)).catch(() => {});
          return cierreConexion;
        }
      };
      function terminarTransporte() {
        if (cierreTransporte) return cierreTransporte;
        invalidado = true;
        credencial.cerrar();
        cierreTransporte = Promise.resolve().then(() => transporte.close())
          .catch(cerrarConexionUnaVez);
        cerrando = cierreTransporte;
        vinculo?.cerrar();
        selector.cerrar();
        void cierreTransporte.finally(() => {
          if (cerrando === cierreTransporte) cerrando = null;
        });
        return cierreTransporte;
      }
      function cerrarSesion() {
        invalidado = true;
        credencial.cerrar();
        if (transporte && vinculo) return terminarTransporte();
        return cerrarConexionUnaVez();
      }
      const alAbortar = () => { cerrarSesion(); };
      signal.addEventListener("abort", alAbortar, { once: true });
      try {
        signal.throwIfAborted();
        conexion = await dispositivo.connect();
        signal.throwIfAborted();
        transporte = await autenticar({
          serial: dispositivo.serial,
          connection: conexion,
          credentialStore: credencial.store,
        });
        credencial.cerrar(); // A fresh connection always requires a separate key.
        signal.throwIfAborted();
        vinculo = adaptador.vincular({
          packageManager: crearPackageManager(transporte),
          cerrarTransporte: terminarTransporte,
        });
        let informarPerdida;
        const perdida = new Promise(resolve => { informarPerdida = resolve; });
        const etiqueta = typeof dispositivo.name === "string"
          ? dispositivo.name.replace(/[\p{C}]/gu, "").trim().slice(0, 100)
          : "";
        informacion.set(vinculo.token, Object.freeze({
          etiqueta: etiqueta || "Dispositivo Android por USB", perdida,
        }));
        const perder = () => {
          if (invalidado) return;
          informarPerdida();
          cerrarSesion();
        };
        void transporte.disconnected.then(perder, perder);
        return Object.freeze({ token: vinculo.token, cerrar: cerrarSesion });
      } catch (error) {
        credencial.cerrar();
        invalidado = true;
        if (transporte) {
          try { await transporte.close(); } catch { await cerrarConexionUnaVez(); }
        } else await cerrarConexionUnaVez();
        throw error;
      } finally {
        signal.removeEventListener("abort", alAbortar);
      }
    },
  });

  return Object.freeze({
    seleccionar(evento) {
      if (cerrando) return Promise.resolve(Object.freeze({ estado: "ocupado" }));
      return selector.seleccionar(evento);
    },
    cerrar: selector.cerrar,
    abrirInstalacion: adaptador.abrir,
    estadoSesion: token => informacion.get(token),
  });
}
