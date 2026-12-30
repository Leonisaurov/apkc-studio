// Registro de apps instaladas, guardado SOLO en OPFS. El puntero a la sesión compartida del
// origen vive en `localStorage` (`instaladas-sesion.js`); los bytes y el manifiesto, aquí.
//
// No hay endpoint HTTP, ni ficheros en el disco del servidor: esto es únicamente el registro que
// consulta el launcher. El módulo vive en la página (no lo importa `hospedador.js`) y habla con
// el worker por el mismo contrato que ya usa el editor: `hospedador.leer(ruta)` →
// `{tipo:"contenido", bytes}`, `hospedador.escribir(ruta, Uint8Array)` y `hospedador.limpiar(ruta)`,
// con respuesta `tipo:"error"` si falla (pestana.js).
//
// El SHA-256 se calcula EN LA PÁGINA con `hashSha256` de `ultima-apk.js`, la ruta existente:
// dentro del worker `crypto` es de solo lectura y no se puede reasignar (§12 y AGENTS.md).
// Quien registra puede pasar `sha256` ya calculado; si no lo pasa, se usa esa misma función
// aquí, que nunca corre en el worker. Sin hash no se registra nada: una ficha sin medida no se
// puede verificar después y no debe parecer una app instalada.
//
// La identidad no se inventa: `paquete`, etiqueta y actividad salen del parseo real de la APK.
// La actividad puede estar vacía en un paquete sin launcher; el nombre de fichero nunca se usa
// como identidad instalada.

import { hashSha256 } from "./ultima-apk.js";

export const RAIZ_INSTALADAS = "/sdk/instaladas";
export const EVENTO_INSTALADAS = "apkc:instaladas";

const RE_SESION = /^[A-Za-z0-9_-]{1,64}$/;
const RE_SHA = /^[0-9a-f]{64}$/;
const RE_SHA12 = /^[0-9a-f]{12}$/;
const RE_PAQUETE = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+$/;
const RE_SEGMENTO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function texto(valor) {
  return typeof valor === "string" ? valor.trim() : "";
}

// `SESION_INSTALADAS` se pasa como función para que la migración del cargue pueda cambiar la
// sesión sin reconstruir los módulos ya importados. Las pruebas de nodo siguen pasando un texto.
function idDe(sesion) {
  return sanitizarSesion(typeof sesion === "function" ? sesion() : sesion);
}

function avisar() {
  if (typeof document === "undefined" || typeof CustomEvent !== "function") return;
  try {
    document.dispatchEvent(new CustomEvent(EVENTO_INSTALADAS));
  } catch (e) { /* sin eventos, el launcher se refresca al entrar en la vista */ }
}

// La sesión es un componente de ruta: solo letras, dígitos, guion y guion bajo, hasta 64.
// Se sanea en vez de aceptar `..` o barras; si no queda nada, se rechaza.
export function sanitizarSesion(sesion) {
  const limpio = String(sesion == null ? "" : sesion)
    .replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 64);
  if (!RE_SESION.test(limpio)) throw new Error("sesión de instaladas no válida");
  return limpio;
}

// Toda ruta que entre o salga del registro pasa por aquí. Un `..`, unNombre con barra o un
// prefijo distinto del de la sesión se rechaza antes de tocar OPFS.
export function rutaDentroDe(sesion, ruta) {
  const base = RAIZ_INSTALADAS + "/" + sanitizarSesion(sesion) + "/";
  if (typeof ruta !== "string" || !ruta.startsWith(base)) {
    throw new Error("ruta fuera de la raíz de instaladas: " + String(ruta));
  }
  const cola = ruta.slice(base.length);
  const partes = cola.split("/");
  if (!cola || cola.includes("\\") || cola.includes("\0") ||
      partes.some((p) => !p || p === "." || p === "..")) {
    throw new Error("ruta fuera de la raíz de instaladas: " + ruta);
  }
  return ruta;
}

export function rutaManifiesto(sesion) {
  return rutaDentroDe(sesion, RAIZ_INSTALADAS + "/" + sanitizarSesion(sesion) + "/manifiesto.json");
}

// La ROM que lee `apkc preview --rom` vive bajo la misma raíz de la sesión que las apks. Es una
// ruta absoluta del OPFS del worker: no depende del directorio de trabajo de la pestaña ni viaja
// como contenido, solo como nombre de fichero en el argv.
export function rutaRom(sesion) {
  return rutaDentroDe(sesion, RAIZ_INSTALADAS + "/" + sanitizarSesion(sesion) + "/rom.json");
}

function segmentoDePaquete(paquete) {
  const limpio = String(paquete || "").replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^\.+|\.+$/g, "").replace(/^-+|-+$/g, "").slice(0, 64);
  return RE_SEGMENTO.test(limpio) && !limpio.includes("..") ? limpio : "app";
}

// El nombre del fichero nunca viaja como ruta: se queda en un solo segmento. El hash corto
// distingue dos apks del mismo paquete sin guardar versiones (la vieja se borra al reemplazar).
export function rutaApk(sesion, paquete, sha12) {
  const corto = String(sha12 || "").toLowerCase();
  if (!RE_SHA12.test(corto)) throw new Error("el prefijo sha12 no es de 12 hexadecimales");
  return rutaDentroDe(sesion, RAIZ_INSTALADAS + "/" + sanitizarSesion(sesion) +
    "/apps/" + segmentoDePaquete(paquete) + "-" + corto + ".apk");
}

function nombreDeArchivo(archivo) {
  const crudo = typeof archivo === "string" ? archivo
    : (archivo && typeof archivo.name === "string" ? archivo.name : "");
  return String(crudo).split(/[\\/]/).pop().replace(/\.apk$/i, "").trim() || "app";
}

function identidadDe(modelo, archivo) {
  const m = modelo && typeof modelo === "object" ? modelo : null;
  const paquete = texto(m && m.paquete);
  const actividad = texto(m && m.actividad);
  const delFichero = nombreDeArchivo(archivo);
  if (paquete) {
    return {
      paquete, actividad,
      nombre: texto(m.nombre) || paquete,
      origen: "preview",
    };
  }
  // Sin metadata medida no se adivina una actividad ni un paquete desde el nombre de fichero.
  return {
    paquete: delFichero,
    actividad: "",
    nombre: delFichero + " (nombre de fichero, sin modelo de preview)",
    origen: "nombre-de-fichero",
  };
}

function manifiestoVacio(sesion) {
  return { version: 1, sesion: sanitizarSesion(sesion), actualizado: "", apps: [] };
}

function esNoExiste(error) {
  return /(?:ENOENT|no such file|not found|no existe)/i.test(String(error || ""));
}

async function leerManifiestoConBytes(hospedador, sesion) {
  let respuesta;
  try {
    respuesta = await hospedador.leer(rutaManifiesto(sesion));
  } catch (e) {
    if (esNoExiste(e && e.message)) return { manifiesto: manifiestoVacio(sesion), bytes: null };
    throw e;
  }
  if (respuesta && respuesta.tipo === "error") {
    if (esNoExiste(respuesta.error)) return { manifiesto: manifiestoVacio(sesion), bytes: null };
    throw new Error(respuesta.error || "no se pudo leer el manifiesto de instaladas");
  }
  const crudos = respuesta && respuesta.bytes !== undefined ? respuesta.bytes : respuesta;
  const bytes = crudos ? (crudos instanceof Uint8Array ? crudos.slice() : new Uint8Array(crudos))
    : new Uint8Array();
  if (!bytes.length) return { manifiesto: manifiestoVacio(sesion), bytes };
  let dato = null;
  try {
    dato = JSON.parse(new TextDecoder().decode(bytes));
  } catch (e) {
    throw new Error("manifiesto de instaladas ilegible: " + String((e && e.message) || e));
  }
  if (!dato || dato.version !== 1 || !Array.isArray(dato.apps)) {
    throw new Error("manifiesto de instaladas con forma desconocida");
  }
  if (dato.sesion && dato.sesion !== sanitizarSesion(sesion)) {
    throw new Error("el manifiesto de instaladas es de otra sesión");
  }
  return { manifiesto: dato, bytes };
}

async function leerManifiesto(hospedador, sesion) {
  return (await leerManifiestoConBytes(hospedador, sesion)).manifiesto;
}

async function escribirBytes(hospedador, sesion, ruta, bytes) {
  const respuesta = await hospedador.escribir(rutaDentroDe(sesion, ruta), bytes);
  if (respuesta && respuesta.tipo === "error") {
    throw new Error(respuesta.error || "no se pudo escribir " + ruta);
  }
}

async function borrarSiPuede(hospedador, sesion, ruta) {
  if (!hospedador || typeof hospedador.limpiar !== "function" || typeof ruta !== "string") return;
  try {
    await hospedador.limpiar(rutaDentroDe(sesion, ruta));
  } catch (e) {
    // Un apk viejo que no se pudo borrar queda como fichero mudo: nunca vuelve a listarse
    // porque la ficha ya apunta al nuevo. No se convierte en un fallo del registro.
  }
}

// Registra (o reemplaza) una apk. `sha256` lo calcula la página antes de llamar; `conBloqueo`
// es el mismo Web Lock que usa el editor para que dos ventanas no se pisen el manifiesto.
// Devuelve `{ficha, cambio, manifiesto}` con cambio en "nueva", "reemplazo" o "sin-cambios".
export async function registrar({
  hospedador, sesion, bytes, sha256, modelo, archivo, conBloqueo, fecha,
} = {}) {
  if (!hospedador || typeof hospedador.leer !== "function" ||
      typeof hospedador.escribir !== "function" || typeof hospedador.limpiar !== "function") {
    throw new Error("el hospedador no expone leer/escribir/limpiar para registrar de forma verificable");
  }
  if (!bytes || !bytes.length) throw new Error("no hay bytes de apk para registrar");
  const datos = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes);
  const suma = String(sha256 || "").toLowerCase() || await hashSha256(datos);
  if (!RE_SHA.test(suma)) throw new Error("sin SHA-256 medido: calcúlalo en la página con hashSha256");
  if (await hashSha256(datos) !== suma) throw new Error("el SHA-256 no corresponde a los bytes que se van a registrar");
  const identidad = identidadDe(modelo, archivo);
  if (!modelo || !RE_PAQUETE.test(identidad.paquete) || !identidad.nombre || identidad.origen !== "preview") {
    throw new Error("el APK no trae metadata de paquete validada; no se registra por nombre de fichero");
  }
  const fechaISO = fecha || new Date().toISOString();
  const bloquear = typeof conBloqueo === "function" ? conBloqueo : (tarea) => tarea();

  return bloquear(async () => {
    // El puntero puede migrar mientras esta operación espera Web Locks. Se resuelve después de
    // adquirir el bloqueo para que el registro y la lectura posterior de ROM usen la misma sesión.
    const id = idDe(sesion);
    const ruta = rutaApk(id, identidad.paquete, suma.slice(0, 12));
    const lectura = await leerManifiestoConBytes(hospedador, id);
    const manifiesto = lectura.manifiesto;
    const anterior = manifiesto.apps.find((a) => a && a.paquete === identidad.paquete);
    if (anterior && anterior.sha256 === suma && anterior.ruta === ruta) {
      const yaGuardados = await hospedador.leer(anterior.ruta);
      const guardados = yaGuardados && yaGuardados.bytes !== undefined ? yaGuardados.bytes : yaGuardados;
      if (guardados && await hashSha256(guardados instanceof Uint8Array
        ? guardados : new Uint8Array(guardados)) === suma) {
      return { ficha: anterior, cambio: "sin-cambios", manifiesto };
      }
    }
    const ficha = {
      paquete: identidad.paquete,
      actividad: identidad.actividad,
      nombre: identidad.nombre,
      version: texto(modelo.version),
      versionCode: Number.isSafeInteger(Number(modelo.versionCode)) ? Number(modelo.versionCode) : 0,
      sha256: suma,
      bytes: datos.length,
      ruta,
      origen: identidad.origen,
      fecha: fechaISO,
    };
    const apps = anterior
      ? manifiesto.apps.map((a) => (a === anterior ? ficha : a))
      : [...manifiesto.apps, ficha];
    await escribirBytes(hospedador, id, ruta, datos);
    const releidos = await hospedador.leer(ruta);
    const bytesReleidos = releidos && releidos.bytes !== undefined ? releidos.bytes : releidos;
    if (!bytesReleidos || bytesReleidos.tipo === "error" ||
        await hashSha256(bytesReleidos instanceof Uint8Array
          ? bytesReleidos : new Uint8Array(bytesReleidos)) !== suma) {
      throw new Error("los bytes del APK no coinciden al releer la ruta de instaladas");
    }
    const rutaIndice = rutaManifiesto(id);
    const bytesIndice = new TextEncoder().encode(JSON.stringify({
      version: 1, sesion: id, actualizado: fechaISO, apps,
    }));
    try {
      await escribirBytes(hospedador, id, rutaIndice, bytesIndice);
      const respuestaIndice = await hospedador.leer(rutaIndice);
      const indiceLeido = respuestaIndice && respuestaIndice.bytes !== undefined
        ? respuestaIndice.bytes : respuestaIndice;
      if (!indiceLeido || indiceLeido.tipo === "error" || indiceLeido.length !== bytesIndice.length ||
          !indiceLeido.every((byte, i) => byte === bytesIndice[i])) {
        throw new Error("el manifiesto no coincide al releerlo después de guardar");
      }
      const comprobado = JSON.parse(new TextDecoder().decode(indiceLeido));
      if (comprobado.sesion !== id || !Array.isArray(comprobado.apps) ||
          comprobado.apps.length !== apps.length ||
          !comprobado.apps.some((a) => a && a.paquete === ficha.paquete && a.sha256 === suma)) {
        throw new Error("el manifiesto guardado no confirma la app registrada");
      }
    } catch (e) {
      try {
        if (lectura.bytes === null) {
          const borrado = await hospedador.limpiar(rutaIndice);
          if (!borrado || borrado.borradoDelDisco !== true) {
            throw new Error("no se pudo retirar el manifiesto parcial");
          }
        } else {
          await escribirBytes(hospedador, id, rutaIndice, lectura.bytes);
          const restaurado = await hospedador.leer(rutaIndice);
          const bytesRestaurados = restaurado && restaurado.bytes !== undefined
            ? restaurado.bytes : restaurado;
          if (!bytesRestaurados || bytesRestaurados.length !== lectura.bytes.length ||
              !bytesRestaurados.every((byte, i) => byte === lectura.bytes[i])) {
            throw new Error("la restauración del manifiesto anterior no se pudo verificar");
          }
        }
      } catch (restauracion) {
        throw new Error("no se confirmó la instalación y falló la restauración del registro anterior: " +
          String((restauracion && restauracion.message) || restauracion));
      }
      throw new Error("no se confirmó la instalación; se conservó el registro anterior: " +
        String((e && e.message) || e));
    }
    if (anterior && anterior.ruta && anterior.ruta !== ruta) {
      await borrarSiPuede(hospedador, id, anterior.ruta);
    }
    return { ficha, cambio: anterior ? "reemplazo" : "nueva",
      manifiesto: { version: 1, sesion: id, actualizado: fechaISO, apps } };
  });
}

// Lista SOLO las fichas cuya apk sigue en OPFS y cuyo SHA-256 vuelve a coincidir. Una ficha
// huérfana (sin apk, con la apk borrada o con otro contenido) se devuelve en `noDisponibles`
// con estado "no disponible": nunca se cuenta como app instalada.
export async function listar({ hospedador, sesion, conBloqueo } = {}) {
  if (!hospedador || typeof hospedador.leer !== "function") {
    throw new Error("el hospedador no expone leer");
  }
  const bloquear = typeof conBloqueo === "function" ? conBloqueo : (tarea) => tarea();
  return bloquear(async () => {
    const id = idDe(sesion);
    const manifiesto = await leerManifiesto(hospedador, id);
    const apps = [];
    const noDisponibles = [];
    for (const ficha of manifiesto.apps) {
      if (!ficha || typeof ficha !== "object") continue;
      const motivo = await motivoNoDisponible(hospedador, id, ficha);
      if (motivo) {
        noDisponibles.push({ paquete: texto(ficha.paquete), ruta: texto(ficha.ruta),
          estado: "no disponible", motivo });
      } else {
        apps.push(ficha);
      }
    }
    return { version: 1, sesion: id, actualizado: texto(manifiesto.actualizado),
      apps, noDisponibles };
  });
}

// La ROM recibe solo fichas cuyos APK y SHA se releyeron en listar. También conserva la ruta y el
// hash para que el emulador conecte `ApplicationInfo.sourceDir` con los bytes reales del APK.
// Ninguna etiqueta se escribe aquí a mano. Una lista vacía explícita suprime las semillas históricas.
export function romDeManifiesto(manifiesto) {
  const apps = [];
  for (const ficha of manifiesto && Array.isArray(manifiesto.apps) ? manifiesto.apps : []) {
    if (!ficha || typeof ficha !== "object") continue;
    const paquete = texto(ficha.paquete);
    const etiqueta = texto(ficha.nombre);
    const ruta = texto(ficha.ruta);
    const sha256 = texto(ficha.sha256).toLowerCase();
    if (!RE_PAQUETE.test(paquete) || !etiqueta || !ruta || !RE_SHA.test(sha256)) continue;
    apps.push({ paquete, etiqueta, actividad: texto(ficha.actividad), version: texto(ficha.version),
      versionCode: Number.isSafeInteger(Number(ficha.versionCode)) ? Number(ficha.versionCode) : 0,
      ruta, sha256 });
  }
  return { apps };
}

// Escribe la ROM de las apps registradas y devuelve la ruta para `--rom`. Un manifiesto ilegible
// o una escritura fallida se lanzan: nunca se entrega una ROM a medias ni se disfraza con una
// lista vacía la ausencia del registro.
export async function romDeInstaladas({ hospedador, sesion, conBloqueo } = {}) {
  if (!hospedador || typeof hospedador.leer !== "function" ||
      typeof hospedador.escribir !== "function") {
    throw new Error("el hospedador no expone leer/escribir");
  }
  const bloquear = typeof conBloqueo === "function" ? conBloqueo : (tarea) => tarea();
  return bloquear(async () => {
    const id = idDe(sesion);
    const manifiesto = await leerManifiesto(hospedador, id);
    const apps = [];
    for (const ficha of manifiesto.apps) {
      if (!ficha || typeof ficha !== "object") continue;
      if (!(await motivoNoDisponible(hospedador, id, ficha))) apps.push(ficha);
    }
    const rom = romDeManifiesto({ ...manifiesto, apps });
    const ruta = rutaRom(id);
    const contenido = new TextEncoder().encode(JSON.stringify(rom));
    let previo;
    try { previo = await hospedador.leer(ruta); }
    catch (e) {
      if (!/ENOENT|no such file|not found|no existe/i.test(String((e && e.message) || e))) throw e;
    }
    if (previo && previo.tipo === "error" &&
        !/ENOENT|no such file|not found|no existe/i.test(String(previo.error || ""))) {
      throw new Error(previo.error || "no se pudo leer " + ruta);
    }
    const bytesPrevios = previo && previo.bytes !== undefined ? previo.bytes : previo;
    const igual = bytesPrevios && bytesPrevios.length === contenido.length &&
      contenido.every((valor, indice) => valor === bytesPrevios[indice]);
    if (igual) return ruta;
    const respuesta = await hospedador.escribir(ruta, contenido);
    if (respuesta && respuesta.tipo === "error") {
      throw new Error(respuesta.error || "no se pudo escribir " + ruta);
    }
    return ruta;
  });
}

async function motivoNoDisponible(hospedador, sesion, ficha) {
  if (!RE_PAQUETE.test(texto(ficha && ficha.paquete)) || !texto(ficha && ficha.nombre)) {
    return "metadata de paquete o etiqueta no válida";
  }
  let ruta;
  try {
    ruta = rutaDentroDe(sesion, ficha.ruta);
  } catch (e) {
    return "ruta fuera de la raíz";
  }
  let respuesta;
  try {
    respuesta = await hospedador.leer(ruta);
  } catch (e) {
    return "sin APK";
  }
  if (respuesta && respuesta.tipo === "error") return "sin APK";
  const bytes = respuesta && respuesta.bytes !== undefined ? respuesta.bytes : respuesta;
  if (!bytes || !bytes.length) return "sin APK";
  if (Number.isSafeInteger(Number(ficha.bytes)) && Number(ficha.bytes) > 0 &&
      Number(ficha.bytes) !== bytes.length) return "tamaño distinto";
  const esperado = texto(ficha.sha256).toLowerCase();
  if (!RE_SHA.test(esperado)) return "sin hash verificable";
  const medido = await hashSha256(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  return medido === esperado ? "" : "hash distinto";
}

// Un borrado no se dice: se comprueba en la respuesta del worker. `borrarSiPuede` se tragaba los
// fallos para no versionar apks al reemplazar; aquí un borrado fallido tiene que abortar, porque
// dejar los bytes sin ficha (o la ficha sin bytes) rompería la atomicidad del registro.
export async function borrarVerificado(hospedador, ruta) {
  if (!hospedador || typeof hospedador.limpiar !== "function") {
    throw new Error("el hospedador no expone limpiar");
  }
  const respuesta = await hospedador.limpiar(ruta);
  if (!respuesta || respuesta.borradoDelDisco !== true) {
    throw new Error((respuesta && respuesta.error) || "el borrado no llegó al disco: " + ruta);
  }
  return respuesta;
}

function bloqueoDeInstaladas(conBloqueoInstaladas, conBloqueo) {
  if (typeof conBloqueoInstaladas === "function") return conBloqueoInstaladas;
  if (typeof conBloqueo === "function") return conBloqueo;
  return (tarea) => tarea();
}

function escribirManifiesto(hospedador, id, actualizado, apps) {
  return escribirBytes(hospedador, id, rutaManifiesto(id),
    new TextEncoder().encode(JSON.stringify({
      version: 1, sesion: id, actualizado, apps,
    })));
}

// Borrar los bytes ANTES de reescribir el manifiesto deja una ventana inconsistente si la
// escritura falla (OPFS lleno, otra pestaña con el handle abierto): la ficha seguiría apuntando a
// una apk que ya no está y `listar` la sacaría en `noDisponibles` sin que la UI pueda limpiarla.
// Por eso se copia TODO lo que se va a borrar —apk y manifiesto— y se puede reponer.
async function copiaDe(hospedador, ruta) {
  const respuesta = await hospedador.leer(ruta);
  if (!respuesta || respuesta.tipo === "error") return null;
  const bytes = respuesta.bytes !== undefined ? respuesta.bytes : respuesta;
  if (!bytes || !bytes.length) return null;
  return { ruta, bytes: bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes) };
}

async function respaldar(hospedador, rutas) {
  const copias = [];
  for (const ruta of rutas) {
    const copia = await copiaDe(hospedador, ruta);
    if (!copia) throw new Error("no hay bytes que respaldar en " + ruta);
    copias.push(copia);
  }
  return copias;
}

async function restaurar(hospedador, copias) {
  const problemas = [];
  for (const copia of copias) {
    if (!copia) continue;
    // Si la ruta sigue con los bytes originales (el manifiesto en borrarFicha no se tocó), no
    // se vuelve a escribir: bajo cuota llena un reintento innecesario añadiría ruido al aviso.
    const actual = await copiaDe(hospedador, copia.ruta);
    if (actual && actual.bytes.length === copia.bytes.length &&
        actual.bytes.every((b, i) => b === copia.bytes[i])) continue;
    try {
      const respuesta = await hospedador.escribir(copia.ruta, copia.bytes);
      if (respuesta && respuesta.tipo === "error") {
        problemas.push((respuesta.error || "no se pudo reponer " + copia.ruta));
      }
    } catch (e) {
      problemas.push(String((e && e.message) || e));
    }
  }
  return problemas;
}

function mensajeDe(error) {
  return String((error && error.message) || error);
}

// Un solo fallo de escritura no debe dejar la ficha muerta: se reintenta una vez y, si tampoco,
// se repone lo borrado. El mensaje del fallo viaja literalmente al que llamó, sin disfrazarlo.
async function escribirManifiestoConReintento(hospedador, id, actualizado, apps) {
  try {
    await escribirManifiesto(hospedador, id, actualizado, apps);
  } catch (primero) {
    try {
      await escribirManifiesto(hospedador, id, actualizado, apps);
    } catch (segundo) {
      throw new Error("no se pudo reescribir el manifiesto: " + mensajeDe(primero) +
        "; reintento: " + mensajeDe(segundo));
    }
  }
}

// Borra una ficha por identidad (paquete + sha256), no por índice: entre pintar la lista y pulsar
// otra ventana puede haber reemplazado la apk. El manifiesto solo se reescribe si el disco confirmó
// que los bytes desaparecieron; si algo falla, la ficha sigue exactamente como estaba.
export async function borrarFicha({
  hospedador, sesion, paquete, sha256, conBloqueoInstaladas, conBloqueo,
} = {}) {
  if (!hospedador || typeof hospedador.leer !== "function" ||
      typeof hospedador.escribir !== "function" || typeof hospedador.limpiar !== "function") {
    throw new Error("el hospedador no expone leer/escribir/limpiar");
  }
  const paq = texto(paquete);
  const suma = String(sha256 || "").toLowerCase();
  if (!paq || !RE_SHA.test(suma)) throw new Error("la ficha a borrar necesita paquete y sha256");
  return bloqueoDeInstaladas(conBloqueoInstaladas, conBloqueo)(async () => {
    const id = idDe(sesion);
    const manifiesto = await leerManifiesto(hospedador, id);
    const esObjetivo = (a) => !!a && a.paquete === paq &&
      texto(a.sha256).toLowerCase() === suma;
    const objetivo = manifiesto.apps.find(esObjetivo);
    if (!objetivo) return { cambio: "sin-cambios", manifiesto };
    const ruta = rutaDentroDe(id, objetivo.ruta);
    // El respaldo se toma ANTES de tocar el disco; si algo falla después, la ficha original
    // vuelve a tener sus bytes y su manifiesto exacto, y no se publica ningún evento de éxito.
    const copias = await respaldar(hospedador, [ruta, rutaManifiesto(id)]);
    let final = null;
    try {
      await borrarVerificado(hospedador, ruta);
      if (typeof hospedador.refrescar === "function") {
        await hospedador.refrescar(RAIZ_INSTALADAS);
      }
      const actual = await leerManifiesto(hospedador, id);
      const apps = actual.apps.filter((a) => !esObjetivo(a));
      const actualizado = new Date().toISOString();
      final = { version: 1, sesion: id, actualizado, apps };
      await escribirManifiestoConReintento(hospedador, id, actualizado, apps);
    } catch (e) {
      const problemas = await restaurar(hospedador, copias);
      if (typeof hospedador.refrescar === "function") {
        await hospedador.refrescar(RAIZ_INSTALADAS).catch(() => {});
      }
      throw new Error("no se pudo borrar " + paq + ": " + mensajeDe(e) +
        (problemas.length ? "; al reponer: " + problemas.join("; ") : ""));
    }
    avisar();
    return { cambio: "borrada", ficha: objetivo, manifiesto: final };
  });
}

// Borra la carpeta entera de esta sesión de un golpe y solo después escribe un manifiesto vacío.
// Borrar ficha a ficha dejaría la carpeta (y sus handles) vivos, y un fallo a medias mezclaría
// fichas viejas con el manifiesto nuevo.
export async function borrarTodas({
  hospedador, sesion, conBloqueoInstaladas, conBloqueo,
} = {}) {
  if (!hospedador || typeof hospedador.leer !== "function" ||
      typeof hospedador.escribir !== "function" || typeof hospedador.limpiar !== "function") {
    throw new Error("el hospedador no expone leer/escribir/limpiar");
  }
  return bloqueoDeInstaladas(conBloqueoInstaladas, conBloqueo)(async () => {
    const id = idDe(sesion);
    const anterior = await leerManifiesto(hospedador, id);
    // `limpiar` se lleva la carpeta entera, manifiesto incluido: hay que poder reponer también
    // las apks y el manifiesto originales si la reescritura del manifiesto vacío falla.
    const copias = [];
    for (const ficha of anterior.apps) {
      if (!ficha || typeof ficha.ruta !== "string") continue;
      let copia = null;
      try {
        copia = await copiaDe(hospedador, rutaDentroDe(id, ficha.ruta));
      } catch (e) { /* una ficha con ruta fuera de la raíz no se repone */ }
      if (copia) copias.push(copia);
    }
    const copiaManifiesto = await copiaDe(hospedador, rutaManifiesto(id));
    if (copiaManifiesto) copias.push(copiaManifiesto);
    const manifiesto = { version: 1, sesion: id, actualizado: new Date().toISOString(), apps: [] };
    try {
      await borrarVerificado(hospedador, RAIZ_INSTALADAS + "/" + id);
      if (typeof hospedador.refrescar === "function") {
        await hospedador.refrescar(RAIZ_INSTALADAS);
      }
      await escribirManifiestoConReintento(hospedador, id, manifiesto.actualizado, []);
    } catch (e) {
      const problemas = await restaurar(hospedador, copias);
      if (typeof hospedador.refrescar === "function") {
        await hospedador.refrescar(RAIZ_INSTALADAS).catch(() => {});
      }
      throw new Error("no se pudieron borrar las apps de " + id + ": " + mensajeDe(e) +
        (problemas.length ? "; al reponer: " + problemas.join("; ") : ""));
    }
    avisar();
    return { cambio: anterior.apps.length ? "borradas" : "sin-cambios", manifiesto };
  });
}
