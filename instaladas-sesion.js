// Persistencia de origen de las apps instaladas. La fase II guardaba el registro bajo la sesión
// de la ventana (`VENTANA`, sessionStorage), así que otra ventana no veía las apps y recargar
// desde un perfil nuevo las perdía. Aquí la clave de `localStorage` dice dónde está el registro
// real, y los bytes siguen en OPFS, bajo `/sdk/instaladas/compartido/`.
//
// `localStorage` guarda SOLO el puntero (`v2:compartido`), nunca bytes ni manifiesto: una cuota
// llena no debe romper la lectura de las apks. Si la clave no está o no es la esperada, se sigue
// usando `VENTANA` en esa pestaña y se reintenta la migración al próximo cargue.
//
// Todo lo que toca este registro pasa por Web Locks con un nombre propio, distinto del candado
// del proyecto (`apkc-studio:/proyecto`). Sin `navigator.locks` no hay escritura: se lanza, no se
// finge un bloqueo con una promesa.

import { hashSha256 } from "./ultima-apk.js";
import { RAIZ_INSTALADAS, rutaManifiesto, rutaApk, sanitizarSesion } from "./instaladas.js";

export const CLAVE_SESION_INSTALADAS = "apkc-studio/instaladas/sesion";
export const VALOR_SESION_COMPARTIDA = "v2:compartido";
export const SESION_COMPARTIDA = "compartido";

const CLAVE_VENTANA = "apkc-studio/ventana";

function ventanaActual() {
  try {
    return sessionStorage.getItem(CLAVE_VENTANA) || "v0";
  } catch (e) {
    return "v0";
  }
}

// Es una función a propósito: los módulos que ya se importaron (el panel, el launcher) la llaman
// en el momento de leer o registrar, así que la migración que corre al cargar la página cambia
// la sesión sin tener que reconstruirlos. Devuelve la sesión de la ventana si la clave no vale.
export function SESION_INSTALADAS() {
  try {
    if (localStorage.getItem(CLAVE_SESION_INSTALADAS) === VALOR_SESION_COMPARTIDA) {
      return SESION_COMPARTIDA;
    }
  } catch (e) {
    // Cuota llena o almacenamiento bloqueado: no hay puntero compartido fiable.
  }
  return ventanaActual();
}

export async function conBloqueoInstaladas(tarea) {
  if (typeof navigator === "undefined" || !navigator.locks ||
      typeof navigator.locks.request !== "function") {
    throw new Error("Web Locks no disponible: no se escriben instaladas sin bloqueo exclusivo");
  }
  return navigator.locks.request("apkc-studio:/sdk/instaladas", { mode: "exclusive" }, tarea);
}

async function bytesDe(hospedador, ruta) {
  const respuesta = await hospedador.leer(ruta);
  if (respuesta && respuesta.tipo === "error") {
    throw new Error(respuesta.error || "no se pudo leer " + ruta);
  }
  const bytes = respuesta && respuesta.bytes !== undefined ? respuesta.bytes : respuesta;
  if (!bytes || !bytes.length) throw new Error("sin bytes en " + ruta);
  return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
}

function textoDe(bytes) {
  return new TextDecoder().decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
}

async function manifiestoDe(hospedador, sesion) {
  let bytes;
  try {
    bytes = await bytesDe(hospedador, rutaManifiesto(sesion));
  } catch (e) {
    // Sin manifiesto no hay nada que migrar: es una instalación nueva.
    return { version: 1, sesion, apps: [] };
  }
  let dato;
  try {
    dato = JSON.parse(textoDe(bytes));
  } catch (e) {
    throw new Error("manifiesto de instaladas ilegible: " + String((e && e.message) || e));
  }
  if (!dato || !Array.isArray(dato.apps)) {
    throw new Error("manifiesto de instaladas con forma desconocida");
  }
  return dato;
}

async function escribirVerificado(hospedador, ruta, bytes) {
  const respuesta = await hospedador.escribir(ruta, bytes);
  if (respuesta && respuesta.tipo === "error") {
    throw new Error(respuesta.error || "no se pudo escribir " + ruta);
  }
  const releido = await bytesDe(hospedador, ruta);
  if (releido.length !== bytes.length ||
      !releido.every((valor, indice) => valor === bytes[indice])) {
    throw new Error("la escritura no se pudo verificar en " + ruta);
  }
  return releido;
}

// Lleva el registro de la ventana al registro compartido del origen. Es transaccional desde el
// punto de vista del manifiesto: solo se publica la clave cuando TODAS las apks han pasado la
// lectura, el hash y la relectura, y cuando la carpeta vieja ha desaparecido del disco.
// `borradoDelDisco === true` es la prueba de que el borrado fue real. Si la carpeta vieja nunca
// existió (`existia === false`) no hay nada que borrar y la migración también termina.
export async function migrar({
  hospedador, sesionAnterior, conBloqueo = conBloqueoInstaladas,
} = {}) {
  if (!hospedador || typeof hospedador.leer !== "function" ||
      typeof hospedador.escribir !== "function" ||
      typeof hospedador.limpiar !== "function") {
    throw new Error("el hospedador no expone leer/escribir/limpiar");
  }
  if (typeof conBloqueo !== "function") {
    throw new Error("la migración exige conBloqueoInstaladas");
  }
  return conBloqueo(async () => {
    const vieja = sanitizarSesion(sesionAnterior || ventanaActual());
    if (vieja === SESION_COMPARTIDA) return { sesion: SESION_COMPARTIDA, apps: 0, migradas: 0 };
    const anterior = await manifiestoDe(hospedador, vieja);
    const apps = [];
    for (const ficha of anterior.apps) {
      if (!ficha || typeof ficha !== "object") continue;
      const esperado = String(ficha.sha256 || "").toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(esperado)) {
        throw new Error("la ficha de " + String(ficha.paquete || "?") + " no tiene SHA-256 medido");
      }
      const rutaVieja = ficha.ruta;
      if (typeof rutaVieja !== "string" || !rutaVieja.startsWith(
          RAIZ_INSTALADAS + "/" + vieja + "/apps/")) {
        throw new Error("una ficha del registro viejo apunta fuera de su raíz");
      }
      const bytes = await bytesDe(hospedador, rutaVieja);
      if (await hashSha256(bytes) !== esperado) {
        throw new Error("los bytes de " + String(ficha.paquete || "?") + " no coinciden con su sha256");
      }
      const destino = rutaApk(SESION_COMPARTIDA, ficha.paquete, esperado.slice(0, 12));
      await escribirVerificado(hospedador, destino, bytes);
      // Se vuelve a leer y se vuelve a medir: copiar no basta, lo que cuenta es lo que hay en OPFS.
      if (await hashSha256(await bytesDe(hospedador, destino)) !== esperado) {
        throw new Error("la copia compartida de " + String(ficha.paquete || "?") + " cambió al releerla");
      }
      apps.push({ ...ficha, ruta: destino, sha256: esperado });
    }

    const rutaCompartida = rutaManifiesto(SESION_COMPARTIDA);
    let compartido = null;
    if (apps.length === 0) {
      // Si la clave se perdió por cuota pero el registro compartido ya está escrito, no lo
      // sobrescribimos con un manifiesto vacío: eso borraría las apps registradas mientras tanto.
      try {
        const crudo = await bytesDe(hospedador, rutaCompartida);
        const dato = JSON.parse(textoDe(crudo));
        if (dato && dato.sesion === SESION_COMPARTIDA && Array.isArray(dato.apps)) compartido = dato;
      } catch (e) { /* no hay registro compartido todavía */ }
    }
    if (!compartido) {
      const manifiesto = {
        version: 1, sesion: SESION_COMPARTIDA,
        actualizado: new Date().toISOString(), apps,
      };
      const releido = await escribirVerificado(hospedador, rutaCompartida,
        new TextEncoder().encode(JSON.stringify(manifiesto)));
      let comprobado = null;
      try { comprobado = JSON.parse(textoDe(releido)); } catch (e) { /* se comprueba abajo */ }
      if (!comprobado || comprobado.sesion !== SESION_COMPARTIDA ||
          comprobado.apps.length !== apps.length) {
        throw new Error("el manifiesto compartido no se pudo verificar tras escribirlo");
      }
    }

    const limpieza = await hospedador.limpiar(RAIZ_INSTALADAS + "/" + vieja);
    if (!limpieza || (limpieza.borradoDelDisco !== true && limpieza.existia !== false)) {
      throw new Error("la carpeta vieja de instaladas sigue en el disco");
    }
    if (typeof hospedador.refrescar === "function") {
      await hospedador.refrescar(RAIZ_INSTALADAS);
    }
    try {
      localStorage.setItem(CLAVE_SESION_INSTALADAS, VALOR_SESION_COMPARTIDA);
    } catch (e) {
      throw new Error("no se pudo guardar la clave de instaladas: " + String((e && e.message) || e));
    }
    return { sesion: SESION_COMPARTIDA, apps: apps.length, migradas: apps.length };
  });
}
