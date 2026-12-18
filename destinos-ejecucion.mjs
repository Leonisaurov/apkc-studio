// Contrato puro de destinos de ejecución de Studio: registro explícito, selección sin
// auto-fallback, consentimiento físico separado, artefacto inmutable con digest y
// RunController con estados del plan. No implementa WebADB ni el runtime de Emulator:
// los adaptadores se inyectan y las capacidades no declaradas se consideran no soportadas.
export const TIPOS_DESTINO = Object.freeze(["apk-simulator", "physical"]);
export const ESTADOS_DESTINO = Object.freeze([
  "conectado", "autorizacion-pendiente", "desconectado", "error",
]);
export const CAPACIDADES_DESTINO = Object.freeze([
  "desplegar", "iniciar", "detener", "registrar", "reiniciar", "desconectar",
]);
export const ESTADOS_EJECUCION = Object.freeze([
  "sin-proyecto", "sdk-pendiente", "listo", "guardando", "compilando",
  "build-fallido", "desplegando", "ejecutando", "detenido", "desconectado", "no-soportado",
]);

const PAQUETE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

function textoNoVacio(valor, campo) {
  if (typeof valor !== "string" || !valor.trim()) throw new TypeError(campo + " debe ser texto no vacío.");
  return valor.trim();
}

function capacidadesValidas(valor = {}) {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) {
    throw new TypeError("capacidades debe ser un objeto.");
  }
  const salida = {};
  for (const clave of CAPACIDADES_DESTINO) {
    const v = valor[clave] === undefined ? false : valor[clave];
    if (typeof v !== "boolean") throw new TypeError("capacidad " + clave + " debe ser booleana.");
    salida[clave] = v;
  }
  for (const clave of Object.keys(valor)) {
    if (!CAPACIDADES_DESTINO.includes(clave)) throw new TypeError("capacidad desconocida: " + clave);
  }
  return Object.freeze(salida);
}

function copiaDestino(destino) {
  return destino ? Object.freeze({ ...destino, capacidades: destino.capacidades }) : null;
}

export function crearRegistroDestinos() {
  const destinos = new Map();
  let seleccionadoId = null;
  function registrar(descripcion) {
    if (!descripcion || typeof descripcion !== "object") throw new TypeError("Destino inválido.");
    const id = textoNoVacio(descripcion.id, "destino.id");
    if (destinos.has(id)) throw new TypeError("Destino duplicado: " + id);
    const tipo = descripcion.tipo;
    if (!TIPOS_DESTINO.includes(tipo)) throw new TypeError("Tipo de destino inválido: " + tipo);
    const nombre = textoNoVacio(descripcion.nombre, "destino.nombre");
    const estado = descripcion.estado === undefined ? "conectado" : descripcion.estado;
    if (!ESTADOS_DESTINO.includes(estado)) throw new TypeError("Estado de destino inválido: " + estado);
    const capacidades = capacidadesValidas(descripcion.capacidades);
    const consentido = tipo === "physical" ? descripcion.consentido === true : false;
    if (descripcion.consentido !== undefined && typeof descripcion.consentido !== "boolean") {
      throw new TypeError("destino.consentido debe ser booleano.");
    }
    const destino = Object.freeze({ id, tipo, nombre, estado, capacidades, consentido });
    destinos.set(id, destino);
    return copiaDestino(destino);
  }
  function obtener(id) { return copiaDestino(destinos.get(id) || null); }
  function listar() { return Object.freeze([...destinos.values()].map(copiaDestino)); }
  function seleccionar(id) {
    if (id === null || id === undefined) {
      seleccionadoId = null;
      return true;
    }
    if (typeof id !== "string" || !destinos.has(id)) return false;
    seleccionadoId = id;
    return true;
  }
  function seleccionado() { return seleccionadoId ? obtener(seleccionadoId) : null; }
  function autorizar(id, consentido = true) {
    if (typeof consentido !== "boolean") throw new TypeError("consentido debe ser booleano.");
    const destino = destinos.get(id);
    if (!destino || destino.tipo !== "physical") return false;
    destinos.set(id, Object.freeze({ ...destino, consentido }));
    return true;
  }
  function actualizarEstado(id, estado) {
    if (!ESTADOS_DESTINO.includes(estado)) throw new TypeError("Estado de destino inválido: " + estado);
    const destino = destinos.get(id);
    if (!destino) return false;
    destinos.set(id, Object.freeze({ ...destino, estado }));
    return true;
  }
  return Object.freeze({
    registrar, obtener, listar, seleccionar, seleccionado, autorizar, actualizarEstado,
  });
}

export function crearArtefactoEjecucion(entrada) {
  if (!entrada || typeof entrada !== "object") throw new TypeError("Artefacto inválido.");
  const proyectoId = textoNoVacio(entrada.proyectoId, "artefacto.proyectoId");
  const buildId = textoNoVacio(entrada.buildId, "artefacto.buildId");
  const paquete = textoNoVacio(entrada.paquete, "artefacto.paquete");
  if (!PAQUETE.test(paquete)) throw new TypeError("artefacto.paquete inválido.");
  const actividad = textoNoVacio(entrada.actividad, "artefacto.actividad");
  const digest = textoNoVacio(entrada.digest, "artefacto.digest").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(digest)) throw new TypeError("artefacto.digest debe ser SHA-256 hexadecimal.");
  const entero = (valor, campo) => {
    if (!Number.isInteger(valor) || valor < 1) throw new TypeError("artefacto." + campo + " debe ser entero positivo.");
    return valor;
  };
  const minSdk = entero(entrada.minSdk, "minSdk");
  const targetSdk = entero(entrada.targetSdk, "targetSdk");
  const compileSdk = entero(entrada.compileSdk, "compileSdk");
  if (targetSdk < minSdk) throw new TypeError("artefacto.targetSdk no puede ser menor que minSdk.");
  if (compileSdk < targetSdk) throw new TypeError("artefacto.compileSdk no puede ser menor que targetSdk.");
  if (entrada.formato !== "apk") throw new TypeError("Solo se ejecuta un artefacto APK.");
  return Object.freeze({
    proyectoId, buildId, paquete, actividad, digest, minSdk, targetSdk, compileSdk, formato: "apk",
  });
}

export function mismoArtefacto(a, b) {
  if (!a || !b) return false;
  return a.proyectoId === b.proyectoId && a.buildId === b.buildId &&
    a.paquete === b.paquete && a.actividad === b.actividad &&
    a.digest === b.digest && a.minSdk === b.minSdk &&
    a.targetSdk === b.targetSdk && a.compileSdk === b.compileSdk && a.formato === b.formato;
}

export function crearControladorEjecucion({ registro, adaptadores = {} } = {}) {
  if (!registro || typeof registro.seleccionado !== "function" || typeof registro.obtener !== "function" ||
      typeof registro.actualizarEstado !== "function") {
    throw new TypeError("registro de destinos inválido.");
  }
  if (!adaptadores || typeof adaptadores !== "object") throw new TypeError("adaptadores inválidos.");
  let estado = "sin-proyecto";
  let artefacto = null;
  let destinoFijado = null;
  let artefactoFallido = null;
  let runId = null;
  let error = "";
  let motivo = "";
  let abortActual = null;
  let deteniendo = false;
  let secuencia = 0;
  const suscriptores = new Set();

  const activo = () => estado === "desplegando" || estado === "ejecutando";
  const estadoActual = () => Object.freeze({
    estado, artefacto, destinoId: destinoFijado ? destinoFijado.id : null,
    runId, error, motivo,
  });
  function notificar() {
    const vista = estadoActual();
    for (const fn of [...suscriptores]) {
      try { fn(vista); } catch { /* un observador no tumba el controlador */ }
    }
  }
  function suscribir(fn) {
    if (typeof fn !== "function") throw new TypeError("El observador debe ser una función.");
    suscriptores.add(fn);
    return () => suscriptores.delete(fn);
  }
  function transicion(nuevo, datos = {}) {
    estado = nuevo;
    error = datos.error || "";
    motivo = datos.motivo || "";
    notificar();
    return estadoActual();
  }
  function rechazar(motivoRechazo, estadoNuevo = null) {
    if (estadoNuevo) estado = estadoNuevo;
    error = "";
    motivo = motivoRechazo;
    notificar();
    return Object.freeze({ ok: false, estado: estadoActual().estado, motivo: motivoRechazo });
  }
  function preparar(artefactoNuevo, { sdkPendiente = false } = {}) {
    if (activo()) return rechazar("Hay una ejecución en curso.");
    if (artefactoNuevo === null) {
      artefacto = null;
      artefactoFallido = null;
      destinoFijado = null;
      runId = null;
      error = ""; motivo = "";
      return transicion("sin-proyecto");
    }
    const validado = crearArtefactoEjecucion(artefactoNuevo);
    if (artefactoFallido && mismoArtefacto(validado, artefactoFallido)) {
      return rechazar("El artefacto pertenece a un build fallido; prepara uno nuevo.");
    }
    artefacto = validado;
    artefactoFallido = null;
    // Una preparación aceptada estrena identidad de ejecución: no hereda destino/run anteriores.
    destinoFijado = null;
    runId = null;
    if (abortActual) { abortActual.abort(); abortActual = null; }
    if (sdkPendiente) return transicion("sdk-pendiente");
    return transicion("listo");
  }
  function marcarSdkListo() {
    if (activo()) return rechazar("Hay una ejecución en curso.");
    if (!artefacto) return transicion("sin-proyecto");
    if (artefactoFallido && mismoArtefacto(artefacto, artefactoFallido)) {
      return rechazar("El artefacto pertenece a un build fallido; prepara uno nuevo.");
    }
    return transicion("listo");
  }
  function marcarGuardando() {
    if (activo()) return rechazar("Hay una ejecución en curso.");
    if (!artefacto) return transicion("sin-proyecto");
    return transicion("guardando");
  }
  function marcarCompilando() {
    if (activo()) return rechazar("Hay una ejecución en curso.");
    return transicion("compilando");
  }
  function marcarBuildFallido(mensaje = "") {
    if (activo()) return rechazar("Hay una ejecución en curso.");
    artefactoFallido = artefacto;
    return transicion("build-fallido", { error: String(mensaje ?? "") });
  }
  async function iniciar() {
    if (activo() || deteniendo) return rechazar("Ya hay una ejecución en curso.");
    if (!artefacto) return rechazar("No hay proyecto o artefacto preparado.", "sin-proyecto");
    if (estado === "sdk-pendiente") return rechazar("Falta preparar el SDK.", "sdk-pendiente");
    if (estado === "compilando" || estado === "guardando") {
      return rechazar("La compilación aún no ha terminado.");
    }
    if (estado === "build-fallido" || (artefactoFallido && mismoArtefacto(artefacto, artefactoFallido))) {
      return rechazar("El build falló; prepara un artefacto nuevo antes de ejecutar.");
    }
    const seleccionado = registro.seleccionado();
    if (!seleccionado) return rechazar("Selecciona un destino antes de ejecutar.");
    const destino = registro.obtener(seleccionado.id);
    if (!destino) return rechazar("El destino seleccionado ya no existe.");
    if (!destino.capacidades.desplegar || !destino.capacidades.iniciar) {
      return rechazar("El destino no declara capacidad de despliegue e inicio.", "no-soportado");
    }
    if (destino.tipo === "physical" && !destino.consentido) {
      return rechazar("El dispositivo físico necesita autorización explícita.");
    }
    if (destino.estado !== "conectado") {
      return rechazar("El destino no está conectado: " + destino.estado, "desconectado");
    }
    const adaptador = adaptadores[destino.id];
    if (!adaptador || typeof adaptador.deployAndLaunch !== "function") {
      return rechazar("No hay adaptador para el destino seleccionado.", "no-soportado");
    }
    destinoFijado = destino;
    runId = null;
    const abort = new AbortController();
    abortActual = abort;
    transicion("desplegando");
    // Un observador pudo cancelar, revocar permiso, cambiar estado/capacidades o la selección
    // durante la notificación de `desplegando`: revalidar todo justo antes de llamar al adaptador.
    function revalidarAntesDeLlamar() {
      if (abort.signal.aborted || abortActual !== abort) {
        return Object.freeze({ ok: false, estado: estadoActual().estado, motivo: motivo || "detenido" });
      }
      const actual = registro.obtener(destino.id);
      if (!actual || actual.id !== destino.id || actual.tipo !== destino.tipo) {
        abortActual = null; abort.abort();
        const texto = "El destino fijado ya no está disponible.";
        transicion("no-soportado", { motivo: texto });
        return Object.freeze({ ok: false, estado: "no-soportado", motivo: texto });
      }
      const seleccion = registro.seleccionado();
      if (!seleccion || seleccion.id !== destino.id) {
        abortActual = null; abort.abort();
        const texto = "La selección del destino cambió durante el despliegue.";
        transicion("detenido", { motivo: texto });
        return Object.freeze({ ok: false, estado: "detenido", motivo: texto });
      }
      if (actual.estado !== "conectado") {
        abortActual = null; abort.abort();
        const texto = "El destino cambió de estado antes del despliegue: " + actual.estado + ".";
        transicion(actual.estado === "desconectado" ? "desconectado" : "no-soportado", { motivo: texto });
        return Object.freeze({ ok: false, estado: estadoActual().estado, motivo: texto });
      }
      if (actual.tipo === "physical" && !actual.consentido) {
        abortActual = null; abort.abort();
        const texto = "El dispositivo físico necesita autorización explícita.";
        transicion("detenido", { motivo: texto });
        return Object.freeze({ ok: false, estado: "detenido", motivo: texto });
      }
      if (!actual.capacidades.desplegar || !actual.capacidades.iniciar) {
        abortActual = null; abort.abort();
        const texto = "El destino ya no declara capacidad de despliegue e inicio.";
        transicion("no-soportado", { motivo: texto });
        return Object.freeze({ ok: false, estado: "no-soportado", motivo: texto });
      }
      return null;
    }
    const rechazoPrevio = revalidarAntesDeLlamar();
    if (rechazoPrevio) return rechazoPrevio;
    try {
      const resultado = await adaptador.deployAndLaunch(artefacto, abort.signal);
      if (abort.signal.aborted || abortActual !== abort) {
        return Object.freeze({ ok: false, estado: estadoActual().estado, motivo: motivo || "detenido" });
      }
      // El registro pudo cambiar por otra vía mientras el despliegue esperaba.
      const actual = registro.obtener(destino.id);
      if (!actual || actual.estado !== "conectado") {
        abortActual = null;
        abort.abort();
        const motivoFinal = !actual ? "El destino desapareció durante el despliegue."
          : "El destino cambió de estado durante el despliegue: " + actual.estado + ".";
        transicion(actual && actual.estado === "desconectado" ? "desconectado" : "no-soportado",
          { motivo: motivoFinal });
        return Object.freeze({ ok: false, estado: estadoActual().estado, motivo: motivoFinal });
      }
      if (actual.tipo === "physical" && !actual.consentido) {
        abortActual = null;
        abort.abort();
        const motivoFinal = "El consentimiento del dispositivo se revocó durante el despliegue.";
        transicion("detenido", { motivo: motivoFinal });
        return Object.freeze({ ok: false, estado: "detenido", motivo: motivoFinal });
      }
      runId = typeof resultado === "string" && resultado ? resultado
        : (resultado && typeof resultado.runId === "string" && resultado.runId ? resultado.runId
          : "run-" + (++secuencia));
      transicion("ejecutando");
      return Object.freeze({ ok: true, estado: "ejecutando", runId });
    } catch (e) {
      if (abort.signal.aborted || abortActual !== abort) {
        return Object.freeze({ ok: false, estado: estadoActual().estado, motivo: motivo || "detenido" });
      }
      abortActual = null;
      const mensaje = String((e && e.message) || e);
      transicion("detenido", { error: mensaje, motivo: mensaje });
      return Object.freeze({ ok: false, estado: "detenido", error: mensaje, motivo: mensaje });
    }
  }
  async function detener() {
    if (deteniendo) return Object.freeze({ ok: false, motivo: "Ya se está deteniendo." });
    if (!activo() && !abortActual) return Object.freeze({ ok: false, motivo: "No hay ejecución activa." });
    deteniendo = true;
    try {
      const motor = abortActual;
      abortActual = null;
      if (motor) motor.abort();
      const id = runId;
      let errorDetener = "";
      const adaptador = destinoFijado ? adaptadores[destinoFijado.id] : null;
      if (id && destinoFijado?.capacidades.detener && typeof adaptador?.stop === "function") {
        try { await adaptador.stop(id); } catch (e) { errorDetener = String((e && e.message) || e); }
      }
      // Si una desconexión cambió el estado mientras `stop` esperaba, se conserva: no se pisa.
      if (estado === "desplegando" || estado === "ejecutando") {
        transicion("detenido", { motivo: "detenido", error: errorDetener });
      }
      return Object.freeze({ ok: true, estado: estadoActual().estado, runId: id });
    } finally {
      deteniendo = false;
    }
  }
  function marcarDestinoDesconectado(id, texto = "conexión perdida") {
    if (!registro.actualizarEstado(id, "desconectado")) return false;
    // Solo afecta a la ejecución vigente en ese destino; eventos tardíos de un run/destino
    // anterior no cambian el estado de un build nuevo.
    if (destinoFijado && destinoFijado.id === id && (activo() || abortActual)) {
      if (abortActual) { abortActual.abort(); abortActual = null; }
      transicion("desconectado", { motivo: String(texto ?? "") });
    }
    return true;
  }
  function suscribirRegistro(alRecibir) {
    if (typeof alRecibir !== "function") throw new TypeError("El observador debe ser una función.");
    if (!activo() || !runId || !destinoFijado?.capacidades.registrar) return null;
    const adaptador = adaptadores[destinoFijado.id];
    if (!adaptador || typeof adaptador.subscribeLogs !== "function") return null;
    try {
      const baja = adaptador.subscribeLogs(runId, alRecibir);
      return typeof baja === "function" ? baja : () => {};
    } catch {
      return () => {};
    }
  }
  return Object.freeze({
    estadoActual, suscribir, preparar, marcarSdkListo, marcarGuardando, marcarCompilando,
    marcarBuildFallido, iniciar, detener, marcarDestinoDesconectado, suscribirRegistro,
  });
}
