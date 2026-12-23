// Contrato puro del almacén de documentos de un proyecto/ventana (A3.3-a): buffers, revisiones
// opacas, pestañas, cursores/selección, historial de ediciones, guardado sin sobrescribir cambios
// remotos, autoguardado con debounce/estado, recepción de cambios remotos, exportación consistente
// y nombres namespaced por proyecto para BroadcastChannel y Web Locks.
//
// No toca DOM, OPFS, IndexedDB ni red: el adaptador de persistencia entra por `leerRemoto` y
// `escribir`, y los temporizadores por `programar`/`cancelar`. Usa la fusión de tres vías de
// `fusion.js` y el historial de `historial.js`. El llamador debe serializar la escritura bajo el
// bloqueo namespaced del documento; este contrato nunca escribe si la revisión remota cambió de
// forma conflictiva. Los conflictos quedan marcados por documento: guardar otro documento no los
// limpia ni desbloquea `exportar()`; solo se cierran con `resolverConflicto(ruta, textoFinal)` o
// `descartarConflicto(ruta)` (o con un guardado exitoso posterior del propio documento).
import { Historial } from "./historial.js";
import { fusionar } from "./fusion.js";

export const ESTADOS_AUTOGUARDADO = Object.freeze([
  "inactivo", "pendiente", "guardando", "guardado", "error", "conflicto",
]);

// Cota de intentos de guardado por documento en una llamada a `vaciarAutoguardado`. Si el
// usuario sigue editando durante los guardados, el vaciado no encadena escrituras sin fin ni
// monopoliza otros documentos: al agotar la cota informa `estado: "pendiente"` por cada
// documento que sigue sucio o en vuelo, y el llamador no puede darlo por listo.
export const MAX_INTENTOS_VACIADO_POR_DOCUMENTO = 2;

const RE_CONTROL = /[\u0000-\u001f\u007f]/;
const OPCIONES = new Set([
  "proyectoId", "ventanaId", "leerRemoto", "escribir", "generarRevision",
  "programar", "cancelar", "debounceMs",
]);

function esObjetoPlano(valor) {
  return !!valor && typeof valor === "object" && !Array.isArray(valor);
}

function textoNoVacio(valor, campo, max = 1024) {
  if (typeof valor !== "string" || !valor.trim()) {
    throw new TypeError(campo + " debe ser texto no vacío.");
  }
  if (RE_CONTROL.test(valor)) throw new TypeError(campo + " contiene caracteres de control.");
  if (valor.length > max) throw new TypeError(campo + " es demasiado largo.");
  return valor;
}

function validarProyectoId(proyectoId) {
  return textoNoVacio(proyectoId, "proyectoId", 300);
}

function validarVentanaId(ventanaId) {
  return textoNoVacio(ventanaId, "ventanaId", 120);
}

function normalizarRuta(ruta) {
  if (typeof ruta !== "string" || ruta.length > 1024 || ruta.includes("\\") ||
      ruta.includes("\0") || RE_CONTROL.test(ruta) || !ruta.startsWith("/") ||
      ruta === "/" || ruta.endsWith("/")) {
    throw new TypeError("ruta debe ser una ruta absoluta de fichero.");
  }
  if (ruta.includes("//") || ruta.split("/").some((parte) => parte === "." || parte === "..")) {
    throw new TypeError("ruta debe estar normalizada y sin segmentos relativos.");
  }
  return ruta;
}

function normalizarRevision(valor) {
  if (typeof valor === "number") {
    if (!Number.isInteger(valor) || valor < 0) throw new TypeError("revision numérica inválida.");
    return String(valor);
  }
  if (typeof valor !== "string" || !valor.trim() || RE_CONTROL.test(valor) || valor.length > 256) {
    throw new TypeError("revision debe ser texto no vacío.");
  }
  return valor;
}

function normalizarTexto(valor) {
  if (typeof valor !== "string") throw new TypeError("texto debe ser una cadena.");
  return valor;
}

function normalizarPar(valor, campo) {
  if (!Array.isArray(valor) || valor.length !== 2 ||
      !valor.every((n) => Number.isSafeInteger(n) && n >= 0)) {
    throw new TypeError(campo + " debe ser [inicio, fin] con enteros no negativos.");
  }
  return Object.freeze([valor[0], valor[1]]);
}

function normalizarSeleccion(valor, texto, campo = "seleccion") {
  const par = normalizarPar(valor, campo);
  if (par[0] > par[1]) throw new TypeError(campo + " no puede estar invertida.");
  if (par[1] > texto.length) {
    throw new TypeError(campo + " no puede superar la longitud del texto (" + texto.length + ").");
  }
  return par;
}

function ajustarSeleccion(seleccion, texto) {
  const max = texto.length;
  const inicio = Math.min(seleccion[0], max);
  const fin = Math.min(Math.max(seleccion[1], inicio), max);
  return Object.freeze([inicio, fin]);
}

function normalizarDireccion(valor, seleccion) {
  if (!["none","forward","backward"].includes(valor))
    throw new TypeError("direccion debe ser none, forward o backward.");
  return seleccion[0] === seleccion[1] ? "none" : valor;
}

function congelarEstado(doc) {
  const nodo=doc.historial.nodos[doc.historial.actual];
  return Object.freeze({
    ruta: doc.ruta,
    tipo: doc.tipo,
    texto: doc.texto,
    guardado: doc.guardado,
    revision: doc.revision,
    sucio: doc.texto !== doc.guardado,
    puedeDeshacer: !!nodo?.p,
    puedeRehacer: !!nodo?.h.length,
    seleccion: Object.freeze([...doc.seleccion]),
    direccion: doc.direccion,
    scroll: Object.freeze([...doc.scroll]),
  });
}

export function nombreCanalProyecto(proyectoId) {
  return "apkc-studio:documentos:" + encodeURIComponent(validarProyectoId(proyectoId));
}

export function nombreBloqueoProyecto(proyectoId) {
  return "apkc-studio:proyecto:" + encodeURIComponent(validarProyectoId(proyectoId));
}

export function nombreBloqueoDocumento(proyectoId, ruta) {
  return nombreBloqueoProyecto(proyectoId) + ":documento:" +
    encodeURIComponent(normalizarRuta(ruta));
}

export function crearAlmacenDocumentos(entrada = {}) {
  if (!esObjetoPlano(entrada)) throw new TypeError("Las opciones del almacén deben ser un objeto.");
  for (const clave of Object.keys(entrada)) {
    if (!OPCIONES.has(clave)) throw new TypeError("Opción desconocida: " + clave + ".");
  }
  const proyectoId = validarProyectoId(entrada.proyectoId);
  const ventanaId = entrada.ventanaId === undefined ? "v1" : validarVentanaId(entrada.ventanaId);
  if (typeof entrada.leerRemoto !== "function") {
    throw new TypeError("leerRemoto debe ser una función.");
  }
  if (typeof entrada.escribir !== "function") throw new TypeError("escribir debe ser una función.");
  const leerRemoto = entrada.leerRemoto;
  const escribir = entrada.escribir;
  const debounceMs = entrada.debounceMs === undefined ? 800 : entrada.debounceMs;
  if (!Number.isFinite(debounceMs) || debounceMs < 0) {
    throw new TypeError("debounceMs debe ser un número no negativo.");
  }
  if (entrada.programar !== undefined && typeof entrada.programar !== "function") {
    throw new TypeError("programar debe ser una función.");
  }
  if (entrada.cancelar !== undefined && typeof entrada.cancelar !== "function") {
    throw new TypeError("cancelar debe ser una función.");
  }
  const programar = entrada.programar || ((fn, ms) => setTimeout(fn, ms));
  const cancelar = entrada.cancelar || ((id) => clearTimeout(id));
  let secuenciaRevision = 0;
  const generarRevision = entrada.generarRevision === undefined
    ? () => (globalThis.crypto?.randomUUID
      ? globalThis.crypto.randomUUID()
      : "rev-" + ventanaId + "-" + (++secuenciaRevision))
    : entrada.generarRevision;
  if (typeof generarRevision !== "function") {
    throw new TypeError("generarRevision debe ser una función.");
  }

  const docs = new Map();
  let pestanas = [];
  let activa = null;
  const temporizadores = new Map();
  let estadoAuto = Object.freeze({ estado: "inactivo", ruta: null, motivo: "" });

  function exigirDoc(ruta) {
    const r = normalizarRuta(ruta);
    const doc = docs.get(r);
    if (!doc) throw new Error("Documento no abierto: " + r + ".");
    return doc;
  }

  function cancelarTemporizador(ruta) {
    if (!temporizadores.has(ruta)) return;
    cancelar(temporizadores.get(ruta));
    temporizadores.delete(ruta);
  }

  function ponerEstado(estado, ruta, motivo = "") {
    estadoAuto = Object.freeze({ estado, ruta: ruta ?? null, motivo });
    return estadoAuto;
  }

  function remotoDeConflicto(remoto) {
    if (!remoto || typeof remoto !== "object" || Array.isArray(remoto)) return null;
    try {
      return Object.freeze({
        revision: normalizarRevision(remoto.revision),
        texto: normalizarTexto(remoto.texto),
      });
    } catch {
      return null;
    }
  }

  function marcarConflicto(doc, info) {
    doc.conflicto = Object.freeze({
      motivo: info.motivo || "conflicto pendiente",
      conflictos: Object.freeze([...(info.conflictos || [])]),
      base: info.base === undefined ? doc.guardado : info.base,
      local: info.local === undefined ? doc.texto : info.local,
      remoto: info.remoto || null,
    });
    return doc.conflicto;
  }

  function rutasEnConflicto() {
    return [...docs.values()].filter((d) => !!d.conflicto).map((d) => d.ruta).sort();
  }

  function programarAutoguardado(ruta) {
    cancelarTemporizador(ruta);
    ponerEstado("pendiente", ruta);
    const disparar = () => {
      temporizadores.delete(ruta);
      if (!docs.has(ruta)) return Promise.resolve();
      return guardar(ruta).catch((e) => {
        ponerEstado("error", ruta, String((e && e.message) || e));
      });
    };
    let id;
    try {
      id = programar(disparar, debounceMs);
    } catch (e) {
      ponerEstado("error", ruta, "no se pudo programar el autoguardado: " +
        String((e && e.message) || e));
      return;
    }
    temporizadores.set(ruta, id);
  }

  function sincronizarTrasEdicion(doc) {
    if (doc.texto === doc.guardado) {
      cancelarTemporizador(doc.ruta);
      if (estadoAuto.ruta === doc.ruta && estadoAuto.estado !== "guardando") {
        ponerEstado("inactivo", null);
      }
      return;
    }
    programarAutoguardado(doc.ruta);
  }

  function abrir({ ruta, texto = "", revision, tipo = "texto", activar: debeActivar = true } = {}) {
    const r = normalizarRuta(ruta);
    const t = normalizarTexto(texto);
    const rev = normalizarRevision(revision);
    if (tipo !== "texto") throw new TypeError("tipo debe ser \"texto\".");
    if (docs.has(r)) {
      if (debeActivar) activa = r;
      return congelarEstado(docs.get(r));
    }
    const doc = {
      ruta: r,
      tipo: "texto",
      texto: t,
      guardado: t,
      revision: rev,
      seleccion: Object.freeze([0, 0]),
      direccion: "none",
      scroll: Object.freeze([0, 0]),
      historial: Historial.crear(r, t),
      guardando: null,
      guardandoTexto: null,
      cerrado: false,
      conflicto: null,
    };
    docs.set(r, doc);
    pestanas = [...pestanas, r];
    if (debeActivar) activa = r;
    return congelarEstado(doc);
  }

  function cerrar(ruta, { forzar = false } = {}) {
    const r = normalizarRuta(ruta);
    const doc = docs.get(r);
    if (!doc) return Object.freeze({ ok: false, motivo: "no abierto", ruta: r });
    if (doc.guardando && forzar !== true) {
      return Object.freeze({ ok: false, motivo: "guardado en curso", ruta: r });
    }
    if (doc.conflicto && forzar !== true) {
      return Object.freeze({ ok: false, motivo: "conflicto pendiente", ruta: r });
    }
    if (doc.texto !== doc.guardado && forzar !== true) {
      return Object.freeze({ ok: false, motivo: "cambios sin guardar", ruta: r });
    }
    cancelarTemporizador(r);
    doc.cerrado = true;
    docs.delete(r);
    const indice = pestanas.indexOf(r);
    pestanas = pestanas.filter((p) => p !== r);
    if (activa === r) {
      activa = pestanas.length ? pestanas[Math.min(Math.max(indice, 0), pestanas.length - 1)] : null;
    }
    if (estadoAuto.ruta === r) ponerEstado("inactivo", null);
    return Object.freeze({
      ok: true, ruta: r, activa, pestanas: Object.freeze([...pestanas]),
    });
  }

  // Sólo estado de vista: un proveedor explícito ya confirmó el cambio
  // durable y revalidó bytes/revisión. No renombra ni escribe archivos.
  function remapearRutaLimpia(de,a,{revision,texto}={}) {
    const origen=normalizarRuta(de),destino=normalizarRuta(a),doc=docs.get(origen);
    if(!doc||docs.has(destino)||origen===destino||doc.guardando||doc.conflicto||
       doc.texto!==doc.guardado||temporizadores.has(origen)||
       doc.revision!==revision||doc.guardado!==texto)
      return Object.freeze({ok:false,motivo:"documento no remapeable"});
    docs.delete(origen);
    doc.ruta=destino;doc.historial.ruta=destino;
    docs.set(destino,doc);
    pestanas=pestanas.map(r=>r===origen?destino:r);
    if(activa===origen)activa=destino;
    if(estadoAuto.ruta===origen)ponerEstado(estadoAuto.estado,destino,estadoAuto.motivo);
    return Object.freeze({ok:true,estado:congelarEstado(doc)});
  }

  function activar(ruta) {
    const doc = exigirDoc(ruta);
    activa = doc.ruta;
    return congelarEstado(doc);
  }

  function estado(ruta) {
    const r = normalizarRuta(ruta);
    const doc = docs.get(r);
    return doc ? congelarEstado(doc) : null;
  }

  function listar() {
    return Object.freeze([...docs.keys()].sort().map((r) => congelarEstado(docs.get(r))));
  }

  function pestanasAbiertas() {
    return Object.freeze([...pestanas]);
  }

  function activaActual() {
    return activa;
  }

  function moverCursor(ruta, { seleccion, scroll, direccion } = {}) {
    const doc = exigirDoc(ruta);
    const par = seleccion === undefined ? doc.seleccion : normalizarSeleccion(seleccion, doc.texto);
    const vista = scroll === undefined ? doc.scroll : normalizarPar(scroll, "scroll");
    const sentido = normalizarDireccion(direccion ?? (seleccion === undefined ? doc.direccion : "none"), par);
    doc.seleccion = par; doc.scroll = vista; doc.direccion = sentido;
    return congelarEstado(doc);
  }

  function cambiarTexto(ruta, texto, opciones = {}) {
    const doc = exigirDoc(ruta);
    const nuevo = normalizarTexto(texto);
    const seleccion = opciones.seleccion === undefined
      ? ajustarSeleccion(doc.seleccion, nuevo)
      : normalizarSeleccion(opciones.seleccion, nuevo);
    const scroll = opciones.scroll === undefined
      ? doc.scroll : normalizarPar(opciones.scroll, "scroll");
    const direccion = normalizarDireccion(opciones.direccion ?? (opciones.seleccion === undefined ? doc.direccion : "none"), seleccion);
    if (nuevo === doc.texto) {
      doc.seleccion = seleccion;
      doc.direccion = direccion;
      doc.scroll = scroll;
      return congelarEstado(doc);
    }
    const autor=opciones.autor === undefined ? ventanaId : validarVentanaId(opciones.autor);
    const previo=opciones.antes !== undefined ? normalizarSeleccion(opciones.antes.seleccion, doc.texto) : doc.seleccion;
    const vista=opciones.antes !== undefined ? normalizarPar(opciones.antes.scroll, "scroll") : doc.scroll;
    const sentidoPrevio=normalizarDireccion(opciones.antes !== undefined ? (opciones.antes.direccion ?? "none") : doc.direccion, previo);
    const nodo=doc.historial.nodos[doc.historial.actual];
    nodo.a=[...previo]; nodo.s=[...vista]; nodo.dir=sentidoPrevio;
    Historial.agregar(doc.historial, nuevo, { autor, seleccion: [...seleccion], scroll: [...scroll], direccion });
    doc.texto = nuevo;
    doc.seleccion = seleccion;
    doc.direccion = direccion;
    doc.scroll = scroll;
    sincronizarTrasEdicion(doc);
    return congelarEstado(doc);
  }

  const lotes = new WeakMap();

  // Prepara un historial por archivo, sin publicar nada hasta validar el lote entero.
  // El consumidor ya comprobó las revisiones de disco bajo su candado de proyecto.
  // No se agenda autoguardado: aplicar un lote solo cambia borradores.
  function aplicarLoteBorradores(cambios) {
    if (!Array.isArray(cambios) || !cambios.length || cambios.length > 16) return null;
    const vistos = new Set(), preparados = [];
    for (const c of cambios) {
      const r = normalizarRuta(c.ruta), rev = normalizarRevision(c.revision);
      const antes = normalizarTexto(c.antes), despues = normalizarTexto(c.despues);
      const doc = docs.get(r);
      if (vistos.has(r) || antes === despues || (doc && (doc.guardando || doc.conflicto ||
          doc.revision !== rev || doc.texto !== antes || doc.guardado !== antes))) return null;
      vistos.add(r);
      const historial = doc ? structuredClone(doc.historial) : Historial.crear(r, antes);
      const inicial = historial.actual, seleccion = ajustarSeleccion(doc?.seleccion ?? [0,0], despues);
      const scroll = doc?.scroll ?? Object.freeze([0,0]);
      const anterior = doc?.seleccion ?? Object.freeze([0,0]);
      const direccionAnterior=doc?.direccion ?? "none", direccion=normalizarDireccion(direccionAnterior,seleccion);
      historial.nodos[inicial].a=[...anterior];
      historial.nodos[inicial].s=[...scroll]; historial.nodos[inicial].dir=direccionAnterior;
      const final = Historial.agregar(historial, despues, {autor:ventanaId, seleccion:[...seleccion], scroll:[...scroll],direccion});
      if (!final) return null;
      preparados.push({r,rev,antes,despues,doc,historial,inicial,final,seleccion,anterior,scroll,direccion,direccionAnterior});
    }
    const ticket = Object.freeze({archivos:preparados.length});
    for (const p of preparados) {
      if (!p.doc) {
        abrir({ruta:p.r,texto:p.antes,revision:p.rev,activar:!activa});
        p.doc=docs.get(p.r);
      }
      p.doc.historial=p.historial; p.doc.texto=p.despues;
      p.doc.seleccion=p.seleccion; p.doc.scroll=p.scroll; p.doc.direccion=p.direccion;
    }
    lotes.set(ticket, preparados);
    return ticket;
  }

  function loteVigente(preparados) {
    return !!preparados && preparados.every(p => docs.get(p.r) === p.doc &&
      !p.doc.conflicto && !p.doc.guardando && p.doc.revision === p.rev &&
      p.doc.guardado === p.antes && p.doc.texto === p.despues &&
      p.doc.historial.actual === p.final && p.doc.historial.nodos[p.inicial]);
  }
  function puedeDeshacerLote(ticket) { return loteVigente(lotes.get(ticket)); }

  function deshacerLoteBorradores(ticket) {
    const preparados=lotes.get(ticket);
    if (!loteVigente(preparados)) return false;
    for (const p of preparados) {
      // El padre es conocido y sigue vigente para todos los miembros del lote.
      Historial.deshacer(p.doc.historial);
      p.doc.texto=p.antes; p.doc.seleccion=p.anterior; p.doc.scroll=p.scroll; p.doc.direccion=p.direccionAnterior;
    }
    lotes.delete(ticket);
    return true;
  }

  function aplicarNodoHistorial(doc, nodo) {
    doc.texto = Historial.textoDe(doc.historial, doc.historial.actual);
    if (Array.isArray(nodo?.a)) {
      doc.seleccion = ajustarSeleccion(normalizarPar(nodo.a, "seleccion"), doc.texto);
    } else {
      doc.seleccion = ajustarSeleccion(doc.seleccion, doc.texto);
    }
    doc.direccion=normalizarDireccion(["none","forward","backward"].includes(nodo?.dir) ? nodo.dir : "none",doc.seleccion);
    if (Array.isArray(nodo?.s)) doc.scroll = normalizarPar(nodo.s, "scroll");
    sincronizarTrasEdicion(doc);
    return Object.freeze({ cambiado: true, ruta: doc.ruta, texto: doc.texto });
  }

  function deshacer(ruta) {
    const doc = exigirDoc(ruta);
    const nodo = Historial.deshacer(doc.historial);
    if (!nodo) return Object.freeze({ cambiado: false, ruta: doc.ruta, texto: doc.texto });
    return aplicarNodoHistorial(doc, nodo);
  }

  function rehacer(ruta) {
    const doc = exigirDoc(ruta);
    const nodo = Historial.rehacer(doc.historial);
    if (!nodo) return Object.freeze({ cambiado: false, ruta: doc.ruta, texto: doc.texto });
    return aplicarNodoHistorial(doc, nodo);
  }

  function iniciarGuardado(doc) {
    const r = doc.ruta;
    const textoAlIniciar = doc.texto;
    const revisionAlIniciar = doc.revision;
    const guardadoAlIniciar = doc.guardado;
    const vivo = () => docs.get(r) === doc && !doc.cerrado;
    const conflictoDuranteGuardado = (motivo) => {
      if (vivo()) {
        cancelarTemporizador(r);
        if (!doc.conflicto) marcarConflicto(doc, { motivo });
        ponerEstado("conflicto", r, motivo);
      }
      return Object.freeze({ ok: false, estado: "conflicto", motivo });
    };
    ponerEstado("guardando", r);
    const ejecutar = async () => {
      try {
        if (!vivo()) return Object.freeze({ ok: false, estado: "cerrado", motivo: "documento cerrado" });
        let remoto;
        try { remoto = await leerRemoto(r); }
        catch (e) {
          const motivo = "no se pudo leer el remoto: " + String((e && e.message) || e);
          if (vivo()) ponerEstado("error", r, motivo);
          return Object.freeze({ ok: false, estado: "error", motivo });
        }
        if (!vivo()) return Object.freeze({ ok: false, estado: "cerrado", motivo: "documento cerrado" });
        if (doc.revision !== revisionAlIniciar || doc.guardado !== guardadoAlIniciar) {
          return conflictoDuranteGuardado("el documento cambió mientras se leía el remoto");
        }
        if (remoto !== null && remoto !== undefined) {
          if (!esObjetoPlano(remoto)) {
            const motivo = "respuesta remota inválida";
            if (vivo()) ponerEstado("error", r, motivo);
            return Object.freeze({ ok: false, estado: "error", motivo });
          }
          remoto = Object.freeze({
            revision: normalizarRevision(remoto.revision),
            texto: normalizarTexto(remoto.texto),
          });
        } else {
          remoto = null;
        }
        let candidato = textoAlIniciar;
        let revisionEsperada = revisionAlIniciar;
        if (remoto && (remoto.revision !== revisionAlIniciar || remoto.texto !== guardadoAlIniciar)) {
          if (remoto.texto !== guardadoAlIniciar) {
            const fusion = fusionar(guardadoAlIniciar, textoAlIniciar, remoto.texto);
            if (fusion.estado === "conflicto") {
              if (vivo()) {
                cancelarTemporizador(r);
                marcarConflicto(doc, {
                  motivo: "conflicto con el remoto",
                  conflictos: fusion.conflictos || [],
                  base: guardadoAlIniciar, local: textoAlIniciar,
                  remoto: Object.freeze({ revision: remoto.revision, texto: remoto.texto }),
                });
                ponerEstado("conflicto", r, "conflicto con el remoto");
              }
              return Object.freeze({
                ok: false, estado: "conflicto", motivo: "conflicto con el remoto",
                conflictos: Object.freeze([...(fusion.conflictos || [])]),
                base: guardadoAlIniciar, local: textoAlIniciar, remoto: remoto.texto,
                revisionRemota: remoto.revision,
              });
            }
            candidato = fusion.texto;
          }
          revisionEsperada = remoto.revision;
        }
        if (!vivo()) return Object.freeze({ ok: false, estado: "cerrado", motivo: "documento cerrado" });
        if (doc.revision !== revisionAlIniciar || doc.guardado !== guardadoAlIniciar) {
          return conflictoDuranteGuardado("el documento cambió antes de escribir");
        }
        const nuevaRevision = normalizarRevision(await generarRevision({
          proyectoId, ventanaId, ruta: r, anterior: revisionAlIniciar,
          revisionRemota: remoto ? remoto.revision : null, texto: candidato,
        }));
        if (!vivo()) return Object.freeze({ ok: false, estado: "cerrado", motivo: "documento cerrado" });
        if (doc.revision !== revisionAlIniciar || doc.guardado !== guardadoAlIniciar) {
          return conflictoDuranteGuardado("el documento cambió antes de escribir");
        }
        let resultado;
        try {
          resultado = await escribir(r, candidato, Object.freeze({
            proyectoId, ventanaId, revision: nuevaRevision, revisionEsperada,
          }));
        } catch (e) {
          resultado = { ok: false, error: String((e && e.message) || e) };
        }
        if (!resultado || resultado.ok !== true) {
          const motivo = (resultado && (resultado.motivo || resultado.error)) || "escritura rechazada";
          if (resultado && resultado.conflicto) {
            if (vivo()) {
              cancelarTemporizador(r);
              marcarConflicto(doc, {
                motivo, base: guardadoAlIniciar, local: textoAlIniciar,
                remoto: remotoDeConflicto(resultado.remoto), conflictos: [],
              });
              ponerEstado("conflicto", r, motivo);
            }
            return Object.freeze({ ok: false, estado: "conflicto", motivo,
              remoto: resultado.remoto || null });
          }
          if (vivo()) ponerEstado("error", r, motivo);
          return Object.freeze({ ok: false, estado: "error", motivo });
        }
        if (!vivo()) return Object.freeze({ ok: false, estado: "cerrado", motivo: "documento cerrado" });
        if (doc.revision !== revisionAlIniciar || doc.guardado !== guardadoAlIniciar) {
          return conflictoDuranteGuardado("el documento cambió durante la escritura");
        }
        if (doc.texto === textoAlIniciar && candidato !== doc.texto) {
          Historial.agregar(doc.historial, candidato, {
            autor: ventanaId, seleccion: [...doc.seleccion], scroll: [...doc.scroll], direccion:doc.direccion,
          });
          doc.texto = candidato;
          doc.seleccion = ajustarSeleccion(doc.seleccion, candidato); doc.direccion=normalizarDireccion(doc.direccion,doc.seleccion);
        }
        doc.guardado = candidato;
        doc.revision = nuevaRevision;
        doc.conflicto = null;
        if (doc.texto === doc.guardado) {
          cancelarTemporizador(r);
          ponerEstado("guardado", r);
        } else {
          programarAutoguardado(r);
        }
        return Object.freeze({
          ok: true, estado: "guardado", revision: nuevaRevision,
          texto: candidato, fusionada: candidato !== textoAlIniciar,
        });
      } catch (e) {
        const motivo = String((e && e.message) || e);
        if (vivo()) ponerEstado("error", r, motivo);
        return Object.freeze({ ok: false, estado: "error", motivo });
      }
    };
    const promesa = Promise.resolve().then(ejecutar);
    doc.guardando = promesa;
    doc.guardandoTexto = textoAlIniciar;
    promesa.finally(() => {
      if (doc.guardando === promesa) {
        doc.guardando = null;
        doc.guardandoTexto = null;
      }
    }).catch(() => {});
    return promesa;
  }

  function guardar(ruta) {
    const doc = exigirDoc(ruta);
    if (doc.guardando) {
      if (doc.texto === doc.guardandoTexto) return doc.guardando;
      const previo = doc.guardando;
      return previo.then((resultadoPrevio) => {
        if (doc.cerrado || docs.get(doc.ruta) !== doc) {
          return Object.freeze({ ok: false, estado: "cerrado", motivo: "documento cerrado" });
        }
        if (doc.texto === doc.guardado) {
          if (resultadoPrevio && resultadoPrevio.ok === false) return resultadoPrevio;
          return Object.freeze({ ok: true, estado: "sin-cambios", revision: doc.revision });
        }
        return guardar(doc.ruta);
      });
    }
    if (doc.texto === doc.guardado) {
      if (doc.conflicto) {
        return Promise.resolve(Object.freeze({
          ok: false, estado: "conflicto",
          motivo: doc.conflicto.motivo || "conflicto pendiente",
          remoto: doc.conflicto.remoto || null,
        }));
      }
      cancelarTemporizador(doc.ruta);
      if (estadoAuto.estado === "pendiente" && estadoAuto.ruta === doc.ruta) {
        ponerEstado("inactivo", null);
      }
      return Promise.resolve(Object.freeze({
        ok: true, estado: "sin-cambios", revision: doc.revision,
      }));
    }
    return iniciarGuardado(doc);
  }

  function recibirRemoto(entrada = {}) {
    if (!esObjetoPlano(entrada)) throw new TypeError("La entrada remota debe ser un objeto.");
    for (const clave of Object.keys(entrada)) {
      if (!["ruta", "revision", "texto"].includes(clave)) {
        throw new TypeError("Campo remoto desconocido: " + clave + ".");
      }
    }
    const r = normalizarRuta(entrada.ruta);
    const revision = normalizarRevision(entrada.revision);
    const texto = normalizarTexto(entrada.texto);
    const doc = docs.get(r);
    if (!doc) return Object.freeze({ aplicado: false, motivo: "no abierto", ruta: r });
    if (doc.conflicto) {
      marcarConflicto(doc, {
        motivo: doc.conflicto.motivo, conflictos: doc.conflicto.conflictos,
        base: doc.conflicto.base, local: doc.conflicto.local,
        remoto: Object.freeze({ revision, texto }),
      });
      return Object.freeze({
        aplicado: false, conflicto: true, motivo: "conflicto pendiente de resolver", ruta: r,
      });
    }
    if (revision === doc.revision) {
      if (texto === doc.guardado) {
        return Object.freeze({ aplicado: false, motivo: "sin cambios", ruta: r });
      }
      cancelarTemporizador(r);
      marcarConflicto(doc, {
        motivo: "misma revisión con contenido distinto",
        remoto: Object.freeze({ revision, texto }), conflictos: [],
      });
      ponerEstado("conflicto", r, "misma revisión con contenido distinto");
      return Object.freeze({
        aplicado: false, conflicto: true, motivo: "misma revisión con contenido distinto", ruta: r,
      });
    }
    if (doc.texto === doc.guardado) {
      if (texto !== doc.texto) {
        Historial.agregar(doc.historial, texto, {
          autor: "remoto", seleccion: [...doc.seleccion], scroll: [...doc.scroll], direccion:doc.direccion,
        });
      }
      doc.texto = texto;
      doc.guardado = texto;
      doc.revision = revision;
      doc.seleccion = ajustarSeleccion(doc.seleccion, texto); doc.direccion=normalizarDireccion(doc.direccion,doc.seleccion);
      cancelarTemporizador(r);
      ponerEstado("inactivo", null);
      return Object.freeze({
        aplicado: true, fusion: false, ruta: r, texto, revision, sucio: false,
      });
    }
    const fusion = fusionar(doc.guardado, doc.texto, texto);
    if (fusion.estado === "conflicto") {
      cancelarTemporizador(r);
      marcarConflicto(doc, {
        motivo: "conflicto con el remoto", conflictos: fusion.conflictos || [],
        remoto: Object.freeze({ revision, texto }),
      });
      ponerEstado("conflicto", r, "conflicto con el remoto");
      return Object.freeze({
        aplicado: false, conflicto: true, ruta: r, motivo: "conflicto con el remoto",
        conflictos: Object.freeze([...(fusion.conflictos || [])]), texto: doc.texto,
      });
    }
    const fusionado = fusion.texto;
    if (fusionado !== doc.texto) {
      Historial.agregar(doc.historial, fusionado, {
        autor: "remoto", seleccion: [...doc.seleccion], scroll: [...doc.scroll], direccion:doc.direccion,
      });
      doc.texto = fusionado;
      doc.seleccion = ajustarSeleccion(doc.seleccion, fusionado); doc.direccion=normalizarDireccion(doc.direccion,doc.seleccion);
    }
    doc.guardado = texto;
    doc.revision = revision;
    if (doc.texto === doc.guardado) {
      cancelarTemporizador(r);
      ponerEstado("guardado", r);
    } else {
      programarAutoguardado(r);
    }
    return Object.freeze({
      aplicado: true, fusion: true, ruta: r, texto: doc.texto,
      revision: doc.revision, sucio: doc.texto !== doc.guardado,
    });
  }

  // Captura una intención explícita de descartar sin cerrar la pestaña.
  // Se entrega al adaptador para que relea la revisión guardada antes de
  // modificar el documento. Una respuesta tardía no descarta otra edición
  // ni una pestaña cerrada y abierta con la misma ruta.
  function prepararDescarte(ruta) {
    const r=normalizarRuta(ruta),doc=docs.get(r);
    if(!doc||doc.guardando||(!doc.conflicto&&doc.texto===doc.guardado))return null;
    const {texto,guardado,revision,conflicto,historial}=doc;
    const {actual,next}=historial;
    return remoto=>{
      if(docs.get(r)!==doc||doc.guardando||doc.texto!==texto||doc.guardado!==guardado||
        doc.revision!==revision||doc.conflicto!==conflicto||doc.historial!==historial||
        historial.actual!==actual||historial.next!==next)
        return Object.freeze({ok:false,ruta:r,motivo:"El documento cambió durante la lectura; no se descartó."});
      const nuevo=normalizarTexto(remoto.texto),rev=normalizarRevision(remoto.revision);
      const nuevoHistorial=Historial.crear(r,nuevo);
      cancelarTemporizador(r);
      // Como el antiguo cierre explícito, reinicia el historial del
      // borrador descartado. No cambia las demás pestañas ni su historial.
      doc.texto=nuevo;doc.guardado=nuevo;doc.revision=rev;doc.conflicto=null;
      doc.historial=nuevoHistorial;doc.seleccion=ajustarSeleccion(doc.seleccion,nuevo); doc.direccion=normalizarDireccion(doc.direccion,doc.seleccion);
      if(estadoAuto.ruta===r)ponerEstado("inactivo",null);
      return Object.freeze({ok:true,estado:"descartado",ruta:r,revision:rev,texto:nuevo});
    };
  }

  function descartarConflicto(ruta) {
    const doc = exigirDoc(ruta);
    if (doc.guardando) {
      return Object.freeze({ ok: false, motivo: "guardado en curso", ruta: doc.ruta });
    }
    if (!doc.conflicto) {
      return Object.freeze({ ok: false, motivo: "sin conflicto", ruta: doc.ruta });
    }
    const remoto = doc.conflicto.remoto;
    if (!remoto) {
      return Object.freeze({
        ok: false, motivo: "no hay texto remoto conocido para descartar", ruta: doc.ruta,
      });
    }
    const revision = normalizarRevision(remoto.revision);
    const texto = normalizarTexto(remoto.texto);
    if (texto !== doc.texto) {
      Historial.agregar(doc.historial, texto, {
        autor: "remoto", seleccion: [...doc.seleccion], scroll: [...doc.scroll], direccion:doc.direccion,
      });
    }
    doc.texto = texto;
    doc.guardado = texto;
    doc.revision = revision;
    doc.conflicto = null;
    doc.seleccion = ajustarSeleccion(doc.seleccion, texto); doc.direccion=normalizarDireccion(doc.direccion,doc.seleccion);
    cancelarTemporizador(doc.ruta);
    if (estadoAuto.ruta === doc.ruta) ponerEstado("inactivo", null);
    return Object.freeze({
      ok: true, estado: "descartado", ruta: doc.ruta, revision, texto,
    });
  }

  function resolverConflicto(ruta, textoFinal) {
    const doc = exigirDoc(ruta);
    if (doc.guardando) {
      return Object.freeze({ ok: false, motivo: "guardado en curso", ruta: doc.ruta });
    }
    if (!doc.conflicto) {
      return Object.freeze({ ok: false, motivo: "sin conflicto", ruta: doc.ruta });
    }
    const texto = normalizarTexto(textoFinal);
    const remoto = doc.conflicto.remoto;
    if (!remoto) {
      return Object.freeze({
        ok: false, motivo: "conflicto sin remoto conocido; hay que releer el remoto antes de resolver",
        ruta: doc.ruta,
      });
    }
    const revision = normalizarRevision(remoto.revision);
    doc.guardado = normalizarTexto(remoto.texto);
    doc.revision = revision;
    if (texto !== doc.texto) {
      Historial.agregar(doc.historial, texto, {
        autor: ventanaId, seleccion: [...doc.seleccion], scroll: [...doc.scroll], direccion:doc.direccion,
      });
      doc.texto = texto;
    }
    doc.seleccion = ajustarSeleccion(doc.seleccion, texto); doc.direccion=normalizarDireccion(doc.direccion,doc.seleccion);
    doc.conflicto = null;
    if (doc.texto === doc.guardado) {
      cancelarTemporizador(doc.ruta);
      if (estadoAuto.ruta === doc.ruta) ponerEstado("inactivo", null);
      return Object.freeze({
        ok: true, estado: "limpio", ruta: doc.ruta, texto: doc.texto,
        revision: doc.revision, sucio: false,
      });
    }
    programarAutoguardado(doc.ruta);
    return Object.freeze({
      ok: true, estado: "pendiente", ruta: doc.ruta, texto: doc.texto,
      revision: doc.revision, sucio: true,
    });
  }

  async function vaciarAutoguardado() {
    const resultados = [];
    const conflictosReportados = new Set();
    const rutasConError = new Set();
    const intentos = new Map();
    const docsOrdenados = () => [...docs.values()]
      .sort((a, b) => a.ruta < b.ruta ? -1 : a.ruta > b.ruta ? 1 : 0);
    const conRuta = (resultado, ruta) => {
      if (!resultado || typeof resultado !== "object" || resultado.ruta === ruta) return resultado;
      return Object.freeze({ ...resultado, ruta });
    };
    const reportarConflictos = () => {
      for (const doc of docsOrdenados()) {
        if (doc.cerrado || !doc.conflicto || conflictosReportados.has(doc.ruta)) continue;
        conflictosReportados.add(doc.ruta);
        resultados.push(Object.freeze({
          ok: false, estado: "conflicto", ruta: doc.ruta,
          motivo: doc.conflicto.motivo || "conflicto pendiente",
          remoto: doc.conflicto.remoto || null,
        }));
      }
    };
    let detenidoPorError = false;
    for (;;) {
      reportarConflictos();
      if (detenidoPorError) break;
      const pendientes = docsOrdenados().filter((d) =>
        !d.cerrado && !d.conflicto && (!!d.guardando || d.texto !== d.guardado));
      if (!pendientes.length) break;
      const doc = pendientes.find((d) =>
        (intentos.get(d.ruta) || 0) < MAX_INTENTOS_VACIADO_POR_DOCUMENTO);
      if (!doc) break;
      // Solo se cancela el temporizador del documento que se va a intentar: si la cota deja
      // pendiente a otro, su autosave programado sigue vivo para reintentarlo más tarde.
      cancelarTemporizador(doc.ruta);
      intentos.set(doc.ruta, (intentos.get(doc.ruta) || 0) + 1);
      const resultado = conRuta(await guardar(doc.ruta), doc.ruta);
      if (resultado.ok) {
        resultados.push(resultado);
        continue;
      }
      if (resultado.estado === "conflicto") continue;
      resultados.push(resultado);
      rutasConError.add(doc.ruta);
      detenidoPorError = true;
    }
    // Recolección final: todo conflicto o cambio pendiente debe verse aunque el vaciado se
    // haya detenido por un error o por agotar la cota de intentos.
    reportarConflictos();
    for (const doc of docsOrdenados()) {
      if (doc.cerrado || doc.conflicto || rutasConError.has(doc.ruta)) continue;
      if (!doc.guardando && doc.texto === doc.guardado) continue;
      if (resultados.some((r) => r.ruta === doc.ruta && r.estado === "pendiente")) continue;
      resultados.push(Object.freeze({
        ok: false, estado: "pendiente", ruta: doc.ruta,
        motivo: "quedaron cambios pendientes sin vaciar",
      }));
    }
    return Object.freeze(resultados);
  }

  function exportar() {
    const rutas = [...docs.keys()].sort();
    const guardando = rutas.filter((r) => !!docs.get(r).guardando);
    if (guardando.length) {
      return Object.freeze({
        ok: false, estado: "guardando", guardando: Object.freeze(guardando),
        motivo: "hay un guardado en curso",
      });
    }
    const enConflicto = rutasEnConflicto();
    if (enConflicto.length) {
      const principal = enConflicto[0];
      return Object.freeze({
        ok: false, estado: "conflicto", ruta: principal,
        rutas: Object.freeze(enConflicto),
        motivo: docs.get(principal).conflicto.motivo || "hay un conflicto pendiente",
      });
    }
    const sucios = rutas.filter((r) => {
      const doc = docs.get(r);
      return doc.texto !== doc.guardado;
    });
    if (sucios.length) {
      return Object.freeze({
        ok: false, estado: "sucio", sucios: Object.freeze(sucios),
        motivo: "hay documentos sin guardar",
      });
    }
    return Object.freeze({
      ok: true,
      proyectoId,
      ventanaId,
      pestanas: Object.freeze([...pestanas]),
      activa,
      documentos: Object.freeze(rutas.map((r) => {
        const doc = docs.get(r);
        return Object.freeze({
          ruta: r, revision: doc.revision, texto: doc.texto, tipo: doc.tipo,
          seleccion: Object.freeze([...doc.seleccion]),
          direccion: doc.direccion,
          scroll: Object.freeze([...doc.scroll]),
        });
      })),
    });
  }

  function estadoAutoguardado(ruta) {
    if (ruta !== undefined) {
      const r = normalizarRuta(ruta);
      const doc = docs.get(r);
      if (!doc) return Object.freeze({ estado: "inactivo", ruta: r, motivo: "" });
      if (doc.conflicto) {
        return Object.freeze({ estado: "conflicto", ruta: r, motivo: doc.conflicto.motivo });
      }
      if (doc.guardando) return Object.freeze({ estado: "guardando", ruta: r, motivo: "" });
      if (doc.texto !== doc.guardado) {
        return Object.freeze({ estado: "pendiente", ruta: r, motivo: "" });
      }
      if (estadoAuto.ruta === r && ["error", "guardado", "conflicto"].includes(estadoAuto.estado)) {
        if (estadoAuto.estado === "conflicto") {
          return Object.freeze({ estado: "inactivo", ruta: r, motivo: "" });
        }
        return estadoAuto;
      }
      return Object.freeze({ estado: "inactivo", ruta: r, motivo: "" });
    }
    const enConflicto = rutasEnConflicto();
    if (enConflicto.length) {
      const principal = enConflicto[0];
      return Object.freeze({
        estado: "conflicto", ruta: principal,
        motivo: docs.get(principal).conflicto.motivo || "conflicto pendiente",
      });
    }
    return estadoAuto;
  }

  return Object.freeze({
    proyectoId,
    ventanaId,
    abrir,
    cerrar,
    remapearRutaLimpia,
    activar,
    estado,
    listar,
    pestanas: pestanasAbiertas,
    activa: activaActual,
    moverCursor,
    aplicarLoteBorradores, puedeDeshacerLote, deshacerLoteBorradores,
    cambiarTexto,
    deshacer,
    rehacer,
    guardar,
    recibirRemoto,
    descartarConflicto,
    prepararDescarte,
    resolverConflicto,
    vaciarAutoguardado,
    exportar,
    estadoAutoguardado,
  });
}
