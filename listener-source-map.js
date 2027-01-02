import { hashSha256 } from "./ultima-apk.js";
import { sinComentariosJava } from "./autocompletado-datos.js";

const CODIGOS_CALLBACK = new Set([
  "(Landroid/view/View;)V",
  "(Ljava/lang/CharSequence;III)V",
  "(Landroid/text/Editable;)V",
]);
const MAX_ARCHIVOS_JAVA = 512;
const MAX_BYTES_FUENTE = 8 * 1024 * 1024;

function rutaLimpia(ruta) {
  const original = String(ruta || "").replaceAll("\\", "/");
  if (!original.startsWith("/")) return "";
  const partes = original.slice(1).split("/");
  if (partes.some((p) => !p || p === "." || p === "..")) return "";
  return "/" + partes.join("/");
}

function tipoPrincipal(texto) {
  const limpio = sinComentariosJava(String(texto || ""));
  const paquete = /^\s*package\s+([\w.]+)\s*;/m.exec(limpio)?.[1] || "";
  const tipos = [...limpio.matchAll(/\b(?:class|interface|enum|record)\s+([A-Za-z_$][\w$]*)/g)]
    .map((m) => m[1]);
  return { paquete, tipos };
}

function shaEsValido(sha) {
  return typeof sha === "string" && /^[0-9a-f]{64}$/.test(sha);
}

function rutasJava(arbol, proyecto) {
  const raiz = rutaLimpia(proyecto);
  if (!raiz || !Array.isArray(arbol?.nodos)) return null;
  const prefijo = raiz + "/";
  return [...new Set(arbol.nodos
    .filter((n) => n && !n.dir && typeof n.ruta === "string")
    .map((n) => rutaLimpia(n.ruta))
    .filter((ruta) => ruta && ruta.startsWith(prefijo) && ruta.endsWith(".java") &&
      !ruta.slice(prefijo.length).split("/").some((p) =>
        p === "build" || p === ".gradle" || p === "node_modules")))]
    .sort();
}

export async function capturarFuentesJava(hospedador, proyecto = "/proyecto") {
  if (!hospedador || typeof hospedador.arbol !== "function" || typeof hospedador.bytes !== "function") return null;
  let arbol;
  try { arbol = await hospedador.arbol(); } catch (e) { return null; }
  const rutas = rutasJava(arbol, proyecto);
  if (!rutas) return null;
  if (rutas.length > MAX_ARCHIVOS_JAVA) return null;
  const archivos = [];
  let total = 0;
  for (const ruta of rutas) {
    let bytes;
    try { bytes = await hospedador.bytes(ruta); } catch (e) { return null; }
    if (!bytes || !bytes.length) return null;
    total += bytes.length;
    if (total > MAX_BYTES_FUENTE) return null;
    const contenido = new TextDecoder().decode(bytes);
    const sha256 = await hashSha256(bytes);
    if (!shaEsValido(sha256)) return null;
    const { paquete, tipos } = tipoPrincipal(contenido);
    archivos.push({ ruta, sha256, bytes: bytes.length, paquete, tipos });
  }
  return { raiz: rutaLimpia(proyecto), archivos };
}

export function mismasFuentes(a, b) {
  if (!a || !b || a.raiz !== b.raiz || !Array.isArray(a.archivos) || !Array.isArray(b.archivos) ||
      a.archivos.length !== b.archivos.length) return false;
  return a.archivos.every((f, i) => f.ruta === b.archivos[i]?.ruta &&
    f.sha256 === b.archivos[i]?.sha256 && f.bytes === b.archivos[i]?.bytes &&
    f.paquete === b.archivos[i]?.paquete && JSON.stringify(f.tipos) === JSON.stringify(b.archivos[i]?.tipos));
}

export async function crearMapaFuenteDeBuild(hospedador, proyecto, bytesApk, fuentesAntes = null) {
  if (!fuentesAntes) return null;
  const artifactSha256 = await hashSha256(bytesApk);
  if (!shaEsValido(artifactSha256)) return null;
  const actuales = await capturarFuentesJava(hospedador, proyecto);
  if (!actuales || (fuentesAntes && !mismasFuentes(fuentesAntes, actuales))) return null;
  return { version: 1, artifactSha256, raiz: actuales.raiz, archivos: actuales.archivos };
}

function nombreSimple(ruta) {
  return String(ruta || "").split("/").pop() || "";
}

function nombreClasePrincipal(clase) {
  let nombre = String(clase || "").trim();
  if (nombre.startsWith("L") && nombre.endsWith(";")) nombre = nombre.slice(1, -1);
  nombre = nombre.replaceAll("/", ".");
  if (!/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/.test(nombre)) return "";
  const partes = nombre.split(".");
  const indiceTipo = partes.findIndex((p) => /^[A-Z_$]/.test(p));
  if (indiceTipo < 0) return "";
  const paquete = partes.slice(0, indiceTipo).join(".");
  const tipo = partes[indiceTipo].split("$")[0];
  return paquete ? paquete + "." + tipo : tipo;
}

export function fuenteDeOyente(mapa, evento) {
  if (!mapa || mapa.version !== 1 || !shaEsValido(mapa.artifactSha256) ||
      !Array.isArray(mapa.archivos) || !evento ||
      !Number.isInteger(evento.linea) || evento.linea < 1 ||
      typeof evento.archivo !== "string" || !evento.archivo ||
      typeof evento.metodo !== "string" || !evento.metodo || !CODIGOS_CALLBACK.has(evento.proto)) return null;
  const clasePrincipal = nombreClasePrincipal(evento.clase);
  if (!clasePrincipal) return null;
  const candidatas = mapa.archivos.filter((f) => f && nombreSimple(f.ruta) === evento.archivo &&
    shaEsValido(f.sha256) && Array.isArray(f.tipos) && f.tipos.some((tipo) =>
      (f.paquete ? f.paquete + "." : "") + String(tipo).split("$")[0] === clasePrincipal));
  if (candidatas.length !== 1) return null;
  return { ruta: candidatas[0].ruta, linea: evento.linea, sha256: candidatas[0].sha256,
    artifactSha256: mapa.artifactSha256 };
}

export async function mapaDeFuentesSigueVigente(hospedador, mapa, bytesApk) {
  if (!mapa || mapa.version !== 1 || !shaEsValido(mapa.artifactSha256) ||
      await hashSha256(bytesApk) !== mapa.artifactSha256) return false;
  const actuales = await capturarFuentesJava(hospedador, mapa.raiz);
  return mismasFuentes(mapa, actuales);
}
