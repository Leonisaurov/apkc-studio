// Exporta fuentes guardadas de una raíz registrada. No lee el DocumentStore,
// el árbol legacy ni los otros almacenes, y no inicia el compilador.
import { leerContextoProyectoEditable } from "./proyecto-editable-opfs.mjs";
import { nombreDeZip, rutaSegura, zipDelArbol } from "./proyecto.js";

const MAX_BYTES = 32 * 1024 * 1024;
const MAX_NODOS = 10000;
const MAX_RUTA_BYTES = 1024;
const RESERVADOS = new Set([
  "build", "sdk", "llaves", "estado-proyectos", "compilaciones-temporales", "emuladores-temporales",
]);
const PRIVADOS = new Set([".git", ".gradle", ".apkc", "local.properties", "keystore.properties", "android.jar"]);
const CODIFICADOR = new TextEncoder();

function excluir(nombre, enRaiz) {
  const n = nombre.toLowerCase();
  return (enRaiz && RESERVADOS.has(n)) || PRIVADOS.has(n) || /^\.env(?:\.|$)/.test(n) ||
    /\.(?:apk|aab|apks|jks|keystore|p12|pfx|key|pk8)$/.test(n);
}

export async function exportarCopiaGuardada(id) {
  const locks = navigator.locks;
  if (!locks?.request) throw new Error("No se puede exportar sin un candado compartido entre pestañas.");
  const contexto = await leerContextoProyectoEditable(id);
  if (!contexto) throw new Error("No hay un proyecto editable listo para exportar.");
  const entradas = await locks.request(contexto.candado, {mode:"exclusive"}, async () => {
    const opfs = await navigator.storage.getDirectory();
    const dir = await (await opfs.getDirectoryHandle("proyectos")).getDirectoryHandle(contexto.identidad.id);
    const pendientes = [[dir,""]], archivos = [];
    let suma = 0, nodos = 0;
    while (pendientes.length) {
      const [padre,prefijo] = pendientes.pop();
      for await (const entrada of padre.values()) {
        if (++nodos > MAX_NODOS) throw new Error("El proyecto supera el límite de 10 000 entradas para el ZIP.");
        if (excluir(entrada.name,!prefijo)) continue;
        const ruta = prefijo + entrada.name + (entrada.kind === "directory" ? "/" : "");
        if (!rutaSegura(ruta) || /[\x00-\x1f\x7f]/.test(ruta) || CODIFICADOR.encode(ruta).length > MAX_RUTA_BYTES)
          throw new Error("El proyecto contiene una ruta que no se puede exportar.");
        if (entrada.kind === "directory") {
          archivos.push([ruta,""]);
          pendientes.push([entrada,ruta]);
        } else {
          const f = await entrada.getFile();
          suma += f.size;
          if (suma > MAX_BYTES) throw new Error("El proyecto supera 32 MiB de fuentes y recursos para el ZIP.");
          archivos.push([ruta,new Uint8Array(await f.arrayBuffer())]);
        }
      }
    }
    if (!archivos.some(([ruta])=>ruta === "AndroidManifest.xml"))
      throw new Error("Falta AndroidManifest.xml; el proyecto no se puede importar desde un ZIP.");
    return archivos;
  });
  // Los bytes ya están capturados; ordenar y empaquetar no requiere el candado.
  entradas.sort(([a],[b])=>a < b ? -1 : a > b ? 1 : 0);
  return {nombre:nombreDeZip(contexto.identidad.package), bytes:zipDelArbol(entradas)};
}
