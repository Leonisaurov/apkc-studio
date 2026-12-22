// Sólo laboratorio v2; clave nueva generada por APKC, no copia ni accede a
// las claves del proveedor real. Se añade una vez; nunca sustituye una fila.
import {validarIdentidadProyecto} from "./almacen-proyectos.mjs";
const BD="apkc-fixture-debug-v2",TABLA="claves";
const sha=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),x=>x.toString(16).padStart(2,"0")).join("");
const SHA=/^[0-9a-f]{64}$/;
const MAX=1024*1024;
async function operar(modo,accion){
 const db=await new Promise((r,j)=>{
  const q=indexedDB.open(BD,1);q.onupgradeneeded=()=>q.result.createObjectStore(TABLA,{keyPath:"proyecto"});q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error);
 });
 try{return await new Promise((r,j)=>{
  const t=modo==="readwrite"?db.transaction(TABLA,modo,{durability:"strict"}):db.transaction(TABLA,modo);
  let q;t.oncomplete=()=>r(q.result??null);t.onabort=()=>j(t.error??Error("Clave Debug no confirmada."));
  if(modo==="readwrite"&&t.durability!=="strict"){t.abort();return;}
  try{q=accion(t.objectStore(TABLA));}catch(e){j(e);t.abort();}
 });}finally{db.close();}
}
export function abrirClaveDebugFixture(entrada,{existePublicado}={}){
 const identidad=validarIdentidadProyecto(entrada),id=identidad.id;
 if(identidad.root!=="/proyectos/"+id||typeof existePublicado!=="function")throw Error("Clave Debug fuera de ámbito.");
 let vista=null;
 async function leer(){
  const f=await operar("readonly",t=>t.get(id));
  if(!f){
   if(await existePublicado())throw Error("Falta la clave Debug publicada; no se rota.");
   return null;
  }
  if(f.version!==1||f.proyecto!==id||f.paquete!==identidad.package||!(f.blob instanceof Blob)||f.blob.size<1||f.blob.size>MAX||
    !SHA.test(f.sha256??"")||await sha(await f.blob.arrayBuffer())!==f.sha256)
    throw Error("Clave Debug fixture no verificable; no se rota.");
  return Object.freeze({blob:f.blob,sha256:f.sha256});
 }
 return Object.freeze({
  async leer(){vista=await leer();return vista;},
  async conservarNueva(blob){
   if(vista||!(blob instanceof Blob)||blob.size<1||blob.size>MAX||await existePublicado())throw Error("No se puede sustituir la clave Debug.");
   // Un File OPFS puede conservar una referencia al staging eliminado.
   // Materializar una instantánea binaria antes del add evita ese alias.
   const datos=await blob.arrayBuffer(),digest=await sha(datos),copia=new Blob([datos]);
   await operar("readwrite",t=>t.add({version:1,proyecto:id,paquete:identidad.package,blob:copia,sha256:digest}));
   vista=await leer();if(vista?.sha256!==digest)throw Error("No se confirmó la clave Debug.");
   return vista;
  },
  async coincide(digest){return (await leer())?.sha256===digest;},
 });
}
