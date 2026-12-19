// Puente de documentos de la pestaña (A3.3-c2/c3): fachada del DocumentStore para el editor.
//
// En c3 el store/fachada es dueño del texto, guardado verificado, autosave con debounce y
// conflictos de los documentos abiertos, con canal y candados namespaced por proyecto;
// `DOCUMENTOS` queda como proyección de UI (pestañas, historial legacy, cursor/visor).
// `cambiarTexto` refleja de inmediato la edición local en memoria; el adaptador recibe/emite
// los avisos remotos y la fachada notifica `alCambiar`. El llamador puede desactivar el canal o
// usar temporizadores propios inyectando `crearCanal`/`programar`/`cancelar`.
//
// La fachada se crea de forma perezosa. Las operaciones sobre rutas se serializan en una cola
// única para que una activación, un cierre, una recarga remota o un guardado no se pisen entre
// sí. `cerrarTodo` es el cierre explícito de la instancia (cambio/reemplazo de proyecto): marca
// el cierre de forma síncrona, deja de enrutar entradas a la instancia vieja (las operaciones
// devuelven `null` mientras tanto), espera la cola, cierra la fachada y la descarta; si el cierre
// falla, intenta el cierre forzado y desconecta la instancia antes de descartarla. La instancia
// cerrada no se reutiliza.
import { crearDocumentosEditor } from "./documentos-editor.mjs";

const OPCIONES = new Set([
  "proyectoId", "ventanaId", "fs", "revisiones", "bloqueos", "crearCanal",
  "programar", "cancelar", "debounceMs", "alError", "alCambiar", "crearFachada", "validarGuardado",
]);

function esObjetoPlano(valor) {
  return !!valor && typeof valor === "object" && !Array.isArray(valor);
}

function mensajeError(e) {
  return String((e && e.message) || e);
}

function rutaTexto(ruta) {
  if (typeof ruta !== "string" || !ruta.trim() || !ruta.startsWith("/")) {
    throw new TypeError("ruta debe ser una ruta absoluta no vacía.");
  }
  return ruta;
}

function bajoRuta(ruta, prefijo) {
  return ruta === prefijo || ruta.startsWith(prefijo + "/");
}

export function crearPuenteDocumentos(entrada = {}) {
  if (!esObjetoPlano(entrada)) {
    throw new TypeError("Las opciones del puente de documentos deben ser un objeto.");
  }
  for (const clave of Object.keys(entrada)) {
    if (!OPCIONES.has(clave)) throw new TypeError("Opción desconocida: " + clave + ".");
  }
  if (entrada.crearFachada !== undefined && typeof entrada.crearFachada !== "function") {
    throw new TypeError("crearFachada debe ser una función.");
  }
  const alError = entrada.alError;
  if (alError !== undefined && typeof alError !== "function") {
    throw new TypeError("alError debe ser una función.");
  }
  if (entrada.alCambiar !== undefined && typeof entrada.alCambiar !== "function") {
    throw new TypeError("alCambiar debe ser una función.");
  }
  const reportarError = (e) => {
    if (typeof alError === "function") {
      try { alError(e); } catch (otro) { /* el reporte no tumba al puente */ }
      return;
    }
    try { globalThis.console?.warn?.("[apkc] documentos-pestana: " + mensajeError(e)); }
    catch (otro) { /* consola ausente o bloqueada */ }
  };

  const { fs, validarGuardado } = entrada;
  if (validarGuardado !== undefined && typeof validarGuardado !== "function") {
    throw new TypeError("validarGuardado debe ser una función.");
  }
  // Veta el contenido en el último punto común a guardar, autosave y vaciado, incluidos
  // los bytes de una fusión. El editor conserva el borrador y el remoto sigue intacto.
  const fsValidado = validarGuardado && fs && typeof fs.escribir === "function" ? {
    refrescar: (...args) => fs.refrescar(...args),
    leer: (...args) => fs.leer(...args),
    escribir(ruta, bytes) {
      const motivo = validarGuardado(ruta, bytes);
      if (motivo) return { tipo: "error", error: motivo };
      return fs.escribir(ruta, bytes);
    },
  } : fs;
  const crearFachada = entrada.crearFachada || crearDocumentosEditor;
  const opcionesFachada = {
    proyectoId: entrada.proyectoId,
    ventanaId: entrada.ventanaId,
    fs: fsValidado,
    revisiones: entrada.revisiones,
    bloqueos: entrada.bloqueos,
    crearCanal: entrada.crearCanal,
    programar: entrada.programar,
    cancelar: entrada.cancelar,
    debounceMs: entrada.debounceMs,
    alError: entrada.alError,
    alCambiar: entrada.alCambiar,
  };

  let fachada = null;
  let cola = Promise.resolve();
  let cerrando = null;
  let cerrado = false;

  function encolar(tarea) {
    const previa = cola;
    const actual = previa.then(() => tarea());
    cola = actual.catch(() => {});
    return actual;
  }

  function asegurarFachada() {
    if (fachada) return fachada;
    if (cerrado) throw new Error("El puente de documentos ya está cerrado.");
    const nueva = crearFachada(opcionesFachada);
    if (!nueva || typeof nueva !== "object") {
      throw new TypeError("crearFachada debe devolver una fachada de documentos.");
    }
    for (const metodo of ["abrirRuta", "cerrar", "activar", "estado", "listar", "pestanas",
      "cerrarTodo", "desconectar"]) {
      if (typeof nueva[metodo] !== "function") {
        throw new TypeError("La fachada de documentos no expone " + metodo + ".");
      }
    }
    fachada = nueva;
    return fachada;
  }

  function abrirBuffer(opciones = {}) {
    let ruta;
    try {
      if (!esObjetoPlano(opciones)) throw new TypeError("abrirBuffer requiere un objeto.");
      for (const clave of Object.keys(opciones)) {
        if (clave !== "ruta") throw new TypeError("Opción desconocida: " + clave + ".");
      }
      ruta = rutaTexto(opciones.ruta);
    } catch (e) { return Promise.reject(e); }
    if (cerrando || cerrado) return Promise.resolve(null);
    return encolar(async () => {
      if (cerrando || cerrado) return null;
      const actual = asegurarFachada();
      // La fachada reutiliza un documento ya abierto; el puente siempre cierra y relee para no
      // servir una caché vieja tras un cambio externo o un guardado de otra ventana.
      if (actual.estado(ruta)) actual.cerrar(ruta, { forzar: true });
      return actual.abrirRuta(ruta);
    });
  }

  function activarBuffer(ruta) {
    try { ruta = rutaTexto(ruta); }
    catch (e) { return Promise.reject(e); }
    if (cerrando || cerrado) return Promise.resolve(null);
    return encolar(async () => {
      if (cerrando || cerrado) return null;
      if (!fachada) return null;
      if (!fachada.estado(ruta)) return null;
      return fachada.activar(ruta);
    });
  }

  function cerrarBuffer(ruta, opciones = {}) {
    let rutaValida;
    try {
      rutaValida = rutaTexto(ruta);
      if (!esObjetoPlano(opciones)) throw new TypeError("cerrarBuffer requiere opciones objeto.");
    } catch (e) { return Promise.reject(e); }
    if (cerrando || cerrado) return Promise.resolve(null);
    return encolar(async () => {
      if (cerrando || cerrado) return null;
      if (!fachada) return null;
      if (!fachada.estado(rutaValida)) return null;
      return fachada.cerrar(rutaValida, opciones);
    });
  }

  function quitarRutas(predicado) {
    return encolar(async () => {
      if (cerrando || cerrado || !fachada) {
        return Object.freeze({ ok: true, cerradas: Object.freeze([]), conservadas: Object.freeze([]) });
      }
      const rutas = fachada.pestanas().filter(predicado);
      const cerradas = [];
      const conservadas = [];
      for (const ruta of rutas) {
        try {
          const estado = fachada.estado(ruta);
          const auto = fachada.estadoAutoguardado(ruta);
          const pendiente = estado && (estado.sucio || (auto && [
            "conflicto", "guardando", "error",
          ].includes(auto.estado)));
          if (pendiente) {
            conservadas.push(ruta);
            continue;
          }
          const resultado = fachada.cerrar(ruta, { forzar: true });
          if (resultado && resultado.ok === true) cerradas.push(ruta);
        } catch (e) { reportarError(e); }
      }
      return Object.freeze({
        ok: true, cerradas: Object.freeze(cerradas), conservadas: Object.freeze(conservadas),
      });
    });
  }

  function cambiarTexto(ruta, texto, opciones = {}) {
    const rutaValida = rutaTexto(ruta);
    if (typeof texto !== "string") throw new TypeError("texto debe ser una cadena.");
    if (!esObjetoPlano(opciones)) throw new TypeError("cambiarTexto requiere opciones objeto.");
    if (cerrando || cerrado || !fachada) return null;
    if (!fachada.estado(rutaValida)) return null;
    // Síncrono: refleja la edición en memoria del store de inmediato (sin esperar la cola) para
    // que un aviso remoto que llegue justo después vea el buffer local actual.
    return fachada.cambiarTexto(rutaValida, texto, opciones);
  }

  function guardar(ruta) {
    let rutaValida;
    try { rutaValida = rutaTexto(ruta); }
    catch (e) { return Promise.reject(e); }
    if (cerrando || cerrado) {
      return Promise.resolve(Object.freeze({
        ok: false, estado: "cierre", ruta: rutaValida, motivo: "el puente de documentos está cerrando",
      }));
    }
    return encolar(async () => {
      if (cerrando || cerrado || !fachada) {
        return Object.freeze({
          ok: false, estado: "cierre", ruta: rutaValida, motivo: "el puente de documentos está cerrado",
        });
      }
      return fachada.guardar(rutaValida);
    });
  }

  function puerta() {
    if (cerrando || cerrado) {
      return Promise.resolve(Object.freeze({
        ok: false, estado: "cierre", motivo: "el puente de documentos está cerrando",
      }));
    }
    return encolar(async () => {
      if (cerrando || cerrado || !fachada) {
        return Object.freeze({ ok: false, estado: "cierre", motivo: "el puente de documentos está cerrado" });
      }
      return fachada.puerta();
    });
  }

  function conflicto(ruta) {
    let rutaValida;
    try { rutaValida = rutaTexto(ruta); }
    catch (e) { return Promise.reject(e); }
    if (cerrando || cerrado) return Promise.resolve(null);
    return encolar(async () => {
      if (cerrando || cerrado || !fachada) return null;
      return fachada.conflicto(rutaValida);
    });
  }

  function enConflicto(ruta) {
    try {
      ruta = rutaTexto(ruta);
      if (!fachada || cerrado) return false;
      const estado = fachada.estadoAutoguardado(ruta);
      return !!estado && estado.estado === "conflicto";
    } catch (e) { return false; }
  }

  function resolverConflicto(ruta, textoFinal, revisionMostrada) {
    let rutaValida;
    try { rutaValida = rutaTexto(ruta); }
    catch (e) { return Promise.reject(e); }
    if (typeof textoFinal !== "string") {
      return Promise.reject(new TypeError("textoFinal debe ser una cadena."));
    }
    if (cerrando || cerrado) {
      return Promise.resolve(Object.freeze({
        ok: false, estado: "cierre", ruta: rutaValida, motivo: "el puente de documentos está cerrando",
      }));
    }
    return encolar(async () => {
      if (cerrando || cerrado || !fachada) {
        return Object.freeze({
          ok: false, estado: "cierre", ruta: rutaValida, motivo: "el puente de documentos está cerrado",
        });
      }
      return fachada.resolverConflicto(rutaValida, textoFinal, revisionMostrada);
    });
  }

  function descartarConflicto(ruta) {
    let rutaValida;
    try { rutaValida = rutaTexto(ruta); }
    catch (e) { return Promise.reject(e); }
    if (cerrando || cerrado) return Promise.resolve(null);
    return encolar(async () => {
      if (cerrando || cerrado || !fachada) return null;
      return fachada.descartarConflicto(rutaValida);
    });
  }

  function vaciarAutoguardado() {
    if (cerrando || cerrado) return Promise.resolve(Object.freeze([]));
    return encolar(async () => {
      if (cerrando || cerrado || !fachada) return Object.freeze([]);
      return fachada.vaciarAutoguardado();
    });
  }

  function quitarBajo(ruta) {
    let prefijo;
    try { prefijo = rutaTexto(ruta); }
    catch (e) { return Promise.reject(e); }
    if (cerrando || cerrado) return Promise.resolve(null);
    return quitarRutas((r) => bajoRuta(r, prefijo));
  }

  function remapear(origen, destino) {
    let desde, hasta;
    try {
      desde = rutaTexto(origen);
      hasta = rutaTexto(destino);
    } catch (e) { return Promise.reject(e); }
    if (cerrando || cerrado) return Promise.resolve(null);
    // El store no tiene renombrar: se cierran las cachés bajo origen y destino para que la
    // siguiente apertura relea el fichero en su ruta nueva (y no sirva una copia vieja).
    return quitarRutas((r) => bajoRuta(r, desde) || bajoRuta(r, hasta));
  }

  function cerrarTodo(opciones = {}) {
    try {
      if (!esObjetoPlano(opciones)) throw new TypeError("cerrarTodo requiere un objeto.");
      for (const clave of Object.keys(opciones)) {
        if (clave !== "vaciar") throw new TypeError("Opción desconocida: " + clave + ".");
      }
      if (opciones.vaciar !== undefined && typeof opciones.vaciar !== "boolean") {
        throw new TypeError("vaciar debe ser booleano.");
      }
    } catch (e) { return Promise.reject(e); }
    if (cerrado) return Promise.resolve(Object.freeze({ ok: true, cerrado: true }));
    if (cerrando) return cerrando;
    const vaciar = opciones.vaciar === true;
    const ejecucion = (async () => {
      // Se espera la cola de lecturas/cierres ya encolados; las entradas nuevas ya devuelven
      // null desde que `cerrando` quedó marcado de forma síncrona.
      await cola.catch(() => {});
      const actual = fachada;
      if (!actual) {
        cerrado = true;
        return Object.freeze({ ok: true, cerrado: true });
      }
      let resultado;
      try {
        resultado = await actual.cerrarTodo({ vaciar });
      } catch (e) {
        resultado = Object.freeze({ ok: false, estado: "error", motivo: mensajeError(e) });
      }
      if (!resultado || resultado.ok !== true) {
        // La instancia se descarta de todos modos (nadie la va a reutilizar): se fuerza el
        // cierre para neutralizar temporizadores/escrituras y se desconecta el canal.
        try { await actual.cerrarTodo({ vaciar: false }); }
        catch (e) { reportarError(e); }
        try { actual.desconectar(); } catch (e) { reportarError(e); }
        fachada = null;
        cerrado = true;
        return resultado && typeof resultado === "object"
          ? resultado
          : Object.freeze({ ok: false, estado: "error", motivo: "cierre no completado" });
      }
      fachada = null;
      cerrado = true;
      return Object.freeze({ ok: true, cerrado: true });
    })();
    let promesa;
    promesa = ejecucion.then(
      (resultado) => { if (cerrando === promesa) cerrando = null; return resultado; },
      (error) => { if (cerrando === promesa) cerrando = null; throw error; },
    );
    cerrando = promesa;
    return promesa;
  }

  function estado(ruta) {
    return fachada && !cerrado ? fachada.estado(ruta) : null;
  }

  function listar() {
    return fachada && !cerrado ? fachada.listar() : Object.freeze([]);
  }

  function pestanas() {
    return fachada && !cerrado ? fachada.pestanas() : Object.freeze([]);
  }

  function activa() {
    return fachada && !cerrado ? fachada.activa() : null;
  }

  function foto() {
    return fachada && !cerrado ? fachada.foto() : null;
  }

  function estadoAutoguardado(ruta) {
    if (fachada && !cerrado && typeof fachada.estadoAutoguardado === "function") {
      return fachada.estadoAutoguardado(ruta);
    }
    return ruta === undefined
      ? Object.freeze({ estado: "inactivo", ruta: null, motivo: "" })
      : Object.freeze({ estado: "inactivo", ruta: String(ruta || ""), motivo: "" });
  }

  return Object.freeze({
    abrirBuffer,
    activarBuffer,
    cerrarBuffer,
    cerrarTodo,
    quitarBajo,
    remapear,
    estado,
    listar,
    pestanas,
    activa,
    foto,
    estadoAutoguardado,
    cambiarTexto,
    guardar,
    puerta,
    conflicto,
    enConflicto,
    resolverConflicto,
    descartarConflicto,
    vaciarAutoguardado,
    cerrando: () => !!cerrando,
    iniciada: () => !!fachada && !cerrado,
  });
}
