// Adaptador opt-in del DocumentStore real al escritor IDB fixture v2.
// No usa OPFS real ni registra proyecto ni monta UI. La revisión canónica
// deriva del blob publicado por CAS: no hay otro registro de revisiones.
import {crearDocumentosEditor} from "./documentos-editor.mjs";
import {revisionConHuella} from "./documentos-adaptador.mjs";
import {bytesTexto,formatoTexto} from "./editor-copia-opfs.mjs";
import {validarIdentidadProyecto} from "./almacen-proyectos.mjs";
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const dec=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
function canalFixture(nombre){
  const bruto=new BroadcastChannel("fixture-v2:"+nombre);
  return Object.freeze({
    enviar(m){bruto.postMessage(m);},
    escuchar(fn){const f=e=>fn(e.data);bruto.addEventListener("message",f);return ()=>bruto.removeEventListener("message",f);},
    cerrar(){bruto.close();},
  });
}
export function abrirDocumentosSnapshotFixture({version,identidad:entrada,host,locks=globalThis.navigator?.locks,
  programar,cancelar,alCambiar,alError}={}){
  if(version!==2||typeof host?.leerDocumento!=="function"||typeof host.prepararEdicion!=="function"||
     typeof host.confirmar!=="function"||!locks?.request)
    throw Error("Contrato de DocumentStore fixture inválido.");
  const identidad=validarIdentidadProyecto(entrada),raiz="/proyectos/"+identidad.id;
  if(identidad.root!==raiz)throw Error("Raíz fixture inválida.");
  const prefijo=raiz+"/",cache=new Map();
  let activo=false;
  function rel(r){
    if(typeof r!=="string"||!r.startsWith(prefijo))throw Error("Ruta fuera del fixture.");
    const p=r.slice(prefijo.length);
    if(!p||p.split("/").some(x=>!x||x==="."||x===".."||/[\\\x00-\x1f\x7f]/.test(x)))throw Error("Ruta inválida.");
    return p;
  }
  function exigir(){if(!activo)throw Error("Fuera del candado de documentos fixture.");}
  const bloqueos=Object.freeze({pedir(nombre,tarea){
    // Una sola exclusión lógica por UUID fixture mantiene la misma revisión
    // de catálogo entre leer, verificar y publicar. No participa código real.
    return locks.request("fixture-v2:documentos:"+identidad.id,{mode:"exclusive"},async lock=>{
      if(!lock||activo)throw Error("Candado de fixture no confirmado.");
      activo=true;cache.clear();
      try{return await tarea();}finally{cache.clear();activo=false;}
    });
  }});
  async function leer(ruta){
    exigir();const f=await host.leerDocumento(rel(ruta));
    if(!f){cache.delete(ruta);return {tipo:"contenido",bytes:null};}
    const {bytes,texto}=await bytesTexto({async getFile(){return {size:f.datos.length,arrayBuffer:async()=>f.datos.slice().buffer};}});
    const revision=revisionConHuella(f.blob,texto);
    cache.set(ruta,{...f,revisionCatalogo:f.revision,bytes,texto,revision});
    return {tipo:"contenido",bytes:bytes.slice()};
  }
  const fs=Object.freeze({
    remapeoVersionado:true,
    refrescar(ruta){exigir();rel(ruta);cache.delete(ruta);return {tipo:"refrescado"};},
    leer,
    async escribir(){throw Error("Fixture exige revisión explícita; no usa guardado físico.");},
    async escribirVersionado(ruta,bytes,meta){
      exigir();const f=cache.get(ruta),relativa=rel(ruta);
      if(!f||f.revision!==meta?.revisionEsperada||!(bytes instanceof Uint8Array)||
         !formatoTexto(f.texto).editable||relativa==="AndroidManifest.xml")
        throw Error("Edición fixture fuera de revisión o no autorizada.");
      const texto=dec.decode(bytes),corte=meta.revision.lastIndexOf("#"),blobNuevo=meta.revision.slice(0,corte);
      if(!UUID.test(blobNuevo)||revisionConHuella(blobNuevo,texto)!==meta.revision)
        throw Error("La revisión de la escritura no identifica un blob.");
      const op=await host.prepararEdicion({revision:f.revisionCatalogo,documento:f.documento,
        ruta:relativa,blob:f.blob,antes:f.bytes,datos:bytes,blobNuevo});
      const confirmado=await host.confirmar(op);
      if(confirmado.estado!=="confirmado")throw Error("El CAS de edición no se confirmó.");
      return {ok:true};
    },
  });
  const revisiones=Object.freeze({
    async leer(ruta){exigir();return cache.get(ruta)?.revision??null;},
    async guardar(ruta,revision){exigir();if(cache.get(ruta)?.revision!==revision)throw Error("Marca de revisión no es el blob confirmado.");},
  });
  return crearDocumentosEditor({proyectoId:identidad.id,fs,revisiones,bloqueos,crearCanal:canalFixture,
    generarRevision:()=>crypto.randomUUID(),programar,cancelar,alCambiar,alError});
}
