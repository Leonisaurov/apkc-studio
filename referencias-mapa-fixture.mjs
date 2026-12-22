// Protocolo de laboratorio; NO se carga en el producto. OPFS de fixture
// presembrado por el test, sólo lectura aquí. El registro IDB atómico contiene
// únicamente referencias, no una copia de sus bytes. No mueve ni elimina nada.
import {validarEstadoMapaFixture,cambiarMapaFixture} from "./mapa-rutas-fixture.mjs";
export const VERSION_REFERENCIAS_FIXTURE=1;
export const ESPACIO_REFERENCIAS_FIXTURE="apkc-mapa-referencias-fixture";
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const SHA=/^[a-f0-9]{64}$/;
const DB="apkc-mapa-referencias-fixture-v1",TABLA="mapas",MAX=1024*1024;
const sha=async datos=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",datos)),b=>b.toString(16).padStart(2,"0")).join("");
const error=m=>Error(m);
function normalizar(registro,p){
  if(registro?.version!==VERSION_REFERENCIAS_FIXTURE||registro.proyecto!==p||
    !Number.isSafeInteger(registro.revision)||registro.revision<0||
    !Array.isArray(registro.filas)||!registro.filas.length||registro.filas.length>64)
    throw error("Versión, UUID o inventario de referencias inválido.");
  let total=0;
  const refs=registro.filas.map(f=>{
    if(!Number.isSafeInteger(f?.bytes)||f.bytes<0||(total+=f.bytes)>MAX||!SHA.test(f.sha256??""))
      throw error("Cota o huella de referencia inválida.");
    return {ruta:f.ruta,fisica:f.fisica,bytes:f.bytes,sha256:f.sha256};
  });
  const estructura=validarEstadoMapaFixture({proyecto:p,revision:registro.revision,anterior:registro.anterior,
    filas:refs.map(f=>({ruta:f.ruta,fisica:f.fisica,datos:new Uint8Array()}))});
  return {version:VERSION_REFERENCIAS_FIXTURE,proyecto:p,revision:estructura.revision,anterior:estructura.anterior,
    filas:refs.sort((a,b)=>a.ruta<b.ruta?-1:a.ruta>b.ruta?1:0)};
}
function abrir(idb){
  return new Promise((resolve,reject)=>{
    const q=idb.open(DB,1);let bloqueada=false;
    q.onupgradeneeded=()=>{if(bloqueada){q.transaction.abort();return;}q.result.createObjectStore(TABLA,{keyPath:"proyecto"});};
    q.onblocked=()=>{bloqueada=true;reject(error("Registro de fixture bloqueado."));};
    q.onerror=()=>reject(q.error);
    q.onsuccess=()=>{if(bloqueada){q.result.close();return;}q.result.onversionchange=()=>q.result.close();resolve(q.result);};
  });
}
export function abrirReferenciasMapaFixture(proyecto,{
  version,certificarAlcance=()=>false,storage=globalThis.navigator?.storage,indexedDB=globalThis.indexedDB,
}={}){
  if(version!==VERSION_REFERENCIAS_FIXTURE)throw error("Versión de lector no compatible con referencias fixture.");
  if(typeof proyecto!=="string"||!UUID.test(proyecto)||!storage?.getDirectory||!indexedDB?.open||typeof certificarAlcance!=="function")
    throw error("Entorno de referencias fixture no disponible.");
  const alcance=Object.freeze({proyecto,version,espacio:ESPACIO_REFERENCIAS_FIXTURE});
  async function certificar(){
    if(await certificarAlcance(alcance)!==true)throw error("Ámbito fixture no certificado.");
  }
  async function operar(modo,fn){
    await certificar();
    const db=await abrir(indexedDB);
    try{return await new Promise((resolve,reject)=>{
      let t,resultado,causa;
      try{t=modo==="readonly"?db.transaction(TABLA,modo):db.transaction(TABLA,modo,{durability:"strict"});}
      catch(e){reject(e);return;}
      t.onabort=()=>reject(causa??t.error??error("Registro no confirmado."));
      t.oncomplete=()=>resolve(resultado);
      const fail=e=>{causa=e;t.abort();};
      if(modo==="readwrite"&&t.durability!=="strict"){fail(error("Durabilidad estricta no confirmada."));return;}
      const store=t.objectStore(TABLA),q=store.get(proyecto);
      q.onsuccess=()=>{
        try{
          const anterior=q.result===undefined?null:normalizar(q.result,proyecto);
          const nuevo=fn(anterior);
          if(modo==="readonly"){resultado=nuevo;return;}
          const w=anterior===null?store.add(nuevo):store.put(nuevo);
          w.onsuccess=()=>{resultado=normalizar(nuevo,proyecto);};
        }catch(e){fail(e);}
      };
    });}finally{db.close();}
  }
  async function resolver(r){
    await certificar();
    // No create:true, no handles de /proyectos ni fallback por nombre lógico.
    const raiz=await storage.getDirectory();
    const espacio=await raiz.getDirectoryHandle(ESPACIO_REFERENCIAS_FIXTURE);
    const objetos=await (await espacio.getDirectoryHandle(proyecto)).getDirectoryHandle("objetos");
    const filas=[];
    for(const f of r.filas){
      const h=await objetos.getFileHandle(f.fisica.slice("objetos/".length)),archivo=await h.getFile();
      if(archivo.size!==f.bytes)throw error("Longitud de referencia cambió.");
      const datos=new Uint8Array(await archivo.arrayBuffer());
      if(datos.length!==f.bytes||await sha(datos)!==f.sha256)throw error("Contenido de referencia cambió.");
      filas.push({ruta:f.ruta,fisica:f.fisica,datos});
    }
    await certificar();
    return validarEstadoMapaFixture({proyecto,revision:r.revision,anterior:r.anterior,filas});
  }
  return Object.freeze({
    async instalar(filas){
      const r=normalizar({version,proyecto,revision:0,anterior:null,filas},proyecto);
      await resolver(r);
      return operar("readwrite",actual=>{if(actual!==null)throw error("Mapa fixture ya instalado.");return r;});
    },
    async leer(){
      const r=await operar("readonly",actual=>{if(!actual)throw error("Mapa fixture no instalado.");return actual;});
      return resolver(r);
    },
    async confirmarEdicionPresembrada(revision,ruta,{fisicaAnterior,antes,nueva}={}){
      const r=await operar("readonly",actual=>{if(!actual)throw error("Mapa fixture no instalado.");return actual;});
      const foto=await resolver(r);
      const previo=foto.filas.find(f=>f.ruta===ruta);
      if(revision!==r.revision||!previo||previo.fisica!==fisicaAnterior||
        !(antes instanceof Uint8Array)||antes.length!==previo.datos.length||
        !antes.every((b,i)=>b===previo.datos[i]))
        throw error("Conflicto de revisión, identidad o bytes previos.");
      if(!nueva||nueva.ruta!==ruta||r.filas.some(f=>f.fisica===nueva.fisica))
        throw error("Referencia nueva no exclusiva en el catálogo.");
      const siguiente=normalizar({...r,revision:r.revision+1,anterior:null,
        filas:r.filas.map(f=>f.ruta===ruta?nueva:f)},proyecto);
      // El fixture externo preparó y verificó el objeto nuevo. El adaptador
      // sólo vuelve a verificar ambos conjuntos y publica el catálogo;
      // jamás escribe, borra ni mueve ningún objeto.
      await resolver(siguiente);
      return operar("readwrite",actual=>{
        if(JSON.stringify(actual)!==JSON.stringify(r))throw error("Mapa fixture cambió; revisión obsoleta.");
        return siguiente;
      });
    },
    async renombrar(revision,origen,destino){
      const r=await operar("readonly",actual=>{if(!actual)throw error("Mapa fixture no instalado.");return actual;});
      const foto=await resolver(r);
      const cambio=cambiarMapaFixture(foto,revision,{tipo:"renombrar",origen,destino});
      const porFisica=new Map(r.filas.map(f=>[f.fisica,f]));
      const siguiente=normalizar({...r,revision:cambio.revision,anterior:cambio.anterior,filas:cambio.filas.map(f=>({
        ...porFisica.get(f.fisica),ruta:f.ruta,
      }))},proyecto);
      return operar("readwrite",actual=>{
        if(JSON.stringify(actual)!==JSON.stringify(r))throw error("Mapa fixture cambió; revisión obsoleta.");
        return siguiente;
      });
    },
  });
}
