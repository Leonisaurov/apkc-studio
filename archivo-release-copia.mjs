// Archivo local explícito de builds release. No almacena keystore, contraseña,
// certificado privado, código, SDK ni un Worker; conserva el Blob firmado y
// solo los metadatos mínimos de la verificación ya realizada.
import {leerArtefactoReleaseCopia} from "./firma-release-copia.mjs";
const DB="apkc-studio-release-archivos-v1",TABLA="artefactos";
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const SHA=/^[a-f0-9]{64}$/;
const MAX_PAQUETE=128*1024*1024;
const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
const idValido=id=>typeof id==="string"&&UUID.test(id);
function valida(f,id) {
  if(!f||f.version!==1||!idValido(id)||f.proyectoId!==id||!idValido(f.idBuild)||
    !["apk","aab"].includes(f.formato)||!SHA.test(f.sha256??"")||!SHA.test(f.certificadoSha256??"")||
    !Number.isSafeInteger(f.bytes)||f.bytes<1||f.bytes>MAX_PAQUETE||!Number.isSafeInteger(f.guardado)||f.guardado<0||
    !(f.blob instanceof Blob)||f.blob.size!==f.bytes)throw Error("Registro release inválido.");
  return Object.freeze({proyectoId:f.proyectoId,idBuild:f.idBuild,formato:f.formato,sha256:f.sha256,
    certificadoSha256:f.certificadoSha256,bytes:f.bytes,guardado:f.guardado,nombre:"app-release."+f.formato});
}
function dbAbrir() {
  return new Promise((resolve,reject)=>{
    const r=indexedDB.open(DB,1);
    let abortada=false;
    r.onupgradeneeded=()=>{if(abortada){r.transaction.abort();return;}
      const s=r.result.createObjectStore(TABLA,{keyPath:["proyectoId","idBuild"]});s.createIndex("proyecto","proyectoId");};
    r.onblocked=()=>{abortada=true;reject(Error("Archivo release ocupado por otra versión."));};
    r.onerror=()=>reject(Error("No se pudo abrir archivo release local."));
    r.onsuccess=()=>{if(abortada){r.result.close();return;}r.result.onversionchange=()=>r.result.close();resolve(r.result);};
  });
}
async function transaccion(modo,accion) {
  const db=await dbAbrir();
  try{return await new Promise((resolve,reject)=>{
    const t=modo==="readwrite"?db.transaction(TABLA,modo,{durability:"strict"}):db.transaction(TABLA,modo);
    let resultado,fallo;
    t.oncomplete=()=>resolve(resultado);t.onabort=()=>reject(fallo??Error("No se confirmó el archivo release."));
    t.onerror=()=>{};
    const resultadoDe=x=>resultado=x;
    const abortar=e=>{fallo=e;try{t.abort();}catch{}};
    try{accion(t.objectStore(TABLA),resultadoDe,abortar);}catch(e){abortar(e);}
  });}finally{db.close();}
}
export async function guardarReleaseCopia(artefacto,proyectoId) {
  if(!idValido(proyectoId)||artefacto?.proyectoId!==proyectoId||!idValido(artefacto.idBuild))
    throw Error("Artefacto release ajeno.");
  const datos=await leerArtefactoReleaseCopia(artefacto,proyectoId);
  const fila={version:1,proyectoId,idBuild:artefacto.idBuild,formato:artefacto.formato,
    sha256:artefacto.referencia.sha256,certificadoSha256:artefacto.certificadoSha256,
    bytes:datos.byteLength,guardado:Date.now(),blob:new Blob([datos])};
  datos.fill(0);
  const ficha=valida(fila,proyectoId);
  const guardada=await transaccion("readwrite",(s,devolver,abortar)=>{
    const r=s.get([proyectoId,fila.idBuild]);
    r.onsuccess=()=>{
      if(r.result){
        try{const anterior=valida(r.result,proyectoId);
          if(anterior.sha256!==ficha.sha256||anterior.formato!==ficha.formato||
             anterior.certificadoSha256!==ficha.certificadoSha256||anterior.bytes!==ficha.bytes)
            throw Error("Ya existe una identidad de build con otro contenido; no se sustituyó.");
          devolver(anterior);
        }catch(e){abortar(e);}
        return;
      }
      const w=s.add(fila);w.onsuccess=()=>devolver(ficha);
    };
  });
  // No anunciar éxito por una ficha previa si sus bytes se corrompieron.
  await leerReleaseCopia(guardada,proyectoId);
  return guardada;
}
export async function listarReleaseCopia(proyectoId) {
  if(!idValido(proyectoId))throw Error("Proyecto inválido.");
  const lista=await transaccion("readonly",(s,devolver)=>{
    const r=s.index("proyecto").getAll(IDBKeyRange.only(proyectoId));r.onsuccess=()=>devolver(r.result);
  });
  const fichas=[],invalidas=[];
  for(const f of lista||[])try{fichas.push(valida(f,proyectoId));}catch{invalidas.push(f?.idBuild??"desconocido");}
  return {fichas:fichas.sort((a,b)=>b.guardado-a.guardado||a.idBuild.localeCompare(b.idBuild)),invalidas:invalidas.length};
}
export async function leerReleaseCopia(ficha,proyectoId) {
  if(!idValido(proyectoId)||ficha?.proyectoId!==proyectoId||!idValido(ficha.idBuild)||!SHA.test(ficha.sha256??""))
    throw Error("Selecciona una copia release del proyecto.");
  const fila=await transaccion("readonly",(s,devolver)=>{
    const r=s.get([proyectoId,ficha.idBuild]);r.onsuccess=()=>devolver(r.result);
  });
  const f=valida(fila,proyectoId);
  if(f.sha256!==ficha.sha256||f.formato!==ficha.formato||f.bytes!==ficha.bytes||
    f.certificadoSha256!==ficha.certificadoSha256)throw Error("La ficha release cambió; vuelve a abrir el archivo.");
  const bytes=await fila.blob.arrayBuffer();
  if(await sha(bytes)!==f.sha256)throw Error("La copia local no coincide con la huella guardada. No se ofrece descarga.");
  return {ficha:f,blob:new Blob([bytes],{type:f.formato==="apk"?"application/vnd.android.package-archive":"application/octet-stream"})};
}

export async function borrarReleaseCopia(ficha,proyectoId,{confirmado=false}={}) {
  if(confirmado!==true||!idValido(proyectoId)||ficha?.proyectoId!==proyectoId||
    !idValido(ficha.idBuild)||!SHA.test(ficha.sha256??""))throw Error("Falta confirmar una copia local concreta.");
  return transaccion("readwrite",(s,devolver,abortar)=>{
    const k=[proyectoId,ficha.idBuild],r=s.get(k);
    r.onsuccess=()=>{
      try{
        const f=valida(r.result,proyectoId);
        if(f.sha256!==ficha.sha256||f.formato!==ficha.formato||f.bytes!==ficha.bytes||
          f.guardado!==ficha.guardado||f.certificadoSha256!==ficha.certificadoSha256)
          throw Error("La copia cambió; vuelve a revisar antes de eliminar.");
        const w=s.delete(k);w.onsuccess=()=>devolver(true);
      }catch(e){abortar(e);}
    };
  });
}
