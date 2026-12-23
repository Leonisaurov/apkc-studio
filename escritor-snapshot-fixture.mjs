// Laboratorio v2: catálogo, objetos inmutables y journal en IndexedDB.
// No usa OPFS ni el registro de proyectos reales. La clave de objeto tiene
// exclusividad IDB add(), no se confunde create:true de OPFS con exclusión.
import {validarEstadoMapaFixture,cambiarMapaFixture} from "./mapa-rutas-fixture.mjs";
export const VERSION_ESCRITOR_FIXTURE=2;
const DB="apkc-escritor-snapshot-fixture-v2",C="catalogos",O="objetos",J="journal";
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const SHA=/^[a-f0-9]{64}$/;
const MAX_BYTES=1024*1024,MAX_OBJETOS=128,MAX_JOURNALS=64,MAX_TOTAL=8*1024*1024;
const valido=id=>typeof id==="string"&&UUID.test(id);
const error=m=>Error(m);
const sha=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),x=>x.toString(16).padStart(2,"0")).join("");
const iguales=(a,b)=>a instanceof Uint8Array&&b instanceof Uint8Array&&a.length===b.length&&a.every((x,i)=>x===b[i]);
const mismo=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function catalogo(c,p){
  if(!c||c.version!==2||c.proyecto!==p||!Array.isArray(c.filas)||c.filas.length>64)throw error("Catálogo fixture inválido.");
  const docs=new Set, blobs=new Set;let total=0;
  for(const f of c.filas){
    if(!valido(f.documento)||!valido(f.blob)||docs.has(f.documento)||blobs.has(f.blob)||
       !Number.isSafeInteger(f.bytes)||f.bytes<0||(total+=f.bytes)>MAX_BYTES||!SHA.test(f.sha256??""))
      throw error("Referencias de catálogo inválidas.");
    docs.add(f.documento);blobs.add(f.blob);
  }
  const estructura=validarEstadoMapaFixture({proyecto:p,revision:c.revision,anterior:null,
    filas:c.filas.map(f=>({ruta:f.ruta,fisica:"objetos/"+f.blob,datos:new Uint8Array()}))});
  if(c.instalacion!==undefined&&c.instalacion!==null&&!valido(c.instalacion))throw error("Instalación de catálogo inválida.");
  return {version:2,proyecto:p,revision:estructura.revision,instalacion:c.instalacion??null,filas:[...c.filas].sort((a,b)=>a.ruta<b.ruta?-1:a.ruta>b.ruta?1:0)
    .map(({ruta,documento,blob,bytes,sha256})=>({ruta,documento,blob,bytes,sha256}))};
}
function objeto(o,p,ref){
  if(!o||o.proyecto!==p||o.id!==ref.blob||o.documento!==ref.documento||o.sha256!==ref.sha256||
    !(o.datos instanceof Uint8Array)||o.datos.length!==ref.bytes)
    throw error("Objeto de referencia no verificable.");
  return o;
}
function diario(j,p,id){
  if(!j||j.version!==2||j.proyecto!==p||j.operacion!==id||!valido(id)||
    !["preparado","confirmado"].includes(j.estado)||!Number.isSafeInteger(j.revision)||j.revision<0||
    !j.anterior||!j.nueva||j.nueva.documento!==j.anterior.documento||j.nueva.ruta!==j.anterior.ruta||
    j.nueva.blob===j.anterior.blob||
    ![j.anterior,j.nueva].every(f=>valido(f.documento)&&valido(f.blob)&&SHA.test(f.sha256??"")&&Number.isSafeInteger(f.bytes)&&f.bytes>=0&&f.bytes<=MAX_BYTES))
    throw error("Journal fixture inválido.");
  return j;
}
const rutaLote=r=>typeof r==="string"&&r.length<=240&&r.split("/").every(x=>/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(x));
function reciboLote(j,p,id){
  const ref=f=>f&&rutaLote(f.ruta)&&valido(f.documento)&&valido(f.blob)&&SHA.test(f.sha256??"")&&Number.isSafeInteger(f.bytes)&&f.bytes>=0&&f.bytes<=MAX_BYTES;
  if(!j||j.version!==2||j.tipo!=="lote"||j.proyecto!==p||j.operacion!==id||!valido(id)||j.estado!=="confirmado"||
    !Number.isSafeInteger(j.revision)||j.revision<0||!Array.isArray(j.cambios)||!j.cambios.length||j.cambios.length>64||
    j.cambios.some(x=>!ref(x.nueva)||(x.anterior!==null&&(!ref(x.anterior)||x.anterior.ruta!==x.nueva.ruta||x.anterior.documento!==x.nueva.documento||x.anterior.blob===x.nueva.blob)))||
    new Set(j.cambios.map(x=>x.nueva.ruta)).size!==j.cambios.length)
    throw error("Recibo de lote inválido.");
  return j;
}
function abrir(idb){
  return new Promise((resolve,reject)=>{
    const q=idb.open(DB,1);let bloqueada=false;
    q.onupgradeneeded=()=>{if(bloqueada){q.transaction.abort();return;}const db=q.result;
      db.createObjectStore(C,{keyPath:"proyecto"});db.createObjectStore(O,{keyPath:["proyecto","id"]});db.createObjectStore(J,{keyPath:["proyecto","operacion"]});};
    q.onblocked=()=>{bloqueada=true;reject(error("Base fixture bloqueada."));};
    q.onerror=()=>reject(q.error);q.onsuccess=()=>{if(bloqueada){q.result.close();return;}q.result.onversionchange=()=>q.result.close();resolve(q.result);};
  });
}
export async function conLeaseCatalogoFixture(proyecto,accion,locks=globalThis.navigator?.locks){
  if(!valido(proyecto)||typeof accion!=="function"||!locks?.request)throw error("Lease de catálogo no disponible.");
  return locks.request("fixture-v2:catalogo:"+proyecto,{mode:"exclusive"},lock=>{
    if(!lock)throw error("Lease de catálogo no confirmado.");
    return accion();
  });
}
export function abrirEscritorSnapshotFixture(proyecto,{version,certificarAlcance=()=>false,indexedDB=globalThis.indexedDB,locks=globalThis.navigator?.locks}={}){
  if(version!==2||!valido(proyecto)||!indexedDB?.open||typeof certificarAlcance!=="function")throw error("Versión o entorno de escritor fixture inválido.");
  async function certificar(){if(await certificarAlcance({proyecto,version,espacio:DB})!==true)throw error("Fixture no certificado.");}
  async function tx(modo,fn){
    await certificar();
    return modo==="readwrite"?conLeaseCatalogoFixture(proyecto,()=>txConLease(modo,fn),locks):txConLease(modo,fn);
  }
  async function txConLease(modo,fn){
    const db=await abrir(indexedDB);
    try{return await new Promise((resolve,reject)=>{
      let t,resultado,causa;
      try{t=modo==="readonly"?db.transaction([C,O,J],modo):db.transaction([C,O,J],modo,{durability:"strict"});}
      catch(e){reject(e);return;}
      t.onabort=()=>reject(causa??t.error??error("Transacción no confirmada."));
      t.oncomplete=()=>resolve(resultado);
      const fail=e=>{causa=e;try{t.abort();}catch{}};
      const next=(q,f)=>{q.onsuccess=()=>{try{f(q.result);}catch(e){fail(e);}};};
      const ret=v=>{resultado=v;};
      if(modo==="readwrite"&&t.durability!=="strict"){fail(error("Durabilidad estricta no confirmada."));return;}
      try{fn({c:t.objectStore(C),o:t.objectStore(O),j:t.objectStore(J),next,ret});}catch(e){fail(e);}
    });}finally{db.close();}
  }
  async function leerCatalogo(){
    return tx("readonly",({c,next,ret})=>next(c.get(proyecto),r=>ret(catalogo(r,proyecto))));
  }
  async function leerObjeto(ref){
    const o=await tx("readonly",({o,next,ret})=>next(o.get([proyecto,ref.blob]),x=>ret(objeto(x,proyecto,ref))));
    if(await sha(o.datos)!==ref.sha256)throw error("Huella de objeto no coincide.");
    return o;
  }
  async function leerDiario(op){
    if(!valido(op))throw error("Operación inválida.");
    return tx("readonly",({j,next,ret})=>next(j.get([proyecto,op]),r=>ret(diario(r,proyecto,op))));
  }
  async function foto(){
    const c=await leerCatalogo(),filas=[];
    // Objetos por protocolo son inmutables y nunca se eliminan. Si algún
    // externo altera datos, el hash rechaza la lectura.
    for(const ref of c.filas){const o=await leerObjeto(ref);filas.push({...ref,fisica:"objetos/"+ref.blob,datos:o.datos.slice()});}
    return {c,filas};
  }
  return Object.freeze({
    async instalar(entradas,{operacion=null}={}){
      if(operacion!==null&&!valido(operacion))throw error("Operación de instalación inválida.");
      if(!Array.isArray(entradas)||!entradas.length||entradas.length>64||entradas.some(e=>!Array.isArray(e)||!(e[1] instanceof Uint8Array))||
        entradas.reduce((n,e)=>n+e[1].length,0)>MAX_BYTES)throw error("Inventario fixture fuera de cota.");
      const filas=[],objetos=[];
      for(const [ruta,datos] of entradas){
        const documento=crypto.randomUUID(),blob=crypto.randomUUID(),copia=datos.slice(),sha256=await sha(copia);
        filas.push({ruta,documento,blob,bytes:copia.length,sha256});objetos.push({proyecto,id:blob,documento,sha256,datos:copia,propietario:operacion??"instalacion"});
      }
      const cat=catalogo({version:2,proyecto,revision:0,instalacion:operacion,filas},proyecto);
      return tx("readwrite",({c,o,next,ret})=>next(c.get(proyecto),prev=>{
        if(prev!==undefined)throw error("Fixture ya instalado.");
        next(o.getAll(),lista=>{
          if(lista.length+objetos.length>MAX_OBJETOS||lista.reduce((n,x)=>n+x.datos.length,0)+objetos.reduce((n,x)=>n+x.datos.length,0)>MAX_TOTAL)
            throw error("Cota objetos fixture.");
          for(const obj of objetos)o.add(obj);
          next(c.add(cat),()=>ret(cat));
        });
      }));
    },
    async leer(){
      const {c,filas}=await foto();
      return validarEstadoMapaFixture({proyecto,revision:c.revision,anterior:null,filas});
    },
    async catalogo(){return (await foto()).c;},
    // Inventario informativo, no es una autorización de GC. La foto IDB
    // es indivisible respecto al catálogo, objetos y journal. No devuelve
    // bytes, rutas ni identificadores de otros proyectos.
    async consultarCuota(){
      const fotoCuota=await tx("readonly",({c,o,j,next,ret})=>next(c.get(proyecto),actual=>{
        const cat=catalogo(actual,proyecto);
        next(o.getAll(),objetos=>next(j.getAll(),journals=>{
          if(objetos.length>MAX_OBJETOS||journals.length>MAX_JOURNALS||objetos.some(x=>!(x?.datos instanceof Uint8Array)))
            throw error("Inventario fixture fuera de cota.");
          const total=objetos.reduce((n,x)=>n+x.datos.length,0);
          if(total>MAX_TOTAL)throw error("Inventario fixture fuera de cota.");
          const propios=objetos.filter(x=>x.proyecto===proyecto), diarios=journals.filter(x=>x.proyecto===proyecto);
          return ret({cat,propios,diarios,global:{objetos:objetos.length,bytes:total,journals:journals.length}});
        }));
      }));
      const {cat,propios,diarios,global}=fotoCuota,porId=new Map,actuales=new Set,retenidos=new Set;
      for(const x of propios){
        if(!valido(x.id)||!valido(x.documento)||!SHA.test(x.sha256??"")||porId.has(x.id)||x.datos.length>MAX_BYTES||await sha(x.datos)!==x.sha256)
          throw error("Objeto de inventario no verificable.");
        porId.set(x.id,x);
      }
      const verificarRef=(ref,grupo)=>{objeto(porId.get(ref.blob),proyecto,ref);grupo.add(ref.blob);};
      for(const f of cat.filas)verificarRef(f,actuales);
      for(const r of diarios){
        if(r.tipo==="lote"){
          const d=reciboLote(r,proyecto,r.operacion);
          for(const x of d.cambios){if(x.anterior!==null)verificarRef(x.anterior,retenidos);verificarRef(x.nueva,retenidos);}
        }else{
          const d=diario(r,proyecto,r.operacion);
          verificarRef(d.anterior,retenidos);verificarRef(d.nueva,retenidos);
        }
      }
      const contar=grupo=>Object.freeze({objetos:grupo.length,bytes:grupo.reduce((n,x)=>n+x.datos.length,0)});
      return Object.freeze({revision:cat.revision,
        proyecto:Object.freeze({activos:contar(propios.filter(x=>actuales.has(x.id))),
          journal:contar(propios.filter(x=>!actuales.has(x.id)&&retenidos.has(x.id))),
          sinReferenciaActual:contar(propios.filter(x=>!actuales.has(x.id)&&!retenidos.has(x.id))),
          total:contar(propios),journals:diarios.length}),
        global:Object.freeze({...global,limiteObjetos:MAX_OBJETOS,limiteBytes:MAX_TOTAL,limiteJournals:MAX_JOURNALS}),
        permiteEliminar:false});
    },
    async consultarInstalacion(){
      const c=await tx("readonly",({c,next,ret})=>next(c.get(proyecto),r=>ret(r===undefined?null:catalogo(r,proyecto))));
      if(c===null)return null;
      for(const f of c.filas){
        const o=await leerObjeto(f);
        if(c.revision===0&&c.instalacion!==null&&o.propietario!==c.instalacion)throw error("Objeto de instalación ajeno.");
      }
      return c;
    },
    async leerDocumento(ruta){
      const {c,filas}=await foto(),f=filas.find(x=>x.ruta===ruta);
      return f?{revision:c.revision,ruta:f.ruta,documento:f.documento,blob:f.blob,
        sha256:f.sha256,datos:f.datos.slice()}:null;
    },
    async renombrar(revision,origen,destino){
      const {c,filas}=await foto();
      const cambio=cambiarMapaFixture(validarEstadoMapaFixture({proyecto,revision:c.revision,anterior:null,filas}),revision,
        {tipo:"renombrar",origen,destino});
      const siguiente=catalogo({...c,revision:cambio.revision,filas:c.filas.map(f=>f.ruta===origen?{...f,ruta:destino}:f)},proyecto);
      return tx("readwrite",({c:oCat,next,ret})=>next(oCat.get(proyecto),actual=>{
        if(!mismo(catalogo(actual,proyecto),c))throw error("CAS catálogo obsoleto.");
        next(oCat.put(siguiente),()=>ret(siguiente));
      }));
    },
    // Lote indivisible de nuevas rutas o sustituciones con bytes esperados.
    // Ninguna entrada se elimina. Objetos y recibo se añaden junto al único
    // CAS del catálogo en la misma transacción IDB estricta.
    async aplicarLote({revision,cambios,operacion,signal,vigente=()=>true}={}){
      if(typeof vigente!=="function"||!valido(operacion)||!Array.isArray(cambios)||!cambios.length||cambios.length>64)
        throw error("Lote inválido.");
      const comprobar=()=>{signal?.throwIfAborted();if(vigente()!==true)throw error("Lote cancelado o selección obsoleta.");};
      const vistos=new Set();let bytesNuevos=0;
      const copias=cambios.map(x=>{
        if(!x||!rutaLote(x.ruta)||x.ruta==="AndroidManifest.xml"||vistos.has(x.ruta)||
          !(x.datos instanceof Uint8Array)||!(x.anterior===null||x.anterior instanceof Uint8Array&&x.anterior.length<=MAX_BYTES)||
          (bytesNuevos+=x.datos.length)>MAX_BYTES)
          throw error("Cambio de lote inválido o fuera de cota.");
        vistos.add(x.ruta);
        return {ruta:x.ruta,anterior:x.anterior?.slice()??null,datos:x.datos.slice()};
      });
      comprobar();
      const {c,filas}=await foto();
      if(c.revision!==revision)throw error("Catálogo cambió; vuelve a revisar el lote.");
      const actuales=new Map(c.filas.map(f=>[f.ruta,f])),datosActuales=new Map(filas.map(f=>[f.ruta,f.datos]));
      const refs=[],objetos=[];
      for(const x of copias){
        const anterior=actuales.get(x.ruta)??null;
        if(x.anterior===null?anterior!==null:!anterior||!iguales(datosActuales.get(x.ruta),x.anterior))
          throw error("Ruta o bytes anteriores del lote cambiaron: "+x.ruta);
        const blob=crypto.randomUUID(),documento=anterior?.documento??crypto.randomUUID(),sha256=await sha(x.datos);
        const nueva={ruta:x.ruta,documento,blob,bytes:x.datos.length,sha256};
        refs.push({anterior,nueva});
        objetos.push({proyecto,id:blob,documento,sha256,datos:x.datos,propietario:operacion});
        actuales.set(x.ruta,nueva);
      }
      const siguiente=catalogo({...c,revision:c.revision+1,filas:[...actuales.values()]},proyecto);
      const recibo=reciboLote({version:2,tipo:"lote",proyecto,operacion,revision,estado:"confirmado",cambios:refs},proyecto,operacion);
      comprobar();
      return tx("readwrite",({c:oCat,o,j,next,ret})=>next(oCat.get(proyecto),actual=>{
        comprobar();
        if(!mismo(catalogo(actual,proyecto),c))throw error("CAS catálogo obsoleto.");
        next(o.getAll(),lista=>{
          comprobar();
          // Revalidar todas las referencias, no sólo las rutas modificadas.
          const existentes=new Map(lista.filter(x=>x.proyecto===proyecto).map(x=>[x.id,x]));
          for(const f of c.filas){
            const real=objeto(existentes.get(f.blob),proyecto,f);
            if(!iguales(real.datos,datosActuales.get(f.ruta)))throw error("Bytes del catálogo cambiaron.");
          }
          if(lista.length+objetos.length>MAX_OBJETOS||lista.reduce((n,x)=>n+x.datos.length,0)+bytesNuevos>MAX_TOTAL)
            throw error("Cota objetos fixture.");
          next(j.count(),count=>{
            comprobar();
            if(count>=MAX_JOURNALS)throw error("Cota journals fixture.");
            for(const nuevo of objetos)o.add(nuevo);
            oCat.put(siguiente);
            // add() también impide reutilizar una operación ya confirmada;
            // si falla cualquier petición se aborta el lote completo.
            next(j.add(recibo),()=>{if(vigente()!==true)throw error("Lote cancelado o selección obsoleta.");ret(recibo);});
          });
        });
      }));
    },
    async listarLotes(){
      return tx("readonly",({j,next,ret})=>next(j.getAll(),filas=>ret(filas.filter(x=>x.proyecto===proyecto&&x.tipo==="lote").map(x=>reciboLote(x,proyecto,x.operacion)))));
    },
    async recuperarLote(operacion){
      if(!valido(operacion))throw error("Operación inválida.");
      const r=await tx("readonly",({j,next,ret})=>next(j.get([proyecto,operacion]),x=>ret(x===undefined?null:reciboLote(x,proyecto,operacion))));
      if(!r)return null;
      for(const {anterior,nueva} of r.cambios){
        if(anterior)await leerObjeto(anterior);
        if((await leerObjeto(nueva)).propietario!==operacion)throw error("Objeto de lote ajeno.");
      }
      const c=await leerCatalogo();
      if(c.revision<r.revision+1||c.revision===r.revision+1&&r.cambios.some(x=>!mismo(c.filas.find(f=>f.ruta===x.nueva.ruta),x.nueva)))
        throw error("Recibo de lote no coincide con el catálogo.");
      return r;
    },
    async prepararEdicion({revision,documento,ruta,blob,antes,datos,blobNuevo}={}){
      if(!valido(documento)||!valido(blob)||(blobNuevo!==undefined&&(!valido(blobNuevo)||blobNuevo===blob))||!(antes instanceof Uint8Array)||!(datos instanceof Uint8Array)||datos.length>MAX_BYTES)
        throw error("Edición inválida.");
      const {c,filas}=await foto(),prev=filas.find(f=>f.documento===documento);
      if(c.revision!==revision||!prev||prev.ruta!==ruta||prev.blob!==blob||!iguales(prev.datos,antes))
        throw error("Conflicto de edición.");
      const anterior=c.filas.find(f=>f.documento===documento);
      const nuevo=datos.slice(),operacion=crypto.randomUUID(),nuevoBlob=blobNuevo??crypto.randomUUID(),sha256=await sha(nuevo);
      const nueva={...anterior,blob:nuevoBlob,bytes:nuevo.length,sha256};
      catalogo({...c,revision:c.revision+1,filas:c.filas.map(f=>f.documento===documento?nueva:f)},proyecto);
      const journal=diario({version:2,proyecto,operacion,revision,anterior,nueva,estado:"preparado"},proyecto,operacion);
      const registro={proyecto,id:nuevoBlob,documento,sha256,datos:nuevo,propietario:operacion};
      await tx("readwrite",({c:oCat,o,j,next,ret})=>next(oCat.get(proyecto),actual=>{
        if(!mismo(catalogo(actual,proyecto),c))throw error("Catálogo cambió.");
        next(o.get([proyecto,blob]),obj=>{
          if(!iguales(objeto(obj,proyecto,anterior).datos,prev.datos))throw error("Objeto anterior cambió.");
          // Cotas globales del laboratorio; no se retira ningún objeto.
          next(o.getAll(),lista=>{
            if(lista.length>=MAX_OBJETOS||lista.reduce((n,x)=>n+x.datos.length,0)+nuevo.length>MAX_TOTAL)
              throw error("Cota objetos fixture.");
            next(j.count(),count=>{
              if(count>=MAX_JOURNALS)throw error("Cota journals fixture.");
              o.add(registro);next(j.add(journal),()=>ret(true));
            });
          });
        });
      }));
      await verificar(journal);
      return operacion;
    },
    async listarOperaciones(){
      return tx("readonly",({j,next,ret})=>next(j.getAll(),filas=>ret(filas.filter(x=>x.proyecto===proyecto&&x.tipo!=="lote")
        .map(x=>{const v=diario(x,proyecto,x.operacion);return {operacion:v.operacion,estado:v.estado,revision:v.revision,documento:v.nueva.documento};}))));
    },
    async recuperar(operacion){
      const j=await leerDiario(operacion);await verificar(j);
      const c=await leerCatalogo(),ref=c.filas.find(f=>f.documento===j.nueva.documento);
      if(j.estado==="confirmado"&&c.revision<j.revision+1)throw error("Catálogo anterior al commit confirmado.");
      if(j.estado==="confirmado"&&c.revision===j.revision+1&&!mismo(ref,j.nueva))throw error("Commit no corresponde al catálogo.");
      return {estado:j.estado,revision:c.revision,aplicable:j.estado==="preparado"&&c.revision===j.revision&&mismo(ref,j.anterior)};
    },
    async confirmar(operacion){
      const journal=await leerDiario(operacion);
      const {nuevo,anterior}=await verificar(journal);
      const c=await leerCatalogo();
      if(journal.estado==="confirmado"){
        if(c.revision<journal.revision+1||c.revision===journal.revision+1&&!mismo(c.filas.find(f=>f.documento===journal.nueva.documento),journal.nueva))
          throw error("Confirmación incompatible con catálogo.");
        return {estado:"confirmado",operacion};
      }
      if(c.revision!==journal.revision||!mismo(c.filas.find(f=>f.documento===journal.anterior.documento),journal.anterior))
        throw error("Catálogo cambió; no se confirma.");
      const siguiente=catalogo({...c,revision:c.revision+1,filas:c.filas.map(f=>f.documento===journal.nueva.documento?journal.nueva:f)},proyecto);
      return tx("readwrite",({c:oCat,o,j,next,ret})=>next(oCat.get(proyecto),actual=>{
        if(!mismo(catalogo(actual,proyecto),c))throw error("CAS catálogo obsoleto.");
        next(j.get([proyecto,operacion]),jActual=>{
          if(!mismo(diario(jActual,proyecto,operacion),journal))throw error("Journal cambió.");
          next(o.get([proyecto,journal.anterior.blob]),a=>{
            if(!iguales(objeto(a,proyecto,journal.anterior).datos,anterior.datos))throw error("Objeto anterior cambió.");
            next(o.get([proyecto,journal.nueva.blob]),n=>{
              if(n?.propietario!==operacion||!iguales(objeto(n,proyecto,journal.nueva).datos,nuevo.datos))throw error("Staging cambió.");
              oCat.put(siguiente);next(j.put({...journal,estado:"confirmado"}),()=>ret({estado:"confirmado",operacion}));
            });
          });
        });
      }));
    },
  });
  async function verificar(j){
    const anterior=await leerObjeto(j.anterior),nuevo=await leerObjeto(j.nueva);
    if(nuevo.propietario!==j.operacion)throw error("Staging no pertenece a la operación.");
    return {anterior,nuevo};
  }
}
