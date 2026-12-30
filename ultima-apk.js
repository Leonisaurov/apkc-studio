// La última apk compilada, guardada aparte del build. `apkc build` escribe
// `/proyecto/build/app.apk` y la siguiente compilación lo pisa; esta copia estable en `/sdk`
// permite volver a ejecutar `apkc preview` cuando se quiera, sin compilar otra vez. No es un
// fichero del proyecto ni entra en el zip: es una preferencia de esta pestaña.
//
// El JSON que la acompaña lleva la fecha, el tamaño, el SHA-256 y el paquete. El botón del
// emulador lo lee para decir si hay copia y de cuándo es; el panel usa paquete y hash para fijar
// la MISMA identidad de permisos que `abrirFicha`. Sin paquete conocido el campo queda vacío y
// la identidad es `sin-paquete|sha256`, nunca una mezcla de las dos claves para un mismo SHA.
// Si no hay copia no se inventa ninguna.
import { paqueteDelManifiesto } from "./proyecto.js";

export const RUTA_ULTIMA_APK = "/sdk/ultimo.apk";
export const RUTA_ULTIMA_META = "/sdk/ultimo.json";
export const EVENTO_ULTIMA_APK = "apkc:ultima-apk";

// El manifiesto fuente del que sale `build/app.apk` se lee, nunca se escribe. Da el paquete
// cuando el llamante no lo trae: es la misma fuente que `pestana.js` usa al exportar el zip.
const RUTA_MANIFIESTO_FUENTE = "/proyecto/AndroidManifest.xml";

async function paqueteDelProyecto(hospedador) {
  if (!hospedador || typeof hospedador.leer !== "function") return "";
  try {
    const respuesta = await hospedador.leer(RUTA_MANIFIESTO_FUENTE);
    if (!respuesta || respuesta.tipo === "error" || !respuesta.bytes) return "";
    const bytes = respuesta.bytes instanceof Uint8Array
      ? respuesta.bytes : new Uint8Array(respuesta.bytes);
    return paqueteDelManifiesto(new TextDecoder().decode(bytes));
  } catch (e) {
    return "";
  }
}

function hexDe(buffer) {
  const bytes = new Uint8Array(buffer);
  let salida = "";
  for (const b of bytes) salida += b.toString(16).padStart(2, "0");
  return salida;
}

// SHA-256 de los bytes, en hexadecimal. Si el navegador no expone `crypto.subtle` (no debería
// pasar en un origen aislado), la copia se guarda igual y el hash queda vacío: el botón no
// finge un valor que no midió.
export async function hashSha256(bytes) {
  if (!bytes || !bytes.length) return "";
  try {
    if (typeof crypto === "undefined" || !crypto.subtle || !crypto.subtle.digest) return "";
    const copia = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes);
    return hexDe(await crypto.subtle.digest("SHA-256", copia));
  } catch (e) {
    return "";
  }
}

// Copia el apk recién compilado a `/sdk/ultimo.apk` y escribe su ficha. Devuelve la ficha
// escrita o null si el origen no existe. Un fallo de OPFS se propaga para que el llamante lo
// cuente en la barra sin convertir un build correcto en un build fallido.
export async function guardarUltimaApk(hospedador, origen, datos = {}) {
  if (!hospedador || typeof hospedador.bytes !== "function") return null;
  const bytes = await hospedador.bytes(origen);
  if (!bytes || !bytes.length) return null;
  return guardarUltimaApkBytes(hospedador, bytes, { ...datos, origen });
}

async function leerCopia(hospedador, ruta) {
  let respuesta;
  try { respuesta = await hospedador.leer(ruta); }
  catch (e) {
    if (/ENOENT|no such file|not found|no existe/i.test(String((e && e.message) || e))) return null;
    throw e;
  }
  if (respuesta && respuesta.tipo === "error") {
    if (/ENOENT|no such file|not found|no existe/i.test(String(respuesta.error || ""))) return null;
    throw new Error(respuesta.error || "no se pudo leer " + ruta);
  }
  const bytes = respuesta && respuesta.bytes !== undefined ? respuesta.bytes : respuesta;
  return bytes ? (bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes)) : new Uint8Array();
}

async function escribirCopia(hospedador, ruta, bytes) {
  const escrito = await hospedador.escribir(ruta, bytes);
  if (escrito && escrito.tipo === "error") throw new Error(escrito.error || "no se pudo escribir " + ruta);
  const releido = await leerCopia(hospedador, ruta);
  if (!releido || releido.length !== bytes.length ||
      !releido.every((b, i) => b === bytes[i])) throw new Error("la copia no coincide al releer " + ruta);
}

async function retirarCopia(hospedador, ruta) {
  const borrado = await hospedador.limpiar(ruta);
  if (!borrado || (borrado.borradoDelDisco !== true && borrado.existia !== false)) {
    throw new Error((borrado && borrado.error) || "no se pudo retirar " + ruta);
  }
}

// Persiste bytes de una APK ya validada, incluso cuando no proceden de un build del proyecto.
// La ficha se publica después de verificar la copia; en fallo se restaura el par anterior.
export async function guardarUltimaApkBytes(hospedador, entrada, datos = {}) {
  if (!hospedador || typeof hospedador.leer !== "function" ||
      typeof hospedador.escribir !== "function" || typeof hospedador.limpiar !== "function") {
    throw new Error("el hospedador no expone leer/escribir/limpiar para guardar la última APK");
  }
  const bytes = entrada instanceof Uint8Array ? entrada.slice() : new Uint8Array(entrada || []);
  if (!bytes.length) throw new Error("la última APK no tiene bytes");
  const sha256 = await hashSha256(bytes);
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error("no se pudo medir el SHA-256 de la última APK");
  const anteriorAPK = await leerCopia(hospedador, RUTA_ULTIMA_APK);
  const anteriorMeta = await leerCopia(hospedador, RUTA_ULTIMA_META);
  const declarado = datos && typeof datos.paquete === "string" ? datos.paquete.trim() : "";
  const paquete = declarado || await paqueteDelProyecto(hospedador);
  const meta = {
    ruta: RUTA_ULTIMA_APK,
    origen: String((datos && datos.origen) || ""),
    tipo: String((datos && datos.tipo) || ""),
    bytes: bytes.length,
    sha256,
    paquete,
    fecha: new Date().toISOString(),
  };
  const metaBytes = new TextEncoder().encode(JSON.stringify(meta));
  try {
    await escribirCopia(hospedador, RUTA_ULTIMA_APK, bytes);
    await escribirCopia(hospedador, RUTA_ULTIMA_META, metaBytes);
  } catch (e) {
    try {
      if (anteriorAPK === null) await retirarCopia(hospedador, RUTA_ULTIMA_APK);
      else await escribirCopia(hospedador, RUTA_ULTIMA_APK, anteriorAPK);
      if (anteriorMeta === null) await retirarCopia(hospedador, RUTA_ULTIMA_META);
      else await escribirCopia(hospedador, RUTA_ULTIMA_META, anteriorMeta);
    } catch (restauracion) {
      throw new Error("falló la copia de última APK y no se pudo verificar la restauración previa: " +
        String((restauracion && restauracion.message) || restauracion));
    }
    throw new Error("falló la copia de última APK; se restauró la anterior: " +
      String((e && e.message) || e));
  }
  return meta;
}

// ¿Hay copia y qué dice su ficha? `hay` solo es true cuando los bytes del apk existen: una
// ficha huérfana (por ejemplo tras borrar la copia) no cuenta como «hay última apk».
export async function leerUltimaApk(hospedador) {
  const vacio = { hay: false, meta: null, bytes: 0 };
  if (!hospedador) return vacio;
  let meta = null;
  try {
    const ficha = await hospedador.leer(RUTA_ULTIMA_META);
    if (ficha && ficha.bytes && ficha.bytes.length) {
      meta = JSON.parse(new TextDecoder().decode(ficha.bytes));
    }
  } catch (e) {
    meta = null;
  }
  let bytes = null;
  try {
    bytes = await hospedador.bytes(RUTA_ULTIMA_APK);
  } catch (e) {
    bytes = null;
  }
  if (!bytes || !bytes.length) return vacio;
  const medidos = await hashSha256(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  if (!meta || meta.sha256 !== medidos || Number(meta.bytes) !== bytes.length) return vacio;
  return { hay: true, meta, bytes: bytes.length };
}

// La fecha de la ficha, corta y legible, sin fingir una zona horaria que no se guardó.
export function fechaDeMeta(meta) {
  const fecha = meta && typeof meta.fecha === "string" ? new Date(meta.fecha) : null;
  if (!fecha || Number.isNaN(fecha.getTime())) return "";
  const dos = (n) => String(n).padStart(2, "0");
  return dos(fecha.getDate()) + "/" + dos(fecha.getMonth() + 1) + " " +
    dos(fecha.getHours()) + ":" + dos(fecha.getMinutes());
}
