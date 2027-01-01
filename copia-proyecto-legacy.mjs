// Capa antes de la interfaz de Proyectos. Lee y copia únicamente el estado guardado de /proyecto.
// No cambia la pestaña activa, no vacía borradores y nunca retira el original.
import { crearAlmacenProyectos, crearIdentidadProyectoLegacy, RAIZ_PROYECTOS,
  validarIdentidadProyecto } from "./almacen-proyectos.mjs";
import { inspeccionarProyectoLegacy, migrarProyectoLegacy, leerCopiaVerificada } from "./migracion-proyectos.mjs";
import { nombreDeZip, zipDelArbol } from "./proyecto.js";
import { analizarXml } from "./android-diseno/vista-xml.mjs";

export const CANDADO_COPIA_LEGACY = "apkc-studio:/proyecto";
const VERSION = 1;
const DB = "apkc-studio-copias-proyecto";
const TABLA = "copias";

function error(codigo, mensaje) {
  return Object.assign(new Error(mensaje), { codigo });
}

const generacionValida = valor => typeof valor === "string" && /^[a-zA-Z0-9-]{1,128}$/.test(valor);
const huellaValida = valor => typeof valor === "string" && /^[a-f0-9]{64}$/.test(valor);
const claveDe = ({ generacion, huella }) => generacion + ":" + huella;

function registroValido(r) {
  if (!r || r.version !== VERSION || !generacionValida(r.generacion) ||
      !huellaValida(r.huella) || r.clave !== claveDe(r) ||
      !["pendiente", "lista"].includes(r.estado)) {
    throw error("REGISTRO_INVALIDO", "El registro de copias no es válido. No se modificó.");
  }
  const identidad = validarIdentidadProyecto(r.identidad);
  if (identidad.root !== RAIZ_PROYECTOS + "/" + identidad.id) {
    throw error("REGISTRO_INVALIDO", "La copia registrada no tiene una raíz canónica.");
  }
  return Object.freeze({ version: VERSION, clave: r.clave, generacion: r.generacion,
    huella: r.huella, estado: r.estado, identidad });
}

// La promesa solo resuelve al confirmar la transacción, no al éxito de put/add.
function operar(db, modo, trabajo) {
  return new Promise((resuelve, rechaza) => {
    const tx = modo === "readwrite" ? db.transaction(TABLA, modo, { durability: "strict" }) :
      db.transaction(TABLA, modo);
    let valor, causa;
    const abortar = e => { causa = e; tx.abort(); };
    tx.oncomplete = () => resuelve(valor);
    tx.onabort = () => rechaza(causa || tx.error || new DOMException("No se confirmó el registro de la copia.", "AbortError"));
    try {
      trabajo(tx.objectStore(TABLA), r => { valor = r; }, abortar);
    } catch (e) { abortar(e); }
  });
}

export async function abrirRegistroCopias({ indexedDB = globalThis.indexedDB } = {}) {
  if (!indexedDB) throw error("SIN_REGISTRO", "Este navegador no ofrece almacenamiento para registrar copias.");
  const db = await new Promise((resuelve, rechaza) => {
    const p = indexedDB.open(DB, VERSION);
    let bloqueada = false;
    p.onupgradeneeded = () => {
      if (bloqueada) { p.transaction.abort(); return; }
      const tabla = p.result.createObjectStore(TABLA, { keyPath: "clave" });
      tabla.createIndex("proyecto", "identidad.id", { unique: true });
    };
    p.onerror = () => rechaza(p.error);
    p.onblocked = () => {
      bloqueada = true;
      rechaza(error("REGISTRO_OCUPADO", "Otra pestaña está actualizando el registro de copias."));
    };
    p.onsuccess = () => { if (bloqueada) p.result.close(); else resuelve(p.result); };
  });
  db.onversionchange = () => db.close();

  function leer(pedir) {
    return operar(db, "readonly", (tabla, devolver, abortar) => {
      const p = pedir(tabla);
      p.onsuccess = () => {
        try { devolver(Array.isArray(p.result) ? p.result.map(registroValido) :
          p.result ? registroValido(p.result) : null); }
        catch (e) { abortar(e); }
      };
    });
  }
  return Object.freeze({
    obtener: clave => leer(tabla => tabla.get(clave)),
    listar: () => leer(tabla => tabla.getAll()),
    porProyecto: id => leer(tabla => tabla.index("proyecto").get(id)),
    reservar(registro) {
      const r = registroValido(registro);
      if (r.estado !== "pendiente") throw error("REGISTRO_INVALIDO", "Solo se pueden reservar copias pendientes.");
      return operar(db, "readwrite", tabla => { tabla.add(r); });
    },
    finalizar(esperado) {
      const r = registroValido(esperado);
      return operar(db, "readwrite", (tabla, devolver, abortar) => {
        const p = tabla.get(r.clave);
        p.onsuccess = () => {
          try {
            const previo = registroValido(p.result);
            if (r.estado !== "pendiente" || previo.estado !== "pendiente" ||
                JSON.stringify(previo) !== JSON.stringify(r)) {
              throw error("REGISTRO_CAMBIO", "La reserva de la copia cambió durante la operación.");
            }
            tabla.put({ ...previo, estado: "lista" });
          } catch (e) { abortar(e); }
        };
      });
    },
    cerrar: () => db.close(),
  });
}

// Consulta de una sola identidad, sin recuperar reservas o validar copias ajenas.
export async function obtenerCopiaLista(registro, id) {
  const valor = await registro.porProyecto(id);
  const r = valor ? registroValido(valor) : null;
  if (!r || r.estado !== "lista" || r.identidad.id !== id) {
    throw error("COPIA_NO_REGISTRADA", "No hay una copia lista con ese identificador.");
  }
  return r;
}

function comprobarDatosGuardados(xml, datos) {
  // Mismo parser disponible offline que usa Studio al guardar el manifiesto; no ejecuta XML.
  const raiz = analizarXml(xml);
  if (raiz.nombre !== "manifest" || !Object.hasOwn(raiz.atributos, "package")) {
    throw error("LEGACY_INVALIDO", "La copia necesita un AndroidManifest.xml guardado con package.");
  }
  if (!datos || Object.hasOwn(datos, "id") || Object.hasOwn(datos, "root") || Object.hasOwn(datos, "package")) {
    throw new TypeError("La copia deriva el paquete y asigna su propio UUID; no acepta id, root ni package.");
  }
  // Los ajustes restantes provienen del controlador del editor, pero no pueden contradecir
  // un minSdk/targetSdk explícito en el manifiesto guardado.
  const sdk = raiz.hijos.find(n => n.nombre === "uses-sdk");
  const ns = Object.entries(raiz.atributos).find(([k,v]) =>
    k.startsWith("xmlns:") && v === "http://schemas.android.com/apk/res/android");
  if (sdk && ns) {
    for (const [atributo, campo] of [["minSdkVersion","minSdk"], ["targetSdkVersion","targetSdk"]]) {
      const valor = sdk.atributos[ns[0].slice(6) + ":" + atributo];
      if (valor !== undefined && (!/^\d+$/.test(valor) || Number(valor) !== datos.build?.[campo])) {
        throw error("LEGACY_SDK_DISTINTO", "El SDK seleccionado no coincide con el manifiesto guardado.");
      }
    }
  }
  return { ...datos, package: raiz.atributos.package };
}

export function crearCopiaProyectoLegacy({
  fs, registro, generacionActual, locks = globalThis.navigator?.locks, generarId, ahora,
} = {}) {
  if (!locks || typeof locks.request !== "function") {
    throw error("SIN_CANDADO", "No hay candado compartido entre pestañas; no se puede copiar con seguridad.");
  }
  if (typeof generacionActual !== "function" ||
      !["obtener", "listar", "reservar", "finalizar"].every(k => typeof registro?.[k] === "function")) {
    throw new TypeError("La copia necesita registro persistente y generación del proyecto.");
  }
  const tickets = new WeakSet();
  const bloquear = f => locks.request(CANDADO_COPIA_LEGACY, { mode: "exclusive" }, f);
  const generacion = () => {
    const g = generacionActual();
    if (!generacionValida(g)) throw error("ORIGEN_DESCONOCIDO", "No se pudo comprobar qué proyecto está abierto.");
    return g;
  };

  async function preparar(datos) {
    return bloquear(async () => {
      const g = generacion();
      const foto = await inspeccionarProyectoLegacy(fs);
      if (g !== generacion()) throw error("LEGACY_CAMBIO", "El proyecto cambió antes de mostrar la confirmación.");
      const propuesta = crearIdentidadProyectoLegacy(comprobarDatosGuardados(foto.manifiesto,
        typeof datos === "function" ? datos(foto.manifiesto) : datos),
        { generarId, ahora }).identidad;
      const clave = claveDe({ generacion:g, huella:foto.huella });
      const previo = await registro.obtener(clave);
      const anterior = previo ? registroValido(previo) : null;
      const ticket = Object.freeze({
        clave, generacion:g, huella:foto.huella, bytes:foto.bytes, ficheros:foto.ficheros,
        directorios:foto.directorios, estado:anterior?.estado ?? "nueva",
        identidad:anterior?.identidad ?? propuesta,
      });
      tickets.add(ticket);
      return ticket;
    });
  }

  async function confirmar(ticket) {
    if (!tickets.has(ticket)) throw error("SIN_CONFIRMACION", "Primero revisa la copia de este proyecto.");
    return bloquear(async () => {
      if (ticket.generacion !== generacion()) throw error("LEGACY_CAMBIO", "Ya está abierto otro proyecto.");
      const foto = await inspeccionarProyectoLegacy(fs);
      if (ticket.generacion !== generacion() || foto.huella !== ticket.huella) {
        throw error("LEGACY_CAMBIO", "El proyecto guardado cambió. Vuelve a revisar la copia.");
      }
      const anterior = await registro.obtener(ticket.clave);
      if (anterior?.estado === "lista") {
        return Object.freeze({ estado:"ya-registrada", identidad:registroValido(anterior).identidad });
      }
      if (anterior && (ticket.identidad.nombre !== anterior.identidad?.nombre ||
          JSON.stringify(ticket.identidad.build) !== JSON.stringify(anterior.identidad?.build))) {
        throw error("CONFIRMACION_CAMBIO", "Otra pestaña preparó la copia con otros ajustes. Revísalos antes de continuar.");
      }
      const reserva = anterior ? registroValido(anterior) : registroValido({
        version:VERSION, clave:ticket.clave, generacion:ticket.generacion,
        huella:ticket.huella, estado:"pendiente", identidad:ticket.identidad,
      });
      if (!anterior) await registro.reservar(reserva);
      if (ticket.generacion !== generacion()) throw error("LEGACY_CAMBIO", "Ya está abierto otro proyecto.");
      // Tras un cierre/aborto de IDB, el mismo UUID preserva una copia verificada ya existente.
      // Si el destino es parcial o ajeno se informa el conflicto y nunca se sobrescribe.
      const resultado = await migrarProyectoLegacy({ fs, identidad:reserva.identidad,
        almacen:crearAlmacenProyectos(), huellaEsperada:ticket.huella });
      if (ticket.generacion !== generacion()) throw error("LEGACY_CAMBIO", "Ya está abierto otro proyecto.");
      await registro.finalizar(reserva);
      return Object.freeze({ estado:resultado.estado, identidad:resultado.identidad });
    });
  }

  async function listar() {
    return Object.freeze((await registro.listar()).map(registroValido)
      .filter(r => r.estado === "lista").map(r => r.identidad));
  }
  async function empaquetar(id) {
    return bloquear(async () => {
      const r = (await registro.listar()).map(registroValido)
        .find(r => r.estado === "lista" && r.identidad.id === id);
      if (!r) throw error("COPIA_NO_REGISTRADA", "La copia aún no está registrada.");
      const entradas = await leerCopiaVerificada({ fs, identidad:r.identidad, huella:r.huella });
      return Object.freeze({
        nombre: nombreDeZip(r.identidad.package),
        bytes: zipDelArbol(entradas),
      });
    });
  }
  return Object.freeze({ preparar, confirmar, listar, empaquetar });
}
