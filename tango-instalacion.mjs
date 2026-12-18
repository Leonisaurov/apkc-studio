// Frontera de Studio: solo instalación, sin importar WebUSB, Tango, rutas de
// archivos ni comandos. El UI/adapter futuro es dueño de elección y autenticación.
const patronPaquete = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const patronSha256 = /^[\da-f]{64}$/;
const MAX_BYTES = 128 * 1024 * 1024;
const resultado = estado => Object.freeze({ estado });

export function instalacionUsb({ abrir, verificar, subtle = globalThis.crypto?.subtle } = {}) {
  if (typeof abrir !== "function" || typeof verificar !== "function" || !subtle) {
    throw new TypeError("Se requiere adaptador de instalación, verificador y Web Crypto.");
  }
  let destino = null, ocupada = false;
  const propuestas = new WeakMap(), permisos = new WeakMap();

  // Invocar solo después del selector y la autorización de depuración.
  function elegir(sesion, etiqueta) {
    if (!sesion || typeof sesion !== "object" || typeof etiqueta !== "string" || !etiqueta.trim()) {
      throw new TypeError("Falta la sesión USB autorizada.");
    }
    const generacion = Object.freeze({});
    destino = { sesion, etiqueta: etiqueta.trim(), generacion }; // Nueva generación incluso con el mismo dispositivo.
    return generacion;
  }

  async function preparar({ apk, paquete, sha256 }) {
    const actual = destino;
    if (!actual) throw new Error("No hay un destino USB seleccionado.");
    if (!(apk instanceof Blob) || apk.size < 1 || apk.size > MAX_BYTES ||
        typeof paquete !== "string" || paquete.length > 223 || !patronPaquete.test(paquete) ||
        typeof sha256 !== "string" || !patronSha256.test(sha256)) {
      throw new TypeError("APK o metadatos de compilación inválidos.");
    }
    const copia = apk.slice(); // Blob inmutable; nunca leer de nuevo la ruta de build.
    const hash = new Uint8Array(await subtle.digest("SHA-256", await copia.arrayBuffer()));
    const hex = Array.from(hash, v => v.toString(16).padStart(2, "0")).join("");
    if (actual !== destino) throw new Error("Cambió el dispositivo USB.");
    if (hex !== sha256 || await verificar(Object.freeze({ apk: copia, paquete, sha256 })) !== true) {
      throw new Error("La APK no coincide con el resultado verificado.");
    }
    if (actual !== destino) throw new Error("Cambió el dispositivo USB.");
    const propuesta = Object.freeze({ paquete, sha256, bytes: copia.size, dispositivo: actual.etiqueta });
    propuestas.set(propuesta, { actual, copia, paquete });
    return propuesta;
  }

  // Solo el botón de confirmación del UI debe llamar este método.
  function autorizar(propuesta) {
    const datos = propuestas.get(propuesta);
    if (!datos || datos.actual !== destino) return null;
    propuestas.delete(propuesta);
    const permiso = Object.freeze({});
    permisos.set(permiso, datos);
    return permiso;
  }

  async function instalar(permiso, { signal } = {}) {
    if (ocupada) return resultado("ocupado");
    const datos = permisos.get(permiso);
    if (!datos) return resultado("sin-confirmacion");
    permisos.delete(permiso); // Un intento por confirmación; no hay reintento silencioso.
    const vigente = () => destino === datos.actual && !signal?.aborted;
    if (!vigente()) return resultado("cancelado");
    ocupada = true;
    let transaccion, enviado = false;
    try {
      transaccion = await abrir(datos.actual.sesion, { paquete: datos.paquete, reemplazar: false, signal });
      if (!vigente()) return resultado("cancelado");
      await transaccion.cargar(datos.copia, { signal });
      if (!vigente()) return resultado("cancelado");
      enviado = true;
      const recibo = await transaccion.confirmar({ signal });
      if (!vigente()) return resultado("no-confirmado");
      if (recibo?.estado === "rechazado") return resultado("rechazado");
      return resultado(recibo?.estado === "instalado" && recibo.paquete === datos.paquete
        ? "instalado" : "no-confirmado");
    } catch {
      return resultado(enviado ? "no-confirmado" : vigente() ? "error-preparacion" : "cancelado");
    } finally {
      try {
        // No enviar otro comando si el dispositivo cambió o si commit ya salió.
        if (transaccion && !enviado && destino === datos.actual) await transaccion.abandonar?.();
      } catch { /* El transporte atiende su propia limpieza tras desconexión. */ }
      ocupada = false;
    }
  }

  return Object.freeze({ elegir, revocar: generacion => {
    if (!destino || destino.generacion !== generacion) return false;
    destino = null;
    return true;
  }, preparar, autorizar, instalar });
}
