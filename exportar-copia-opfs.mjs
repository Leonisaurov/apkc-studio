// Exporta fuentes guardadas de una raíz registrada. No lee el DocumentStore,
// el árbol legacy ni los otros almacenes, y no inicia el compilador.
import { leerContextoProyectoEditable } from "./proyecto-editable-opfs.mjs";
import { nombreDeZip, zipDelArbol } from "./proyecto.js";

import { excluirFuenteZip, rutaDeFuentesZip, MAX_BYTES, MAX_NODOS } from "./zip-fuentes.mjs";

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
        if (++nodos > MAX_NODOS) throw new Error("El proyecto supera el límite de 9 999 entradas para el ZIP.");
        if (excluirFuenteZip(entrada.name,!prefijo)) continue;
        const ruta = prefijo + entrada.name + (entrada.kind === "directory" ? "/" : "");
        if (!rutaDeFuentesZip(ruta))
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
