// Migración de laboratorio exclusivamente: captura OPFS real del UUID
// sintético importado, prepara v2 y conserva el árbol. El puntero no se usa
// en Studio. Las dos bases IDB se coordinan sólo bajo protocolo cooperativo.
import {conCapturaGuardada} from "./proyecto-editable-opfs.mjs";
import {crearGuardaPresenciaRenombre} from "./presencia-editor-renombre.mjs";
import {abrirEscritorSnapshotFixture} from "./escritor-snapshot-fixture.mjs";
import {entradasZipMapaFixture} from "./mapa-rutas-fixture.mjs";
const DB="apkc-seleccion-proveedor-fixture-v1",T="punteros";
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const SHA=/^[a-f0-9]{64}$/;
const err=m=>Error(m);
const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
const mismos=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const iguales=(a,b)=>a.length===b.length&&a.every((n,i)=>n===b[i]);
function normalizar(r,p){
  if(!r||r.version!==1||r.proyecto!==p||!UUID.test(r.operacion??"")||!SHA.test(r.huella??"")||
    !["intencion","preparado","confirmado"].includes(r.fase)||
    r.proveedor!==(r.fase==="confirmado"?"v2":"fisico")||
    (r.fase==="intencion"?r.catalogo!==null:typeof r.catalogo!=="string"))
    throw err("Journal selector inválido.");
  return {version:1,proyecto:p,operacion:r.operacion,huella:r.huella,fase:r.fase,proveedor:r.proveedor,catalogo:r.catalogo};
}
async function inventario(entradas){
  const files=[],dirs=new Set,esperados=new Set;let total=0;
  for(const [r,b] of entradas){
    if(!(b instanceof Uint8Array))throw err("Entrada inválida.");
    if(r.endsWith("/")){dirs.add(r);continue;}
    if(++total>64||!r.split("/").every(p=>/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(p)))
      throw err("Ruta no representable en fixture v2.");
    const p=r.split("/");for(let i=1;i<p.length;i++)esperados.add(p.slice(0,i).join("/")+"/");
    files.push([r,b.slice()]);
  }
  if(dirs.size!==esperados.size||[...dirs].some(d=>!esperados.has(d)))
    throw err("Directorios vacíos/no representables; no migrar.");
  if(files.reduce((n,[,b])=>n+b.length,0)>1024*1024)throw err("Cota fixture superada.");
  const filas=[];
  for(const [r,b] of [...entradas].sort(([a],[b])=>a<b?-1:a>b?1:0))filas.push([r,b.length,await sha(b)]);
  return {files,huella:await sha(new TextEncoder().encode(JSON.stringify(filas))),entradas:[...entradas].sort(([a],[b])=>a<b?-1:a>b?1:0)};
}
function abrir(idb){return new Promise((res,rej)=>{
  const q=idb.open(DB,1);let bloqueada=false;
  q.onupgradeneeded=()=>{if(bloqueada){q.transaction.abort();return;}q.result.createObjectStore(T,{keyPath:"proyecto"});};
  q.onblocked=()=>{bloqueada=true;rej(err("Selector bloqueado."));};q.onerror=()=>rej(q.error);
  q.onsuccess=()=>{if(bloqueada){q.result.close();return;}q.result.onversionchange=()=>q.result.close();res(q.result);};
});}
export function abrirSeleccionProveedorFixture(proyecto,{version,certificarAlcance=()=>false,indexedDB=globalThis.indexedDB,
  locks=globalThis.navigator?.locks,alFase=()=>{}}={}){
  if(version!==1||typeof proyecto!=="string"||!UUID.test(proyecto)||!indexedDB?.open||!locks?.request||typeof certificarAlcance!=="function")
    throw err("Contrato selector fixture inválido.");
  async function certificar(){if(await certificarAlcance({proyecto,version,espacio:DB})!==true)throw err("Fixture selector no certificado.");}
  const guarda=crearGuardaPresenciaRenombre(proyecto,{locks,certificarAlcance:async()=>{await certificar();return true;}});
  const host=abrirEscritorSnapshotFixture(proyecto,{version:2,indexedDB,certificarAlcance:async()=>{await certificar();return true;}});
  async function tx(modo,fn){
    await certificar();const db=await abrir(indexedDB);
    try{return await new Promise((resolve,reject)=>{
      let t,valor,fallo;try{t=modo==="readonly"?db.transaction(T,modo):db.transaction(T,modo,{durability:"strict"});}catch(e){reject(e);return;}
      t.onabort=()=>reject(fallo??t.error??err("Selector no confirmado."));t.oncomplete=()=>resolve(valor);
      const fail=e=>{fallo=e;t.abort();};if(modo==="readwrite"&&t.durability!=="strict"){fail(err("Durabilidad no confirmada."));return;}
      const s=t.objectStore(T),q=s.get(proyecto);
      q.onsuccess=()=>{try{
        const anterior=q.result===undefined?null:normalizar(q.result,proyecto),r=fn(anterior);
        if(modo==="readonly"){valor=r;return;}
        const w=anterior===null?s.add(r):s.put(r);w.onsuccess=()=>{valor=normalizar(r,proyecto);};
      }catch(e){fail(e);}};
    });}finally{db.close();}
  }
  const leer=()=>tx("readonly",x=>x);
  async function cas(antes,nuevo){return tx("readwrite",actual=>{
    if(!mismos(actual,antes))throw err("CAS selector obsoleto.");return nuevo;
  });}
  async function bajoCaptura(usar){
    return guarda.conExclusiva(proyecto,lease=>conCapturaGuardada(proyecto,undefined,async captura=>{
      if(captura.identidad.id!==proyecto)throw err("Captura de otro UUID.");
      const inv=await inventario(captura.entradas);await certificar();
      return usar(inv);
    },{presenciaExclusiva:lease}));
  }
  async function verificado(r,inv){
    if(r.huella!==inv.huella)throw err("Origen guardado cambió; conservar.");
    const cat=await host.consultarInstalacion();
    if(!cat||cat.instalacion!==r.operacion||cat.revision!==0)throw err("Candidato v2 ajeno o editado.");
    const v2=entradasZipMapaFixture(await host.leer());
    if(v2.length!==inv.entradas.length||!v2.every(([ruta,b],i)=>ruta===inv.entradas[i][0]&&iguales(b,inv.entradas[i][1])))
      throw err("Candidato no reproduce exactamente origen.");
    return JSON.stringify(cat);
  }
  return Object.freeze({
    async preparar(){
      return bajoCaptura(async inv=>{
        let r=await leer();
        if(!r){
          if(await host.consultarInstalacion()!==null)throw err("Candidato sin journal; no adoptar.");
          r=await cas(null,normalizar({version:1,proyecto,operacion:crypto.randomUUID(),huella:inv.huella,fase:"intencion",proveedor:"fisico",catalogo:null},proyecto));
          await alFase("intencion",r);
        }
        if(r.fase==="confirmado")throw err("Selector ya confirmado.");
        if(r.huella!==inv.huella)throw err("Origen guardado cambió; conservar.");
        if(r.fase==="intencion"){
          if(await host.consultarInstalacion()===null)await host.instalar(inv.files,{operacion:r.operacion});
          await alFase("candidato",r);
          const catalogo=await verificado(r,inv);
          r=await cas(r,{...r,fase:"preparado",catalogo});
          await alFase("preparado",r);
        }else if(await verificado(r,inv)!==r.catalogo)throw err("Candidato cambió.");
        return r;
      });
    },
    async confirmar(){
      return bajoCaptura(async inv=>{
        const r=await leer();
        if(!r||r.fase!=="preparado")throw err("Falta preparación confirmada.");
        if(await verificado(r,inv)!==r.catalogo)throw err("Candidato cambió.");
        await certificar();
        const confirmado=await cas(r,{...r,fase:"confirmado",proveedor:"v2"});
        await alFase("confirmado",confirmado);
        return confirmado;
      });
    },
    async estado(){return leer();},
    // Sólo API del fixture: no modifica selector real ni usa fallback si
    // el candidato confirmado no está disponible. Lector debe pedir v1.
    async seleccionar(versionLector){
      if(versionLector!==1)throw err("Lector selector fixture desconocido.");
      const r=await leer();
      if(r?.fase!=="confirmado")return {proveedor:"fisico"};
      const c=await host.consultarInstalacion();
      if(!c||c.instalacion!==r.operacion)throw err("Candidato seleccionado no verificable.");
      return {proveedor:"v2",host};
    },
  });
}
