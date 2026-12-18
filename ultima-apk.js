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

// Esta copia se comparte entre pestañas aunque se cambie de proyecto. Mantén
// juntas la validación y el arranque frente a cualquier guardado de Studio.
export function conBloqueoUltimaApk(tarea) {
  const locks = globalThis.navigator?.locks;
  return typeof locks?.request === "function"
    ? locks.request("apkc-studio:/sdk/ultimo.apk", { mode: "exclusive" }, tarea)
    : tarea();
}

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
  if (!hospedador || (typeof hospedador.bytes !== "function" && !(datos && datos.bytes))) return null;
  const bytes = datos && datos.bytes !== undefined
    ? datos.bytes
    : await hospedador.bytes(origen);
  if (!bytes || !bytes.length) return null;
  // El paquete se conserva en la ficha para que «Usar última APK» fije la identidad de permisos
  // `paquete|sha256`, la misma que fija `abrirFicha` con una app instalada. Se toma el que pase
  // el llamante y, si no lo hay, se lee del manifiesto fuente; una apk soltada sin ficha deja el
  // campo vacío, que `identidadPermisos` convierte en `sin-paquete|sha256`.
  const declarado = datos && typeof datos.paquete === "string" ? datos.paquete.trim() : "";
  const paquete = declarado || await paqueteDelProyecto(hospedador);
  const meta = {
    ruta: RUTA_ULTIMA_APK,
    origen: String(origen || ""),
    tipo: String((datos && datos.tipo) || ""),
    bytes: bytes.length,
    sha256: await hashSha256(bytes),
    paquete,
    fecha: new Date().toISOString(),
  };
  return conBloqueoUltimaApk(async () => {
    const escrito = await hospedador.escribir(RUTA_ULTIMA_APK, bytes);
    if (escrito && escrito.tipo === "error") throw new Error(escrito.error || "no se pudo escribir la copia");
    const ficha = await hospedador.escribir(
      RUTA_ULTIMA_META, new TextEncoder().encode(JSON.stringify(meta)));
    if (ficha && ficha.tipo === "error") throw new Error(ficha.error || "no se pudo escribir la ficha");
    return meta;
  });
}

// ¿Hay copia y qué dice su ficha? `hay` solo es true cuando los bytes del apk existen: una
// ficha huérfana (por ejemplo tras borrar la copia) no cuenta como «hay última apk».
export async function leerUltimaApk(hospedador, { verificar = false } = {}) {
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
  const ultima = { hay: true, meta, bytes: bytes.length };
  if (!verificar) return ultima;
  const sha = await hashSha256(bytes);
  return { ...ultima, sha: !meta?.sha256 || meta.sha256 === sha ? sha : "" };
}

// Para abrir, usa la copia real y no el caché de otra versión. El llamante
// mantiene la exclusión hasta que el intérprete consume la ruta validada.
export async function leerUltimaApkVerificada(hospedador) {
  await hospedador.refrescar?.(RUTA_ULTIMA_META);
  const actualizado = await hospedador.refrescar?.(RUTA_ULTIMA_APK);
  if (actualizado?.tipo === "error") return { hay: false, meta: null, sha: "" };
  return leerUltimaApk(hospedador, { verificar: true });
}

// La fecha de la ficha, corta y legible, sin fingir una zona horaria que no se guardó.
export function fechaDeMeta(meta) {
  const fecha = meta && typeof meta.fecha === "string" ? new Date(meta.fecha) : null;
  if (!fecha || Number.isNaN(fecha.getTime())) return "";
  const dos = (n) => String(n).padStart(2, "0");
  return dos(fecha.getDate()) + "/" + dos(fecha.getMonth() + 1) + " " +
    dos(fecha.getHours()) + ":" + dos(fecha.getMinutes());
}
