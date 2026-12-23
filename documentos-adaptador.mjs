// Adaptador de persistencia y coordinación para el almacén de documentos (A3.3-b).
//
// Enlaza `crearAlmacenDocumentos` con dependencias inyectadas: un FS con forma de hospedador
// (`refrescar`, `leer`, `escribir`), un registro compartido de revisiones (`leer`, `guardar`),
// candados namespaced por proyecto/documento y un canal namespaced por proyecto. No toca DOM ni
// OPFS directamente y se prueba con dobles en Node.
//
// Garantías:
// - Cada lectura o escritura del almacén ocurre bajo `nombreBloqueoDocumento(proyectoId, ruta)`.
//   Antes de leer o escribir se llama `fs.refrescar(ruta)` para no confiar en el espejo en
//   memoria del worker; un refresco, lectura o escritura inválida falla cerrado.
// - Después de escribir se releen los bytes desde disco y se exige que coincidan con el texto
//   antes de dar el guardado por bueno. Si no coincide, no se actualiza la revisión ni se emite
//   aviso y el almacén deja el documento sucio con estado de error.
// - Las revisiones llevan una huella del contenido (`<base>#<huella>`). Si el registro
//   compartido falta o quedó obsoleto respecto del contenido real en disco (por ejemplo, un
//   cambio externo sin marca de revisión), el adaptador detecta la discrepancia y deriva una
//   revisión de contenido; nunca trata como igual un texto distinto por una marca vieja.
// - `escribir` revalida justo antes de escribir la revisión esperada bajo el candado: si el
//   remoto existe con otra revisión devuelve conflicto con `{revision, texto}` sin sobrescribir,
//   aunque el texto coincida. Si el archivo existente desapareció de disco no se recrea: la
//   creación solo se permite si el documento se abrió con `crear: true`, y esa autorización se
//   consume al guardar (o al adoptar un remoto existente).
// - `recibirRemoto` y las notificaciones del canal releen el remoto fresco desde disco bajo el
//   candado en vez de confiar en el mensaje; las entregas se encolan por ruta y los avisos
//   propios, de otro proyecto o malformados se ignoran.
// - `descartarConflicto` y `resolverConflicto` releen el remoto actual bajo el candado.
//   `descartarConflicto` adopta explícitamente la copia remota fresca. `resolverConflicto`
//   exige `revisionMostrada` y solo aplica la decisión si coincide con la revisión fresca; si el
//   remoto cambió, actualiza el conflicto expuesto y devuelve `estado:"conflicto"` para exigir
//   una nueva decisión. Si no hay remoto legible, fallan sin mutar el documento.
import {
  crearAlmacenDocumentos, nombreCanalProyecto, nombreBloqueoDocumento,
} from "./documentos-proyecto.mjs";

const OPCIONES = new Set([
  "proyectoId", "ventanaId", "fs", "revisiones", "bloqueos", "crearCanal",
  "programar", "cancelar", "debounceMs", "generarRevision", "alError",
]);
const RE_CONTROL = /[\u0000-\u001f\u007f]/;
const SEPARADOR_HUELLA = "#";
const REVISION_CONTENIDO = "contenido";
const MAX_BASE_REVISION = 200;
const MAX_REVISION = 256;

function esObjetoPlano(valor) {
  return !!valor && typeof valor === "object" && !Array.isArray(valor);
}

function mensajeError(e) {
  return String((e && e.message) || e);
}

// Huella doble de 32 bits (FNV-1a + mezcla multiplicativa) sobre las unidades UTF-16 del texto.
// Es determinista en navegador y Node y basta para detectar que el contenido cambió respecto de
// la marca guardada; no es una huella criptográfica ni sustituye a SHA-256.
function huellaDeTexto(texto) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < texto.length; i++) {
    const unidad = texto.charCodeAt(i);
    h1 ^= unidad;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= unidad;
    h2 = Math.imul(h2, 0x85ebca6b);
    h1 = (h1 << 13) | (h1 >>> 19);
    h2 = (h2 << 17) | (h2 >>> 15);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") +
    (h2 >>> 0).toString(16).padStart(8, "0");
}

function sufijoHuella(texto) {
  return texto.length.toString(36) + "-" + huellaDeTexto(texto);
}

export function revisionConHuella(base, texto) {
  return base + SEPARADOR_HUELLA + sufijoHuella(texto);
}

function revisionVerificada(revision, texto) {
  if (typeof revision !== "string" || revision.length > MAX_REVISION) return null;
  const corte = revision.lastIndexOf(SEPARADOR_HUELLA);
  if (corte <= 0 || corte === revision.length - 1) return null;
  const base = revision.slice(0, corte);
  if (typeof base !== "string" || !base.trim() || base.length > MAX_BASE_REVISION ||
      RE_CONTROL.test(base)) return null;
  return revision.slice(corte + 1) === sufijoHuella(texto) ? revision : null;
}

function revisionDeContenido(texto) {
  return revisionConHuella(REVISION_CONTENIDO, texto);
}

function validarFs(fs) {
  if (!esObjetoPlano(fs)) throw new TypeError("fs debe ser un objeto con refrescar, leer y escribir.");
  for (const metodo of ["refrescar", "leer", "escribir"]) {
    if (typeof fs[metodo] !== "function") {
      throw new TypeError("fs." + metodo + " debe ser una función.");
    }
  }
}

function validarRevisiones(revisiones) {
  if (!esObjetoPlano(revisiones)) {
    throw new TypeError("revisiones debe ser un objeto con leer y guardar.");
  }
  for (const metodo of ["leer", "guardar"]) {
    if (typeof revisiones[metodo] !== "function") {
      throw new TypeError("revisiones." + metodo + " debe ser una función.");
    }
  }
}

// Serializa en el mismo ámbito cuando Web Locks no está disponible. Sin Web Locks no hay
// exclusión entre pestañas distintas, pero al menos dos adaptadores del mismo ámbito no se pisan.
const colasSinLocks = new Map();
function conMutexEnProceso(nombre, tarea) {
  const previa = colasSinLocks.get(nombre) || Promise.resolve();
  const ejecucion = previa.then(() => tarea());
  const cola = ejecucion.catch(() => {});
  colasSinLocks.set(nombre, cola);
  cola.finally(() => {
    if (colasSinLocks.get(nombre) === cola) colasSinLocks.delete(nombre);
  });
  return ejecucion;
}

function crearBloqueosNavegador() {
  return Object.freeze({
    pedir(nombre, tarea) {
      const locks = globalThis.navigator?.locks;
      if (locks && typeof locks.request === "function") {
        return locks.request(nombre, { mode: "exclusive" }, tarea);
      }
      return conMutexEnProceso(nombre, tarea);
    },
  });
}

function abrirCanalNavegador(nombre) {
  if (typeof globalThis.window === "undefined") return null;
  const Broadcast = globalThis.BroadcastChannel;
  if (typeof Broadcast !== "function") return null;
  const canal = new Broadcast(nombre);
  const oyentes = new Set();
  const alMensaje = (evento) => {
    const dato = evento?.data;
    for (const fn of [...oyentes]) {
      try { fn(dato); } catch (e) { /* un oyente no tumba a los demás */ }
    }
  };
  if (typeof canal.addEventListener === "function") {
    canal.addEventListener("message", alMensaje);
  } else {
    canal.onmessage = alMensaje;
  }
  return Object.freeze({
    enviar(mensaje) { canal.postMessage(mensaje); },
    escuchar(fn) {
      if (typeof fn !== "function") throw new TypeError("escuchar requiere una función.");
      oyentes.add(fn);
      return () => { oyentes.delete(fn); };
    },
    cerrar() {
      oyentes.clear();
      try { canal.removeEventListener?.("message", alMensaje); } catch (e) { /* ya cerrado */ }
      try { canal.onmessage = null; } catch (e) { /* ya cerrado */ }
      try { canal.close?.(); } catch (e) { /* ya cerrado */ }
    },
  });
}

function validarCanal(canal) {
  if (canal === null || canal === undefined) return null;
  if (typeof canal !== "object") throw new TypeError("crearCanal debe devolver un canal o null.");
  for (const metodo of ["enviar", "escuchar", "cerrar"]) {
    if (typeof canal[metodo] !== "function") {
      throw new TypeError("canal." + metodo + " debe ser una función.");
    }
  }
  return canal;
}

async function refrescarRuta(fs, ruta) {
  let respuesta;
  try { respuesta = await fs.refrescar(ruta); }
  catch (e) { throw new Error("No se pudo refrescar " + ruta + ": " + mensajeError(e)); }
  if (!respuesta || respuesta.tipo === "error") {
    throw new Error("No se pudo refrescar " + ruta + ": " +
      ((respuesta && respuesta.error) || "error de lectura"));
  }
  if (respuesta.tipo !== "refrescado") {
    throw new Error("No se pudo refrescar " + ruta + ": respuesta inválida (" +
      String(respuesta.tipo) + ")");
  }
}

function bytesDeLectura(lectura, ruta) {
  if (!lectura || typeof lectura !== "object") {
    throw new Error("Respuesta de lectura inválida para " + ruta + ".");
  }
  if (lectura.tipo === "error") {
    throw new Error("No se pudo leer " + ruta + ": " + (lectura.error || "error de lectura"));
  }
  if (lectura.tipo !== "contenido" ||
      !Object.prototype.hasOwnProperty.call(lectura, "bytes")) {
    throw new Error("Respuesta de lectura inválida para " + ruta + ": sin bytes de contenido.");
  }
  return lectura.bytes;
}

function textoDeBytes(bytes, ruta) {
  if (bytes === null) return null;
  let vista;
  if (bytes instanceof Uint8Array) {
    vista = bytes;
  } else if (bytes instanceof ArrayBuffer) {
    vista = new Uint8Array(bytes);
  } else if (ArrayBuffer.isView(bytes)) {
    vista = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  } else {
    throw new Error("Los bytes leídos de " + ruta + " no son binarios.");
  }
  try {
    // `ignoreBOM: true` conserva el U+FEFF inicial como carácter: el texto debe poder volver
    // a codificarse byte a byte sin perderlo al guardar.
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(vista);
  } catch (e) {
    throw new Error("Los bytes leídos de " + ruta + " no son UTF-8 válido.");
  }
}

// Codifica el texto y exige que el viaje de ida y vuelta no cambie nada (sin pérdida de BOM ni
// sustitución de surrogados sueltos). Si no se puede guardar sin pérdida, lanza antes de escribir.
function bytesUtf8Exactos(texto) {
  const bytes = new TextEncoder().encode(texto);
  let textoDeVuelta;
  try {
    textoDeVuelta = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch (e) {
    throw new Error("El texto no se puede codificar como UTF-8 sin pérdida.");
  }
  if (textoDeVuelta !== texto) {
    throw new Error("El texto contiene un surrogado suelto y no se puede guardar sin pérdida.");
  }
  return bytes;
}

function comprobarRespuestaEscritura(respuesta, ruta) {
  if (!respuesta || typeof respuesta !== "object") {
    throw new Error("Respuesta de escritura inválida para " + ruta + ".");
  }
  if (respuesta.tipo === "error") {
    throw new Error("No se pudo escribir " + ruta + ": " + (respuesta.error || "error de escritura"));
  }
  if (respuesta.ok === false) {
    throw new Error("No se pudo escribir " + ruta + ": " +
      (respuesta.motivo || respuesta.error || "escritura rechazada"));
  }
  if (respuesta.tipo !== "montado" && respuesta.ok !== true) {
    throw new Error("Respuesta de escritura inválida para " + ruta + ".");
  }
}

export function crearAdaptadorDocumentos(entrada = {}) {
  if (!esObjetoPlano(entrada)) {
    throw new TypeError("Las opciones del adaptador de documentos deben ser un objeto.");
  }
  for (const clave of Object.keys(entrada)) {
    if (!OPCIONES.has(clave)) throw new TypeError("Opción desconocida: " + clave + ".");
  }
  const { proyectoId } = entrada;
  if (typeof proyectoId !== "string" || !proyectoId.trim()) {
    throw new TypeError("proyectoId debe ser texto no vacío.");
  }
  const ventanaId = entrada.ventanaId === undefined
    ? (globalThis.crypto?.randomUUID
      ? "ventana-" + globalThis.crypto.randomUUID()
      : "ventana-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2))
    : entrada.ventanaId;
  if (typeof ventanaId !== "string" || !ventanaId.trim() || ventanaId.length > 120 ||
      RE_CONTROL.test(ventanaId)) {
    throw new TypeError("ventanaId debe ser texto no vacío y sin caracteres de control.");
  }
  validarFs(entrada.fs);
  validarRevisiones(entrada.revisiones);
  if (entrada.alError !== undefined && typeof entrada.alError !== "function") {
    throw new TypeError("alError debe ser una función.");
  }
  if (entrada.bloqueos !== undefined) {
    if (!esObjetoPlano(entrada.bloqueos) || typeof entrada.bloqueos.pedir !== "function") {
      throw new TypeError("bloqueos.pedir debe ser una función.");
    }
  }
  if (entrada.crearCanal !== undefined && typeof entrada.crearCanal !== "function") {
    throw new TypeError("crearCanal debe ser una función.");
  }
  if (entrada.generarRevision !== undefined && typeof entrada.generarRevision !== "function") {
    throw new TypeError("generarRevision debe ser una función.");
  }

  const fs = entrada.fs;
  const revisiones = entrada.revisiones;
  const bloqueos = entrada.bloqueos || crearBloqueosNavegador();
  const alError = entrada.alError;
  const reportarError = (e) => {
    if (alError) {
      try { alError(e); } catch (otro) { /* el reporte no tumba al adaptador */ }
      return;
    }
    try {
      globalThis.console?.warn?.("[apkc] documentos-adaptador: " + mensajeError(e));
    } catch (otro) { /* consola ausente o bloqueada */ }
  };

  let desconectado = false;
  let secuenciaBase = 0;
  const generarBase = entrada.generarRevision === undefined
    ? () => (globalThis.crypto?.randomUUID
      ? globalThis.crypto.randomUUID()
      : "rev-" + ventanaId + "-" + (++secuenciaBase))
    : entrada.generarRevision;

  async function generarRevision(datos = {}) {
    const base = await generarBase(datos);
    if (typeof base !== "string" || !base.trim() || base.length > MAX_BASE_REVISION ||
        RE_CONTROL.test(base)) {
      throw new Error("generarRevision devolvió una revisión base inválida.");
    }
    if (typeof datos.texto !== "string") {
      throw new Error("generarRevision requiere el texto a guardar.");
    }
    return revisionConHuella(base, datos.texto);
  }

  function conBloqueoDocumento(ruta, tarea) {
    const nombre = nombreBloqueoDocumento(proyectoId, ruta);
    return Promise.resolve(bloqueos.pedir(nombre, tarea));
  }

  async function revisionGuardada(ruta, texto) {
    let guardada = null;
    try { guardada = await revisiones.leer(ruta); }
    catch (e) { reportarError(e); }
    const verificada = revisionVerificada(guardada, texto);
    return verificada || revisionDeContenido(texto);
  }

  async function leerRemotoSinBloqueo(ruta) {
    await refrescarRuta(fs, ruta);
    const lectura = await fs.leer(ruta);
    const bytes = bytesDeLectura(lectura, ruta);
    if (bytes === null) return null;
    const texto = textoDeBytes(bytes, ruta);
    const revision = await revisionGuardada(ruta, texto);
    return Object.freeze({ revision, texto });
  }

  async function escribirRevision(ruta, revision) {
    try { await revisiones.guardar(ruta, revision); }
    catch (e) { reportarError(e); }
  }

  async function escribirRemoto(ruta, texto, meta) {
    if (typeof texto !== "string") throw new Error("El texto a escribir debe ser una cadena.");
    if (!meta || typeof meta.revision !== "string" || typeof meta.revisionEsperada !== "string") {
      throw new Error("Metadatos de escritura inválidos para " + ruta + ".");
    }
    if (almacen.estadoAutoguardado(ruta).estado === "conflicto") {
      // Barrera de conflicto: ni el autoguardado ni un reintento interno pueden escribir
      // mientras exista un conflicto sin resolver/descartar explícitamente.
      return Object.freeze({
        ok: false, estado: "conflicto", ruta,
        motivo: "conflicto pendiente; no se escribe hasta resolverlo o descartarlo",
      });
    }
    const rechazoConflicto = () => Object.freeze({
      ok: false, estado: "conflicto", ruta,
      motivo: "conflicto pendiente; no se escribe hasta resolverlo o descartarlo",
    });
    const hayConflicto = () => almacen.estadoAutoguardado(ruta).estado === "conflicto";
    // Se valida el viaje UTF-8 antes de tocar el disco: nada de escribir bytes ya sustituidos
    // para descubrirlo en la verificación posterior.
    const bytesNuevos = bytesUtf8Exactos(texto);
    let aviso = null;
    const resultado = await conBloqueoDocumento(ruta, async () => {
      // La cola del candado puede haber ejecutado otra operación que estableció un conflicto
      // después del chequeo inicial: se revalida bajo el candado antes de cada paso y antes
      // de escribir, conservando el detalle del conflicto ajeno.
      if (hayConflicto()) return rechazoConflicto();
      await refrescarRuta(fs, ruta);
      if (hayConflicto()) return rechazoConflicto();
      const lectura = await fs.leer(ruta);
      if (hayConflicto()) return rechazoConflicto();
      const bytesActuales = bytesDeLectura(lectura, ruta);
      if (bytesActuales === null) {
        if (!creacionesAutorizadas.has(ruta)) {
          return Object.freeze({
            ok: false, noExiste: true, ruta,
            motivo: "el archivo remoto no existe y la creación no está autorizada; " +
              "abre el documento con crear:true para crearlo",
          });
        }
      } else {
        const textoActual = textoDeBytes(bytesActuales, ruta);
        const revisionActual = await revisionGuardada(ruta, textoActual);
        if (creacionesAutorizadas.has(ruta)) {
          // La autorización de creación exige ausencia bajo candado: si otra ventana creó el
          // archivo (aunque sea vacío) antes de esta escritura, no se sobrescribe ni se adopta
          // su revisión adelantada.
          creacionesAutorizadas.delete(ruta);
          return Object.freeze({
            ok: false, conflicto: true,
            motivo: "la ruta remota apareció antes de crear el documento",
            remoto: Object.freeze({ revision: revisionActual, texto: textoActual }),
          });
        }
        if (revisionActual !== meta.revisionEsperada) {
          return Object.freeze({
            ok: false, conflicto: true,
            motivo: "la revisión remota cambió antes de escribir",
            remoto: Object.freeze({ revision: revisionActual, texto: textoActual }),
          });
        }
      }
      if (hayConflicto()) return rechazoConflicto();
      const versionado=typeof fs.escribirVersionado==="function";
      const respuesta = versionado
        ? await fs.escribirVersionado(ruta, bytesNuevos, Object.freeze({...meta}))
        : await fs.escribir(ruta, bytesNuevos);
      if (hayConflicto()) return rechazoConflicto();
      comprobarRespuestaEscritura(respuesta, ruta);
      // La copia en memoria del worker no es prueba: se relee del disco lo recién escrito.
      await refrescarRuta(fs, ruta);
      if (hayConflicto()) return rechazoConflicto();
      const verificacion = await fs.leer(ruta);
      if (hayConflicto()) return rechazoConflicto();
      const bytesVerificados = bytesDeLectura(verificacion, ruta);
      if (bytesVerificados === null) {
        throw new Error("La verificación no encontró " + ruta + " después de escribir.");
      }
      const textoVerificado = textoDeBytes(bytesVerificados, ruta);
      if (textoVerificado !== texto) {
        throw new Error("Los bytes escritos en " + ruta + " no coinciden con el texto.");
      }
      if(versionado && await revisionGuardada(ruta,textoVerificado)!==meta.revision) {
        throw new Error("La revisión versionada no coincide con el guardado confirmado.");
      }
      await escribirRevision(ruta, meta.revision);
      // La creación ya existe en disco: si luego desaparece, no se recrea sin nueva autorización.
      creacionesAutorizadas.delete(ruta);
      aviso = Object.freeze({
        tipo: "guardado", proyectoId, origen: ventanaId, ruta, revision: meta.revision,
      });
      return Object.freeze({ ok: true });
    });
    if (resultado && resultado.ok === true && aviso && !desconectado) emitir(aviso);
    return resultado;
  }

  const almacen = crearAlmacenDocumentos({
    proyectoId,
    ventanaId,
    leerRemoto: (ruta) => conBloqueoDocumento(ruta, () => leerRemotoSinBloqueo(ruta)),
    escribir: escribirRemoto,
    programar: entrada.programar,
    cancelar: entrada.cancelar,
    debounceMs: entrada.debounceMs,
    generarRevision,
  });

  // Rutas abiertas con `crear: true` mientras sigan sin un remoto guardado/adoptado. Abrir un
  // documento existente (sin `crear`) no autoriza a recrearlo si desaparece del disco.
  const creacionesAutorizadas = new Set();

  function abrir(opciones = {}) {
    if (!esObjetoPlano(opciones)) {
      throw new TypeError("Las opciones de abrir deben ser un objeto.");
    }
    if (opciones.crear !== undefined && typeof opciones.crear !== "boolean") {
      throw new TypeError("crear debe ser booleano.");
    }
    const crear = opciones.crear === true;
    const resto = { ...opciones };
    delete resto.crear;
    const yaAbierto = almacen.estado(resto.ruta) !== null;
    const estadoDoc = almacen.abrir(resto);
    if (!yaAbierto) {
      if (crear) creacionesAutorizadas.add(resto.ruta);
      else creacionesAutorizadas.delete(resto.ruta);
    }
    return estadoDoc;
  }

  function cerrar(ruta, opciones = {}) {
    const resultado = almacen.cerrar(ruta, opciones);
    if (resultado && resultado.ok === true) creacionesAutorizadas.delete(ruta);
    return resultado;
  }

  async function remapearRutaLimpia(de,a) {
    // El huésped opt-in mantiene la exclusión de sesión y el proveedor
    // durable ya cambió la ruta. No se llama durante guardado ni creación.
    if(fs.remapeoVersionado!==true)return {ok:false,motivo:"proveedor sin remapeo versionado"};
    const doc=almacen.estado(de);
    if(!doc||creacionesAutorizadas.has(de)||creacionesAutorizadas.has(a)||
       doc.sucio||["guardando","conflicto","pendiente"].includes(almacen.estadoAutoguardado(de).estado))
      return {ok:false,motivo:"documento ocupado"};
    if(await leerDocumento(de)!==null)return {ok:false,motivo:"origen todavía existe"};
    const remoto=await leerDocumento(a);
    if(!remoto||remoto.revision!==doc.revision||remoto.texto!==doc.guardado)
      return {ok:false,motivo:"destino no verificado"};
    return almacen.remapearRutaLimpia(de,a,remoto);
  }

  async function guardar(ruta) {
    const estadoDoc = almacen.estado(ruta);
    if (!estadoDoc) return almacen.guardar(ruta);
    const autoPrevio = almacen.estadoAutoguardado(ruta);
    if (autoPrevio.estado === "conflicto") {
      return Object.freeze({
        ok: false, estado: "conflicto", ruta,
        motivo: autoPrevio.motivo || "conflicto pendiente; resuélvelo o descártalo explícitamente",
      });
    }
    const resultado = await almacen.guardar(ruta);
    if (resultado && resultado.ok === false && resultado.estado !== "conflicto") {
      const autoPost = almacen.estadoAutoguardado(ruta);
      if (autoPost.estado === "conflicto") {
        return Object.freeze({
          ...resultado, estado: "conflicto", ruta,
          motivo: autoPost.motivo || resultado.motivo || "conflicto pendiente",
        });
      }
    }
    return resultado;
  }

  const nombreCanal = nombreCanalProyecto(proyectoId);
  const canal = entrada.crearCanal === undefined
    ? abrirCanalNavegador(nombreCanal)
    : validarCanal(entrada.crearCanal(nombreCanal));
  let cancelarEscucha = null;

  function emitir(mensaje) {
    if (!canal || desconectado) return;
    try {
      const respuesta = canal.enviar(mensaje);
      if (respuesta && typeof respuesta.then === "function") {
        respuesta.catch((e) => reportarError(e));
      }
    } catch (e) { reportarError(e); }
  }

  async function leerDocumento(ruta) {
    const leido = await conBloqueoDocumento(ruta, () => leerRemotoSinBloqueo(ruta));
    if (leido === null) return null;
    return Object.freeze({ ruta, texto: leido.texto, revision: leido.revision });
  }

  // El anfitrión proporciona el candado que comparte con TODOS sus guardados
  // y con las mutaciones del proyecto. No se toman candados de archivo anidados.
  async function conInstantaneaGuardada(rutas, conBloqueoProyecto, usar) {
    if (!Array.isArray(rutas) || !rutas.length || rutas.length>16) throw new Error("Lote inválido.");
    return conBloqueoProyecto(async () => {
      const lecturas=new Map();
      for (const ruta of rutas) {
        const leido=await leerRemotoSinBloqueo(ruta);
        if (leido) lecturas.set(ruta,Object.freeze({ruta,...leido}));
      }
      return usar(r=>lecturas.get(r));
    });
  }

  const colaRemoto = new Map();
  function encolarRemoto(ruta, tarea) {
    const previo = colaRemoto.get(ruta) || Promise.resolve();
    const actual = previo.then(tarea);
    const limpio = actual.catch(() => {});
    colaRemoto.set(ruta, limpio);
    limpio.finally(() => {
      if (colaRemoto.get(ruta) === limpio) colaRemoto.delete(ruta);
    });
    return actual;
  }

  async function aplicarRemotoFresco(ruta) {
    const estadoActual = almacen.estado(ruta);
    if (!estadoActual) {
      return Object.freeze({ aplicado: false, motivo: "no abierto", ruta });
    }
    return conBloqueoDocumento(ruta, async () => {
      const remoto = await leerRemotoSinBloqueo(ruta);
      if (remoto === null) {
        return Object.freeze({ aplicado: false, motivo: "sin remoto", ruta });
      }
      const recibido = almacen.recibirRemoto({
        ruta, revision: remoto.revision, texto: remoto.texto,
      });
      if (recibido && recibido.aplicado === true) creacionesAutorizadas.delete(ruta);
      return recibido;
    });
  }

  function esAvisoValido(mensaje) {
    if (!esObjetoPlano(mensaje)) return false;
    if (mensaje.tipo !== "guardado" || mensaje.proyectoId !== proyectoId) return false;
    if (typeof mensaje.origen !== "string" || !mensaje.origen || mensaje.origen === ventanaId) {
      return false;
    }
    if (typeof mensaje.ruta !== "string") return false;
    try { nombreBloqueoDocumento(proyectoId, mensaje.ruta); } catch (e) { return false; }
    if (typeof mensaje.revision !== "string" || !mensaje.revision.trim() ||
        mensaje.revision.length > MAX_REVISION) {
      return false;
    }
    return true;
  }

  function recibirRemoto(mensaje = {}) {
    if (!esObjetoPlano(mensaje) || typeof mensaje.ruta !== "string") {
      throw new TypeError("El aviso remoto debe ser un objeto con ruta.");
    }
    const ruta = mensaje.ruta;
    nombreBloqueoDocumento(proyectoId, ruta);
    return encolarRemoto(ruta, () => aplicarRemotoFresco(ruta));
  }

  if (canal) {
    cancelarEscucha = canal.escuchar((mensaje) => {
      if (desconectado || !esAvisoValido(mensaje)) return;
      const ruta = mensaje.ruta;
      encolarRemoto(ruta, () => {
        if (desconectado) {
          return Promise.resolve(Object.freeze({ aplicado: false, motivo: "desconectado", ruta }));
        }
        return aplicarRemotoFresco(ruta);
      }).catch((e) => reportarError(e));
    });
    if (cancelarEscucha !== undefined && typeof cancelarEscucha !== "function") {
      cancelarEscucha = null;
    }
  }

  async function leerRemotoActualParaConflicto(ruta) {
    try { return await leerRemotoSinBloqueo(ruta); }
    catch (e) { return { error: e }; }
  }

  // Sólo adoptar una versión guardada verificada. Si no existe o falla
  // la lectura, la intención capturada no se ejecuta y el borrador queda.
  async function descartarBorrador(ruta) {
    const descartar=almacen.prepararDescarte(ruta);
    if(!descartar)return Object.freeze({ok:false,ruta,motivo:"No hay un borrador disponible para descartar."});
    return conBloqueoDocumento(ruta,async()=>{
      const remoto=await leerRemotoActualParaConflicto(ruta);
      if(remoto?.error)return Object.freeze({ok:false,ruta,motivo:"No se pudo leer la versión guardada; no se descartó."});
      if(remoto===null)return Object.freeze({ok:false,ruta,motivo:"No existe una versión guardada; no se descartó."});
      const resultado=descartar(remoto);
      if(resultado.ok)creacionesAutorizadas.delete(ruta);
      return resultado;
    });
  }

  async function descartarConflicto(ruta) {
    const estadoActual = almacen.estado(ruta);
    if (!estadoActual) return Object.freeze({ ok: false, motivo: "no abierto", ruta });
    if (almacen.estadoAutoguardado(ruta).estado !== "conflicto") {
      const directo = almacen.descartarConflicto(ruta);
      if (directo && directo.ok === true) creacionesAutorizadas.delete(ruta);
      return directo;
    }
    const resultado = await conBloqueoDocumento(ruta, async () => {
      const remoto = await leerRemotoActualParaConflicto(ruta);
      if (remoto && remoto.error) {
        return Object.freeze({
          ok: false, ruta,
          motivo: "no se pudo leer el remoto actual: " + mensajeError(remoto.error),
        });
      }
      if (remoto === null) {
        return Object.freeze({
          ok: false, ruta, motivo: "no hay remoto actual para descartar el conflicto",
        });
      }
      if (!almacen.estado(ruta)) {
        return Object.freeze({ ok: false, motivo: "no abierto", ruta });
      }
      if (almacen.estadoAutoguardado(ruta).estado !== "conflicto") {
        const directo = almacen.descartarConflicto(ruta);
        if (directo && directo.ok === true) creacionesAutorizadas.delete(ruta);
        return directo;
      }
      if (almacen.exportar().estado === "guardando") {
        return Object.freeze({ ok: false, ruta, motivo: "guardado en curso" });
      }
      almacen.recibirRemoto({ ruta, revision: remoto.revision, texto: remoto.texto });
      const adoptado = almacen.descartarConflicto(ruta);
      if (adoptado && adoptado.ok === true) creacionesAutorizadas.delete(ruta);
      return adoptado;
    });
    return resultado;
  }

  async function resolverConflicto(ruta, textoFinal, revisionMostrada) {
    const estadoActual = almacen.estado(ruta);
    if (!estadoActual) return Object.freeze({ ok: false, motivo: "no abierto", ruta });
    if (typeof textoFinal !== "string") {
      throw new TypeError("textoFinal debe ser una cadena.");
    }
    if (typeof revisionMostrada !== "string" || !revisionMostrada.trim() ||
        revisionMostrada.length > 256 || RE_CONTROL.test(revisionMostrada)) {
      throw new TypeError("revisionMostrada debe ser la revisión mostrada del conflicto.");
    }
    if (almacen.estadoAutoguardado(ruta).estado !== "conflicto") {
      return almacen.resolverConflicto(ruta, textoFinal);
    }
    const resultado = await conBloqueoDocumento(ruta, async () => {
      const remoto = await leerRemotoActualParaConflicto(ruta);
      if (remoto && remoto.error) {
        return Object.freeze({
          ok: false, ruta,
          motivo: "no se pudo leer el remoto actual: " + mensajeError(remoto.error),
        });
      }
      if (remoto === null) {
        return Object.freeze({
          ok: false, ruta, motivo: "no hay remoto actual para resolver el conflicto",
        });
      }
      if (!almacen.estado(ruta)) {
        return Object.freeze({ ok: false, motivo: "no abierto", ruta });
      }
      if (almacen.estadoAutoguardado(ruta).estado !== "conflicto") {
        return almacen.resolverConflicto(ruta, textoFinal);
      }
      if (almacen.exportar().estado === "guardando") {
        return Object.freeze({ ok: false, ruta, motivo: "guardado en curso" });
      }
      if (remoto.revision !== revisionMostrada) {
        // El usuario decidió sobre una revisión antigua del conflicto: se expone el remoto
        // fresco y se exige nueva decisión, sin aplicar el texto elegido ni programar guardado.
        almacen.recibirRemoto({ ruta, revision: remoto.revision, texto: remoto.texto });
        return Object.freeze({
          ok: false, estado: "conflicto", ruta,
          motivo: "la revisión remota cambió desde la mostrada; decide de nuevo con el " +
            "conflicto actualizado",
          remoto: Object.freeze({ revision: remoto.revision, texto: remoto.texto }),
        });
      }
      almacen.recibirRemoto({ ruta, revision: remoto.revision, texto: remoto.texto });
      return almacen.resolverConflicto(ruta, textoFinal);
    });
    if (resultado && resultado.ok === true) creacionesAutorizadas.delete(ruta);
    return resultado;
  }

  function desconectar() {
    if (desconectado) return;
    desconectado = true;
    if (typeof cancelarEscucha === "function") {
      try { cancelarEscucha(); } catch (e) { reportarError(e); }
      cancelarEscucha = null;
    }
    if (canal) {
      try { canal.cerrar(); } catch (e) { reportarError(e); }
    }
  }

  return Object.freeze({
    proyectoId,
    ventanaId,
    conInstantaneaGuardada,
    aplicarLoteBorradores: almacen.aplicarLoteBorradores,
    puedeDeshacerLote: almacen.puedeDeshacerLote,
    deshacerLoteBorradores: almacen.deshacerLoteBorradores,
    leerDocumento,
    guardar,
    vaciarAutoguardado: almacen.vaciarAutoguardado,
    recibirRemoto,
    descartarConflicto,
    descartarBorrador,
    resolverConflicto,
    desconectar,
    abrir,
    cerrar,
    remapearRutaLimpia,
    activar: almacen.activar,
    estado: almacen.estado,
    listar: almacen.listar,
    pestanas: almacen.pestanas,
    activa: almacen.activa,
    moverCursor: almacen.moverCursor,
    cambiarTexto: almacen.cambiarTexto,
    deshacer: almacen.deshacer,
    rehacer: almacen.rehacer,
    exportar: almacen.exportar,
    estadoAutoguardado: almacen.estadoAutoguardado,
  });
}
