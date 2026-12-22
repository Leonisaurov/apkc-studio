// Registro de nuevos proyectos exclusivamente para laboratorio. El proveedor
// real de Studio nunca importa este archivo. No consulta ni migra OPFS.
import {crearIdentidadProyecto,validarIdentidadProyecto} from "./almacen-proyectos.mjs";
import {leerProyectoZip} from "./zip-fuentes.mjs";
import {abrirEscritorSnapshotFixture} from "./escritor-snapshot-fixture.mjs";
import {entradasZipMapaFixture} from "./mapa-rutas-fixture.mjs";
const DB="apkc-registro-nuevos-v2-fixture-v1",T="proyectos";
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const SHA=/^[a-f0-9]{64}$/;
const error=m=>Error(m);
const sha=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),v=>v.toString(16).padStart(2,"0")).join("");
const iguales=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
const mismo=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function validarEntradas(entradas){
  if(!Array.isArray(entradas)||!entradas.length||entradas.length>10000)throw error("Inventario de proyecto fixture inválido.");
  const dirs=new Set,derivadas=new Set,vistos=new Set,files=[];let total=0;
  for(const e of entradas){
    const [r,b]=Array.isArray(e)?e:[];
    if(typeof r!=="string"||vistos.has(r)||!(b instanceof Uint8Array)||r.length>240)throw error("Entrada de proyecto fixture inválida.");
    vistos.add(r);
    if(r.endsWith("/")){if(b.length)throw error("Directorio no vacío de datos.");dirs.add(r);continue;}
    if(!r.split("/").every(p=>/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(p))||files.length>=64||(total+=b.length)>1024*1024)
      throw error("Nombre o cota de v2 fixture no admitida.");
    const p=r.split("/");for(let i=1;i<p.length;i++)derivadas.add(p.slice(0,i).join("/")+"/");
    files.push([r,b.slice()]);
  }
  if(!vistos.has("AndroidManifest.xml")||dirs.size!==derivadas.size||[...dirs].some(d=>!derivadas.has(d)))
    throw error("Directorio vacío o inventario no representable en v2.");
  if(files.some(([r])=>derivadas.has(r+"/")))throw error("Colisión archivo/directorio.");
  return {files,entradas:entradas.map(([r,b])=>[r,b.slice()]).sort(([a],[b])=>a<b?-1:a>b?1:0)};
}
async function huellaEntradas(entradas){
  const filas=[];
  for(const [r,b] of entradas)filas.push([r,b.length,await sha(b)]);
  return sha(new TextEncoder().encode(JSON.stringify(filas)));
}
function normalizar(r,id){
  if(!r||r.version!==1||r.proveedor!=="v2"||r.origen!=="nuevo-zip-fixture"||!UUID.test(r.operacion??"")||
    !SHA.test(r.huella??"")||!["pendiente","listo"].includes(r.estado))
    throw error("Registro de nuevo proyecto fixture inválido.");
  const identidad=validarIdentidadProyecto(r.identidad);
  if(identidad.id!==id||identidad.root!=="/proyectos/"+id)throw error("Identidad de nuevo proyecto incorrecta.");
  let entradas=null;
  if(r.estado==="pendiente"){entradas=validarEntradas(r.entradas).entradas;if(r.catalogo!==null)throw error("Catálogo pendiente inválido.");}
  else if(r.entradas!==null||typeof r.catalogo!=="string")throw error("Registro listo inválido.");
  return {version:1,proveedor:"v2",origen:"nuevo-zip-fixture",identidad,operacion:r.operacion,estado:r.estado,huella:r.huella,entradas,catalogo:r.catalogo};
}
function abrir(idb){return new Promise((res,rej)=>{
  const q=idb.open(DB,1);let bloqueada=false;
  q.onupgradeneeded=()=>{if(bloqueada){q.transaction.abort();return;}q.result.createObjectStore(T,{keyPath:"identidad.id"});};
  q.onblocked=()=>{bloqueada=true;rej(error("Registro de nuevos proyectos bloqueado."));};
  q.onerror=()=>rej(q.error);q.onsuccess=()=>{if(bloqueada){q.result.close();return;}q.result.onversionchange=()=>q.result.close();res(q.result);};
});}
export function abrirRegistroNuevosV2Fixture({version,certificarAlcance=()=>false,indexedDB=globalThis.indexedDB,locks=globalThis.navigator?.locks,alFase=()=>{}}={}){
  if(version!==1||typeof certificarAlcance!=="function"||!indexedDB?.open||!locks?.request)throw error("Registro fixture no disponible para versión.");
  async function certificar(id){if(await certificarAlcance({version,espacio:DB,proyecto:id})!==true)throw error("Registro fixture no certificado.");}
  async function tx(modo,id,fn){
    await certificar(id);const db=await abrir(indexedDB);
    try{return await new Promise((res,rej)=>{
      let t,valor,causa;
      try{t=modo==="readonly"?db.transaction(T,modo):db.transaction(T,modo,{durability:"strict"});}catch(e){rej(e);return;}
      t.onabort=()=>rej(causa??t.error??error("Registro fixture no confirmado."));t.oncomplete=()=>res(valor);
      const fail=e=>{causa=e;t.abort();},next=(q,f)=>{q.onsuccess=()=>{try{f(q.result);}catch(e){fail(e);}};};
      if(modo==="readwrite"&&t.durability!=="strict"){fail(error("Durabilidad estricta no confirmada."));return;}
      try{fn(t.objectStore(T),next,v=>{valor=v;});}catch(e){fail(e);}
    });}finally{db.close();}
  }
  function idValido(id){if(typeof id!=="string"||!UUID.test(id))throw error("UUID fixture inválido.");}
  const leer=id=>{idValido(id);return tx("readonly",id,(s,next,ret)=>next(s.get(id),r=>ret(r===undefined?null:normalizar(r,id))));};
  function hostDe(id){return abrirEscritorSnapshotFixture(id,{version:2,indexedDB,certificarAlcance:async a=>{await certificar(a.proyecto);return a.proyecto===id;}});}
  async function confirmar(id){
    idValido(id);await certificar(id);
    return locks.request("fixture-v2:nuevo-registro:"+id,{mode:"exclusive"},async lock=>{
      if(!lock)throw error("Candado de creación no confirmado.");
      const r=await leer(id);
      if(!r)throw error("Nuevo proyecto fixture no registrado.");
      if(r.estado==="listo"){
        const c=await hostDe(id).consultarInstalacion();
        if(!c||c.proyecto!==id||c.instalacion!==r.operacion||(c.revision===0&&JSON.stringify(c)!==r.catalogo))
          throw error("Proveedor registrado no verificable; no hay fallback.");
        return r.identidad;
      }
      if(await huellaEntradas(r.entradas)!==r.huella)throw error("Fuentes pendientes no verificables.");
      const host=hostDe(id);
      let cat=await host.consultarInstalacion();
      if(cat===null){
        await host.instalar(validarEntradas(r.entradas).files,{operacion:r.operacion});
        cat=await host.consultarInstalacion();
      }
      await alFase("candidato",r.identidad);
      if(!cat||cat.proyecto!==id||cat.instalacion!==r.operacion||cat.revision!==0)
        throw error("Candidato ajeno o editado; no publicar.");
      const actual=entradasZipMapaFixture(await host.leer());
      if(actual.length!==r.entradas.length||!actual.every(([ruta,b],i)=>ruta===r.entradas[i][0]&&iguales(b,r.entradas[i][1])))
        throw error("Candidato no reproduce fuentes pendientes.");
      const listo=normalizar({...r,estado:"listo",entradas:null,catalogo:JSON.stringify(cat)},id);
      // CAS sólo del registro de fixture, candidato completo antes de
      // seleccionarlo. Dos DB cooperativas, no garantía cross-DB global.
      await tx("readwrite",id,(s,next,ret)=>next(s.get(id),actual=>{
        if(!mismo(normalizar(actual,id),r))throw error("CAS del registro cambió.");
        next(s.put(listo),()=>ret(listo.identidad));
      }));
      await alFase("listo",listo.identidad);
      return listo.identidad;
    });
  }
  return Object.freeze({
    async crearDesdeZip(zip,{nombre,api}={}){
      // La identidad se genera aquí; ni ZIP ni URL eligen UUID/proveedor.
      const datos=await leerProyectoZip(zip,api);
      const entradas=validarEntradas(datos.entradas).entradas;
      const identidad=crearIdentidadProyecto({nombre,package:datos.package,build:datos.build});
      await certificar(identidad.id);
      const r=normalizar({version:1,proveedor:"v2",origen:"nuevo-zip-fixture",identidad,
        operacion:crypto.randomUUID(),estado:"pendiente",huella:await huellaEntradas(entradas),entradas,catalogo:null},identidad.id);
      await tx("readwrite",identidad.id,(s,next,ret)=>next(s.count(),n=>{
        if(n>=8)throw error("Cota de nuevos proyectos fixture.");
        next(s.add(r),()=>ret(true));
      }));
      await alFase("pendiente",identidad);
      return confirmar(identidad.id);
    },
    reanudar:confirmar,
    async listar(){
      return tx("readonly",null,(s,next,ret)=>next(s.getAll(),rows=>ret(rows.map(r=>{const v=normalizar(r,r.identidad.id);return {identidad:v.identidad,estado:v.estado,proveedor:v.proveedor};}))));
    },
    async seleccionar(id,versionLector){
      idValido(id);if(versionLector!==2)throw error("Versión de lector v2 desconocida.");
      const r=await leer(id);
      if(!r||r.estado!=="listo")throw error("Proyecto fixture no registrado o pendiente.");
      const host=hostDe(id),cat=await host.consultarInstalacion();
      if(!cat||cat.proyecto!==id||cat.instalacion!==r.operacion||
        (cat.revision===0&&JSON.stringify(cat)!==r.catalogo))
        throw error("Proveedor registrado no verificable; no hay fallback.");
      return Object.freeze({identidad:r.identidad,proveedor:"v2",host});
    },
  });
}
