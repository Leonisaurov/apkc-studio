// Fachada de editor sobre el adaptador de documentos (A3.3-c1).
//
// No toca DOM ni OPFS directamente: envuelve `crearAdaptadorDocumentos` con lo que el editor
// necesita y el adaptador no ofrece por sí solo, sin duplicar su lógica:
// - `abrirRuta(ruta, {crear})`: lee el documento desde disco bajo el candado del adaptador y lo
//   abre en el almacén (conservando el BOM exacto como U+FEFF); si no existe y `crear:true`,
//   abre una creación explícitamente autorizada.
// - `puerta()`: compuerta para compilar/exportar. Vacía los pendientes con `vaciarAutoguardado`
//   (que reutiliza el guardado del almacén) y solo deja pasar si no queda conflicto, error,
//   guardado en curso ni cambios pendientes. Un documento solo sucio no se rechaza: se guarda.
// - `conflicto(ruta)`: instantánea para la UI de conflicto (texto local y remoto fresco con su
//   revisión) leída desde disco bajo el candado; `resolverConflicto` sigue exigiendo la revisión
//   que el usuario vio, y el adaptador revalida que siga siendo la fresca.
// - `autoguardado`: se conserva el debounce del almacén (activado por defecto). La fachada
//   envuelve `programar`/`cancelar` solo para avisar cuando el temporizador se resuelve.
// - `alCambiar(foto, evento)`: se invoca tras cada operación que pudo mutar el estado y al
//   resolverse un autoguardado o aplicarse un aviso remoto; `foto()` es una instantánea congelada
//   con pestañas, activa, documentos (estado y autoguardado por ruta) y conflictos.
// - El canal del adaptador se intercepta para encolar los avisos remotos con `recibirRemoto` (que
//   relee el disco y devuelve promesa) y avisar al terminar, sin confiar en el mensaje.
import { crearAdaptadorDocumentos } from "./documentos-adaptador.mjs";
import { nombreBloqueoDocumento } from "./documentos-proyecto.mjs";

const OPCIONES_ADAPTADOR = new Set([
  "proyectoId", "ventanaId", "fs", "revisiones", "bloqueos", "crearCanal",
  "programar", "cancelar", "debounceMs", "generarRevision", "alError",
]);
const RE_CONTROL = /[\u0000-\u001f\u007f]/;

function esObjetoPlano(valor) {
  return !!valor && typeof valor === "object" && !Array.isArray(valor);
}

function mensajeError(e) {
  return String((e && e.message) || e);
}

function abrirCanalNavegador(nombre) {
  if (typeof globalThis.window === "undefined") return null;
  const Broadcast = globalThis.BroadcastChannel;
  if (typeof Broadcast !== "function") return null;
  let bruto;
  try { bruto = new Broadcast(nombre); }
  catch (e) { return null; }
  const oyentes = new Set();
  const alMensaje = (evento) => {
    const dato = evento?.data;
    for (const fn of [...oyentes]) {
      try { fn(dato); } catch (e) { /* un oyente no tumba a los demás */ }
    }
  };
  if (typeof bruto.addEventListener === "function") bruto.addEventListener("message", alMensaje);
  else bruto.onmessage = alMensaje;
  return Object.freeze({
    enviar(mensaje) { bruto.postMessage(mensaje); },
    escuchar(fn) {
      if (typeof fn !== "function") throw new TypeError("escuchar requiere una función.");
      oyentes.add(fn);
      return () => { oyentes.delete(fn); };
    },
    cerrar() {
      oyentes.clear();
      try { bruto.removeEventListener?.("message", alMensaje); } catch (e) { /* ya cerrado */ }
      try { bruto.onmessage = null; } catch (e) { /* ya cerrado */ }
      try { bruto.close?.(); } catch (e) { /* ya cerrado */ }
    },
  });
}

function validarCanal(canal) {
  if (canal === null || canal === undefined) return null;
  if (!esObjetoPlano(canal)) throw new TypeError("crearCanal debe devolver un canal o null.");
  for (const metodo of ["enviar", "escuchar", "cerrar"]) {
    if (typeof canal[metodo] !== "function") throw new TypeError("canal." + metodo + " debe ser una función.");
  }
  return canal;
}

export function crearDocumentosEditor(entrada = {}) {
  if (!esObjetoPlano(entrada)) {
    throw new TypeError("Las opciones del editor de documentos deben ser un objeto.");
  }
  for (const clave of Object.keys(entrada)) {
    if (clave !== "alCambiar" && !OPCIONES_ADAPTADOR.has(clave)) {
      throw new TypeError("Opción desconocida: " + clave + ".");
    }
  }
  const alCambiar = entrada.alCambiar;
  if (alCambiar !== undefined && typeof alCambiar !== "function") {
    throw new TypeError("alCambiar debe ser una función.");
  }
  const alError = entrada.alError;
  if (alError !== undefined && typeof alError !== "function") {
    throw new TypeError("alError debe ser una función.");
  }
  const reportarError = (e) => {
    if (typeof alError === "function") {
      try { alError(e); } catch (otro) { /* el reporte no tumba al editor */ }
      return;
    }
    try { globalThis.console?.warn?.("[apkc] documentos-editor: " + mensajeError(e)); }
    catch (otro) { /* consola ausente o bloqueada */ }
  };
  if (entrada.programar !== undefined && typeof entrada.programar !== "function") {
    throw new TypeError("programar debe ser una función.");
  }
  if (entrada.cancelar !== undefined && typeof entrada.cancelar !== "function") {
    throw new TypeError("cancelar debe ser una función.");
  }
  if (entrada.crearCanal !== undefined && typeof entrada.crearCanal !== "function") {
    throw new TypeError("crearCanal debe ser una función.");
  }
  const programarBase = entrada.programar === undefined
    ? ((fn, ms) => setTimeout(fn, ms)) : entrada.programar;
  const cancelarBase = entrada.cancelar === undefined
    ? ((id) => clearTimeout(id)) : entrada.cancelar;

  let adaptador = null;
  let desconectado = false;
  let canalBase = null;
  let cancelarEscucha = null;
  const temporizadoresProgramados = new Map();
  const operacionesEnVuelo = new Set();

  function quitarControlTemporizador(control) {
    const controles = temporizadoresProgramados.get(control.id);
    if (!controles) return;
    controles.delete(control);
    if (!controles.size) temporizadoresProgramados.delete(control.id);
  }

  function seguirOperacion(promesa) {
    if (!promesa || typeof promesa.then !== "function") return promesa;
    operacionesEnVuelo.add(promesa);
    const limpiar = () => { operacionesEnVuelo.delete(promesa); };
    promesa.then(limpiar, limpiar);
    return promesa;
  }

  function notificar(motivo) {
    if (!adaptador || desconectado || typeof alCambiar !== "function") return;
    let actual;
    try { actual = foto(); }
    catch (e) { reportarError(e); return; }
    try {
      const respuesta = alCambiar(actual, Object.freeze({ motivo: String(motivo || "") }));
      if (respuesta && typeof respuesta.then === "function") {
        respuesta.catch((e) => reportarError(e));
      }
    } catch (e) { reportarError(e); }
  }

  const programarEnvuelto = (fn, ms) => {
    if (typeof fn !== "function") throw new TypeError("programar requiere una función.");
    const control = { id: undefined, cancelado: false, disparado: false };
    const envuelta = () => {
      // Aunque el `cancelar` inyectado falle y el temporizador del llamador siga vivo, un
      // control cancelado no ejecuta ni guarda ni avisa.
      if (control.cancelado) return undefined;
      if (!control.disparado) {
        control.disparado = true;
        quitarControlTemporizador(control);
      }
      let resultado;
      try { resultado = fn(); }
      catch (e) { notificar("autoguardado"); throw e; }
      if (resultado && typeof resultado.then === "function") {
        seguirOperacion(resultado);
        return resultado.then(
          (valor) => { notificar("autoguardado"); return valor; },
          (error) => { notificar("autoguardado"); throw error; },
        );
      }
      notificar("autoguardado");
      return resultado;
    };
    const id = programarBase(envuelta, ms);
    control.id = id;
    if (!control.disparado && !control.cancelado) {
      let controles = temporizadoresProgramados.get(id);
      if (!controles) {
        controles = new Set();
        temporizadoresProgramados.set(id, controles);
      }
      controles.add(control);
    }
    return id;
  };

  const cancelarEnvuelto = (id) => {
    const controles = temporizadoresProgramados.get(id);
    if (controles) {
      for (const control of controles) control.cancelado = true;
      temporizadoresProgramados.delete(id);
    }
    // Si el `cancelar` del llamador lanza, el fallo se propaga (el cierre no puede darse por
    // bueno), pero el control ya quedó inerte para que el temporizador no escriba después.
    return cancelarBase(id);
  };

  function crearCanalEnvuelto(nombre) {
    const base = entrada.crearCanal === undefined
      ? abrirCanalNavegador(nombre) : entrada.crearCanal(nombre);
    canalBase = validarCanal(base);
    if (!canalBase) return null;
    const canal = canalBase;
    return Object.freeze({
      enviar(mensaje) { return canal.enviar(mensaje); },
      // El adaptador registraría aquí su oyente, pero la fachada encola los avisos con
      // `recibirRemoto` para poder avisar cuando el remoto ya se aplicó.
      escuchar() { return () => {}; },
      cerrar() { cerrarCanal(); },
    });
  }

  function cerrarCanal() {
    if (cancelarEscucha) {
      try { cancelarEscucha(); } catch (e) { reportarError(e); }
      cancelarEscucha = null;
    }
    if (!canalBase) return;
    const canal = canalBase;
    canalBase = null;
    try { canal.cerrar(); } catch (e) { reportarError(e); }
  }

  function avisoRemotoValido(mensaje) {
    if (!esObjetoPlano(mensaje) || mensaje.tipo !== "guardado") return false;
    if (!adaptador || mensaje.proyectoId !== adaptador.proyectoId) return false;
    if (typeof mensaje.origen !== "string" || !mensaje.origen ||
        mensaje.origen === adaptador.ventanaId) return false;
    if (typeof mensaje.ruta !== "string") return false;
    try { nombreBloqueoDocumento(adaptador.proyectoId, mensaje.ruta); }
    catch (e) { return false; }
    if (typeof mensaje.revision !== "string" || !mensaje.revision.trim() ||
        mensaje.revision.length > 256 || RE_CONTROL.test(mensaje.revision)) return false;
    return true;
  }

  adaptador = crearAdaptadorDocumentos({
    proyectoId: entrada.proyectoId,
    ventanaId: entrada.ventanaId,
    fs: entrada.fs,
    revisiones: entrada.revisiones,
    bloqueos: entrada.bloqueos,
    programar: programarEnvuelto,
    cancelar: cancelarEnvuelto,
    debounceMs: entrada.debounceMs,
    generarRevision: entrada.generarRevision,
    alError: entrada.alError,
    crearCanal: crearCanalEnvuelto,
  });

  if (canalBase) {
    try {
      const cancelar = canalBase.escuchar((mensaje) => {
        if (desconectado || !avisoRemotoValido(mensaje)) return;
        const recibido = adaptador.recibirRemoto(mensaje);
        seguirOperacion(recibido);
        recibido.then(
          () => { if (!desconectado) notificar("remoto"); },
          (e) => reportarError(e),
        );
      });
      if (typeof cancelar === "function") cancelarEscucha = cancelar;
    } catch (e) { reportarError(e); }
  }

  function foto() {
    const documentos = adaptador.listar().map((doc) => Object.freeze({
      ruta: doc.ruta,
      tipo: doc.tipo,
      texto: doc.texto,
      guardado: doc.guardado,
      revision: doc.revision,
      sucio: doc.sucio,
      seleccion: doc.seleccion,
      direccion: doc.direccion??"none",
      scroll: doc.scroll,
      autoguardado: adaptador.estadoAutoguardado(doc.ruta),
    }));
    const conflictos = Object.freeze(documentos
      .filter((doc) => doc.autoguardado.estado === "conflicto")
      .map((doc) => doc.ruta));
    return Object.freeze({
      pestanas: adaptador.pestanas(),
      activa: adaptador.activa(),
      documentos: Object.freeze(documentos),
      autoguardado: adaptador.estadoAutoguardado(),
      conflictos,
    });
  }

  function conAviso(motivo, fn) {
    return (...args) => {
      const resultado = fn(...args);
      if (resultado && typeof resultado.then === "function") {
        seguirOperacion(resultado);
        return resultado.then(
          (valor) => { notificar(motivo); return valor; },
          (error) => { notificar(motivo); throw error; },
        );
      }
      notificar(motivo);
      return resultado;
    };
  }

  async function abrirRuta(ruta, opciones = {}) {
    if (!esObjetoPlano(opciones)) {
      throw new TypeError("Las opciones de abrirRuta deben ser un objeto.");
    }
    for (const clave of Object.keys(opciones)) {
      if (clave !== "crear") throw new TypeError("Opción desconocida: " + clave + ".");
    }
    if (opciones.crear !== undefined && typeof opciones.crear !== "boolean") {
      throw new TypeError("crear debe ser booleano.");
    }
    if (adaptador.estado(ruta)) {
      const estado = adaptador.activar(ruta);
      notificar("activar");
      return estado;
    }
    const leido = await adaptador.leerDocumento(ruta);
    if (leido === null) {
      if (opciones.crear !== true) return null;
      const estado = adaptador.abrir({
        ruta, texto: "", revision: "inicial", crear: true, activar: true,
      });
      notificar("abrir");
      return estado;
    }
    const estado = adaptador.abrir({
      ruta, texto: leido.texto, revision: leido.revision, activar: true,
    });
    notificar("abrir");
    return estado;
  }

  async function conflicto(ruta) {
    const auto = adaptador.estadoAutoguardado(ruta);
    if (!auto || auto.estado !== "conflicto") return null;
    const actual = adaptador.estado(ruta);
    let remoto = null;
    let error = null;
    try {
      const leido = await adaptador.leerDocumento(ruta);
      if (leido) {
        remoto = Object.freeze({ revision: leido.revision, texto: leido.texto });
      }
    } catch (e) { error = mensajeError(e); }
    const salida = {
      ruta, motivo: auto.motivo || "conflicto pendiente",
      local: actual ? actual.texto : null, remoto,
    };
    if (error) salida.error = error;
    return Object.freeze(salida);
  }

  async function puerta() {
    try {
      const previo = adaptador.estadoAutoguardado();
      if (previo.estado === "conflicto") {
        return Object.freeze({
          ok: false, estado: "conflicto", ruta: previo.ruta,
          motivo: previo.motivo || "conflicto pendiente", resultados: Object.freeze([]),
        });
      }
      let resultados;
      try {
        const vaciado = adaptador.vaciarAutoguardado();
        seguirOperacion(vaciado);
        resultados = await vaciado;
      } catch (e) {
        // Un cierre forzado entre la selección y el guardado, o cualquier otro fallo, bloquea:
        // nunca se compila ni exporta con un vaciado que no terminó limpio.
        return Object.freeze({
          ok: false, estado: "error", ruta: null, motivo: mensajeError(e),
          resultados: Object.freeze([]),
        });
      }
      const conflictoResultado = resultados.find((r) => r && r.estado === "conflicto");
      const auto = adaptador.estadoAutoguardado();
      if (conflictoResultado || auto.estado === "conflicto") {
        const c = conflictoResultado || auto;
        return Object.freeze({
          ok: false, estado: "conflicto", ruta: c.ruta || null,
          motivo: c.motivo || "conflicto pendiente",
          remoto: (c.remoto && { revision: c.remoto.revision, texto: c.remoto.texto }) || null,
          resultados,
        });
      }
      const errorResultado = resultados.find((r) => r && r.ok === false && r.estado === "error");
      if (errorResultado || auto.estado === "error") {
        const e = errorResultado || auto;
        return Object.freeze({
          ok: false, estado: "error", ruta: e.ruta || null,
          motivo: e.motivo || "", resultados,
        });
      }
      const pendiente = resultados.find((r) => r && r.ok === false && r.estado === "pendiente");
      if (pendiente) {
        return Object.freeze({
          ok: false, estado: "pendiente", ruta: pendiente.ruta || null,
          motivo: pendiente.motivo || "", resultados,
        });
      }
      // Cualquier otro resultado fallido (p. ej. `cerrado` por un cierre forzado durante el
      // vaciado, o un estado futuro desconocido) también bloquea la compuerta.
      const otroFallo = resultados.find((r) => r && r.ok === false);
      if (otroFallo) {
        return Object.freeze({
          ok: false, estado: otroFallo.estado || "error",
          ruta: otroFallo.ruta || null,
          motivo: otroFallo.motivo || "guardado no completado", resultados,
        });
      }
      const guardando = adaptador.listar()
        .filter((d) => adaptador.estadoAutoguardado(d.ruta).estado === "guardando")
        .map((d) => d.ruta);
      if (guardando.length) {
        return Object.freeze({
          ok: false, estado: "guardando", rutas: Object.freeze(guardando), resultados,
        });
      }
      const sucios = adaptador.listar().filter((d) => d.sucio).map((d) => d.ruta);
      if (sucios.length) {
        return Object.freeze({
          ok: false, estado: "sucio", rutas: Object.freeze(sucios), resultados,
        });
      }
      return Object.freeze({ ok: true, resultados });
    } finally {
      notificar("puerta");
    }
  }

  function cancelarTemporizadoresPendientes() {
    for (const [id, controles] of [...temporizadoresProgramados]) {
      for (const control of controles) control.cancelado = true;
      temporizadoresProgramados.delete(id);
      try { cancelarBase(id); } catch (e) { reportarError(e); }
    }
  }

  async function esperarOperacionesEnVuelo() {
    for (;;) {
      const pendientes = [...operacionesEnVuelo];
      if (!pendientes.length) return;
      await Promise.allSettled(pendientes);
    }
  }

  async function cerrarTodo(opciones = {}) {
    if (!esObjetoPlano(opciones)) {
      throw new TypeError("Las opciones de cerrarTodo deben ser un objeto.");
    }
    for (const clave of Object.keys(opciones)) {
      if (clave !== "vaciar") throw new TypeError("Opción desconocida: " + clave + ".");
    }
    if (opciones.vaciar !== undefined && typeof opciones.vaciar !== "boolean") {
      throw new TypeError("vaciar debe ser booleano.");
    }
    if (opciones.vaciar === true) {
      const compuerta = await puerta();
      if (!compuerta.ok) return Object.freeze({ ...compuerta, cerrado: false });
    }
    // Cierre explícito para cambio de proyecto: se cancelan los temporizadores pendientes, se
    // corta el canal para no recibir más remotos, se esperan las escrituras en vuelo y se
    // cierran los documentos a la fuerza sin disparar guardados nuevos. Al volver `ok:true` no
    // queda temporizador ni operación de esta instancia que pueda escribir después.
    cancelarTemporizadoresPendientes();
    if (!desconectado) desconectar();
    await esperarOperacionesEnVuelo();
    cancelarTemporizadoresPendientes();
    const cierresFallidos = [];
    for (const ruta of [...adaptador.pestanas()]) {
      try { adaptador.cerrar(ruta, { forzar: true }); }
      catch (e) { cierresFallidos.push(ruta + ": " + mensajeError(e)); }
    }
    await esperarOperacionesEnVuelo();
    const restantes = adaptador.pestanas();
    if (cierresFallidos.length || restantes.length) {
      return Object.freeze({
        ok: false, estado: "cierre", cerrado: false,
        motivo: cierresFallidos.join("; ") || "quedaron documentos sin cerrar",
        documentos: restantes,
      });
    }
    return Object.freeze({ ok: true, cerrado: true });
  }

  function desconectar() {
    if (desconectado) return;
    desconectado = true;
    adaptador.desconectar();
    cerrarCanal();
  }

  return Object.freeze({
    proyectoId: adaptador.proyectoId,
    ventanaId: adaptador.ventanaId,
    abrir: conAviso("abrir", (opciones) => adaptador.abrir(opciones)),
    abrirRuta,
    cerrar: conAviso("cerrar", (ruta, opciones) => adaptador.cerrar(ruta, opciones)),
    remapearRutaLimpia:conAviso("remapear",(de,a)=>adaptador.remapearRutaLimpia(de,a)),
    activar: conAviso("activar", (ruta) => adaptador.activar(ruta)),
    estado: (ruta) => adaptador.estado(ruta),
    listar: () => adaptador.listar(),
    pestanas: () => adaptador.pestanas(),
    activa: () => adaptador.activa(),
    conInstantaneaGuardada: adaptador.conInstantaneaGuardada,
    aplicarLoteBorradores: conAviso("lote", adaptador.aplicarLoteBorradores),
    puedeDeshacerLote: adaptador.puedeDeshacerLote,
    deshacerLoteBorradores: conAviso("deshacerLote", adaptador.deshacerLoteBorradores),
    leerDocumento: (ruta) => adaptador.leerDocumento(ruta),
    moverCursor: conAviso("moverCursor", (ruta, opciones) => adaptador.moverCursor(ruta, opciones)),
    cambiarTexto: conAviso("cambiarTexto", (ruta, texto, opciones) => adaptador.cambiarTexto(ruta, texto, opciones)),
    deshacer: conAviso("deshacer", (ruta) => adaptador.deshacer(ruta)),
    rehacer: conAviso("rehacer", (ruta) => adaptador.rehacer(ruta)),
    guardar: conAviso("guardar", (ruta) => adaptador.guardar(ruta)),
    vaciarAutoguardado: conAviso("vaciarAutoguardado", () => adaptador.vaciarAutoguardado()),
    recibirRemoto: conAviso("recibirRemoto", (mensaje) => adaptador.recibirRemoto(mensaje)),
    descartarBorrador: conAviso("descartarBorrador", (ruta) => adaptador.descartarBorrador(ruta)),
    descartarConflicto: conAviso("descartarConflicto", (ruta) => adaptador.descartarConflicto(ruta)),
    resolverConflicto: conAviso("resolverConflicto", (ruta, textoFinal, revisionMostrada) =>
      adaptador.resolverConflicto(ruta, textoFinal, revisionMostrada)),
    exportar: () => adaptador.exportar(),
    estadoAutoguardado: (ruta) => adaptador.estadoAutoguardado(ruta),
    conflicto,
    puerta,
    cerrarTodo,
    foto,
    desconectar,
  });
}
