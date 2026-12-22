// Construye una propuesta de solo lectura. El consumidor debe volver a
// comprobar todos los documentos antes de modificar un solo borrador.
import { formatoTexto } from "./editor-copia-opfs.mjs";

const encoder=new TextEncoder();
const MAX_ARCHIVOS=16, MAX_COINCIDENCIAS=100, MAX_ARCHIVO=512*1024, MAX_TOTAL=4*1024*1024;
const raizValida=/^\/proyectos\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const tramoInvalido=/[\\\u0000-\u001f\u007f]/;
const control=/[\u0000-\u0008\u000b-\u001f\u007f]/;
const planValido=new WeakSet();

function pertenece(raiz,ruta) {
  if(typeof ruta!=="string" || !ruta.startsWith(raiz+"/"))return false;
  const partes=ruta.slice(raiz.length+1).split("/");
  return partes[0]!=="build" && partes.every(p=>p && p!=="." && p!==".." && !tramoInvalido.test(p));
}

function guardado(doc,ruta) {
  return !!doc && doc.ruta===ruta && typeof doc.texto==="string" && typeof doc.revision==="string" &&
    doc.revision.length>0 && !doc.sucio && !doc.conflicto;
}

export function previsualizarReemplazoGuardado({raiz,buscar,reemplazo,coincidencias,leerDocumento}={}) {
  if(typeof raiz!=="string" || !raizValida.test(raiz) || typeof buscar!=="string" || !buscar.trim() ||
      buscar.length>120 || /[\r\n]/.test(buscar) || typeof reemplazo!=="string" || reemplazo.length>4096 ||
      control.test(reemplazo) || reemplazo===buscar || typeof leerDocumento!=="function" ||
      !Array.isArray(coincidencias) || !coincidencias.length || coincidencias.length>MAX_COINCIDENCIAS)
    throw new TypeError("La consulta o el reemplazo no están dentro de los límites.");
  const grupos=new Map();
  for(const c of coincidencias) {
    if(!pertenece(raiz,c?.ruta) || !Number.isSafeInteger(c.indice) || c.indice<0)
      throw new TypeError("Selección fuera del proyecto editable.");
    const indices=grupos.get(c.ruta)??[];
    indices.push(c.indice);
    grupos.set(c.ruta,indices);
  }
  if(grupos.size>MAX_ARCHIVOS) throw new RangeError("Selecciona 16 archivos o menos.");
  const cambios=[];
  let bytes=0;
  for(const [ruta,indices] of grupos) {
    const doc=leerDocumento(ruta);
    if(!guardado(doc,ruta)) throw new Error("Hay un archivo con borrador, conflicto o revisión desconocida.");
    const formato=formatoTexto(doc.texto);
    if(!formato.editable) throw new Error("Hay un archivo con finales de línea mixtos.");
    const original=formato.visible, piezas=[], fragmentos=[];
    let recorrido=0;
    for(const indice of indices.sort((a,b)=>a-b)) {
      if(indice<recorrido || original.slice(indice,indice+buscar.length)!==buscar)
        throw new Error("Una coincidencia cambió o está duplicada. Repite la búsqueda.");
      piezas.push(original.slice(recorrido,indice),reemplazo);
      fragmentos.push(Object.freeze({indice,antes:buscar,despues:reemplazo}));
      recorrido=indice+buscar.length;
    }
    piezas.push(original.slice(recorrido));
    const despues=formato.textoExacto(piezas.join(""));
    const entrada=encoder.encode(doc.texto).byteLength,salida=encoder.encode(despues).byteLength;
    if(entrada>MAX_ARCHIVO || salida>MAX_ARCHIVO || (bytes+=entrada+salida)>MAX_TOTAL)
      throw new RangeError("El reemplazo supera el tamaño permitido.");
    cambios.push(Object.freeze({ruta,revision:doc.revision,antes:doc.texto,despues,
      fragmentos:Object.freeze(fragmentos)}));
  }
  const plan=Object.freeze({raiz,cambios:Object.freeze(cambios),coincidencias:coincidencias.length});
  planValido.add(plan);
  return plan;
}

// No llama a ninguna operación de escritura. Sin un plan auténtico actual,
// no se devuelve ninguna lista parcial para aplicar.
export function verificarPrevisualizacionReemplazo(plan,raiz,leerDocumento) {
  if(!planValido.has(plan) || plan.raiz!==raiz || typeof leerDocumento!=="function")return false;
  return plan.cambios.every(c=>{
    const doc=leerDocumento(c.ruta);
    return guardado(doc,c.ruta) && doc.revision===c.revision && doc.texto===c.antes;
  });
}
