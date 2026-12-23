// Selección canónica del editor. Sólo existe un proveedor de producto:
// el OPFS registrado actual. No interpreta URL, almacenamiento JS ni
// parámetros de la persona para activar corredores experimentales.
import {abrirArchivosEditables} from "./editor-copia-opfs.mjs";
import {crearDocumentosEditor} from "./documentos-editor.mjs";
import {registrarAperturaProyectoEditable} from "./proyecto-editable-opfs.mjs";
import {adquirirPresenciaEditor,presenciaEditorVigente} from "./presencia-editor-renombre.mjs";
// El proveedor puede abrirse sin la pantalla normal (otros consumidores
// del mismo origen). Conserva una presencia por UUID durante su documento;
// no se libera mientras pueda existir un store o un handle de este proveedor.
const presenciaPorPagina=new Map();
async function obtenerPresencia(id,lease){
  if(lease!==undefined){
    if(!presenciaEditorVigente(id,lease))throw Error("Presencia del proveedor inválida o vencida.");
    return lease;
  }
  let pendiente=presenciaPorPagina.get(id);
  if(!pendiente){pendiente=adquirirPresenciaEditor(id);presenciaPorPagina.set(id,pendiente);}
  try{return await pendiente;}
  catch(e){if(presenciaPorPagina.get(id)===pendiente)presenciaPorPagina.delete(id);throw e;}
}
export async function abrirProveedorEditorCopia(id,{presencia}={}){
  const lease=await obtenerPresencia(id,presencia);
  if(!presenciaEditorVigente(id,lease))throw Error("Presencia del proveedor no disponible.");
  const archivos=await abrirArchivosEditables(id,{presencia:lease});
  return Object.freeze({
    modo:"opfs",archivos,
    crearDocumentos(opciones){
      if(!presenciaEditorVigente(id,lease))throw Error("Presencia del proveedor vencida.");
      return crearDocumentosEditor({...opciones,
      proyectoId:archivos.contexto.documento,fs:archivos.fs,revisiones:archivos.revisiones,
      bloqueos:archivos.bloqueos,
    });},
    registrarApertura:()=>registrarAperturaProyectoEditable(id),
    async exportar(){return (await import("./exportar-copia-opfs.mjs")).exportarCopiaGuardada(id);},
    cargarBuild:()=>import("./build-copia-opfs.mjs"),
  });
}
