// Selector independiente del editor y del backend. La URL sólo aporta un UUID;
// el proveedor procede de registros leídos por funciones instaladas en código.
import {validarIdentidadProyecto} from "./almacen-proyectos.mjs";
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const CAPACIDADES_EDITOR_REQUERIDAS=Object.freeze([
  "documentos","arbol","rutas","renombre","imagenes","diseno","busqueda","lote",
  "dependencias","sdk","zip","debug","release","publicacion","emulador",
  "metadatos","papelera","duplicar","sesion","recuperacion","cuota",
]);
export function evaluarCapacidadesEditor(capacidades={}){
  const faltan=CAPACIDADES_EDITOR_REQUERIDAS.filter(k=>capacidades[k]!==true);
  return Object.freeze({listo:faltan.length===0,faltan:Object.freeze(faltan)});
}
export function crearSelectorProveedorProyecto({leerLegacy,leerVersionado,abrirLegacy,abrirVersionado,versionVersionado=2,permitirVersionado=false,capacidadesVersionado={}}={}){
  if([leerLegacy,leerVersionado,abrirLegacy,abrirVersionado].some(f=>typeof f!=="function"))throw Error("Selector de proveedor incompleto.");
  function validar(r,id,tipo,version){
    if(r===null)return null; // Sólo la ausencia confirmada permite considerar el otro registro.
    if(!r||r.proveedor!==tipo||r.versionLector!==version||!["pendiente","listo","bloqueado"].includes(r.estado))
      throw Error("Registro de proveedor o versión de lector desconocida.");
    const identidad=validarIdentidadProyecto(r.identidad);
    if(identidad.id!==id||identidad.root!=="/proyectos/"+id)throw Error("Identidad de proveedor incorrecta.");
    return {identidad,estado:r.estado,proveedor:tipo,versionLector:version};
  }
  return async function seleccionar(id){
    if(typeof id!=="string"||!UUID.test(id))throw Error("UUID de proveedor inválido.");
    const [l,v]=await Promise.all([leerLegacy(id),leerVersionado(id)]);
    const legacy=validar(l,id,"opfs",1),versionado=validar(v,id,"v2",versionVersionado);
    if(legacy&&versionado)throw Error("UUID registrado en dos proveedores; no hay fallback.");
    const registro=legacy??versionado;
    if(!registro)throw Error("Proyecto no registrado.");
    if(registro.estado!=="listo")throw Error("Proyecto "+registro.estado+"; no hay fallback.");
    if(versionado){
      // Fixture/laboratorio explicita su alcance por el constructor, no por datos del proyecto.
      // Producto exige todas las capacidades y queda bloqueado hasta entonces.
      if(permitirVersionado!=="laboratorio"&&(permitirVersionado!=="producto"||!evaluarCapacidadesEditor(capacidadesVersionado).listo))
        throw Error("Proveedor versionado no habilitado para producto.");
    }
    const abierto=await (legacy?abrirLegacy:abrirVersionado)(registro);
    const identidad=validarIdentidadProyecto(abierto?.identidad);
    if(abierto.proveedor!==registro.proveedor||JSON.stringify(identidad)!==JSON.stringify(registro.identidad))
      throw Error("Proveedor abierto no coincide con el registro.");
    return abierto;
  };
}
