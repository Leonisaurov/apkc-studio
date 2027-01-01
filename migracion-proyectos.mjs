// Contrato puro de migración no destructiva del proyecto legacy `/proyecto` al almacén de
// proyectos con raíz UUID `/proyectos/<uuid>`. No toca DOM ni OPFS directamente: recibe un
// adaptador de FS con la misma forma que el hospedador (`refrescar`, `arbol`, `leer`, `escribir`,
// `limpiar`) y un almacén creado con `crearAlmacenProyectos`.
//
// Garantías:
// - `/proyecto` no se modifica ni se borra durante la migración; solo `retirarProyectoLegacy`
//   puede borrarlo con autorización explícita. La retirada requiere del adaptador una operación
//   `renombrarAtomico(de, a)` real (rename atómico en el mismo almacenamiento, exclusivo sin
//   sobrescritura, que mueve el subárbol completo o deja el origen intacto). NO debe conectarse
//   al `renombrar` genérico de `fs-fragmento.js`, que copia/escribe y después borra y no es
//   atómico ni seguro ante carreras. La retirada aparta `/proyecto` con esa operación, verifica
//   la copia apartada byte a byte contra el destino y la restaura si cambió durante el proceso;
//   solo borra la copia cuando coincide.
// - Toda lectura de árbol o bytes se hace después de `refrescar` la ruta, para no confiar en la
//   copia en memoria del worker; se releen origen y destino antes de registrar el proyecto.
// - Un destino existente con contenido distinto, una raíz solapada o un id ya registrado con otra
//   identidad falla cerrado sin sobrescribir. Si falla la escritura, cuota o verificación, se
//   revierte solo el destino nuevo si su contenido releído del disco sigue siendo exactamente el
//   escrito por esta migración (o marcadores `.keep` propios); si otra pestaña añadió o modificó
//   algo, no se borra ningún dato ajeno y se informa `restaurado: false`.
// - El llamador debe ejecutar la migración bajo el candado de OPFS (`conBloqueo`); este contrato
//   puro no crea el candado.
import {
  ORIGEN_LEGACY_PROYECTO, RAIZ_PROYECTOS, validarIdentidadProyecto,
  crearIdentidadProyectoLegacy,
} from "./almacen-proyectos.mjs";

export const VERSION_ESQUEMA_MIGRACION = 1;

const RUTA_MANIFIESTO = "AndroidManifest.xml";
const CLAVES_MIGRACION = new Set(["almacen", "fs", "identidad", "datosProyecto", "generarId", "ahora", "huellaEsperada"]);
const CLAVES_RETIRO = new Set(["almacen", "fs", "identidad", "autorizar"]);

function errorMigracion(codigo, mensaje, extra = {}) {
  const error = new Error(mensaje);
  error.codigo = codigo;
  for (const [clave, valor] of Object.entries(extra)) error[clave] = valor;
  return error;
}

function esObjetoPlano(valor) {
  return !!valor && typeof valor === "object" && !Array.isArray(valor);
}

function comprobarOpciones(entrada, permitidas, nombre) {
  if (!esObjetoPlano(entrada)) throw new TypeError(nombre + " debe ser un objeto de opciones.");
  for (const clave of Object.keys(entrada)) {
    if (!permitidas.has(clave)) throw new TypeError(nombre + " contiene una opción desconocida: " + clave + ".");
  }
}

function comprobarAlmacen(almacen) {
  if (!almacen || typeof almacen !== "object" ||
      typeof almacen.obtener !== "function" || typeof almacen.listar !== "function" ||
      typeof almacen.registrar !== "function") {
    throw new TypeError("almacen debe ser un ProjectStore creado por crearAlmacenProyectos.");
  }
}

function comprobarFs(fs, { requiereAtomico = false, soloLectura = false } = {}) {
  if (!fs || typeof fs !== "object") throw new TypeError("fs debe ser un adaptador de FS.");
  const metodos = ["refrescar", "arbol", "leer"];
  if (!soloLectura) metodos.push("escribir", "limpiar");
  if (requiereAtomico) metodos.push("renombrarAtomico");
  for (const metodo of metodos) {
    if (typeof fs[metodo] !== "function") {
      throw new TypeError("fs." + metodo + " debe ser una función.");
    }
  }
}

async function refrescarDesdeDisco(fs, ruta, contexto) {
  let respuesta;
  try { respuesta = await fs.refrescar(ruta); }
  catch (e) { throw new Error(contexto + ": " + String((e && e.message) || e)); }
  if (!respuesta || respuesta.tipo === "error") {
    throw new Error(contexto + ": " + ((respuesta && respuesta.error) || "error de lectura"));
  }
  if (respuesta.tipo !== "refrescado") {
    throw new Error(contexto + ": respuesta de refresco inválida (" +
      String(respuesta && respuesta.tipo) + ").");
  }
}

function bytesDeLectura(lectura, ruta, contexto) {
  if (lectura && lectura.tipo === "error") {
    throw new Error(contexto + " de " + ruta + ": " + (lectura.error || "error de lectura"));
  }
  if (lectura && lectura.bytes === undefined) {
    throw new Error(contexto + " de " + ruta + ": respuesta sin bytes.");
  }
  const bytes = lectura ? lectura.bytes : null;
  if (bytes === null || bytes === undefined) return null;
  if (bytes instanceof Uint8Array) return new Uint8Array(bytes);
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes.slice(0));
  if (ArrayBuffer.isView(bytes)) {
    return new Uint8Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  }
  throw new Error(contexto + " de " + ruta + ": los bytes no son binarios.");
}

async function leerBytes(fs, ruta, contexto = "No se pudo leer") {
  const lectura = await fs.leer(ruta);
  return bytesDeLectura(lectura, ruta, contexto);
}

async function huellaSha256(bytes) {
  if (!globalThis.crypto?.subtle) {
    throw new Error("Web Crypto no está disponible para verificar la migración de proyectos.");
  }
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
}

function rutaRelativaSegura(rel) {
  if (typeof rel !== "string" || !rel || rel.startsWith("/") || rel.endsWith("/")) return false;
  if (rel.includes("\\") || rel.includes("\0")) return false;
  return rel.split("/").every((parte) => parte && parte !== "." && parte !== "..");
}

function mismoContenido(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) return false;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function rutaBajoPrefijo(ruta, prefijo) {
  return ruta === prefijo || ruta.startsWith(prefijo + "/");
}

// Lee la foto completa de un subárbol después de refrescarlo desde disco. Incluye directorios
// vacíos, valida rutas relativas (sin `.`, `..`, `\` ni NUL), rechaza nodos duplicados o con tipo
// inconsistente y calcula una huella SHA-256 del conjunto ordenado.
async function tomarSnapshot(fs, prefijo, contexto) {
  await refrescarDesdeDisco(fs, prefijo, contexto);
  const arbol = await fs.arbol();
  if (!arbol || !Array.isArray(arbol.nodos)) {
    throw new Error(contexto + ": el árbol del FS no tiene nodos.");
  }
  let existeRaiz = false;
  let raizEsDirectorio = false;
  let raizVista = false;
  const vistos = new Map();
  for (const nodo of arbol.nodos) {
    if (!nodo || typeof nodo.ruta !== "string") {
      throw new Error(contexto + ": nodo de árbol inválido.");
    }
    if (nodo.ruta === prefijo) {
      if (typeof nodo.dir !== "boolean") {
        throw new Error(contexto + ": el nodo raíz " + prefijo +
          " no declara si es directorio.");
      }
      if (raizVista) {
        throw new Error(contexto + ": nodo duplicado en el árbol: " + prefijo);
      }
      raizVista = true;
      existeRaiz = true;
      raizEsDirectorio = nodo.dir;
      continue;
    }
    if (!nodo.ruta.startsWith(prefijo + "/")) continue;
    const rel = nodo.ruta.slice(prefijo.length + 1);
    if (!rutaRelativaSegura(rel)) {
      throw new Error(contexto + ": ruta no permitida en el árbol: " + nodo.ruta);
    }
    if (typeof nodo.dir !== "boolean") {
      throw new Error(contexto + ": el nodo " + nodo.ruta + " no declara si es directorio.");
    }
    const previo = vistos.has(rel);
    if (previo) throw new Error(contexto + ": nodo duplicado en el árbol: " + rel);
    vistos.set(rel, nodo.dir);
  }
  const nodos = [...vistos.entries()]
    .map(([rel, dir]) => ({ rel, dir }))
    .sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  const entradas = [];
  let ficheros = 0, directorios = 0, bytesTotales = 0;
  for (const nodo of nodos) {
    if (nodo.dir) {
      directorios += 1;
      entradas.push({ ruta: nodo.rel, dir: true, datos: null, bytes: 0, sha256: null });
      continue;
    }
    const ruta = prefijo + "/" + nodo.rel;
    const datos = await leerBytes(fs, ruta, contexto);
    if (datos === null) {
      throw new Error(contexto + ": falta el contenido de " + ruta + ".");
    }
    ficheros += 1;
    bytesTotales += datos.length;
    entradas.push({
      ruta: nodo.rel, dir: false, datos, bytes: datos.length,
      sha256: await huellaSha256(datos),
    });
  }
  const resumen = new TextEncoder().encode([...entradas].map((e) =>
    (e.dir ? "d\t" : "f\t") + e.ruta + "\t" + e.bytes + "\t" + (e.sha256 || "")).join("\n"));
  return Object.freeze({
    prefijo,
    existeRaiz,
    raizEsDirectorio,
    entradas: Object.freeze(entradas.map((e) => Object.freeze(e))),
    ficheros,
    directorios,
    bytes: bytesTotales,
    huella: await huellaSha256(resumen),
  });
}

function compararSnapshots(esperado, actual) {
  if (esperado.entradas.length !== actual.entradas.length) {
    return "el número de entradas no coincide (" + actual.entradas.length + " de " +
      esperado.entradas.length + ")";
  }
  for (let i = 0; i < esperado.entradas.length; i++) {
    const a = esperado.entradas[i];
    const b = actual.entradas[i];
    if (a.ruta !== b.ruta || a.dir !== b.dir) {
      return "la entrada " + b.ruta + " no coincide con " + a.ruta;
    }
    if (a.dir) continue;
    if (!mismoContenido(a.datos, b.datos)) {
      return "los bytes de " + a.ruta + " no coinciden";
    }
  }
  return null;
}

function identidadesIguales(a, b) {
  return a.version === b.version && a.id === b.id && a.package === b.package &&
    a.nombre === b.nombre && a.root === b.root && a.creadoEn === b.creadoEn &&
    a.actualizadoEn === b.actualizadoEn &&
    a.build.compileSdk === b.build.compileSdk && a.build.minSdk === b.build.minSdk &&
    a.build.targetSdk === b.build.targetSdk && a.build.runtimeSdk === b.build.runtimeSdk &&
    a.build.incremental === b.build.incremental && a.build.v4 === b.build.v4;
}

function raicesSolapan(a, b) {
  return a === b || a.startsWith(b + "/") || b.startsWith(a + "/");
}

function resolverIdentidad({ identidad, datosProyecto, generarId, ahora }) {
  const tieneIdentidad = identidad !== undefined;
  const tieneDatos = datosProyecto !== undefined;
  if (tieneIdentidad === tieneDatos) {
    throw new TypeError("Debes indicar exactamente una de identidad o datosProyecto.");
  }
  const resuelta = tieneIdentidad
    ? validarIdentidadProyecto(identidad)
    : crearIdentidadProyectoLegacy(datosProyecto, { generarId, ahora }).identidad;
  const canonica = RAIZ_PROYECTOS + "/" + resuelta.id;
  if (resuelta.root !== canonica) {
    throw new TypeError("La raíz de migración debe ser la canónica de su UUID: " + canonica + ".");
  }
  return resuelta;
}

function comprobarTitularidadAlmacen(almacen, identidad) {
  const existente = almacen.obtener(identidad.id);
  if (existente) {
    if (!identidadesIguales(existente, identidad)) {
      throw errorMigracion("CONFLICTO_ID",
        "El id " + identidad.id + " ya está registrado con otra identidad.",
        { id: identidad.id });
    }
  }
  for (const otro of almacen.listar()) {
    if (otro.id === identidad.id) continue;
    if (raicesSolapan(otro.root, identidad.root)) {
      throw errorMigracion("CONFLICTO_ROOT",
        "La raíz " + identidad.root + " se solapa con el proyecto " + otro.id + " (" + otro.root + ").",
        { id: identidad.id, root: identidad.root, otroId: otro.id });
    }
  }
  return existente;
}

async function escribirSnapshot(fs, prefijo, snapshot) {
  for (const entrada of snapshot.entradas) {
    if (!entrada.dir) continue;
    const marcador = prefijo + "/" + entrada.ruta + "/.keep";
    const escrito = await fs.escribir(marcador, new Uint8Array(0));
    if (escrito && escrito.tipo === "error") {
      throw new Error(escrito.error || "no se pudo crear el directorio " + entrada.ruta);
    }
    const borrado = await fs.limpiar(marcador);
    if (!borrado || borrado.tipo === "error") {
      throw new Error((borrado && borrado.error) || "no se pudo quitar el marcador de " + entrada.ruta);
    }
    if (borrado.borradoDelDisco !== true) {
      throw new Error("el marcador de " + entrada.ruta + " no se borró del disco");
    }
  }
  for (const entrada of snapshot.entradas) {
    if (entrada.dir) continue;
    const ruta = prefijo + "/" + entrada.ruta;
    const escrito = await fs.escribir(ruta, new Uint8Array(entrada.datos));
    if (escrito && escrito.tipo === "error") {
      throw new Error(escrito.error || "no se pudo escribir " + ruta);
    }
  }
}

function entradaEsMarcadorPropio(entrada, origen) {
  if (entrada.dir || !entrada.ruta.endsWith("/.keep")) return false;
  const padre = entrada.ruta.slice(0, -"/.keep".length);
  return origen.entradas.some((e) => e.dir && e.ruta === padre) &&
    entrada.datos.length === 0;
}

// Antes de revertir, comprueba que el destino solo contiene lo que esta migración escribió
// (o marcadores `.keep` propios): si otra pestaña añadió o cambió algo, no se borra nada ajeno.
async function destinoSoloEsNuestro(fs, root, origen) {
  let actual;
  try {
    actual = await tomarSnapshot(fs, root, "No se pudo leer el destino para revertir");
  } catch (e) {
    return { seguro: false, motivo: "no se pudo releer el destino antes de revertir: " +
      String((e && e.message) || e) };
  }
  if (actual.existeRaiz && !actual.raizEsDirectorio) {
    return { seguro: false, motivo: "la raíz del destino ya no es un directorio" };
  }
  if (!actual.existeRaiz && actual.entradas.length > 0) {
    return { seguro: false, motivo: "el destino tiene entradas sin raíz" };
  }
  const dirs = new Set(origen.entradas.filter((e) => e.dir).map((e) => e.ruta));
  const ficheros = new Map(origen.entradas.filter((e) => !e.dir).map((e) => [e.ruta, e.datos]));
  for (const entrada of actual.entradas) {
    if (entrada.dir) {
      if (!dirs.has(entrada.ruta)) {
        return { seguro: false, motivo: "el destino tiene un directorio ajeno: " + entrada.ruta };
      }
      continue;
    }
    if (ficheros.has(entrada.ruta)) {
      if (!mismoContenido(ficheros.get(entrada.ruta), entrada.datos)) {
        return { seguro: false,
          motivo: "el destino modificó " + entrada.ruta + " después de escribir" };
      }
      continue;
    }
    if (entradaEsMarcadorPropio(entrada, origen)) continue;
    return { seguro: false, motivo: "el destino tiene un fichero ajeno: " + entrada.ruta };
  }
  return { seguro: true, motivo: "" };
}

async function revertirDestino(fs, root, origen) {
  const propio = await destinoSoloEsNuestro(fs, root, origen);
  if (!propio.seguro) return { restaurado: false, motivo: propio.motivo };
  try {
    const limpieza = await fs.limpiar(root);
    if (!limpieza || limpieza.tipo === "error") {
      return { restaurado: false, motivo: (limpieza && limpieza.error) || "limpiado con error" };
    }
    if (limpieza.borradoDelDisco !== true && limpieza.existia !== false) {
      return { restaurado: false, motivo: "el destino no se borró del disco" };
    }
    await refrescarDesdeDisco(fs, root, "No se pudo refrescar el destino tras revertir");
    return { restaurado: true, motivo: "" };
  } catch (e) {
    return { restaurado: false, motivo: String((e && e.message) || e) };
  }
}

async function leerOrigenLegacy(fs) {
  let origen;
  try {
    origen = await tomarSnapshot(fs, ORIGEN_LEGACY_PROYECTO,
      "No se pudo leer el proyecto legacy /proyecto");
  } catch (e) {
    throw errorMigracion("LEGACY_AUSENTE", String((e && e.message) || e), {
      origen: ORIGEN_LEGACY_PROYECTO,
    });
  }
  if (!origen.existeRaiz || !origen.raizEsDirectorio || origen.entradas.length === 0) {
    throw errorMigracion("LEGACY_AUSENTE", "No hay proyecto legacy en /proyecto.", {
      origen: ORIGEN_LEGACY_PROYECTO,
    });
  }
  const manifiesto = origen.entradas.find((e) => !e.dir && e.ruta === RUTA_MANIFIESTO);
  if (!manifiesto) {
    throw errorMigracion("LEGACY_SIN_MANIFIESTO",
      "El proyecto legacy no tiene AndroidManifest.xml en la raíz.", {
        origen: ORIGEN_LEGACY_PROYECTO,
      });
  }

  return { origen, manifiesto };
}

// Solo lectura: registra los bytes del disco que aprueba la persona, no el borrador de editor.
export async function inspeccionarProyectoLegacy(fs) {
  comprobarFs(fs);
  const { origen, manifiesto } = await leerOrigenLegacy(fs);
  return Object.freeze({
    huella: origen.huella, ficheros: origen.ficheros,
    directorios: origen.directorios, bytes: origen.bytes,
    manifiesto: new TextDecoder("utf-8", { fatal: true }).decode(manifiesto.datos),
  });
}

// Lee solo el subárbol registrado: no toma el contenido nuevo de /proyecto. La huella
// de la copia se verifica en los mismos bytes que recibiría el empaquetador.
// Lee una captura explícita para obtener la huella de revisión revisada.
// No registra una copia ni modifica datos. El llamador debe fijar la
// instantánea y volver a cotejar vigencia antes de publicar.
export async function inspeccionarCopiaGuardada({fs,identidad}={}){
  comprobarFs(fs,{soloLectura:true});
  const actual=validarIdentidadProyecto(identidad);
  if(actual.root!==RAIZ_PROYECTOS+"/"+actual.id)throw new TypeError("Raíz de copia incorrecta.");
  const foto=await tomarSnapshot(fs,actual.root,"No se pudo inspeccionar la copia");
  if(!foto.existeRaiz||!foto.raizEsDirectorio||!foto.entradas.some(e=>!e.dir&&e.ruta===RUTA_MANIFIESTO))
    throw errorMigracion("COPIA_CAMBIO","La copia guardada falta.");
  return Object.freeze({huella:foto.huella,ficheros:foto.ficheros,directorios:foto.directorios,bytes:foto.bytes});
}

export async function leerCopiaVerificada({ fs, identidad, huella } = {}) {
  comprobarFs(fs, { soloLectura:true });
  const actual = validarIdentidadProyecto(identidad);
  if (actual.root !== RAIZ_PROYECTOS + "/" + actual.id ||
      typeof huella !== "string" || !/^[a-f0-9]{64}$/.test(huella)) {
    throw new TypeError("La copia guardada no tiene raíz o huella válida.");
  }
  const foto = await tomarSnapshot(fs, actual.root, "No se pudo leer la copia guardada");
  if (!foto.existeRaiz || !foto.raizEsDirectorio || foto.huella !== huella ||
      !foto.entradas.some(e => !e.dir && e.ruta === RUTA_MANIFIESTO)) {
    throw errorMigracion("COPIA_CAMBIO", "La copia guardada falta o cambió. No se puede verificar.");
  }
  return foto.entradas.map(e => e.dir ? [e.ruta + "/", new Uint8Array(0)] : [e.ruta, e.datos]);
}

export async function migrarProyectoLegacy(entrada) {
  comprobarOpciones(entrada, CLAVES_MIGRACION, "migrarProyectoLegacy");
  const { almacen, fs, identidad, datosProyecto, generarId, ahora } = entrada;
  comprobarAlmacen(almacen);
  comprobarFs(fs);
  const identidadValida = resolverIdentidad({ identidad, datosProyecto, generarId, ahora });
  const existente = comprobarTitularidadAlmacen(almacen, identidadValida);

  const { huellaEsperada } = entrada;
  if (huellaEsperada !== undefined && (typeof huellaEsperada !== "string" || !/^[a-f0-9]{64}$/.test(huellaEsperada))) {
    throw new TypeError("La huella esperada del original no es válida.");
  }
  const { origen } = await leerOrigenLegacy(fs);
  if (huellaEsperada !== undefined && origen.huella !== huellaEsperada) {
    throw errorMigracion("LEGACY_CAMBIO", "El proyecto original cambió desde la confirmación.");
  }

  let destino;
  try {
    destino = await tomarSnapshot(fs, identidadValida.root,
      "No se pudo leer el destino de la migración");
  } catch (e) {
    throw errorMigracion("CONFLICTO_DESTINO", String((e && e.message) || e), {
      root: identidadValida.root,
    });
  }

  let estado = "migrado";
  let escribio = false;
  if (destino.existeRaiz || destino.entradas.length > 0) {
    if (!destino.existeRaiz || !destino.raizEsDirectorio) {
      throw errorMigracion("CONFLICTO_DESTINO",
        "El destino " + identidadValida.root + " existe y no es un directorio de proyecto.", {
          root: identidadValida.root,
        });
    }
    const diferencia = compararSnapshots(origen, destino);
    if (diferencia) {
      throw errorMigracion("CONFLICTO_DESTINO",
        "El destino " + identidadValida.root + " ya existe con contenido distinto: " + diferencia + ".",
        { root: identidadValida.root });
    }
    estado = "reutilizado";
  } else {
    try {
      escribio = true;
      await escribirSnapshot(fs, identidadValida.root, origen);
      const releido = await tomarSnapshot(fs, identidadValida.root,
        "No se pudo releer el destino migrado");
      if (!releido.existeRaiz || !releido.raizEsDirectorio) {
        throw new Error("el destino no existe tras escribir");
      }
      const diferencia = compararSnapshots(origen, releido);
      if (diferencia) throw new Error("la verificación del destino falló: " + diferencia);
    } catch (e) {
      const causa = String((e && e.message) || e);
      const reversion = escribio ? await revertirDestino(fs, identidadValida.root, origen)
        : { restaurado: true, motivo: "" };
      throw errorMigracion("MIGRACION_FALLIDA",
        "La migración falló: " + causa + (reversion.restaurado
          ? "; se revirtió el destino y /proyecto sigue intacto."
          : "; no se pudo revertir el destino (" + reversion.motivo + ") y /proyecto sigue intacto."),
        {
          restaurado: reversion.restaurado,
          root: identidadValida.root,
          origen: ORIGEN_LEGACY_PROYECTO,
          causa,
        });
    }
  }

  // Verificar solo el destino acreditaría una copia fiel, pero no que el proyecto original
  // siga siendo el que se copió. Aun con el candado, el OPFS puede cambiar desde otro cliente
  // que no use nuestro protocolo. Revalidar también cuando el destino ya existía; ese
  // directorio no es nuestro y nunca se borra al rechazar el registro.
  try {
    const actual = await tomarSnapshot(fs, ORIGEN_LEGACY_PROYECTO,
      "No se pudo volver a leer el proyecto original");
    if (!actual.existeRaiz || !actual.raizEsDirectorio) throw new Error("Ya no existe /proyecto.");
    const diferencia = compararSnapshots(origen, actual);
    if (diferencia) throw new Error(diferencia);
  } catch (e) {
    const reversion = escribio
      ? await revertirDestino(fs, identidadValida.root, origen)
      : { restaurado: false, motivo: "el destino existente no se toca" };
    throw errorMigracion("LEGACY_CAMBIO",
      "No se registró la copia de /proyecto: " + e.message + (reversion.restaurado
        ? "; se retiró solo la copia temporal."
        : "; no se retiró ningún destino (" + reversion.motivo + ")."),
      { root: identidadValida.root, origen: ORIGEN_LEGACY_PROYECTO, restaurado: reversion.restaurado });
  }

  if (!existente) {
    try {
      almacen.registrar(identidadValida);
    } catch (e) {
      const causa = String((e && e.message) || e);
      const reversion = escribio ? await revertirDestino(fs, identidadValida.root, origen)
        : { restaurado: false, motivo: "el destino existente no se toca" };
      throw errorMigracion("MIGRACION_FALLIDA",
        "No se pudo registrar el proyecto migrado: " + causa +
        (reversion.restaurado ? "; se revirtió el destino y /proyecto sigue intacto."
          : "; /proyecto sigue intacto."),
        {
          restaurado: reversion.restaurado,
          root: identidadValida.root,
          origen: ORIGEN_LEGACY_PROYECTO,
          causa,
        });
    }
  }

  return Object.freeze({
    version: VERSION_ESQUEMA_MIGRACION,
    ok: true,
    estado,
    identidad: identidadValida,
    origen: ORIGEN_LEGACY_PROYECTO,
    respaldoLegacy: ORIGEN_LEGACY_PROYECTO,
    root: identidadValida.root,
    ficheros: origen.ficheros,
    directorios: origen.directorios,
    bytes: origen.bytes,
    huella: origen.huella,
    verificado: true,
  });
}

async function restaurarTumba(fs, tumba) {
  try {
    const r = await fs.renombrarAtomico(tumba, ORIGEN_LEGACY_PROYECTO);
    if (!r || r.tipo !== "renombrado") return false;
    await refrescarDesdeDisco(fs, ORIGEN_LEGACY_PROYECTO,
      "No se pudo refrescar /proyecto tras restaurarlo");
    try {
      await refrescarDesdeDisco(fs, tumba, "No se pudo refrescar la tumba tras restaurar");
    } catch { /* la ruta ya no existe; el siguiente snapshot lo confirma */ }
    return true;
  } catch {
    return false;
  }
}

export async function retirarProyectoLegacy(entrada) {
  comprobarOpciones(entrada, CLAVES_RETIRO, "retirarProyectoLegacy");
  const { almacen, fs, identidad, autorizar } = entrada;
  if (autorizar !== true) {
    throw errorMigracion("AUTORIZACION_REQUERIDA",
      "Se necesita autorización explícita (autorizar: true) para retirar /proyecto.", {
        origen: ORIGEN_LEGACY_PROYECTO,
      });
  }
  comprobarAlmacen(almacen);
  comprobarFs(fs, { requiereAtomico: true });
  const identidadValida = validarIdentidadProyecto(identidad);
  const canonica = RAIZ_PROYECTOS + "/" + identidadValida.id;
  if (identidadValida.root !== canonica) {
    throw new TypeError("La raíz de retiro debe ser la canónica de su UUID: " + canonica + ".");
  }
  const registrado = almacen.obtener(identidadValida.id);
  if (!registrado || registrado.root !== identidadValida.root) {
    throw errorMigracion("RETIRO_SIN_TITULAR",
      "El proyecto migrado no está registrado con la titularidad de esta raíz.", {
        id: identidadValida.id, root: identidadValida.root,
      });
  }

  let origen;
  try {
    origen = await tomarSnapshot(fs, ORIGEN_LEGACY_PROYECTO,
      "No se pudo leer /proyecto para retirarlo");
  } catch (e) {
    throw errorMigracion("LEGACY_AUSENTE", String((e && e.message) || e), {
      origen: ORIGEN_LEGACY_PROYECTO,
    });
  }
  if (!origen.existeRaiz || !origen.raizEsDirectorio) {
    throw errorMigracion("LEGACY_AUSENTE", "No hay proyecto legacy en /proyecto.", {
      origen: ORIGEN_LEGACY_PROYECTO,
    });
  }
  const destino = await tomarSnapshot(fs, identidadValida.root,
    "No se pudo leer el destino antes de retirar /proyecto");
  if (!destino.existeRaiz || !destino.raizEsDirectorio) {
    throw errorMigracion("RETIRO_CONFLICTO",
      "El destino " + identidadValida.root + " no existe; no se retira /proyecto.", {
        root: identidadValida.root,
      });
  }
  const diferencia = compararSnapshots(destino, origen);
  if (diferencia) {
    throw errorMigracion("RETIRO_CONFLICTO",
      "/proyecto cambió o no coincide con el destino verificado: " + diferencia + ".", {
        root: identidadValida.root,
        origen: ORIGEN_LEGACY_PROYECTO,
      });
  }

  // Apartar /proyecto con el rename atómico inyectado y verificar la copia apartada contra el
  // destino: si otra pestaña cambió /proyecto entre la comparación y el retiro, la tumba no
  // coincide y se restaura sin borrar nada. No se usa el `renombrar` genérico de fs-fragmento.js
  // porque copia/escribe y después borra, sin atomicidad ni protección de sobrescritura.
  const tumba = ORIGEN_LEGACY_PROYECTO + ".retirando." + identidadValida.id;
  let renombrado;
  try { renombrado = await fs.renombrarAtomico(ORIGEN_LEGACY_PROYECTO, tumba); }
  catch (e) {
    throw errorMigracion("RETIRO_FALLIDO",
      "No se pudo apartar /proyecto para retirarlo: " + String((e && e.message) || e), {
        root: identidadValida.root, origen: ORIGEN_LEGACY_PROYECTO, tumba,
      });
  }
  if (!renombrado || renombrado.tipo !== "renombrado") {
    throw errorMigracion("RETIRO_FALLIDO",
      "No se pudo apartar /proyecto para retirarlo: " +
      ((renombrado && renombrado.error) || "respuesta de renombrado inválida"), {
        root: identidadValida.root, origen: ORIGEN_LEGACY_PROYECTO, tumba,
      });
  }
  let apartado;
  try {
    apartado = await tomarSnapshot(fs, tumba, "No se pudo leer /proyecto apartado");
  } catch (e) {
    const restaurado = await restaurarTumba(fs, tumba);
    throw errorMigracion("RETIRO_FALLIDO",
      "No se pudo verificar /proyecto apartado: " + String((e && e.message) || e) +
      (restaurado ? "; se restauró /proyecto." : "; no se pudo restaurar /proyecto; queda en " + tumba + "."), {
        root: identidadValida.root, origen: ORIGEN_LEGACY_PROYECTO, tumba, restaurado,
      });
  }
  const diferenciaApartada = (apartado.existeRaiz && apartado.raizEsDirectorio)
    ? compararSnapshots(destino, apartado)
    : "la copia apartada no es un directorio de proyecto";
  if (diferenciaApartada) {
    const restaurado = await restaurarTumba(fs, tumba);
    throw errorMigracion("RETIRO_CONFLICTO",
      "/proyecto cambió durante el retiro y no coincide con el destino verificado: " +
      diferenciaApartada + "." +
      (restaurado ? " Se restauró /proyecto sin borrar nada."
        : " No se pudo restaurar /proyecto; queda en " + tumba + "."), {
        root: identidadValida.root, origen: ORIGEN_LEGACY_PROYECTO, tumba, restaurado,
      });
  }

  let limpieza;
  try { limpieza = await fs.limpiar(tumba); }
  catch (e) {
    const restaurado = await restaurarTumba(fs, tumba);
    throw errorMigracion("RETIRO_FALLIDO",
      "No se pudo borrar la copia apartada de /proyecto: " + String((e && e.message) || e) +
      (restaurado ? "; se restauró /proyecto." : "; queda en " + tumba + "."), {
        root: identidadValida.root, origen: ORIGEN_LEGACY_PROYECTO, tumba, restaurado,
      });
  }
  if (!limpieza || limpieza.tipo === "error" ||
      (limpieza.borradoDelDisco !== true && limpieza.existia !== false)) {
    const restaurado = await restaurarTumba(fs, tumba);
    throw errorMigracion("RETIRO_FALLIDO",
      "No se pudo retirar /proyecto del disco: " +
      ((limpieza && limpieza.error) || "el borrado no se confirmó") +
      (restaurado ? "; se restauró /proyecto." : "; queda en " + tumba + "."), {
        root: identidadValida.root, origen: ORIGEN_LEGACY_PROYECTO, tumba, restaurado,
      });
  }
  try { await refrescarDesdeDisco(fs, tumba, "No se pudo refrescar la tumba tras retirarla"); }
  catch (e) {
    throw errorMigracion("RETIRO_FALLIDO",
      "No se pudo confirmar el retiro de /proyecto: " + String((e && e.message) || e), {
        root: identidadValida.root, origen: ORIGEN_LEGACY_PROYECTO, tumba,
      });
  }
  const tras = await tomarSnapshot(fs, tumba,
    "No se pudo confirmar el estado de la tumba tras retirarla");
  if (tras.existeRaiz || tras.entradas.length > 0) {
    throw errorMigracion("RETIRO_FALLIDO",
      "La copia apartada de /proyecto sigue existiendo después de retirarla.", {
        root: identidadValida.root, origen: ORIGEN_LEGACY_PROYECTO, tumba,
      });
  }

  return Object.freeze({
    version: VERSION_ESQUEMA_MIGRACION,
    ok: true,
    estado: "retirado",
    identidad: identidadValida,
    origen: ORIGEN_LEGACY_PROYECTO,
    root: identidadValida.root,
    huella: destino.huella,
    verificado: true,
  });
}
