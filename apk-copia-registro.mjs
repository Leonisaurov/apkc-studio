// IndexedDB confirme un solo registro por proyecto: los bytes y su procedencia
// se conservan o se sustituyen juntos, nunca mediante un par APK/JSON separado.
import { validarIdentidadProyecto, rutasProyecto } from "./almacen-proyectos.mjs";
import { verificarArtefactoBuild } from "./servicio-build.mjs";

const BD="apkc-studio:apks-verificadas-copia";
const TABLA="ultimas";
const SHA=/^[0-9a-f]{64}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TIPO="application/vnd.android.package-archive";
const MAX_APK=64*1024*1024;

async function operar(modo,accion) {
  const bd=await new Promise((resolve,reject)=>{
    const q=indexedDB.open(BD,1);
    q.onupgradeneeded=()=>q.result.createObjectStore(TABLA,{keyPath:"proyecto"});
    q.onsuccess=()=>resolve(q.result);
    q.onerror=()=>reject(q.error);
  });
  try {
    return await new Promise((resolve,reject)=>{
      const tx=modo==="readwrite" ? bd.transaction(TABLA,modo,{durability:"strict"}) : bd.transaction(TABLA,modo);
      let q;
      tx.oncomplete=()=>resolve(q.result??null);
      tx.onabort=()=>reject(tx.error||new Error("No se confirmó el APK guardado."));
      try { q=accion(tx.objectStore(TABLA)); }
      catch(e) { reject(e); tx.abort(); }
    });
  } finally { bd.close(); }
}

// El almacenamiento sólo usa rutas lógicas derivadas de la identidad registrada;
// ningún proveedor entrega rutas físicas, FileSystemHandles ni nombres de DB.
export function contextoRegistroApk(entrada) {
  const identidad=validarIdentidadProyecto(entrada);
  if(identidad.root!=="/proyectos/"+identidad.id)
    throw new Error("La raíz no corresponde al UUID del APK.");
  return Object.freeze({identidad,rutas:rutasProyecto(identidad),
    ultimaApk:"/estado-proyectos/"+identidad.id+"/ultimo.apk"});
}
const obtener = contexto=>operar("readonly",t=>t.get(contexto.identidad.id));
export async function existeApkPublicado(contexto) {
  // Una fila ilegible o corrupta no habilita rotar una clave tras una publicación.
  return Boolean(await obtener(contexto));
}

function validar(contexto, fila) {
  const {id,package:paquete}=contexto.identidad;
  if(fila.version!==1 || fila.proyecto!==id || fila.paquete!==paquete ||
      fila.ruta!==contexto.ultimaApk || !UUID.test(fila.publicacion) ||
      !/^b1-[0-9a-f]{16}$/.test(fila.solicitud) || !SHA.test(fila.sha256) ||
      !SHA.test(fila.revisionProyecto) || typeof fila.sdk!=="string" || !/^[a-z0-9._-]{1,128}$/i.test(fila.sdk) ||
      (fila.revisionSdk!==undefined && (!Number.isSafeInteger(fila.revisionSdk)||fila.revisionSdk<0)) ||
      !Number.isSafeInteger(fila.bytes) || fila.bytes<1 || fila.bytes>MAX_APK ||
      !(fila.blob instanceof Blob) || fila.blob.type!==TIPO || fila.blob.size!==fila.bytes)
    throw new Error("No se puede verificar el APK guardado de esta copia.");
  const {ruta,solicitud,sha256,bytes,publicacion,revisionProyecto,sdk}=fila;
  return Object.freeze({proyecto:id,ruta,solicitud,sha256,bytes,publicacion,revisionProyecto,sdk,
    ...(fila.revisionSdk!==undefined&&{revisionSdk:fila.revisionSdk})});
}

async function verificarBytes(fila) {
  const h=await crypto.subtle.digest("SHA-256",await fila.blob.arrayBuffer());
  const sha=Array.from(new Uint8Array(h),n=>n.toString(16).padStart(2,"0")).join("");
  if(sha!==fila.sha256) throw new Error("El APK guardado está dañado. No se ofreció para descargar.");
}

export async function publicarApkVerificado(contexto,solicitud,artefacto,datos) {
  return publicar(contexto,solicitud,artefacto,datos);
}

// La nueva frontera exige una revisión independiente de la solicitud, y un
// confirmador de vigencia de la identidad/snapshot y la firma retenida. Se
// invoca bajo el lease de escritura del proveedor, mantenido hasta el commit
// de IndexedDB; el callback no es un candado entre proveedores.
export function crearRegistroApkDebug(identidad,{confirmar,revisionSdk}={}) {
  const contexto=contextoRegistroApk(identidad);
  if(typeof confirmar!=="function")throw new TypeError("Falta confirmar la publicación Debug.");
  if(revisionSdk!==undefined&&(!Number.isSafeInteger(revisionSdk)||revisionSdk<0))throw TypeError("Revisión SDK inválida.");
  return Object.freeze({
    ruta:contexto.ultimaApk,
    existe:()=>existeApkPublicado(contexto),
    recuperar:esperada=>recuperarApkVerificado(contexto,esperada),
    publicar({solicitud,artefacto,datos,revisionProyecto}) {
      if(!SHA.test(revisionProyecto??"")||revisionProyecto!==solicitud?.revisionProyecto)
        throw Error("La revisión capturada no corresponde a la solicitud Debug.");
      return publicar(contexto,solicitud,artefacto,datos,confirmar,revisionSdk);
    },
  });
}

async function publicar(contexto,solicitud,artefacto,datos,confirmar,revisionSdk) {
  // Solo se invoca después del veredicto de APKC y de haber guardado su clave de debug.
  const canon=contextoRegistroApk(contexto.identidad);
  if(canon.ultimaApk!==contexto.ultimaApk||canon.rutas.raiz!==contexto.rutas.raiz||
      solicitud?.tipo!=="debug"||!solicitud.sdk?.seleccionSdk||
      (!(datos instanceof ArrayBuffer)&&!ArrayBuffer.isView(datos)))
    throw Error("No se guardó un APK que no corresponde a la compilación de esta copia.");
  const fila={
    version:1,proyecto:contexto.identidad.id,paquete:contexto.identidad.package,
    ruta:artefacto.ruta,solicitud:artefacto.solicitud,sha256:artefacto.sha256,
    bytes:artefacto.bytes,publicacion:crypto.randomUUID(),
    revisionProyecto:solicitud.revisionProyecto,sdk:solicitud.sdk.seleccionSdk.descriptorId,
    blob:new Blob([datos],{type:TIPO}),
    ...(revisionSdk!==undefined&&{revisionSdk}),
  };
  const referencia=validar(contexto,fila);
  if(solicitud.proyecto!==contexto.rutas.raiz ||
      solicitud.sdk.seleccionSdk.proyectoId!==contexto.rutas.raiz ||
      !await verificarArtefactoBuild(solicitud,artefacto,await fila.blob.arrayBuffer())) {
    throw new Error("No se guardó un APK que no corresponde a la compilación de esta copia.");
  }
  if(confirmar && await confirmar(Object.freeze({identidad:canon.identidad,referencia}))!==true)
    throw Error("La identidad, revisión o firma Debug ya no está vigente.");
  await operar("readwrite",t=>t.put(fila));
  return referencia;
}

export async function recuperarApkVerificado(contexto,esperado) {
  const fila=await obtener(contexto);
  if(esperado===undefined && !fila)return null;
  if(!fila || esperado!==undefined && (esperado?.proyecto!==contexto.identidad.id ||
      esperado?.publicacion!==fila.publicacion || esperado?.sha256!==fila.sha256))
    throw new Error("Otra compilación reemplazó este APK. Vuelve a abrir el panel.");
  const referencia=validar(contexto,fila);
  await verificarBytes(fila);
  // El Blob de IndexedDB es una instantánea, no un archivo OPFS que cambie al compilar.
  return {referencia,blob:fila.blob};
}
