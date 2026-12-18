// Frontera para un selector de dispositivos. El host inyecta capacidades,
// selector Tango y autenticación. Este módulo no enumera dispositivos.
export function crearSeleccionUsb({ permiso, elegirDispositivo, abrirSesion } = {}) {
  if (![permiso, elegirDispositivo, abrirSesion].every(fn => typeof fn === "function")) {
    throw new TypeError("Faltan los puertos USB.");
  }
  const resultado = estado => Object.freeze({ estado });
  const cerrarEnSilencio = sesion => {
    try { Promise.resolve(sesion.cerrar()).catch(() => {}); } catch {}
  };
  let pendiente = null;
  let activa = null;

  function cerrar() {
    pendiente?.abort();
    if (!activa) return;
    const sesion = activa;
    activa = null;
    cerrarEnSilencio(sesion);
  }

  async function seleccionar(evento) {
    if (pendiente || activa) return resultado("ocupado");
    const capacidad = permiso();
    if (!capacidad?.seguro || !capacidad?.webUsb) return resultado("no-disponible");
    if (evento?.type !== "click" || evento.isTrusted !== true || capacidad.activacion !== true) {
      return resultado("requiere-gesto");
    }
    const ciclo = new AbortController();
    const { signal } = ciclo;
    pendiente = ciclo;
    let nueva;
    try {
      // Sin espera previa: el navegador exige activación transitoria.
      const dispositivo = await elegirDispositivo();
      if (signal.aborted || !dispositivo) return resultado("cancelado");
      nueva = await abrirSesion(dispositivo, { signal });
      if (typeof nueva?.cerrar !== "function" || !nueva.token) throw new Error("Sesión inválida");
      if (signal.aborted) return resultado("cancelado");
      activa = nueva;
      nueva = null;
      return Object.freeze({ estado: "seleccionado", token: activa.token });
    } catch (error) {
      if (signal.aborted || error?.name === "NotFoundError" || error?.name === "AbortError") {
        return resultado("cancelado");
      }
      return resultado("error-usb");
    } finally {
      if (typeof nueva?.cerrar === "function") cerrarEnSilencio(nueva);
      pendiente = null;
    }
  }

  return Object.freeze({ seleccionar, cerrar });
}
