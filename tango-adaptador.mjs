// Adaptador estrecho para PackageManagerInstallSession de Tango. El transporte
// ya elegido y autenticado se inyecta; esta capa no enumera ni abre dispositivos.
const paqueteValido = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;

export function adaptadorInstalacionTango({ PackageManagerInstallSession } = {}) {
  if (typeof PackageManagerInstallSession?.create !== "function") {
    throw new TypeError("Falta PackageManagerInstallSession de Tango.");
  }
  const sesiones = new WeakMap();
  function vincular({ packageManager, cerrarTransporte }) {
    if (!packageManager || typeof cerrarTransporte !== "function") {
      throw new TypeError("Falta el transporte USB autorizado.");
    }
    const token = Object.freeze({});
    const ciclo = new AbortController();
    const cerrar = () => {
      if (ciclo.signal.aborted) return;
      sesiones.delete(token);
      ciclo.abort();
      // No esperar indefinidamente a un transporte ya desconectado.
      Promise.resolve().then(cerrarTransporte).catch(() => {});
    };
    sesiones.set(token, { packageManager, ciclo, cerrar });
    return Object.freeze({ token, cerrar });
  }

  async function abrir(token, { paquete, reemplazar, signal } = {}) {
    const vinculo = sesiones.get(token);
    if (!vinculo || reemplazar !== false || typeof paquete !== "string" ||
        paquete.length > 223 || !paqueteValido.test(paquete)) {
      throw new Error("Instalación USB no autorizada.");
    }
    sesiones.delete(token); // Token de transporte de un solo uso.
    const { packageManager, ciclo, cerrar } = vinculo;
    let fase = "abriendo";
    async function ejecutar(operacion, externa) {
      if (externa?.aborted) cerrar();
      const vigencia = ciclo.signal;
      if (vigencia.aborted) throw new Error("Transporte USB cerrado.");
      const abortar = () => cerrar();
      let alCerrar;
      const cancelada = new Promise((_, rechazar) => {
        alCerrar = () => rechazar(new Error("Transporte USB cerrado."));
        vigencia.addEventListener("abort", alCerrar, { once: true });
      });
      externa?.addEventListener("abort", abortar, { once: true });
      try {
        const peticion = Promise.resolve().then(() => {
          if (vigencia.aborted) throw new Error("Transporte USB cerrado.");
          return operacion();
        });
        const res = await Promise.race([peticion, cancelada]);
        if (vigencia.aborted) throw new Error("Transporte USB cerrado.");
        return res;
      } finally {
        externa?.removeEventListener("abort", abortar);
        vigencia.removeEventListener("abort", alCerrar);
      }
    }

    let sesion;
    try {
      sesion = await ejecutar(() => PackageManagerInstallSession.create(packageManager, {
        packageName: paquete,
        skipExisting: true,
      }), signal);
      fase = "lista";
    } catch (error) { cerrar(); throw error; }
    return Object.freeze({
      async cargar(apk, { signal: carga } = {}) {
        if (fase !== "lista" || !(apk instanceof Blob) || !apk.size) {
          throw new Error("Estado de carga USB inválido.");
        }
        fase = "cargando";
        try {
          await ejecutar(() => sesion.addSplitStream("base.apk", apk.size, apk.stream()), carga);
          fase = "cargada";
        } catch (error) { fase = "fallida"; throw error; }
      },
      async confirmar({ signal: confirmacion } = {}) {
        if (fase !== "cargada") throw new Error("No hay una APK USB cargada.");
        fase = "enviada";
        try {
          await ejecutar(() => sesion.commit(), confirmacion);
          return Object.freeze({ estado: "instalado", paquete });
        } finally { cerrar(); }
      },
      async abandonar({ signal: abandono } = {}) {
        if (!["lista", "fallida", "cargada"].includes(fase)) return;
        fase = "abandonada";
        try { await ejecutar(() => sesion.abandon(), abandono); }
        finally { cerrar(); }
      },
    });
  }
  return Object.freeze({ vincular, abrir });
}
