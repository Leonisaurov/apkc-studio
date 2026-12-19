// Exporta únicamente fuentes guardadas; no arranca el compilador.
import { capturarFuentesGuardadas } from "./proyecto-editable-opfs.mjs";
import { nombreDeZip, zipDelArbol } from "./proyecto.js";

export async function exportarCopiaGuardada(id) {
  const {identidad,entradas}=await capturarFuentesGuardadas(id);
  return {nombre:nombreDeZip(identidad.package), bytes:zipDelArbol(entradas)};
}
