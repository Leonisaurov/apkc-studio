// Connects the Studio host's successful BuildService publication to Tango.
// Register only from the trusted publication callback, never from page events,
// the last-APK cache or a re-read of mutable build/app.apk.
export function crearRecibosBuildUsb({
  coincideArtefacto, verificarArtefactoBuild, leerPaquete, invalidarConsentimiento,
}) {
  if (![coincideArtefacto, verificarArtefactoBuild, leerPaquete, invalidarConsentimiento]
    .every(fn => typeof fn === "function")) throw new TypeError("Faltan puertos de verificación USB.");
  const formato = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
  let lease = null;
  let activo = null;
  let generacion = 0;

  function invalidar() {
    generacion++;
    activo = null;
    lease = null;
    invalidarConsentimiento();
  }

  function iniciar() {
    invalidar();
    lease = Object.freeze({});
    return lease;
  }

  async function registrar(ticket, { solicitud, ejecucion, publicacion, captura } = {}) {
    if (!ticket || ticket !== lease) return null;
    lease = null;
    const revision = generacion;
    const artefacto = publicacion?.artefacto;
    const fin = ejecucion?.estado();
    if (publicacion?.ok !== true || !artefacto || fin?.terminal !== true || fin?.cancelado ||
      fin.codigo !== 0 || fin.fase !== "completado" || fin.artefacto !== artefacto ||
      !coincideArtefacto(artefacto, solicitud) || captura?.ruta !== artefacto.ruta ||
      !(captura.bytes instanceof Uint8Array) || !captura.bytes.length ||
      captura.bytes.length > 128 * 1024 * 1024 || captura.bytes.length !== artefacto.bytes) return null;

    const apk = new Blob([captura.bytes], { type: "application/vnd.android.package-archive" });
    if (await verificarArtefactoBuild(solicitud, artefacto, await apk.arrayBuffer()) !== true) return null;
    if (revision !== generacion) return null;
    let paquete;
    try { paquete = await leerPaquete(apk); } catch { return null; }
    if (revision !== generacion || typeof paquete !== "string" || paquete.length > 223 ||
        !formato.test(paquete)) return null;
    const datos = Object.freeze({ apk, paquete, sha256: artefacto.sha256 });
    activo = { datos, solicitud, artefacto };
    return datos;
  }

  async function verificar({ apk, paquete, sha256 } = {}) {
    const recibo = activo;
    if (!recibo || !(apk instanceof Blob) || paquete !== recibo.datos.paquete ||
        sha256 !== recibo.datos.sha256 || apk.size !== recibo.datos.apk.size) return false;
    const valido = await verificarArtefactoBuild(recibo.solicitud, recibo.artefacto, await apk.arrayBuffer());
    return valido === true && recibo === activo;
  }

  return Object.freeze({ iniciar, invalidar, registrar, verificar });
}
