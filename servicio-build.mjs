// Contrato puro del BuildService de Studio: no toca DOM, OPFS, red ni workers.
// Caracteriza el build actual (debug/release, --inc, v4) y prepara la extracción de
// `compilarCon` sin cambiar el flujo visible. La contraseña del keystore no forma parte
// de la instantánea ni de su identidad; solo llega a `argvDeSolicitud` en memoria.
import { capturarSdkParaBuild } from "./catalogo-sdk.mjs";
import { CATALOGO_SDK_RECUPERADO as CATALOGO_SDK } from "./sdk-instalado.mjs";
export const TIPOS_BUILD = Object.freeze(["debug", "release"]);
export const FASES_BUILD = Object.freeze([
  "preparando", "guardando", "compilando", "verificando", "publicando",
]);
export const FASES_TERMINALES = Object.freeze(["completado", "fallido", "cancelado"]);

const VERSION_SOLICITUD = 1;
const LIMITE_SALIDA = 300000;

function normalizarRutaAbsoluta(valor, campo) {
  if (typeof valor !== "string" || !valor.trim()) {
    throw new TypeError(campo + " debe ser una ruta no vacía.");
  }
  const ruta = valor.trim().replace(/\/{2,}/g, "/");
  if (!ruta.startsWith("/")) throw new TypeError(campo + " debe ser absoluta.");
  const partes = ruta.split("/");
  if (partes.includes("..")) throw new TypeError(campo + " no puede subir con ..");
  return ruta.length > 1 ? ruta.replace(/\/+$/, "") : "/";
}

function textoOpcional(valor, campo) {
  if (valor === undefined || valor === null) return "";
  if (typeof valor !== "string") throw new TypeError(campo + " debe ser texto.");
  return valor;
}

function normalizarSdk(valor, proyecto) {
  if (!valor || typeof valor !== "object") throw new TypeError("sdk es obligatorio.");
  const api = String(valor.api ?? "").trim();
  if (!/^\d+$/.test(api)) throw new TypeError("sdk.api debe ser un número de API.");
  if (typeof valor.codename !== "string") throw new TypeError("sdk.codename debe ser texto.");
  const ruta = normalizarRutaAbsoluta(valor.ruta, "sdk.ruta");
  if (valor.seleccionSdk === undefined) {
    return Object.freeze({ api, codename: valor.codename, ruta });
  }
  let seleccion;
  try {
    seleccion = capturarSdkParaBuild(valor.seleccionSdk, { catalogo: CATALOGO_SDK });
  } catch (e) {
    throw new TypeError("sdk.seleccionSdk inválida: " + (e && e.message ? e.message : e));
  }
  if (seleccion.compileSdk !== Number(api)) {
    throw new TypeError("sdk.seleccionSdk.compileSdk debe coincidir con sdk.api.");
  }
  if (seleccion.proyectoId !== proyecto) {
    throw new TypeError("sdk.seleccionSdk no pertenece a este proyecto.");
  }
  const descriptor = CATALOGO_SDK.porId(seleccion.descriptorId);
  if (!descriptor) throw new TypeError("sdk.seleccionSdk.descriptor desconocido.");
  let rutaLegacy = null;
  try { rutaLegacy = CATALOGO_SDK.rutaLegacy(descriptor); } catch { rutaLegacy = null; }
  if (ruta !== rutaLegacy && ruta !== seleccion.rutaCanonica) {
    throw new TypeError("sdk.ruta no corresponde a la selección SDK.");
  }
  return Object.freeze({ api, codename: valor.codename, ruta, seleccionSdk: seleccion });
}

function normalizarKeystore(valor) {
  if (!valor || typeof valor !== "object") throw new TypeError("keystore es obligatorio.");
  const ruta = normalizarRutaAbsoluta(valor.ruta, "keystore.ruta");
  if (typeof valor.alias !== "string" || !valor.alias.trim()) {
    throw new TypeError("keystore.alias debe ser texto no vacío.");
  }
  // Solo metadatos: la contraseña no se copia ni se serializa con la solicitud.
  return Object.freeze({ ruta, alias: valor.alias.trim() });
}

function normalizarBooleano(valor, campo, porDefecto) {
  if (valor === undefined) return porDefecto;
  if (typeof valor !== "boolean") throw new TypeError(campo + " debe ser booleano.");
  return valor;
}

function normalizarDocumentos(valor) {
  if (valor === undefined) return Object.freeze([]);
  if (!Array.isArray(valor)) throw new TypeError("documentos debe ser un arreglo.");
  const vistos = new Set(), salida = [];
  for (const item of valor) {
    let ruta, revision = "";
    if (typeof item === "string") ruta = item;
    else if (item && typeof item === "object") {
      ruta = item.ruta;
      revision = textoOpcional(item.revision, "documentos.revision");
    } else throw new TypeError("documento inválido.");
    const normalizada = normalizarRutaAbsoluta(ruta, "documentos.ruta");
    if (vistos.has(normalizada)) throw new TypeError("documento duplicado: " + normalizada);
    vistos.add(normalizada);
    salida.push(Object.freeze({ ruta: normalizada, revision }));
  }
  salida.sort((a, b) => (a.ruta < b.ruta ? -1 : a.ruta > b.ruta ? 1 : 0));
  return Object.freeze(salida);
}

function copiarDato(valor, pila = new Set()) {
  if (valor === null || typeof valor === "string" || typeof valor === "boolean") return valor;
  if (typeof valor === "number") {
    if (!Number.isFinite(valor)) throw new TypeError("dependencia numérica inválida.");
    return valor;
  }
  if (Array.isArray(valor)) {
    if (pila.has(valor)) throw new TypeError("dependencia circular.");
    pila.add(valor);
    const copia = Object.freeze(valor.map((v) => copiarDato(v, pila)));
    pila.delete(valor);
    return copia;
  }
  if (typeof valor === "object") {
    const prototipo = Object.getPrototypeOf(valor);
    if (prototipo !== Object.prototype && prototipo !== null) {
      throw new TypeError("dependencia no es un objeto plano serializable.");
    }
    if (pila.has(valor)) throw new TypeError("dependencia circular.");
    pila.add(valor);
    const claves = Object.keys(valor).sort();
    const copia = {};
    for (const clave of claves) {
      const v = valor[clave];
      if (typeof v === "function" || typeof v === "symbol" || v === undefined) {
        throw new TypeError("dependencia no serializable en " + clave + ".");
      }
      // `defineProperty` evita que una clave `__proto__` cambie el prototipo de la copia.
      Object.defineProperty(copia, clave, {
        value: copiarDato(v, pila), enumerable: true, writable: false, configurable: false,
      });
    }
    pila.delete(valor);
    return Object.freeze(copia);
  }
  throw new TypeError("dependencia no serializable.");
}

function normalizarDependencias(valor) {
  if (valor === undefined) return Object.freeze([]);
  if (!Array.isArray(valor)) throw new TypeError("dependencias debe ser un arreglo.");
  const copia = valor.map((d) => copiarDato(d));
  copia.sort((a, b) => {
    const x = JSON.stringify(a), y = JSON.stringify(b);
    return x < y ? -1 : x > y ? 1 : 0;
  });
  return Object.freeze(copia);
}

function normalizarDestino(valor) {
  const base = valor === undefined ? { tipo: "apk-simulator", id: "local" } : valor;
  if (!base || typeof base !== "object") throw new TypeError("destino inválido.");
  if (typeof base.tipo !== "string" || !base.tipo.trim()) {
    throw new TypeError("destino.tipo debe ser texto no vacío.");
  }
  if (typeof base.id !== "string" || !base.id.trim()) {
    throw new TypeError("destino.id debe ser texto no vacío.");
  }
  return Object.freeze({ tipo: base.tipo.trim(), id: base.id.trim() });
}

function jsonCanonico(valor) {
  if (valor === null || typeof valor !== "object") return JSON.stringify(valor);
  if (Array.isArray(valor)) return "[" + valor.map(jsonCanonico).join(",") + "]";
  const claves = Object.keys(valor).sort();
  return "{" + claves.map((k) => JSON.stringify(k) + ":" + jsonCanonico(valor[k])).join(",") + "}";
}

// FNV-1a de 64 bits para la identidad reproducible de la solicitud en memoria.
// No es una huella criptográfica: el artefacto usa SHA-256 en `crearArtefactoBuild`.
function identidadDe(datos) {
  let hash = 0xcbf29ce484222325n;
  const texto = new TextEncoder().encode(jsonCanonico(datos));
  for (const byte of texto) {
    hash ^= BigInt(byte);
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return "b1-" + hash.toString(16).padStart(16, "0");
}

function congelarSolicitud(entrada) {
  if (!entrada || typeof entrada !== "object") throw new TypeError("Solicitud inválida.");
  if (!TIPOS_BUILD.includes(entrada.tipo)) {
    throw new TypeError("tipo de build inválido: " + entrada.tipo);
  }
  const proyecto = normalizarRutaAbsoluta(entrada.proyecto, "proyecto");
  const datos = {
    version: VERSION_SOLICITUD,
    proyecto,
    revisionProyecto: textoOpcional(entrada.revisionProyecto, "revisionProyecto"),
    tipo: entrada.tipo,
    sdk: normalizarSdk(entrada.sdk, proyecto),
    keystore: normalizarKeystore(entrada.keystore),
    incremental: normalizarBooleano(entrada.incremental, "incremental", true),
    v4: normalizarBooleano(entrada.v4, "v4", true),
    documentos: normalizarDocumentos(entrada.documentos),
    dependencias: normalizarDependencias(entrada.dependencias),
    destino: normalizarDestino(entrada.destino),
  };
  return Object.freeze({ ...datos, id: identidadDe(datos) });
}

function exigirSolicitud(solicitud) {
  if (!solicitud || typeof solicitud !== "object" || solicitud.version !== VERSION_SOLICITUD ||
      typeof solicitud.id !== "string" || !/^b1-[0-9a-f]{16}$/.test(solicitud.id) ||
      !TIPOS_BUILD.includes(solicitud.tipo)) {
    throw new TypeError("Solicitud de build inválida.");
  }
  // Reconstruir y comparar impide aceptar una instantánea manipulada que reuse un id válido.
  let reconstruida;
  try { reconstruida = congelarSolicitud(solicitud); } catch { reconstruida = null; }
  if (!reconstruida || reconstruida.id !== solicitud.id) {
    throw new TypeError("Solicitud de build inválida.");
  }
  return reconstruida;
}

export function crearSolicitudBuild(entrada) {
  return congelarSolicitud(entrada);
}

export function identidadSolicitud(solicitud) {
  return exigirSolicitud(solicitud).id;
}

export function argvDeSolicitud(solicitud, credenciales = {}) {
  const s = exigirSolicitud(solicitud);
  if (typeof credenciales.storepass !== "string") {
    throw new TypeError("credenciales.storepass debe ser texto.");
  }
  const argv = ["build"];
  if (s.incremental) argv.push("--inc");
  argv.push("--linker", "go", "--compiler", "go",
    "--android-jar", s.sdk.ruta, "--sdk-version", s.sdk.api, "--codename", s.sdk.codename,
    "--keystore", s.keystore.ruta, "--storepass", credenciales.storepass,
    "--keyalias", s.keystore.alias, "--v4=" + (s.v4 ? "true" : "false"));
  return argv;
}

// Copia redactada para mostrar o recordar una orden sin filtrar contraseñas. No muta `argv`.
export function redactarArgv(argv) {
  return argv.map((arg, i) => {
    const s = String(arg);
    const igual = s.indexOf("=");
    if (igual > 0 && /pass/i.test(s.slice(0, igual))) return s.slice(0, igual + 1) + "***";
    const anterior = String(argv[i - 1] || "");
    // Solo un indicador con valor separado consume el argumento siguiente;
    // `--old-storepass=valor` ya quedó redactado arriba y no debe ocultar `--out`.
    if (anterior.startsWith("-") && anterior.indexOf("=") < 0 && /pass/i.test(anterior)) return "***";
    return s;
  });
}

// Última línea no vacía de un trozo de salida, sin códigos ANSI y acotada, para el estado
// de fase del panel. No sustituye el buffer de CONSOLA ni modifica el texto recibido.
export function ultimaLineaDeSalida(texto, maximo = 70) {
  const limpio = String(texto ?? "").replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");
  const lineas = limpio.split("\n").filter((l) => l.trim());
  const ultima = lineas[lineas.length - 1];
  if (!ultima) return "";
  const recortada = ultima.trim();
  return maximo === undefined ? recortada : recortada.slice(0, maximo);
}

function estadoFrozen(ejecucion) {
  return Object.freeze({
    solicitud: ejecucion.solicitud,
    fase: ejecucion.fase,
    terminal: ejecucion.terminal,
    cancelado: ejecucion.cancelado,
    motivoCancelacion: ejecucion.motivoCancelacion,
    codigo: ejecucion.codigo,
    error: ejecucion.error,
    salida: ejecucion.salida,
    artefacto: ejecucion.artefacto,
  });
}

function indiceFase(fase) {
  const i = FASES_BUILD.indexOf(fase);
  if (i < 0) throw new TypeError("Fase de build desconocida: " + fase);
  return i;
}

// Solo los artefactos sellados por `crearArtefactoBuild` en esta sesión pueden
// considerarse propios sin volver a leer sus bytes. Una copia plana con la misma
// forma no entra: eso cierra el artefacto forjado sin convertir la identidad en fe.
const artefactosCreados = new WeakSet();

function formaArtefactoValida(artefacto, idSolicitud) {
  if (!artefacto || typeof artefacto !== "object" || artefacto.solicitud !== idSolicitud ||
      typeof artefacto.ruta !== "string" || !artefacto.ruta.startsWith("/") ||
      artefacto.ruta.split("/").includes("..")) return false;
  return Number.isSafeInteger(artefacto.bytes) && artefacto.bytes >= 0 &&
    typeof artefacto.sha256 === "string" && /^[0-9a-f]{64}$/.test(artefacto.sha256);
}

function pareceArtefactoValido(artefacto, idSolicitud) {
  return formaArtefactoValida(artefacto, idSolicitud) && artefactosCreados.has(artefacto);
}

function bytesDe(valor) {
  if (valor instanceof Uint8Array) return valor;
  if (valor instanceof ArrayBuffer) return new Uint8Array(valor);
  if (ArrayBuffer.isView(valor)) return new Uint8Array(valor.buffer, valor.byteOffset, valor.byteLength);
  throw new TypeError("artefacto.bytes debe ser binario.");
}

async function sha256De(datos) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("SHA-256 no está disponible en este entorno.");
  const resumen = await subtle.digest("SHA-256", datos);
  return Array.from(new Uint8Array(resumen), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function crearEjecucionBuild(solicitud, { limiteSalida = LIMITE_SALIDA } = {}) {
  const s = exigirSolicitud(solicitud);
  if (!Number.isSafeInteger(limiteSalida) || limiteSalida < 1) {
    throw new TypeError("limiteSalida debe ser un entero positivo.");
  }
  const ejecucion = {
    solicitud: s.id, fase: "preparando", terminal: false, cancelado: false,
    motivoCancelacion: "", codigo: null, error: "", salida: "", artefacto: null,
  };
  function estado() { return estadoFrozen(ejecucion); }
  function avanzar(fase) {
    const siguiente = indiceFase(fase);
    if (ejecucion.terminal) throw new Error("El build ya terminó.");
    const actual = indiceFase(ejecucion.fase);
    if (siguiente < actual) throw new Error("El build no puede retroceder de " + ejecucion.fase + " a " + fase + ".");
    if (siguiente > actual + 1) {
      throw new Error("El build debe avanzar en orden: " + ejecucion.fase + " -> " + fase + ".");
    }
    ejecucion.fase = fase;
    return estado();
  }
  function registrarSalida(trozo) {
    if (ejecucion.terminal) return estado();
    const texto = ejecucion.salida + String(trozo ?? "");
    if (texto.length <= limiteSalida) {
      ejecucion.salida = texto;
    } else {
      // Recorte al final por límite de unidades UTF-16, sin partir pares sustitutos.
      let inicio = texto.length - limiteSalida;
      const primero = texto.charCodeAt(inicio);
      if (primero >= 0xDC00 && primero <= 0xDFFF) inicio += 1;
      ejecucion.salida = texto.slice(inicio);
    }
    return estado();
  }
  function cancelar(motivo = "") {
    if (ejecucion.terminal) return false;
    ejecucion.cancelado = true;
    ejecucion.terminal = true;
    ejecucion.fase = "cancelado";
    ejecucion.motivoCancelacion = String(motivo ?? "");
    ejecucion.artefacto = null;
    return true;
  }
  function terminar({ codigo, error = "", artefacto = null } = {}) {
    if (ejecucion.terminal) return estado();
    if (!Number.isSafeInteger(codigo)) throw new TypeError("codigo debe ser un entero.");
    if (codigo === 0 && ejecucion.fase !== "publicando") {
      throw new Error("Un build correcto debe llegar a la fase publicando.");
    }
    if (codigo === 0 && !pareceArtefactoValido(artefacto, s.id)) {
      throw new TypeError("El artefacto no pertenece a esta solicitud de build.");
    }
    // Validado todo antes de mutar: un terminar rechazado deja la ejecución intacta.
    ejecucion.codigo = codigo;
    ejecucion.terminal = true;
    if (codigo === 0) {
      ejecucion.fase = "completado";
      ejecucion.error = "";
      ejecucion.artefacto = artefacto;
    } else {
      ejecucion.fase = "fallido";
      ejecucion.error = String(error ?? "");
      ejecucion.artefacto = null;
    }
    return estado();
  }
  function puedeContinuar() { return !ejecucion.terminal && !ejecucion.cancelado; }
  return Object.freeze({ estado, avanzar, registrarSalida, cancelar, terminar, puedeContinuar });
}

export async function crearArtefactoBuild(solicitud, { ruta, bytes } = {}) {
  const s = exigirSolicitud(solicitud);
  const normalizada = normalizarRutaAbsoluta(ruta, "artefacto.ruta");
  const datos = bytesDe(bytes);
  const sha256 = await sha256De(datos);
  const artefacto = Object.freeze({ solicitud: s.id, ruta: normalizada, bytes: datos.byteLength, sha256 });
  artefactosCreados.add(artefacto);
  return artefacto;
}

export function coincideArtefacto(artefacto, solicitud) {
  let s;
  try { s = exigirSolicitud(solicitud); } catch { return false; }
  return pareceArtefactoValido(artefacto, s.id);
}

// Solo una orden terminada con código 0 puede seguir a publicación o sellado.
export function resultadoTerminadoOk(resultado) {
  return !!resultado && resultado.tipo === "terminado" && resultado.codigo === 0;
}

function lineasDeVerificacion(consola) {
  return String(consola || "")
    .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "")
    .split(/\r?\n/)
    .map((linea) => linea.trim().replace(/^\[verify\]\s*/, ""))
    .filter(Boolean);
}

// Exige el veredicto al inicio de su propia línea: un CommonName de certificado que contenga
// el texto «v4 ... ok» no puede fabricar el veredicto.
export function veredictoVerificacionValido(resultado, { esperaIdsig = false } = {}) {
  if (!resultadoTerminadoOk(resultado)) return false;
  const lineas = lineasDeVerificacion(resultado.consola);
  // Los veredictos reales se imprimen antes de la línea del certificado; un CN con saltos de
  // línea puede añadir texto «v4 ... ok» después de `certificado`, y se descarta.
  const corte = lineas.findIndex((l) => /^certificado\b/.test(l));
  const veredictos = corte < 0 ? lineas : lineas.slice(0, corte);
  const v2 = veredictos.some((l) => /^v2 \(APK Signature Scheme v2\): ok(?:\s|—|$)/.test(l));
  if (!v2) return false;
  if (esperaIdsig) {
    const v4 = veredictos.some((l) => /^v4 \(APK Signature Scheme v4\): ok(?:\s|—|$)/.test(l));
    if (!v4) return false;
  }
  return true;
}

// Verifica una instantánea escribiendo un par temporal apk (+ .idsig hermano si existe) y lo
// limpia siempre en finally. Sin instantánea conserva el comportamiento de verificar la ruta.
export async function ejecutarVerificacionTemporal(instantanea, {
  escribir, limpiar, ejecutar, token, carpeta = "/sdk",
} = {}) {
  const bytes = instantanea instanceof Uint8Array
    ? instantanea : (instantanea && instantanea.bytes ? instantanea.bytes : null);
  const idsig = instantanea && !(instantanea instanceof Uint8Array) && instantanea.idsig
    ? instantanea.idsig : null;
  if (!bytes) return { resultado: await ejecutar("build/app.apk"), ruta: "build/app.apk", temporal: false };
  const sufijo = String(token || (Date.now().toString(36) + Math.random().toString(36).slice(2)))
    .replace(/[^a-zA-Z0-9-]/g, "");
  const ruta = String(carpeta || "/sdk").replace(/\/+$/, "") + "/.apkc-verificar-" + sufijo + ".apk";
  const rutaIdsig = ruta + ".idsig";
  let intentoApk = false, intentoIdsig = false;
  try {
    intentoApk = true;
    const escrito = await escribir(ruta, bytes);
    if (escrito && escrito.tipo === "error") {
      throw new Error(escrito.error || "no se pudo escribir la copia a verificar");
    }
    if (idsig && idsig.length) {
      intentoIdsig = true;
      const escritoIdsig = await escribir(rutaIdsig, idsig);
      if (escritoIdsig && escritoIdsig.tipo === "error") {
        throw new Error(escritoIdsig.error || "no se pudo escribir el .idsig a verificar");
      }
    }
    const resultado = await ejecutar(ruta);
    return { resultado, ruta, rutaIdsig: intentoIdsig ? rutaIdsig : null, temporal: true };
  } finally {
    if (intentoIdsig) { try { await limpiar(rutaIdsig); } catch { /* copia temporal */ } }
    if (intentoApk) { try { await limpiar(ruta); } catch { /* copia temporal */ } }
  }
}

// Ejecuta una acción sobre build/app.apk solo si la ruta contiene la misma huella verificada
// del build dueño. Todo ocurre bajo el candado del consumidor; si otro build la reemplazó,
// se omite únicamente esa acción (preview/swap) y nunca se procesa el artefacto ajeno.
export async function ejecutarAccionSobreArtefacto({
  shaEsperado, conBloqueo, leerActual, huella, accion, alOmitir,
} = {}) {
  if (!shaEsperado || typeof conBloqueo !== "function" || typeof leerActual !== "function" ||
      typeof huella !== "function" || typeof accion !== "function") return null;
  return conBloqueo(async () => {
    let bytes = null;
    try { bytes = await leerActual(); } catch { bytes = null; }
    if (!bytes || !bytes.length) {
      if (typeof alOmitir === "function") alOmitir("ausente");
      return null;
    }
    let actualSha = "";
    try { actualSha = await huella(bytes); } catch { actualSha = ""; }
    if (actualSha !== shaEsperado) {
      if (typeof alOmitir === "function") alOmitir("cambiado");
      return null;
    }
    return accion();
  });
}

// Copia los bytes del build mientras el candado sigue tomado: digest, descarga y última APK
// consumen esta instantánea aunque otra escritura reemplace `build/app.apk` después.
export async function capturarArtefactoBuild({ ruta, leerBytes, leerIdsig } = {}) {
  let apk = null, idsig = null;
  try { apk = await leerBytes(ruta); } catch { apk = null; }
  if (leerIdsig) {
    try { idsig = await leerIdsig(ruta + ".idsig"); } catch { idsig = null; }
  }
  const copia = (bytes) => {
    if (!bytes || !bytes.length) return null;
    const vista = bytes instanceof Uint8Array ? bytes
      : (ArrayBuffer.isView(bytes) ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        : new Uint8Array(bytes));
    return new Uint8Array(vista);
  };
  return Object.freeze({ ruta: String(ruta || ""), bytes: copia(apk), idsig: copia(idsig) });
}

// Verifica la instantánea antes de tocar enlaces, ofrecer descarga o publicar. Si el
// verificador no devuelve terminado con código 0, no se llama a los callbacks de publicación.
export async function prepararPublicacionBuild(ejecucion,
  { descargar, ofrecerDescarga, verificar, sellar, esperaIdsig = false } = {}) {
  const estado = () => (ejecucion && typeof ejecucion.estado === "function" ? ejecucion.estado() : null);
  const cancelado = () => {
    const st = estado();
    return !!st && (st.cancelado === true || st.fase === "cancelado");
  };
  const activo = () => !ejecucion || ejecucion.puedeContinuar();
  const motivoInactivo = () => (cancelado() ? "cancelado" : "no-activo");
  if (!activo()) return { ok: false, motivo: motivoInactivo() };
  try {
    if (ejecucion) ejecucion.avanzar("verificando");
    const verificacion = await verificar();
    if (!activo()) return { ok: false, motivo: motivoInactivo() };
    if (!veredictoVerificacionValido(verificacion, { esperaIdsig })) {
      const codigo = verificacion && Number.isInteger(verificacion.codigo) && verificacion.codigo !== 0
        ? verificacion.codigo : 1;
      const motivo = !resultadoTerminadoOk(verificacion)
        ? "la verificación no terminó con código 0"
        : (esperaIdsig && !/v4 \(APK Signature Scheme v4\): ok/.test(String(verificacion.consola || ""))
          ? "la verificación no confirmó la firma v4 del .idsig"
          : "la verificación no confirmó la firma v2");
      if (ejecucion && ejecucion.puedeContinuar()) ejecucion.terminar({ codigo, error: motivo });
      return { ok: false, motivo, codigo };
    }
    if (ejecucion) ejecucion.avanzar("publicando");
    if (!activo()) return { ok: false, motivo: motivoInactivo() };
    let artefacto = null;
    if (typeof sellar === "function") {
      artefacto = await sellar();
      if (cancelado()) return { ok: false, motivo: "cancelado" };
      if (!artefacto) return { ok: false, motivo: "sin-artefacto" };
    }
    if (cancelado()) return { ok: false, motivo: "cancelado" };
    await descargar();
    if (cancelado()) return { ok: false, motivo: "cancelado" };
    await ofrecerDescarga();
    return { ok: true, artefacto };
  } catch (e) {
    if (ejecucion && ejecucion.puedeContinuar()) {
      ejecucion.terminar({ codigo: 1, error: String((e && e.message) || e) });
    }
    throw e;
  }
}

// Sella el artefacto del build al final del flujo. La guarda de cancelación se comprueba
// antes de leer bytes y otra vez antes de terminar, porque detener() puede llegar durante
// la lectura o el cálculo del digest. Un fallo deja la ejecución en `fallido`, no colgada.
export async function sellarArtefactoBuild(ejecucion, solicitud,
  { ruta, leerBytes, crearArtefacto = crearArtefactoBuild } = {}) {
  if (!ejecucion || typeof ejecucion.puedeContinuar !== "function" ||
      typeof ejecucion.terminar !== "function" || !ejecucion.puedeContinuar()) return null;
  try {
    const bytes = typeof leerBytes === "function" ? await leerBytes(ruta) : null;
    if (!bytes || !bytes.length) throw new Error("build/app.apk no existe o está vacío");
    const artefacto = await crearArtefacto(solicitud, { ruta, bytes });
    // La cancelación o un cambio pueden llegar mientras se espera el hash.
    if (!ejecucion.puedeContinuar()) return null;
    ejecucion.terminar({ codigo: 0, artefacto });
    return artefacto;
  } catch (e) {
    if (ejecucion.puedeContinuar()) {
      ejecucion.terminar({ codigo: 1,
        error: "no se pudo identificar el artefacto: " + (e && e.message ? e.message : e) });
    }
    return null;
  }
}

// Comprobación con bytes para artefactos que se copiaron o serializaron fuera del módulo:
// recalcula el digest en lugar de confiar en la forma declarada.
export async function verificarArtefactoBuild(solicitud, artefacto, bytes) {
  let s;
  try { s = exigirSolicitud(solicitud); } catch { return false; }
  if (!formaArtefactoValida(artefacto, s.id)) return false;
  try {
    const datos = bytesDe(bytes);
    if (datos.byteLength !== artefacto.bytes) return false;
    return (await sha256De(datos)) === artefacto.sha256;
  } catch { return false; }
}
