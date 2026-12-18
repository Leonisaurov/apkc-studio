// Contrato del shell: no accede a DOM, OPFS ni al historial. La UI conserva sus
// efectos actuales y pasa aquí una lectura del contexto que posee el editor.
export const VISTAS_WORKSPACE = Object.freeze(["crear", "pestana", "vista", "deps", "apps"]);

export function vistaWorkspace(valor) {
  return VISTAS_WORKSPACE.includes(valor) ? valor : "crear";
}

export function vistaDesdeHash(hash) {
  return vistaWorkspace(typeof hash === "string" ? hash.replace(/^#/, "") : hash);
}

export function hashDeVista(vista) {
  return "#" + vistaWorkspace(vista);
}

export function estadoWorkspace(vista, superficieMovil = vista) {
  const actual = vistaWorkspace(vista);
  // El explorador es una superficie móvil, no una ruta ni un documento.
  const superficie = superficieMovil === "archivos" ? "archivos" : vistaWorkspace(superficieMovil);
  return Object.freeze({ vista: actual, superficieMovil: superficie });
}

// El adaptador entrega una identidad del proyecto y una generación de apertura
// que cambia al sustituir/cerrar/reabrir el documento, incluso en la misma ruta.
function capturarDocumento(doc) {
  if (typeof doc?.proyecto !== "string" || !doc.proyecto ||
      typeof doc.ruta !== "string" || !doc.ruta ||
      !Number.isSafeInteger(doc.generacion) || doc.generacion < 0) return null;
  return Object.freeze({ proyecto: doc.proyecto, ruta: doc.ruta, generacion: doc.generacion });
}

export function mismoDocumento(a, b) {
  const x = capturarDocumento(a), y = capturarDocumento(b);
  return !!x && !!y && x.proyecto === y.proyecto && x.ruta === y.ruta && x.generacion === y.generacion;
}

const ID = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/;
const noDisponible = (razon, pendiente = false) => ({ habilitado: false, pendiente, razon });
const disponible = () => ({ habilitado: true, pendiente: false, razon: "" });

export function crearRegistroComandos(definiciones, { leerContexto = () => ({}) } = {}) {
  const comandos = new Map(), pendientes = new Set();
  for (const def of definiciones) {
    if (!ID.test(def?.id ?? "") || typeof def.etiqueta !== "string" || !def.etiqueta.trim() ||
        typeof def.ejecutar !== "function" || (def.razon && typeof def.razon !== "function")) {
      throw new TypeError("Definición de comando inválida.");
    }
    if (comandos.has(def.id)) throw new TypeError("ID de comando duplicado: " + def.id);
    comandos.set(def.id, Object.freeze({ ...def }));
  }
  function estadoPara(def, contexto) {
    if (!def) return noDisponible("Comando desconocido.");
    if (pendientes.has(def.id)) return noDisponible("Comando en curso.", true);
    if (def.documento && !capturarDocumento(contexto?.documento)) {
      return noDisponible("Abre un documento antes de ejecutar este comando.");
    }
    const razon = def.razon?.(contexto);
    return razon ? noDisponible(String(razon)) : disponible();
  }
  function estado(id) {
    return estadoPara(comandos.get(id), leerContexto());
  }
  function listar() {
    const contexto = leerContexto();
    return [...comandos.values()].map(def => ({
      id: def.id, etiqueta: def.etiqueta, ...estadoPara(def, contexto),
    }));
  }
  async function ejecutar(id, { documento: esperado } = {}) {
    const def = comandos.get(id), contexto = leerContexto();
    const estado = estadoPara(def, contexto);
    if (!estado.habilitado) return { ok: false, ...estado };
    const documento = def.documento ? capturarDocumento(contexto.documento) : null;
    const sigueActivo = () => !def.documento || mismoDocumento(documento, leerContexto()?.documento);
    if (def.documento && ((esperado !== undefined && !mismoDocumento(esperado, documento)) || !sigueActivo())) {
      return { ok: false, ...noDisponible("El documento activo cambió.") };
    }
    pendientes.add(id);
    try {
      // Los adaptadores asíncronos usan el documento capturado (no la ruta
      // global) y vuelven a consultar sigueActivo tras cada espera anterior
      // a un efecto que requiera el documento todavía activo.
      const valor = await def.ejecutar(Object.freeze({ documento, sigueActivo }));
      return { ok: true, valor };
    } finally {
      pendientes.delete(id);
    }
  }
  return Object.freeze({ estado, listar, ejecutar });
}

// Solo reconoce la intención. El consumidor decide preventDefault después de
// comprobar contexto, comando habilitado y que ninguna superficie posea la tecla.
export function coincideAtajo(evento, atajo, { editable = false } = {}) {
  if (!evento || !atajo || evento.defaultPrevented || evento.isComposing ||
      evento.keyCode === 229 || evento.repeat || evento.key === "Dead" ||
      evento.getModifierState?.("AltGraph") || (editable && !atajo.enEditable)) return false;
  if (typeof atajo.tecla !== "string" || !atajo.tecla ||
      typeof evento.key !== "string" || evento.key.toLowerCase() !== atajo.tecla.toLowerCase()) return false;
  const ctrl = Boolean(evento.ctrlKey), meta = Boolean(evento.metaKey);
  return (atajo.principal ? ctrl !== meta : !ctrl && !meta) &&
    Boolean(evento.altKey) === Boolean(atajo.alt) &&
    Boolean(evento.shiftKey) === Boolean(atajo.mayus);
}
