// Planes puros de dependencias compartidos por el editor legacy y UUID.
// Sin DOM, Trusted Types, worker, WISP ni red.
const PARTE_SEGURA = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
// Las mismas cotas que `leerZip` aplica al zip del proyecto: un artefacto no puede traer un
// fichero de más de 64 MiB ni pasar de 256 MiB en total.
export const MAX_ARTEFACTO = 64 * 1024 * 1024;
const MAX_TOTAL = 256 * 1024 * 1024;
const ABIS = new Set(["armeabi", "armeabi-v7a", "arm64-v8a", "x86", "x86_64", "mips", "mips64", "riscv64"]);
const ISLA = /^[0-9a-f]{8,40}$/;


export function sha256Hex(bytes) {
  const datos = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return globalThis.crypto.subtle.digest("SHA-256", datos)
    .then((resumen) => [...new Uint8Array(resumen)].map((b) => b.toString(16).padStart(2, "0")).join(""));
}

// --- vía local: decidir qué escribe cada fichero, antes de tocar OPFS --------------------------

function fnv32(texto, semilla) {
  let h = semilla >>> 0;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// Doce hex, como el `sha1(coord)[:12]` con el que `apkc-deps` nombra la isla de `res/__deps/`.
// Es síncrono y no verifica nada: solo da un nombre estable a la carpeta de recursos de un .aar.
export function hashCorto(texto) {
  const t = String(texto || "");
  const a = fnv32(t, 0x811c9dc5).toString(16).padStart(8, "0");
  const b = fnv32(t, 0x9e3779b9).toString(16).padStart(8, "0");
  return (a + b).slice(0, 12);
}

function tramosSeguros(ruta) {
  if (typeof ruta !== "string" || !ruta || ruta.startsWith("/") || ruta.includes("\\")) return null;
  const tramos = ruta.split("/");
  // `__deps` es la única carpeta que empieza por guion bajo: es el nombre fijo de la isla de
  // recursos que entiende `apkc-deps`, y no puede quedar fuera por la regla general.
  return tramos.every((t) => t === "__deps" || PARTE_SEGURA.test(t)) ? tramos : null;
}

// La ruta que un paquete (el .zip que exporta `apkc-deps`, o el proyecto que ya la tiene) puede
// aportar al proyecto. Todo lo demás se ignora: `src/`, `AndroidManifest.xml` o el `res/` propio
// no se pisan desde una importación de dependencias.
export function destinoDeRutaDePaquete(ruta) {
  const t = tramosSeguros(ruta);
  if (!t) return "";
  if (t.length === 2 && t[0] === "jar" && /\.jar$/.test(t[1])) return ruta;
  if (t.length === 3 && t[0] === "lib" && ABIS.has(t[1]) && /\.so$/.test(t[2])) return ruta;
  if (t.length === 5 && t[0] === "res" && t[1] === "__deps" && ISLA.test(t[2])) return ruta;
  return "";
}

export function tipoDeFichero(nombre) {
  const n = String(nombre || "").toLowerCase();
  if (n.endsWith(".zip")) return "zip";
  if (n.endsWith(".aar")) return "aar";
  if (n.endsWith(".jar")) return "jar";
  return "";
}

function nombreBase(nombre, extension) {
  const limpio = String(nombre || "").replace(new RegExp("\\" + extension + "$", "i"), "")
    .replace(/[^A-Za-z0-9._+-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  return PARTE_SEGURA.test(limpio) ? limpio : "";
}

// Acumula el plan con las cotas de `leerZip`: ni un fichero de más de 64 MiB ni 256 MiB en total.
function acumulador() {
  const ficheros = [];
  let total = 0;
  return {
    ficheros,
    meter(ruta, datos, origen) {
      const bytes = datos instanceof Uint8Array ? datos : new Uint8Array(datos || []);
      if (bytes.length > MAX_ARTEFACTO) {
        throw new Error("el fichero " + (origen || ruta) + " pasa de 64 MB: no se importa");
      }
      total += bytes.length;
      if (total > MAX_TOTAL) throw new Error("la importación pasa la cota total de 256 MB");
      ficheros.push({ ruta, bytes, origen: origen || ruta });
    },
  };
}

// Un .zip con la forma que deja `apkc-deps`: `jar/*.jar`, `lib/<abi>/*.so` y
// `res/__deps/<isla>/<tipo>/<archivo>`. Las rutas ya vienen validadas y con CRC por `leerZip`.
export function planDePaquete(entradas) {
  if (!Array.isArray(entradas) || !entradas.length) throw new Error("el paquete está vacío");
  const acc = acumulador();
  let ignorados = 0;
  for (const entrada of entradas) {
    if (!entrada || entrada.dir || !entrada.datos) { ignorados++; continue; }
    const destino = destinoDeRutaDePaquete(entrada.ruta);
    if (!destino) { ignorados++; continue; }
    acc.meter(destino, entrada.datos, entrada.ruta);
  }
  if (!acc.ficheros.length) {
    throw new Error("el .zip no trae jar/*.jar, lib/<abi>/*.so ni " +
      "res/__deps/<isla>/<tipo>/<archivo>: nada que importar");
  }
  return { ficheros: acc.ficheros, ignorados };
}

// Un .aar se abre como zip y se reparte: `classes.jar` y `libs/*.jar` a `jar/`, `jni/<abi>/*.so`
// a `lib/<abi>/` y `res/**` a `res/__deps/<isla>/…`. El manifiesto, el R.txt y los META-INF se
// ignoran a propósito: su fusión no está en esta vía y no se inventa.
export function planDeAar(nombre, entradas) {
  const base = nombreBase(nombre, ".aar");
  if (!base) throw new Error("el nombre del .aar no sirve para nombrar el jar: " + JSON.stringify(nombre));
  if (!Array.isArray(entradas) || !entradas.length) throw new Error("el .aar " + nombre + " está vacío");
  const isla = hashCorto(base);
  const acc = acumulador();
  let ignorados = 0;
  for (const entrada of entradas) {
    if (!entrada || entrada.dir || !entrada.datos) { ignorados++; continue; }
    const ruta = String(entrada.ruta || "");
    if (ruta === "classes.jar") { acc.meter("jar/" + base + ".jar", entrada.datos, ruta); continue; }
    if (ruta.startsWith("libs/") && ruta.endsWith(".jar")) {
      const t = tramosSeguros(ruta);
      if (t && t.length === 2) {
        acc.meter("jar/" + base + "-" + t[1].slice(0, -4) + ".jar", entrada.datos, ruta);
        continue;
      }
    }
    if (ruta.startsWith("jni/") && ruta.endsWith(".so")) {
      const t = tramosSeguros(ruta);
      if (t && t.length === 3 && ABIS.has(t[1])) { acc.meter("lib/" + t[1] + "/" + t[2], entrada.datos, ruta); continue; }
    }
    if (ruta.startsWith("res/")) {
      const t = tramosSeguros(ruta);
      if (t && t.length >= 3) {
        acc.meter("res/__deps/" + isla + "/" + t.slice(1).join("/"), entrada.datos, ruta);
        continue;
      }
    }
    ignorados++;
  }
  if (!acc.ficheros.length) throw new Error("el .aar " + nombre + " no trae classes.jar, libs/*.jar, jni/ ni res/");
  return { ficheros: acc.ficheros, ignorados };
}

export function planDeJar(nombre, bytes) {
  const base = nombreBase(nombre, ".jar");
  if (!base) throw new Error("el nombre del .jar no sirve: " + JSON.stringify(nombre));
  const datos = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (!datos.length) throw new Error("el .jar " + nombre + " está vacío");
  const acc = acumulador();
  acc.meter("jar/" + base + ".jar", datos, nombre);
  return { ficheros: acc.ficheros, ignorados: 0 };
}

// Une los planes de una selección: sin rutas repetidas (dos artefactos que se pisan es un error
// visible, no el último que gana) y en orden de ruta, que es el orden en el que se escribe.
export function unirPlanes(planes) {
  const ficheros = [];
  const vistas = new Set();
  let ignorados = 0;
  for (const plan of planes || []) {
    if (!plan) continue;
    ignorados += plan.ignorados || 0;
    for (const f of plan.ficheros || []) {
      if (vistas.has(f.ruta)) throw new Error("dos artefactos escribirían la misma ruta: " + f.ruta);
      vistas.add(f.ruta);
      ficheros.push(f);
    }
  }
  if (!ficheros.length) {
    throw new Error("no hay nada que importar: elige .jar/.aar o un .zip con jar/, lib/<abi>/ y res/__deps/");
  }
  let total = 0;
  for (const f of ficheros) {
    total += f.bytes.length;
    if (total > MAX_TOTAL) throw new Error("la importación pasa la cota total de 256 MB");
  }
  ficheros.sort((a, b) => (a.ruta < b.ruta ? -1 : a.ruta > b.ruta ? 1 : 0));
  return { ficheros, ignorados };
}

