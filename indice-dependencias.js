// Contrato de índice estático, sin UI, TrustedTypes o trabajador.
import {MAX_ARTEFACTO} from "./planes-dependencias.js";
import {leerTextoAcotado} from "./wisp.js";
export const RUTA_INDICE = "./deps-index.json";
// Tope del propio índice: se lee con límite antes de parsearlo, así que un fichero crecido o una
// respuesta que no acaba nunca no puede hacerse con la memoria de la pestaña.
export const MAX_INDICE_BYTES = 1 * 1024 * 1024;
const VERSION_INDICE = 1;
const EXTENSIONES = new Set(["jar", "aar", "pom"]);
const PARTE_SEGURA = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
const SHA256 = /^[0-9a-f]{64}$/;

// Una parte de la coordenada acaba en la ruta del índice y en la de OPFS: no puede llevar
// separadores, `..` ni nada que normalice fuera de `/deps/`.
function parteValida(parte) {
  return typeof parte === "string" && PARTE_SEGURA.test(parte) && !parte.includes("..");
}

// El `fichero` del índice es una ruta relativa al origen. Se exige que viva bajo `deps/` y que no
// pueda salirse de ahí (ni `..`, ni absolutas, ni `\`, ni query/fragmento que cambien el destino).
export function ficheroDelOrigenSeguro(fichero) {
  if (typeof fichero !== "string" || !fichero.startsWith("deps/")) return false;
  if (fichero.includes("\\") || /[?#]/.test(fichero) || fichero.includes("//")) return false;
  const partes = fichero.split("/");
  return partes.every((p) => p !== "" && p !== "." && p !== ".." && PARTE_SEGURA.test(p));
}

// Valida una entrada del índice sin arreglarla: si falta un dato o está mal, se devuelve el
// motivo y el índice entero se rechaza. Un índice a medias no se completa a ojo.
export function validarEntrada(entrada) {
  if (!entrada || typeof entrada !== "object" || Array.isArray(entrada)) return "entrada vacía";
  for (const campo of ["coordenada", "grupo", "artefacto", "version", "extension"]) {
    if (typeof entrada[campo] !== "string" || !entrada[campo].trim()) return "falta " + campo;
  }
  if (!parteValida(entrada.grupo)) return "grupo no válido: " + JSON.stringify(entrada.grupo);
  if (!parteValida(entrada.artefacto)) return "artefacto no válido: " + JSON.stringify(entrada.artefacto);
  if (!parteValida(entrada.version)) return "versión no válida: " + JSON.stringify(entrada.version);
  if (!EXTENSIONES.has(entrada.extension)) return "extensión no admitida: " + entrada.extension;
  if (!ficheroDelOrigenSeguro(entrada.fichero)) return "fichero fuera de deps/: " + JSON.stringify(entrada.fichero);
  if (!Number.isInteger(entrada.bytes) || entrada.bytes <= 0) return "bytes no válidos: " + entrada.bytes;
  // El índice es texto del propio origen, pero `bytes` es una declaración suya: sin cota, una
  // sola fila podría anunciar 2 GiB y el tamaño del artefacto dejaría de ser una comprobación.
  if (entrada.bytes > MAX_ARTEFACTO) {
    return "bytes por encima del tope de " + MAX_ARTEFACTO + ": " + entrada.bytes;
  }
  if (typeof entrada.sha256 !== "string" || !SHA256.test(entrada.sha256)) return "sha256 no válido";
  // Coherencia interna: cada campo suelto puede estar bien y la entrada seguir mintiendo. La
  // coordenada ha de nombrar exactamente las tres partes con las que se construye la ruta en
  // OPFS, y la extensión ha de ser la del fichero que se va a descargar; si no, la ficha del
  // panel y lo escrito no describirían el mismo artefacto.
  if (entrada.coordenada !== entrada.grupo + ":" + entrada.artefacto + ":" + entrada.version) {
    return "coordenada no cuadra con grupo:artefacto:versión: " + JSON.stringify(entrada.coordenada);
  }
  if (!nombreDeFichero(entrada.fichero).toLowerCase().endsWith("." + entrada.extension)) {
    return "extensión no cuadra con el fichero: " + JSON.stringify(entrada.extension) + " / " +
      JSON.stringify(entrada.fichero);
  }
  // `licencia`, `licencia_url` y `fecha` son opcionales: un índice viejo sin ellas sigue
  // sirviendo. Si vienen, se exige que sean texto, porque no se completa un dato a ojo. La URL
  // se conserva en el descriptor; no se coteja con el artefacto (no hay con qué hacerlo aquí).
  if (entrada.licencia != null && typeof entrada.licencia !== "string") return "licencia no válida";
  if (entrada.licencia_url != null && typeof entrada.licencia_url !== "string") return "licencia_url no válida";
  if (entrada.fecha != null && typeof entrada.fecha !== "string") return "fecha no válida";
  return "";
}

// Lee y valida `./deps-index.json`. Un 404 no es un fallo de red: es que el workflow todavía no
// publicó nada, y el mensaje lo dice con el comando que hay que ejecutar en GitHub.
export async function leerIndice({ fetchImpl, ruta } = {}) {
  const pedir = fetchImpl || globalThis.fetch;
  const destino = ruta || RUTA_INDICE;
  const respuesta = await pedir(destino, {
    cache: "no-store", credentials: "same-origin", redirect: "error",
  });
  if (respuesta.status === 404) {
    throw new Error("no hay deps-index.json en este origen: ejecuta el workflow de dependencias " +
      "(Actions → deps-maven) con tus coordenadas y publica su artefacto; esta página no descarga de Maven");
  }
  if (!respuesta.ok) throw new Error("el índice respondió " + respuesta.status);
  const tipo = String(respuesta.headers.get("content-type") || "");
  if (/text\/html/i.test(tipo)) throw new Error("el origen devolvió HTML en vez del índice");
  const texto = await leerTextoAcotado(respuesta, MAX_INDICE_BYTES, "deps-index.json");
  let datos;
  try { datos = JSON.parse(texto); }
  catch (e) { throw new Error("deps-index.json no es JSON válido"); }
  if (!datos || datos.version !== VERSION_INDICE || !Array.isArray(datos.artefactos)) {
    throw new Error("deps-index.json no tiene version " + VERSION_INDICE + " y una lista de artefactos");
  }
  const artefactos = [];
  const vistas = new Set();
  for (const entrada of datos.artefactos) {
    const problema = validarEntrada(entrada);
    if (problema) throw new Error("deps-index.json no válido: " + problema);
    if (vistas.has(entrada.coordenada)) {
      throw new Error("deps-index.json no válido: coordenada repetida: " + entrada.coordenada);
    }
    vistas.add(entrada.coordenada);
    artefactos.push(entrada);
  }
  return { version: datos.version, generado: String(datos.generado || ""), artefactos };
}

export function buscarArtefacto(indice, coordenada) {
  const buscada = String(coordenada == null ? "" : coordenada).trim();
  if (!buscada || !indice || !Array.isArray(indice.artefactos)) return null;
  return indice.artefactos.find((a) => a.coordenada === buscada) || null;
}

export function nombreDeFichero(fichero) {
  return fichero.slice(fichero.lastIndexOf("/") + 1);
}

