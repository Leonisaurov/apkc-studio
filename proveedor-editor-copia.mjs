// Selección canónica del editor. Sólo existe un proveedor de producto:
// el OPFS registrado actual. No interpreta URL, almacenamiento JS ni
// parámetros de la persona para activar corredores experimentales.
import {abrirArchivosEditables} from "./editor-copia-opfs.mjs";
import {crearDocumentosEditor} from "./documentos-editor.mjs";
import {registrarAperturaProyectoEditable} from "./proyecto-editable-opfs.mjs";
export async function abrirProveedorEditorCopia(id){
  const archivos=await abrirArchivosEditables(id);
  return Object.freeze({
    modo:"opfs",archivos,
    crearDocumentos(opciones){return crearDocumentosEditor({
      proyectoId:archivos.contexto.documento,fs:archivos.fs,revisiones:archivos.revisiones,
      bloqueos:archivos.bloqueos,...opciones,
    });},
    registrarApertura:()=>registrarAperturaProyectoEditable(id),
    async exportar(){return (await import("./exportar-copia-opfs.mjs")).exportarCopiaGuardada(id);},
    cargarBuild:()=>import("./build-copia-opfs.mjs"),
  });
}
