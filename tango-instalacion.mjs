// Frontera de Studio: solo instalación, sin importar WebUSB, Tango, rutas de
// archivos ni comandos. El UI/adapter futuro es dueño de elección y autenticación.
const patronPaquete = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const patronSha256 = /^[\da-f]{64}$/;
const MAX_BYTES = 128 * 1024 * 1024;
const resultado = estado => Object.freeze({ estado });

export function instalacionUsb({ abrir, verificar, subtle = globalThis.crypto?.subtle, plazoLimpiezaMs = 2000 } = {}) {
  if (typeof abrir !== "function" || typeof verificar !== "function" || !subtle) {
    throw new TypeError("Se requiere adaptador de instalación, verificador y Web Crypto.");
  }
  if (!Number.isInteger(plazoLimpiezaMs) || plazoLimpiezaMs < 1 || plazoLimpiezaMs > 10000) {
    throw new RangeError("Plazo de limpieza USB inválido.");
  }
  let destino = null, contexto = {}, operacion = null;

  // Llamar al sustituir el build o cerrar/reemplazar el diálogo. Los permisos
  // anteriores caducan aunque el USB siga conectado.
  function invalidarConfirmaciones() {
    contexto = {};
    operacion?.abort();
  }

  async function limpiar(transaccion, actual) {
    if (typeof transaccion?.abandonar !== "function") return;
    const limite = new AbortController();
    let timer;
    const vencido = new Promise(resolve => {
      timer = setTimeout(() => resolve(false), plazoLimpiezaMs);
    });
    try {
      const cerrado = await Promise.race([
        Promise.resolve().then(() => transaccion.abandonar({ signal: limite.signal })).then(() => true),
        vencido,
      ]);
      if (cerrado) return;
    } catch { /* Una limpieza no confirmada obliga a volver a elegir. */ }
    finally { clearTimeout(timer); }
    if (destino === actual) {
      destino = null;
      invalidarConfirmaciones();
    }
    limite.abort();
  }
  const propuestas = new WeakMap(), permisos = new WeakMap();

  // Invocar solo después del selector y la autorización de depuración.
  function elegir(sesion, etiqueta) {
    if (!sesion || typeof sesion !== "object" || typeof etiqueta !== "string" || !etiqueta.trim()) {
      throw new TypeError("Falta la sesión USB autorizada.");
    }
    invalidarConfirmaciones();
    const generacion = Object.freeze({});
    destino = { sesion, etiqueta: etiqueta.trim(), generacion }; // Nueva generación incluso con el mismo dispositivo.
    return generacion;
  }

  async function preparar({ apk, paquete, sha256 }) {
    const actual = destino, revision = contexto;
    if (!actual) throw new Error("No hay un destino USB seleccionado.");
    if (!(apk instanceof Blob) || apk.size < 1 || apk.size > MAX_BYTES ||
        typeof paquete !== "string" || paquete.length > 223 || !patronPaquete.test(paquete) ||
        typeof sha256 !== "string" || !patronSha256.test(sha256)) {
      throw new TypeError("APK o metadatos de compilación inválidos.");
    }
    const copia = apk.slice(); // Blob inmutable; nunca leer de nuevo la ruta de build.
    const hash = new Uint8Array(await subtle.digest("SHA-256", await copia.arrayBuffer()));
    const hex = Array.from(hash, v => v.toString(16).padStart(2, "0")).join("");
    if (actual !== destino || revision !== contexto) throw new Error("Cambió el dispositivo USB o la confirmación.");
    if (hex !== sha256 || await verificar(Object.freeze({ apk: copia, paquete, sha256 })) !== true) {
      throw new Error("La APK no coincide con el resultado verificado.");
    }
    if (actual !== destino || revision !== contexto) throw new Error("Cambió el dispositivo USB o la confirmación.");
    const propuesta = Object.freeze({ paquete, sha256, bytes: copia.size, dispositivo: actual.etiqueta });
    propuestas.set(propuesta, { actual, revision, copia, paquete });
    return propuesta;
  }

  // Solo el botón de confirmación del UI debe llamar este método.
  function autorizar(propuesta) {
    const datos = propuestas.get(propuesta);
    if (!datos || datos.actual !== destino || datos.revision !== contexto) return null;
    propuestas.delete(propuesta);
    const permiso = Object.freeze({});
    permisos.set(permiso, datos);
    return permiso;
  }

  async function instalar(permiso, { signal } = {}) {
    const datos = permisos.get(permiso);
    if (!datos) return resultado("sin-confirmacion");
    permisos.delete(permiso); // Un intento por confirmación; no hay reintento silencioso.
    if (operacion) return resultado("ocupado");
    const controlador = new AbortController();
    const vigente = () => destino === datos.actual && contexto === datos.revision &&
      !controlador.signal.aborted && !signal?.aborted;
    if (!vigente()) return resultado("cancelado");
    operacion = controlador;
    const cancelar = () => controlador.abort();
    signal?.addEventListener("abort", cancelar, { once: true });
    const senal = controlador.signal;
    let transaccion, enviado = false;
    try {
      transaccion = await abrir(datos.actual.sesion, { paquete: datos.paquete, reemplazar: false, signal: senal });
      if (!vigente()) return resultado("cancelado");
      await transaccion.cargar(datos.copia, { signal: senal });
      if (!vigente()) return resultado("cancelado");
      enviado = true;
      const recibo = await transaccion.confirmar({ signal: senal });
      if (!vigente()) return resultado("no-confirmado");
      if (recibo?.estado === "rechazado") return resultado("rechazado");
      return resultado(recibo?.estado === "instalado" && recibo.paquete === datos.paquete
        ? "instalado" : "no-confirmado");
    } catch {
      return resultado(enviado ? "no-confirmado" : vigente() ? "error-preparacion" : "cancelado");
    } finally {
      try {
        // No enviar otro comando si el dispositivo cambió o si commit ya salió.
        if (transaccion && !enviado && destino === datos.actual) await limpiar(transaccion, datos.actual);
      } catch { /* El transporte atiende su propia limpieza tras desconexión. */ }
      signal?.removeEventListener("abort", cancelar);
      operacion = null;
    }
  }

  return Object.freeze({ elegir, invalidarConfirmaciones, revocar: generacion => {
    if (!destino || destino.generacion !== generacion) return false;
    destino = null;
    invalidarConfirmaciones();
    return true;
  }, preparar, autorizar, instalar });
}
