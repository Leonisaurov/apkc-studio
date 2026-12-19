// Exportar e importar el proyecto como `.zip`, sin dependencias y sin backend.
//
// El zip de salida es el mismo escritor STORE de `app.js` (el que ya usan las pruebas), ahora
// con entradas binarias: un PNG de `res/drawable` tiene que salir byte a byte. El de entrada
// se lee del directorio central y admite STORE y DEFLATE; `DecompressionStream("deflate-raw")`
// es del navegador, no de una librería.
import { makeZip, crc32 } from "./app.js";

const FIRMA_LOCAL = 0x04034b50;
const FIRMA_CENTRAL = 0x02014b50;
const FIRMA_EOCD = 0x06054b50;
// 0xffffffff no es un tamaño: es el centinela que ZIP64 pone cuando el valor de verdad no cabe
// en el campo de 32 bits. Rechazar ZIP64 es el contrato de esta página, así que los centinelas
// se miran antes de cualquier cota y se informan siempre con el mismo mensaje, también cuando
// están dentro del directorio central y no solo en el EOCD.
const CENTINELA_ZIP64 = 0xffffffff;
const MOTIVO_ZIP64 = "el zip usa ZIP64, que esta página no lee; vuelve a exportarlo sin ZIP64";
const EOCD_AUSENTE = -1;
const EOCD_INCOHERENTE = -2;

// Una ruta del zip vale si es relativa, usa `/` y no tiene tramos que salgan del proyecto.
// `C:/…` y `C:\…` son absolutas para Windows aunque no empiecen por `/`, así que tampoco entran.
export function rutaSegura(nombre) {
  const ruta = String(nombre || "").replace(/\/+$/, "");
  if (!ruta || ruta.startsWith("/") || /^[A-Za-z]:/.test(ruta) ||
      ruta.includes("\\") || ruta.includes("\0")) return false;
  return ruta.split("/").every((tramo) => tramo && tramo !== "." && tramo !== "..");
}

// El paquete del manifiesto es el nombre natural del zip y de la carpeta al descomprimir.
export function paqueteDelManifiesto(texto) {
  const m = String(texto || "").match(/\bpackage\s*=\s*"([^"]+)"/);
  return m ? m[1] : "";
}

export function nombreDeZip(paquete) {
  const limpio = String(paquete || "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return (limpio || "proyecto") + ".zip";
}

// --- ajustes del proyecto -------------------------------------------------------------------
// Los ajustes viven en el propio AndroidManifest.xml: no hay un fichero paralelo que se pueda
// desincronizar ni un estado que perder al recargar. `conAjustes` solo toca los atributos que
// pide y deja el resto del XML como estaba.
const ESPACIO_ANDROID = "http://schemas.android.com/apk/res/android";
// Un `>` dentro de un valor entre comillas es legal en XML y no cierra la etiqueta: los
// delimitadores tratan cada valor comillas adentro como una pieza indivisible.
const ETIQUETA_MANIFIESTO = /<manifest\b(?:"[^"]*"|[^>])*>/;
const ETIQUETA_USES_SDK = /<uses-sdk\b(?:"[^"]*"|[^>])*>/;
const DECLARACION_ANDROID =
  /\bxmlns:([A-Za-z_][\w.-]*)\s*=\s*(?:"http:\/\/schemas\.android\.com\/apk\/res\/android"|'http:\/\/schemas\.android\.com\/apk\/res\/android')/;

// El prefijo del namespace de Android no tiene por qué ser `android`: basta con que esté
// enlazado. Si no hay declaración se usa `android`, pero hay que añadirla antes de escribir.
const escapaRegex = (texto) => String(texto).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const prefijoAndroid = (texto) => {
  const etiqueta = String(texto || "").match(ETIQUETA_MANIFIESTO);
  const declarado = etiqueta && etiqueta[0].match(DECLARACION_ANDROID);
  return declarado ? declarado[1] : "android";
};

const atributoDe = (texto, nombre) => {
  const m = String(texto || "").match(new RegExp("\\b" + escapaRegex(nombre) + '\\s*=\\s*"([^"]*)"'));
  return m ? m[1] : "";
};

const atributoAndroid = (texto, nombre) => atributoDe(texto, prefijoAndroid(texto) + ":" + nombre);

export function ajustesDelManifiesto(texto) {
  // Se leen el manifiesto y su bloque uses-sdk efectivos, sin comentarios XML: un comentario
  // con `android:minSdkVersion="19"` no puede cambiar los ajustes que valen para el proyecto.
  const limpio = String(texto || "").replace(/<!--[\s\S]*?-->/g, "");
  const manifiesto = (limpio.match(ETIQUETA_MANIFIESTO) || [""])[0];
  const usos = (limpio.match(ETIQUETA_USES_SDK) || [""])[0];
  const prefijo = prefijoAndroid(limpio);
  const atributoEn = (bloque, nombre) => {
    const m = bloque.match(new RegExp("\\b" + escapaRegex(prefijo + ":" + nombre) + '\\s*=\\s*"([^"]*)"'));
    return m ? m[1] : "";
  };
  return {
    package: atributoDe(manifiesto, "package"),
    versionCode: atributoEn(manifiesto, "versionCode"),
    versionName: atributoEn(manifiesto, "versionName"),
    minSdk: atributoEn(usos, "minSdkVersion"),
    targetSdk: atributoEn(usos, "targetSdkVersion"),
  };
}

function conAtributo(texto, etiqueta, nombre, valor) {
  const encontrada = String(texto).match(etiqueta);
  if (!encontrada) return texto;
  const actual = encontrada[0];
  const conValor = actual.replace(
    new RegExp("(\\b" + escapaRegex(nombre) + '\\s*=\\s*")[^"]*(")'), `$1${valor}$2`);
  if (conValor !== actual) return String(texto).replace(actual, conValor);
  return String(texto).replace(actual, actual.replace(/\s*(\/?)>$/, ` ${nombre}="${valor}"$1>`));
}

export function conAjustes(texto, cambios) {
  let s = String(texto || "");
  if (!/<manifest\b/.test(s)) throw new Error("el texto no parece un AndroidManifest.xml");
  const entero = (v, min, max, nombre) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) {
      throw new Error(nombre + " tiene que ser un entero entre " + min + " y " + max);
    }
    return n;
  };
  const versionCode = entero(cambios.versionCode, 1, 2147483647, "versionCode");
  const minSdk = entero(cambios.minSdk, 21, 35, "minSdk");
  const targetSdk = entero(cambios.targetSdk, 21, 35, "targetSdk");
  if (targetSdk < minSdk) throw new Error("targetSdk no puede ser menor que minSdk");
  const versionName = String(cambios.versionName || "").trim();
  if (!versionName || /["<>&]/.test(versionName) || versionName.length > 64) {
    throw new Error("versionName no puede ir vacío ni llevar «, <, > o &");
  }
  // Escribir `android:*` sin declarar el prefijo deja un XML que ningún parser acepta.
  const cabecera = s.match(ETIQUETA_MANIFIESTO);
  if (cabecera && !DECLARACION_ANDROID.test(cabecera[0])) {
    s = s.replace(ETIQUETA_MANIFIESTO, (bloque) =>
      bloque.replace(/<manifest\b/, '<manifest xmlns:android="' + ESPACIO_ANDROID + '"'));
  }
  const prefijo = prefijoAndroid(s);
  if (!/<uses-sdk\b/.test(s)) {
    s = s.replace(ETIQUETA_MANIFIESTO, (bloque) => bloque + "\n    <uses-sdk />");
  }
  s = conAtributo(s, ETIQUETA_MANIFIESTO, prefijo + ":versionCode", versionCode);
  s = conAtributo(s, ETIQUETA_MANIFIESTO, prefijo + ":versionName", versionName);
  s = conAtributo(s, ETIQUETA_USES_SDK, prefijo + ":minSdkVersion", minSdk);
  s = conAtributo(s, ETIQUETA_USES_SDK, prefijo + ":targetSdkVersion", targetSdk);
  // maxSdkVersion fija la app a una API máxima para siempre y no lo pide nadie al publicar.
  // Solo se retira de <uses-sdk> y de todas sus apariciones: en <uses-permission> significa
  // otra cosa, y un comentario no es marcado.
  s = s.replace(ETIQUETA_USES_SDK, (bloque) =>
    bloque.replace(new RegExp("\\s+" + escapaRegex(prefijo) + ':maxSdkVersion\\s*=\\s*"[^"]*"', "g"), ""));
  return s;
}

// entradas: [[ruta, Uint8Array | string], ...]; las carpetas van con `/` al final.
export function zipDelArbol(entradas) {
  for (const [ruta] of entradas) {
    if (!rutaSegura(ruta)) throw new Error("ruta no exportable: " + ruta);
  }
  return makeZip(entradas);
}

function dato(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function buscaEocd(vista) {
  const desde = Math.max(0, vista.byteLength - 65557);
  let vioIncoherente = false;
  for (let i = vista.byteLength - 22; i >= desde; i--) {
    if (vista.getUint32(i, true) !== FIRMA_EOCD) continue;
    // La firma también puede estar dentro del comentario de un zip legítimo. Solo es el EOCD
    // si el comentario que declara termina justo donde termina el fichero y si su directorio
    // central acaba donde empieza el propio EOCD; un comentario de 22 bytes que empieza con la
    // firma y declara cero entradas cumple lo primero, pero no lo segundo. Los centinelas de
    // ZIP64 se dejan pasar para que `leerZip` dé el aviso de ZIP64, no el de zip roto.
    const largoComentario = vista.getUint16(i + 20, true);
    if (i + 22 + largoComentario !== vista.byteLength) continue;
    const tamCentral = vista.getUint32(i + 12, true);
    const inicioCentral = vista.getUint32(i + 16, true);
    if (tamCentral === CENTINELA_ZIP64 || inicioCentral === CENTINELA_ZIP64) return i;
    if (inicioCentral + tamCentral === i) return i;
    // La firma y el largo del comentario cuadran, pero el directorio no acaba donde dice.
    // Puede ser una firma dentro del comentario, así que se sigue buscando; si al final no
    // aparece un EOCD coherente, se distingue este caso del de que no haya firma ninguna.
    vioIncoherente = true;
  }
  return vioIncoherente ? EOCD_INCOHERENTE : EOCD_AUSENTE;
}

// Un zip ajeno puede declarar tamaños pequeños y expandirse hasta llenar la memoria: el tamaño
// del directorio central es una promesa del fichero, no un hecho, y la auditoría de seguridad
// infló 1024 B declarados a 200 MiB con 653 MB de RSS. Por eso la cota se aplica sobre los bytes
// que el flujo llega a producir de verdad, cortando en cuanto pasa, y no sobre los declarados
// (hallazgo B4 del informe).
const MAX_ENTRADA = 64 * 1024 * 1024;
const MAX_TOTAL = 256 * 1024 * 1024;

// inflarConTope descomprime `deflate-raw` contando lo que sale por el flujo y se detiene, y
// cancela, en cuanto lo producido pasa de `tope`: nunca se materializa más que eso. `nombre` solo
// va en el mensaje, que es el mismo que ve quien importa el fichero.
export async function inflarConTope(bytes, tope, nombre) {
  const lector = new Blob([bytes]).stream()
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .getReader();
  const trozos = [];
  let producido = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    producido += value.length;
    if (producido > tope) {
      // cancelar cierra el flujo: lo que quedaba comprimido no se descomprime ni se guarda
      await lector.cancel();
      throw new Error("el fichero " + nombre + " es demasiado grande para importarlo");
    }
    trozos.push(value);
  }
  const salida = new Uint8Array(producido);
  let at = 0;
  for (const trozo of trozos) { salida.set(trozo, at); at += trozo.length; }
  return salida;
}

// Devuelve [{ ruta, dir, datos }]. Los directorios llevan datos null.
export async function leerZip(bytes, {maxTotal=MAX_TOTAL, maxEntradas=0xfffe}={}) {
  const limiteTotal=Math.min(MAX_TOTAL,maxTotal);
  const vista = dato(bytes);
  const eocd = buscaEocd(vista);
  if (eocd === EOCD_AUSENTE) throw new Error("no es un zip: falta el fin del directorio central");
  if (eocd === EOCD_INCOHERENTE) {
    throw new Error("el fin del directorio central está, pero no cuadra con el directorio: " +
      "se rechaza para no importar solo una parte del proyecto");
  }
  const total = vista.getUint16(eocd + 10, true);
  // El tamaño del directorio central sí es de 32 bits: es la medida con la que se comprueba
  // que el recuento de 16 bits del EOCD no fue truncado al exportar.
  const tamCentral = vista.getUint32(eocd + 12, true);
  const inicioCentral = vista.getUint32(eocd + 16, true);
  if (total === 0xffff || tamCentral === CENTINELA_ZIP64 || inicioCentral === CENTINELA_ZIP64) {
    throw new Error(MOTIVO_ZIP64);
  }
  if (total > maxEntradas) throw new Error("el ZIP contiene demasiadas entradas");
  const salida = [];
  let totalDescomprimido = 0;
  let at = inicioCentral;
  for (let n = 0; n < total; n++) {
    if (at + 46 > vista.byteLength || vista.getUint32(at, true) !== FIRMA_CENTRAL) {
      throw new Error("el directorio central del zip está roto en la entrada " + (n + 1));
    }
    const banderas = vista.getUint16(at + 8, true);
    const metodo = vista.getUint16(at + 10, true);
    const crc = vista.getUint32(at + 16, true);
    const comprimido = vista.getUint32(at + 20, true);
    const tamano = vista.getUint32(at + 24, true);
    const largoNombre = vista.getUint16(at + 28, true);
    const largoExtra = vista.getUint16(at + 30, true);
    const largoComentario = vista.getUint16(at + 32, true);
    const local = vista.getUint32(at + 42, true);
    const nombre = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + largoNombre));
    at += 46 + largoNombre + largoExtra + largoComentario;

    // Estos tres campos del central son de 32 bits y 0xffffffff significa «el valor verdadero
    // va en el extra ZIP64», no un tamaño descomunal. Se comprueban antes de la cota de memoria,
    // del truncado y de la cabecera local para dar siempre el aviso de ZIP64 del EOCD (CASOS
    // Q3/Q4) y no un «demasiado grande» o «truncado» que engañe al reexportar.
    if (comprimido === CENTINELA_ZIP64 || tamano === CENTINELA_ZIP64 ||
        local === CENTINELA_ZIP64) throw new Error(MOTIVO_ZIP64);
    if (banderas & 0x0001) throw new Error("el zip está cifrado: " + nombre);
    if (!rutaSegura(nombre)) throw new Error("ruta insegura en el zip: " + nombre);
    if (tamano > MAX_ENTRADA) throw new Error("el fichero " + nombre + " es demasiado grande para importarlo");
    if (nombre.endsWith("/")) {
      salida.push({ ruta: nombre, dir: true, datos: null });
      continue;
    }
    if (local + 30 > vista.byteLength || vista.getUint32(local, true) !== FIRMA_LOCAL) {
      throw new Error("la cabecera local del zip está rota: " + nombre);
    }
    const nombreLocal = vista.getUint16(local + 26, true);
    const extraLocal = vista.getUint16(local + 28, true);
    const desde = local + 30 + nombreLocal + extraLocal;
    const crudo = bytes.subarray(desde, desde + comprimido);
    if (crudo.length !== comprimido) throw new Error("el zip está truncado: " + nombre);

    let datos;
    if (totalDescomprimido+tamano > limiteTotal) throw new Error("el zip importado pasaría la cota total de memoria");
    if (metodo === 0) datos = crudo;
    else if (metodo === 8) {
      // el tope es el menor entre la cota de una entrada y lo que le queda al conjunto: así el
      // total nunca se pasa ni un byte, aunque el central directory diga otra cosa
      const restante = Math.min(MAX_ENTRADA, limiteTotal - totalDescomprimido);
      datos = await inflarConTope(crudo, restante, nombre);
    } else throw new Error("método de compresión no soportado (" + metodo + "): " + nombre);

    if (tamano !== datos.length) {
      throw new Error("el tamaño de " + nombre + " no cuadra: " + datos.length + " de " + tamano);
    }
    if (crc32(datos) !== crc) throw new Error("el CRC de " + nombre + " no cuadra");
    totalDescomprimido += datos.length;
    if (totalDescomprimido > limiteTotal) throw new Error("el zip importado pasaría la cota total de memoria");

    salida.push({ ruta: nombre, dir: false, datos });
  }
  // Si el EOCD dice menos entradas de las que hay, recorrer solo las declaradas dejaría el
  // resto invisible y `reemplazarProyecto` borraría el proyecto para escribir una parte.
  if (at !== inicioCentral + tamCentral) {
    throw new Error("el recuento del EOCD no cuadra con el directorio central: se leyeron " +
      (at - inicioCentral) + " bytes y el zip declara " + tamCentral +
      "; se rechaza para no importar solo una parte del proyecto");
  }
  return salida;
}

// Los «Download ZIP» de GitHub meten el proyecto en una única carpeta raíz (`repo-rama/`) y el
// manifiesto queda un nivel más abajo. Aquí se recorta ese prefijo, y solo cuando es único y
// lleva el manifiesto dentro: con varias carpetas raíz o un fichero suelto fuera no se adivina
// cuál es el proyecto, se dice. Esto va después de `leerZip`, así que `rutaSegura`, el CRC y las
// cotas ya se aplicaron sobre las rutas originales; recortar un prefijo validado no las relaja.
export function normalizarEntradas(entradas) {
  if (!Array.isArray(entradas) || !entradas.length) throw new Error("el zip está vacío");
  // exportado por esta página (o con el manifiesto en la raíz): no hay nada que recortar
  if (entradas.some((e) => !e.dir && e.ruta === "AndroidManifest.xml")) return entradas;
  const barra = entradas[0].ruta.indexOf("/");
  const prefijo = barra > 0 ? entradas[0].ruta.slice(0, barra + 1) : "";
  if (!prefijo) {
    throw new Error("el zip no trae AndroidManifest.xml en la raíz: " +
      "expórtalo con el manifiesto en la raíz del zip");
  }
  const fuera = entradas.filter((e) => !e.ruta.startsWith(prefijo));
  if (fuera.length) {
    throw new Error("el zip tiene varias carpetas raíz (o ficheros fuera de la única que hay): " +
      "expórtalo con AndroidManifest.xml en la raíz del zip");
  }
  if (!entradas.some((e) => !e.dir && e.ruta === prefijo + "AndroidManifest.xml")) {
    throw new Error("el zip no trae AndroidManifest.xml en la raíz ni dentro de su única carpeta raíz" +
      " (" + prefijo + "): expórtalo con el manifiesto en la raíz del zip");
  }
  // la entrada del directorio raíz queda con ruta vacía: se descarta, no hace falta en el árbol
  return entradas
    .filter((e) => e.ruta !== prefijo)
    .map((e) => ({ ruta: e.ruta.slice(prefijo.length), dir: e.dir, datos: e.datos }));
}
