// Archivo local de los APK que el usuario importa expresamente. No registra
// una instalación Android, no guarda compilaciones del proyecto y no ejecuta
// ningún código durante la importación. La identidad del fichero es su SHA.
import {leerZip} from "./proyecto.js";
import {hashSha256} from "./ultima-apk.js";
const BD="apkc-studio:biblioteca-apks-v1",TABLA="archivos";
const TIPO="application/vnd.android.package-archive",MAX=64*1024*1024;
const SHA=/^[a-f0-9]{64}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const nombre=archivo=>String(archivo??"").split(/[\\/]/).at(-1).replace(/[\x00-\x1f\x7f]/g,"").slice(0,200);
const paqueteValido=p=>typeof p==="string"&&p.length<=255&&/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*$/.test(p);
const fallo=()=>Error("El archivo de biblioteca ya no coincide.");
function validar(fila){
  if(fila?.version!==1||!SHA.test(fila.sha256??"")||!UUID.test(fila.revision??"")||
     !Number.isSafeInteger(fila.bytes)||fila.bytes<=0||fila.bytes>MAX||
     !(fila.blob instanceof Blob)||fila.blob.size!==fila.bytes||fila.blob.type!==TIPO||
     !fila.nombre||nombre(fila.nombre)!==fila.nombre||!/\.apk$/i.test(fila.nombre))throw fallo();
  if(fila.modelo!==undefined&&(!paqueteValido(fila.modelo?.paquete)||
      typeof fila.modelo.actividad!=="string"||!fila.modelo.actividad||fila.modelo.actividad.length>256))
    throw fallo();
  return Object.freeze({tipo:"importada",id:fila.sha256,sha256:fila.sha256,bytes:fila.bytes,
    publicacion:fila.revision,nombre:fila.nombre,paquete:fila.modelo?.paquete??"",
    actividad:fila.modelo?.actividad??"",origen:fila.modelo?"preview":"nombre-de-fichero"});
}
async function comprobar(fila){
  const f=validar(fila);
  if(await hashSha256(new Uint8Array(await fila.blob.arrayBuffer()))!==f.sha256)throw fallo();
  return f;
}
export function abrirBibliotecaApks({indexedDB=globalThis.indexedDB,locks=globalThis.navigator?.locks}={}){
  if(!indexedDB||!locks?.request)throw Error("Se requiere almacenamiento local y bloqueo entre pestañas.");
  function bd(){
    return new Promise((ok,no)=>{
      const r=indexedDB.open(BD,1);
      let bloqueada=false;
      r.onblocked=()=>{bloqueada=true;no(Error("Otra pestaña está actualizando la biblioteca."));};
      r.onerror=()=>no(r.error);
      r.onupgradeneeded=()=>r.result.createObjectStore(TABLA,{keyPath:"sha256"});
      r.onsuccess=()=>{if(bloqueada)r.result.close();else{r.result.onversionchange=()=>r.result.close();ok(r.result);}};
    });
  }
  async function operar(modo,accion){
    const db=await bd();
    try{
      return await new Promise((ok,no)=>{
        const t=modo==="readwrite"?db.transaction(TABLA,modo,{durability:"strict"}):db.transaction(TABLA,modo);
        let r;
        t.oncomplete=()=>ok(r.result??null);
        t.onabort=()=>no(t.error||Error("La operación de biblioteca no se confirmó."));
        try{r=accion(t.objectStore(TABLA));}catch(e){no(e);t.abort();}
      });
    }finally{db.close();}
  }
  const bloqueo=(modo,tarea)=>locks.request(BD,{mode:modo},tarea);
  const obtener=sha=>operar("readonly",t=>t.get(sha));
  async function importar(archivo,{signal}={}){
    signal?.throwIfAborted();
    const n=nombre(archivo?.name);
    if(!(archivo instanceof Blob)||!/\.apk$/i.test(n)||archivo.size<=0||archivo.size>MAX)
      throw Error("Selecciona un fichero APK de hasta 64 MiB.");
    const datos=new Uint8Array(await archivo.arrayBuffer());
    // Reutiliza el lector ZIP acotado de Studio: CRC, tamaños, rutas seguras.
    // Tener manifiesto no equivale a firma, identidad del paquete o ejecución.
    const entradas=await leerZip(datos,{maxTotal:128*1024*1024,maxEntradas:10000});
    const manifiestos=entradas.filter(e=>e.ruta==="AndroidManifest.xml"&&!e.dir&&e.datos?.length);
    if(manifiestos.length!==1||new Set(entradas.map(e=>e.ruta)).size!==entradas.length)
      throw Error("No es una APK ZIP admitida: manifiesto ausente o entradas duplicadas.");
    signal?.throwIfAborted();
    const sha256=await hashSha256(datos);
    if(!SHA.test(sha256))throw Error("No se pudo medir el SHA-256.");
    const fila={version:1,sha256,revision:crypto.randomUUID(),nombre:n,bytes:datos.length,blob:new Blob([datos],{type:TIPO})};
    const f=validar(fila);
    return bloqueo("exclusive",async()=>{
      signal?.throwIfAborted();
      const anterior=await obtener(sha256);
      if(anterior)return {fuente:await comprobar(anterior),cambio:"sin-cambios"};
      signal?.throwIfAborted();
      await operar("readwrite",t=>t.add(fila));
      return {fuente:f,cambio:"importada"};
    });
  }
  async function listar({signal}={}){
    return bloqueo("shared",async()=>{
      const todas=await operar("readonly",t=>t.getAll()),fuentes=[],noDisponibles=[];
      for(const fila of todas){
        signal?.throwIfAborted();
        try{fuentes.push(await comprobar(fila));}
        catch{noDisponibles.push({tipo:"importada",nombre:nombre(fila?.nombre),motivo:"Archivo o ficha de biblioteca dañado."});}
      }
      signal?.throwIfAborted();return {fuentes,noDisponibles};
    });
  }
  async function leer(f,{signal}={}){
    return bloqueo("shared",async()=>{
      signal?.throwIfAborted();
      if(f?.tipo!=="importada"||!SHA.test(f.sha256??"")||f.id!==f.sha256||!UUID.test(f.publicacion??""))throw fallo();
      const fila=await obtener(f.sha256),actual=await comprobar(fila);
      if(actual.publicacion!==f.publicacion||actual.bytes!==f.bytes)throw fallo();
      signal?.throwIfAborted();return fila.blob;
    });
  }
  // Solo el anfitrión llama tras una apertura del modelo Android real. El
  // nombre del paquete sigue siendo una medición de preview, no de firma.
  async function registrarModelo(f,modelo){
    const paquete=modelo?.paquete,actividad=modelo?.actividad;
    if(f?.tipo!=="importada"||!SHA.test(f.sha256??"")||f.id!==f.sha256||
       !paqueteValido(paquete)||typeof actividad!=="string"||!actividad||actividad.length>256)return false;
    return bloqueo("exclusive",async()=>{
      const fila=await obtener(f.sha256),actual=await comprobar(fila);
      if(actual.publicacion!==f.publicacion||actual.bytes!==f.bytes)throw fallo();
      if(fila.modelo){
        if(fila.modelo.paquete!==paquete)throw Error("El modelo Android cambió de paquete para la misma APK.");
        return false;
      }
      await operar("readwrite",t=>t.put({...fila,modelo:{paquete,actividad}}));
      return true;
    });
  }
  // Confirmación ligada a esta fila. No admite rutas, paquetes ni borrado
  // genérico; un reimport entre selección y confirmación invalida el plan.
  const planes=new WeakSet(),planesLote=new WeakSet();
  function foto(f){
    if(f?.tipo!=="importada"||!SHA.test(f.sha256??"")||f.id!==f.sha256||
       !UUID.test(f.publicacion??"")||!Number.isSafeInteger(f.bytes)||f.bytes<=0)throw fallo();
    return Object.freeze({...f});
  }
  function planEliminar(f){
    const plan=foto(f);planes.add(plan);return plan;
  }
  function planEliminarLote(fuentes){
    if(!Array.isArray(fuentes)||fuentes.length<2||fuentes.length>1000)throw Error("Selecciona de 2 a 1000 importaciones.");
    const fotos=fuentes.map(foto);
    if(new Set(fotos.map(f=>f.sha256)).size!==fotos.length)throw fallo();
    const plan=Object.freeze(fotos);planesLote.add(plan);return plan;
  }
  async function borrarExactas(fotos){
    return bloqueo("exclusive",async()=>{
      // Todas las huellas y revisiones se comprueban antes de la primera
      // eliminación. El lock también lo usa importar y registrarModelo.
      for(const f of fotos){
        const actual=await comprobar(await obtener(f.sha256));
        if(actual.publicacion!==f.publicacion||actual.bytes!==f.bytes)throw fallo();
      }
      const db=await bd();
      try{
        await new Promise((ok,no)=>{
          const tx=db.transaction(TABLA,"readwrite",{durability:"strict"});
          const tabla=tx.objectStore(TABLA);
          let restantes=fotos.length,causa;
          tx.oncomplete=ok;tx.onabort=()=>no(causa??tx.error??fallo());
          // Verificación y borrado de todo el conjunto en una única
          // transacción. Sin await entre las lecturas finales y los deletes.
          for(const f of fotos){
            const q=tabla.get(f.sha256);
            q.onsuccess=()=>{
              try{
                const actual=validar(q.result);
                if(actual.publicacion!==f.publicacion||actual.bytes!==f.bytes)throw fallo();
                if(--restantes===0)for(const item of fotos)tabla.delete(item.sha256);
              }catch(e){causa=e;tx.abort();}
            };
          }
        });
      }finally{db.close();}
      return true;
    });
  }
  async function eliminar(plan,{confirmado=false}={}){
    if(!confirmado||!planes.has(plan))throw Error("Confirma la eliminación exacta de esta importación.");
    planes.delete(plan);
    return borrarExactas([plan]);
  }
  async function eliminarLote(plan,{confirmado=false}={}){
    if(!confirmado||!planesLote.has(plan))throw Error("Confirma la eliminación del lote exacto.");
    planesLote.delete(plan);
    return borrarExactas(plan);
  }
  return Object.freeze({importar,listar,leer,registrarModelo,planEliminar,eliminar,planEliminarLote,eliminarLote});
}
