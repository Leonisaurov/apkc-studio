// Adaptador experimental de preparación/recuperación. Solo lee el árbol
// OPFS de un proyecto registrado. Journal y respaldo privado se guardan
// transaccionalmente en IndexedDB, no junto a los archivos del proyecto.
// No se importa desde la UI ni proporciona una operación de renombre real.
import {leerContextoProyectoEditable} from "./proyecto-editable-opfs.mjs";
import {partesRutaRenombre,validarRegistroRenombre,marcaRespaldoRenombre} from "./journal-renombre-copia.mjs";

export const DB_JOURNAL_RENOMBRE="apkc-studio-renombre-privado-v1";
const JOURNAL="journals",RESPALDO="respaldos";
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const SHA=/^[a-f0-9]{64}$/;
const MAX_BYTES=8*1024*1024;
const MAX_REGISTROS=128, MAX_RESPALDOS=8, MAX_TOTAL=32*1024*1024;
const campos=["version","proyecto","operacion","origen","destino","bytes","sha256","estado"];
const iguales=(a,b)=>a instanceof Uint8Array&&b instanceof Uint8Array&&
  a.byteLength===b.byteLength&&a.every((x,i)=>x===b[i]);
const mismosRegistros=(a,b)=>campos.every(c=>a?.[c]===b?.[c]);
const sha=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),x=>x.toString(16).padStart(2,"0")).join("");
const idValido=x=>typeof x==="string"&&UUID.test(x);
const transiciones=Object.freeze({preparado:new Set(["respaldo-verificado","cancelando"]),
  "respaldo-verificado":new Set(["cancelando"]),cancelando:new Set(["cancelado"]),cancelado:new Set()});
function error(m){return Error(m);}
function validarIdentidad(proyecto,operacion){
  if(!idValido(proyecto)||!idValido(operacion)||proyecto===operacion)throw error("Identidad de journal inválida.");
}
function registro(r,p,o) {
  const v=validarRegistroRenombre(r);
  if(v.proyecto!==p||v.operacion!==o)throw error("Journal de otro proyecto u operación.");
  return v;
}
function respaldo(r,p,o){
  validarIdentidad(p,o);
  if(!r||r.version!==1||r.proyecto!==p||r.operacion!==o||
     typeof r.marca!=="string"||r.marca.length>4096||!SHA.test(r.sha256??"")||
     !(r.datos instanceof Uint8Array)||r.datos.byteLength>MAX_BYTES)
    throw error("Registro de respaldo privado no verificable.");
  return r;
}
function abrirBD(idb) {
  return new Promise((resolve,reject)=>{
    const r=idb.open(DB_JOURNAL_RENOMBRE,1);let bloqueada=false;
    r.onupgradeneeded=()=>{
      if(bloqueada){r.transaction.abort();return;}
      for(const tabla of [JOURNAL,RESPALDO])r.result.createObjectStore(tabla,{keyPath:["proyecto","operacion"]});
    };
    r.onblocked=()=>{bloqueada=true;reject(error("Otra ventana bloquea el journal privado."));};
    r.onerror=()=>reject(r.error);
    r.onsuccess=()=>{
      if(bloqueada){r.result.close();return;}
      r.result.onversionchange=()=>r.result.close();
      resolve(r.result);
    };
  });
}
// No anunciar persistencia al evento onsuccess de una petición. La
// durabilidad estricta debe estar reconocida por la transacción efectiva.
async function transaccion(idb,tablas,modo,ejecutar){
  const db=await abrirBD(idb);
  try{return await new Promise((resolve,reject)=>{
    let tx, resultado, fallo;
    try {tx=modo==="readwrite"?db.transaction(tablas,modo,{durability:"strict"}):db.transaction(tablas,modo);}
    catch(e){reject(e);return;}
    const abortar=e=>{fallo=e;try{tx.abort();}catch{}};
    const seguro=fn=>()=>{try{fn();}catch(e){abortar(e);}};
    const valor=x=>{resultado=x;};
    tx.oncomplete=()=>{if(fallo)reject(fallo);else resolve(resultado);};
    tx.onabort=()=>reject(fallo??tx.error??error("No se confirmó la transacción de renombre."));
    tx.onerror=()=>{};
    if(modo==="readwrite"&&tx.durability!=="strict"){
      abortar(error("IndexedDB no confirmó durabilidad estricta; journal deshabilitado."));
      return;
    }
    try{ejecutar(tx,valor,seguro,abortar);}catch(e){abortar(e);}
  });}finally{db.close();}
}
async function obtener(idb,tabla,p,o){
  return transaccion(idb,[tabla],"readonly",(tx,valor,seguro)=>{
    const q=tx.objectStore(tabla).get([p,o]);q.onsuccess=seguro(()=>valor(q.result??null));
  });
}
async function entradaOpfs(storage,proyecto,ruta){
  const partes=partesRutaRenombre(ruta);
  const raiz=await storage.getDirectory();
  let d=await (await raiz.getDirectoryHandle("proyectos")).getDirectoryHandle(proyecto);
  try { for(const parte of partes.slice(0,-1))d=await d.getDirectoryHandle(parte); }
  catch(e){if(e.name==="NotFoundError")return null;throw e;}
  const nombre=partes.at(-1);
  try{
    const f=await (await d.getFileHandle(nombre)).getFile();
    if(f.size>MAX_BYTES)throw error("Archivo supera la cota de respaldo (8 MiB).");
    const bytes=new Uint8Array(await f.arrayBuffer());
    if(bytes.byteLength!==f.size)throw error("Lectura no verificable.");
    return {tipo:"archivo",bytes};
  }catch(e){
    if(e.name==="NotFoundError")return null;
    if(e.name!=="TypeMismatchError")throw e;
    // Distinción real de directorio/archivo ocupado. Si la identidad cambia
    // en medio, no convertir el error en "ausente".
    await d.getDirectoryHandle(nombre);
    return {tipo:"directorio"};
  }
}
function estadoLibre(estados,rutas){
  return Array.isArray(estados)&&estados.length===rutas.length&&rutas.every(ruta=>
    estados.filter(e=>e?.ruta===ruta).length===1&&estados.some(e=>e?.ruta===ruta&&e.conocido===true&&
      e.abierto===false&&e.sucio===false&&e.conflicto===false&&e.guardando===false));
}

/**
 * Primitivas deliberadamente privadas al protocolo: un proveedor explícito
 * debe demostrar guardas de documentos de todas las ventanas pertinentes.
 * No existe esa coordinación en el editor actual: sin proveedor, retorna
 * estado desconocido y no se permite preparar, publicar ni cancelar.
 */
export function crearAdaptadorRespaldoRenombre(proyecto,{
  storage=globalThis.navigator?.storage,indexedDB=globalThis.indexedDB,
  locks=globalThis.navigator?.locks,estadoDocumentos=()=>[],
}={}){
  if(!idValido(proyecto)||!storage?.getDirectory||!indexedDB?.open||!locks?.request||typeof estadoDocumentos!=="function")
    throw error("Entorno de journal no disponible.");
  const raiz="/proyectos/"+proyecto,candado="apkc-studio:"+raiz;
  let activo=false;
  const exigir=p=>{if(p!==proyecto||!activo)throw error("Operación fuera del candado UUID del anfitrión.");};
  async function validarProyecto(p){
    exigir(p);
    const c=await leerContextoProyectoEditable(p,{storage,indexedDB});
    return c?.identidad?.id===p&&c.rutas.raiz===raiz&&c.candado===candado;
  }
  async function estado(p,rutas){exigir(p);return estadoDocumentos(p,[...rutas]);}
  async function leerEntrada(p,ruta){exigir(p);return entradaOpfs(storage,p,ruta);}
  async function leerRegistro(p,o){
    exigir(p);validarIdentidad(p,o);
    const r=await obtener(indexedDB,JOURNAL,p,o);
    return r===null?null:registro(r,p,o);
  }
  async function leerStaging(p,o){
    exigir(p);validarIdentidad(p,o);
    const r=await obtener(indexedDB,RESPALDO,p,o);
    if(r===null)return null;
    const s=respaldo(r,p,o);
    return {marca:s.marca,bytes:s.datos.slice()};
  }
  async function comprobarFuente(r){
    const rutas=[r.origen,r.destino];
    const o=await leerEntrada(r.proyecto,r.origen),d=await leerEntrada(r.proyecto,r.destino);
    return o?.tipo==="archivo"&&o.bytes.byteLength===r.bytes&&await sha(o.bytes)===r.sha256&&
      d===null&&estadoLibre(await estado(r.proyecto,rutas),rutas)&&await validarProyecto(r.proyecto);
  }

  const adaptador={
    conCandadoProyecto(p,usar){
      if(p!==proyecto||typeof usar!=="function")throw error("Candado ajeno.");
      return locks.request(candado,{mode:"exclusive"},async()=>{
        if(activo)throw error("Candado reentrante del journal.");
        activo=true;
        try{return await usar();}finally{activo=false;}
      });
    },
    validarProyecto,estadoDocumentos:estado,leerEntrada,leerRegistro,leerStaging,
    async crearRegistroExclusivo(p,o,r){
      exigir(p);validarIdentidad(p,o);const v=registro(r,p,o);
      if(v.estado!=="preparado")throw error("Journal inicial no preparado.");
      if(!await comprobarFuente(v))return false;
      return transaccion(indexedDB,[JOURNAL,RESPALDO],"readwrite",(tx,valor,seguro)=>{
        const tabla=tx.objectStore(JOURNAL),prev=tabla.get([p,o]);
        prev.onsuccess=seguro(()=>{
          if(prev.result!==undefined){valor(false);return;}
          const staging=tx.objectStore(RESPALDO).get([p,o]);
          staging.onsuccess=seguro(()=>{
            if(staging.result!==undefined){valor(false);return;}
            const q=tabla.count();
            q.onsuccess=seguro(()=>{
              if(q.result>=MAX_REGISTROS)throw error("Cota de journals alcanzada; no se eliminan registros.");
              const w=tabla.add(v);w.onsuccess=seguro(()=>valor(true));
            });
          });
        });
      });
    },
    async actualizarRegistroCAS(p,o,anterior,siguiente){
      exigir(p);validarIdentidad(p,o);const a=registro(anterior,p,o),s=registro(siguiente,p,o);
      if(!mismosRegistros({...a,estado:s.estado},s)||!transiciones[a.estado]?.has(s.estado))
        throw error("Transición de journal no autorizada.");
      if(!await comprobarFuente(a))return false;
      const observado=await obtener(indexedDB,RESPALDO,p,o);
      if(observado!==null){
        const b=respaldo(observado,p,o);
        if(b.marca!==marcaRespaldoRenombre(a)||b.sha256!==a.sha256||
           b.datos.byteLength!==a.bytes||await sha(b.datos)!==a.sha256)return false;
      }
      if((s.estado==="respaldo-verificado"||a.estado==="respaldo-verificado")&&observado===null||
          s.estado==="cancelado"&&observado!==null)return false;
      return transaccion(indexedDB,[JOURNAL,RESPALDO],"readwrite",(tx,valor,seguro)=>{
        const tabla=tx.objectStore(JOURNAL),q=tabla.get([p,o]);
        q.onsuccess=seguro(()=>{
          if(q.result===undefined||!mismosRegistros(registro(q.result,p,o),a)){valor(false);return;}
          const st=tx.objectStore(RESPALDO).get([p,o]);
          st.onsuccess=seguro(()=>{
            if((st.result===undefined)!==(observado===null)){valor(false);return;}
            if(observado!==null){
              const b=respaldo(st.result,p,o);
              if(b.marca!==observado.marca||b.sha256!==observado.sha256||!iguales(b.datos,observado.datos)){
                valor(false);return;
              }
            }
            const w=tabla.put(s);w.onsuccess=seguro(()=>valor(true));
          });
        });
      });
    },
    async crearStagingExclusivo(p,o,marca,datos){
      exigir(p);validarIdentidad(p,o);
      if(!(datos instanceof Uint8Array)||datos.byteLength>MAX_BYTES)throw error("Respaldo fuera de cota.");
      const r=await leerRegistro(p,o),bytes=datos.slice();
      if(!r||r.estado!=="preparado"||marca!==marcaRespaldoRenombre(r)||
        bytes.byteLength!==r.bytes||await sha(bytes)!==r.sha256||!await comprobarFuente(r))return false;
      const fila={version:1,proyecto:p,operacion:o,marca,sha256:r.sha256,datos:bytes};
      // Marca y bytes se confirman juntos, add no reemplaza. La cuota se
      // decide en la misma transacción, también frente a otros UUID.
      return transaccion(indexedDB,[JOURNAL,RESPALDO],"readwrite",(tx,valor,seguro)=>{
        const j=tx.objectStore(JOURNAL),q=j.get([p,o]),s=tx.objectStore(RESPALDO);
        q.onsuccess=seguro(()=>{
          if(q.result===undefined||!mismosRegistros(registro(q.result,p,o),r)){valor(false);return;}
          const anterior=s.get([p,o]);
          anterior.onsuccess=seguro(()=>{
            if(anterior.result!==undefined){valor(false);return;}
            let n=0,total=0;const cursor=s.openCursor();
            cursor.onsuccess=seguro(()=>{
              const c=cursor.result;
              if(!c){
                if(n>=MAX_RESPALDOS||total+bytes.byteLength>MAX_TOTAL)
                  throw error("Cota de respaldos privados alcanzada; no se borra nada.");
                const w=s.add(fila);w.onsuccess=seguro(()=>valor(true));return;
              }
              const v=c.value;respaldo(v,v.proyecto,v.operacion);
              if(++n>MAX_RESPALDOS||(total+=v.datos.byteLength)>MAX_TOTAL)throw error("Inventario de respaldos fuera de cota.");
              c.continue();
            });
          });
        });
      });
    },
    async retirarStagingPropio(p,o,marca,huella,longitud){
      exigir(p);validarIdentidad(p,o);
      const r=await leerRegistro(p,o);
      if(!r||r.estado!=="cancelando"||marca!==marcaRespaldoRenombre(r)||huella!==r.sha256||longitud!==r.bytes)
        return false;
      const antes=await obtener(indexedDB,RESPALDO,p,o);
      if(antes===null)return false;
      const b=respaldo(antes,p,o);
      if(b.marca!==marca||b.sha256!==huella||b.datos.byteLength!==longitud||await sha(b.datos)!==huella||
         !await comprobarFuente(r))return false;
      // Releer bajo transaction: no confiar solo en tamaño/hash declarado,
      // ni dejar un await de hash dentro de una transacción IDB.
      return transaccion(indexedDB,[JOURNAL,RESPALDO],"readwrite",(tx,valor,seguro)=>{
        const j=tx.objectStore(JOURNAL),q=j.get([p,o]),s=tx.objectStore(RESPALDO);
        q.onsuccess=seguro(()=>{
          if(q.result===undefined||!mismosRegistros(registro(q.result,p,o),r)){valor(false);return;}
          const anterior=s.get([p,o]);
          anterior.onsuccess=seguro(()=>{
            if(anterior.result===undefined){valor(false);return;}
            const actual=respaldo(anterior.result,p,o);
            if(actual.marca!==marca||actual.sha256!==huella||!iguales(actual.datos,b.datos)){valor(false);return;}
            const w=s.delete([p,o]);w.onsuccess=seguro(()=>valor(true));
          });
        });
      });
    },
  };
  return Object.freeze(adaptador);
}
