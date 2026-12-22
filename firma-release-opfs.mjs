// Adaptador exclusivo de la página de firma release. El proyecto y el SDK
// guardados son solo lectura; el worker recibe únicamente un staging propio.
import {leerContextoProyectoEditable,capturarFuentesGuardadas,conCapturaGuardada} from "./proyecto-editable-opfs.mjs";
import {validarManifiestoFuentes} from "./zip-fuentes.mjs";
import {CATALOGO_SDK,crearSeleccionSdk,capturarSdkParaBuild} from "./catalogo-sdk.mjs";
import {abrirHospedadorCopia} from "./hospedador-copia.mjs";
import {prepararFirmaReleaseCopia,inspeccionarClaveReleaseCopia,ejecutarFirmaReleaseCopia} from "./firma-release-copia.mjs";
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const enc=new TextEncoder();
const NAMESPACE="firmas-temporales-release";
const MARCA=".apkc-studio-release-owner.json";
const candadoTemporal=id=>"apkc-studio:firma-release-staging-v1:"+id;
const marcaDe=id=>enc.encode(JSON.stringify({version:1,owner:"apkc-studio-release-staging",id})+"\n");
const iguales=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
const ordenar=(a,b)=>a<b?-1:a>b?1:0;
const comprobar=s=>s?.throwIfAborted();
const ausente=e=>{if(e.name==="NotFoundError")return null;throw e;};
async function contexto(id) {
  if(!UUID.test(id??""))throw Error("Proyecto UUID inválido.");
  const ctx=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
  if(!ctx||ctx.rutas.raiz!=="/proyectos/"+id)throw Error("El proyecto no está disponible.");
  return ctx;
}
async function carpeta(raiz,ruta,crear=false) {
  let d=raiz;for(const n of ruta.slice(1).split("/").filter(Boolean))d=await d.getDirectoryHandle(n,{create:crear});
  return d;
}
async function fichero(raiz,ruta) {
  const i=ruta.lastIndexOf("/"),d=await carpeta(raiz,ruta.slice(0,i));
  return (await d.getFileHandle(ruta.slice(i+1))).getFile();
}
async function escribir(raiz,ruta,bytes) {
  const i=ruta.lastIndexOf("/"),d=await carpeta(raiz,ruta.slice(0,i),true);
  const h=await d.getFileHandle(ruta.slice(i+1),{create:true}),w=await h.createWritable();
  try{await w.write(bytes);await w.close();}catch(e){try{await w.abort();}catch{}throw e;}
}
async function sdkVerificado(raiz,identidad,descriptorId,signal) {
  comprobar(signal);
  const ficha=CATALOGO_SDK.porId(descriptorId);
  if(!ficha||ficha.api!==identidad.build.compileSdk)throw Error("Selecciona un SDK de compilación de la API del proyecto.");
  const ruta=CATALOGO_SDK.rutaCanonica(ficha),f=await fichero(raiz,ruta).catch(ausente);
  if(!f||f.size!==ficha.bytes)throw Error("Falta un SDK instalado de la huella esperada.");
  const bytes=await f.arrayBuffer();
  if(await sha(bytes)!==ficha.sha256)throw Error("El SDK guardado no coincide con el catálogo.");
  comprobar(signal);return {ficha,ruta,bytes};
}
export async function opcionesFirmaReleaseGuardada(id) {
  const ctx=await contexto(id),opfs=await navigator.storage.getDirectory(),sdks=[];
  for(const ficha of CATALOGO_SDK.porApi(ctx.identidad.build.compileSdk)) {
    const f=await fichero(opfs,CATALOGO_SDK.rutaCanonica(ficha)).catch(ausente);
    if(f?.size===ficha.bytes)sdks.push({id:ficha.id,proveedor:ficha.proveedor,api:ficha.api,sha256:ficha.sha256});
  }
  return {identidad:ctx.identidad,sdks};
}
async function revision(entradas,signal) {
  const marcas=[];
  for(const [r,b] of [...entradas].sort(([a],[b])=>ordenar(a,b))) {
    comprobar(signal);marcas.push([r,r.endsWith("/")?null:await sha(b)]);
  }
  comprobar(signal);return sha(enc.encode(JSON.stringify(marcas)));
}
function metadataSdk(identidad,entradas,ficha,ruta) {
  const m=entradas.find(([r])=>r==="AndroidManifest.xml");
  if(!m)throw Error("Falta AndroidManifest.xml guardado.");
  const datos=validarManifiestoFuentes(new TextDecoder("utf-8",{fatal:true}).decode(m[1]),ficha.api);
  if(datos.package!==identidad.package)throw Error("El paquete guardado no corresponde al proyecto.");
  const seleccionSdk=crearSeleccionSdk({proyectoId:identidad.root,descriptorId:ficha.id,
    compileSdk:ficha.api,minSdk:datos.build.minSdk,targetSdk:datos.build.targetSdk});
  return {api:ficha.api,codename:CATALOGO_SDK.plataforma(ficha.api).codename,ruta,seleccionSdk};
}
export async function prepararFirmaReleaseGuardada(id,{descriptorId,formato,identidadClave,keystoreSha256,signal}={}) {
  const captura=await capturarFuentesGuardadas(id,signal),opfs=await navigator.storage.getDirectory();
  const {ficha,ruta}=await sdkVerificado(opfs,captura.identidad,descriptorId,signal);
  const sdk=metadataSdk(captura.identidad,captura.entradas,ficha,ruta);
  return prepararFirmaReleaseCopia({proyectoId:id,revisionProyecto:await revision(captura.entradas,signal),
    sdk,formato,alias:identidadClave?.alias,certificadoSha256:identidadClave?.sha256,keystoreSha256});
}
// Solo se recuperan directorios propios de esta versión, con marca de
// propiedad exacta y candado exclusivo libre. Un directorio sin marca nunca
// llegó a recibir una clave en esta versión. No promete borrado físico.
export async function recuperarFirmasTemporalesRelease() {
  const resultado={limpias:0,activas:0,ajenas:0,noVerificadas:0};
  if(!navigator.locks?.request){resultado.noVerificadas++;return resultado;}
  let raiz;
  try{
    const opfs=await navigator.storage.getDirectory();
    raiz=await opfs.getDirectoryHandle(NAMESPACE).catch(ausente);
  }catch{resultado.noVerificadas++;return resultado;}
  if(!raiz)return resultado;
  try {
    const entradas=[];
    for await(const entrada of raiz.values()) {
      if(entradas.length>=9999){resultado.noVerificadas++;break;}
      entradas.push(entrada);
    }
    // No mutar el directorio mientras se está consumiendo su iterador.
    for(const entrada of entradas) {
      if(entrada.kind!=="directory"||!UUID.test(entrada.name)){resultado.ajenas++;continue;}
      const id=entrada.name;
      try {
        await navigator.locks.request(candadoTemporal(id),{mode:"exclusive",ifAvailable:true},async bloqueo=>{
          if(!bloqueo){resultado.activas++;return;}
          const actual=await raiz.getDirectoryHandle(id).catch(ausente);
          if(!actual)return;
          if(!await entrada.isSameEntry(actual)){resultado.noVerificadas++;return;}
          const f=await fichero(actual,"/"+MARCA).catch(ausente),esperada=marcaDe(id);
          if(!f||f.size!==esperada.length||
             !iguales(new Uint8Array(await f.arrayBuffer()),esperada)){
            resultado.ajenas++;return;
          }
          await raiz.removeEntry(id,{recursive:true});
          if(await raiz.getDirectoryHandle(id).catch(ausente)){
            resultado.noVerificadas++;return;
          }
          resultado.limpias++;
        });
      }catch{resultado.noVerificadas++;}
    }
  }catch{resultado.noVerificadas++;}
  return resultado;
}
// Directorio temporal único. No lee ni crea llaves privadas ni última APK
// debug. La limpieza es fall-closed: sin una ausencia comprobada no devuelve
// resultado descargable, incluso si la firma era correcta.
async function conStaging(id,signal,proyecto,sembrar,usar) {
  comprobar(signal);
  if(!UUID.test(id??"")||!navigator.locks?.request)throw Error("Identidad/candado temporal no válido.");
  // El candado se mantiene desde antes de crear el directorio hasta después
  // de confirmar su ausencia. Otra pestaña no puede recuperar esta firma.
  return navigator.locks.request(candadoTemporal(id),{mode:"exclusive",...(signal?{signal}:{})},
    ()=>usarStagingPropio(id,signal,proyecto,sembrar,usar));
}
async function usarStagingPropio(id,signal,proyecto,sembrar,usar) {
  comprobar(signal);
  const opfs=await navigator.storage.getDirectory();
  const raiz=await opfs.getDirectoryHandle(NAMESPACE,{create:true});
  const previa=await raiz.getDirectoryHandle(id).catch(ausente);
  if(previa)throw Error("Una operación temporal ya usa ese identificador.");
  const stage=await raiz.getDirectoryHandle(id,{create:true});
  let worker=null,montado=false,limpio=false;
  const cancelar=()=>worker?.cerrar();
  signal?.addEventListener("abort",cancelar,{once:true});
  try {
    const marca=marcaDe(id);
    // La marca se confirma ANTES de sembrar fuentes, SDK o cualquier clave.
    await escribir(stage,"/"+MARCA,marca);
    if(!iguales(new Uint8Array(await (await fichero(stage,"/"+MARCA)).arrayBuffer()),marca))
      throw Error("No se pudo comprobar la propiedad del staging temporal.");
    await sembrar(stage);
    comprobar(signal);
    const rutaClave="/firma-release/"+id+"/clave";
    function claveRuta(ruta){if(ruta!==rutaClave)throw Error("Ruta de clave temporal ajena.");}
    const a={
      async escribirClave(ruta,bytes){claveRuta(ruta);comprobar(signal);await escribir(stage,ruta,bytes);},
      async limpiarClave(ruta){
        claveRuta(ruta);
        const i=ruta.lastIndexOf("/"),d=await carpeta(stage,ruta.slice(0,i)).catch(ausente);
        if(!d)return;
        await d.removeEntry(ruta.slice(i+1)).catch(ausente);
        if(await fichero(stage,ruta).catch(ausente))throw Error("La clave temporal sigue presente.");
      },
      async ejecutar(argv){
        comprobar(signal);
        if(!montado){
          worker=abrirHospedadorCopia();
          await worker.enviar({tipo:"raiz",raiz:stage});
          await worker.enviar({tipo:"cwd",ruta:proyecto});montado=true;
        }
        // No se registra argv, salida, excepciones ni contraseña.
        return worker.enviar({tipo:"ejecutar",argv});
      },
      async leer(ruta){comprobar(signal);return new Uint8Array(await (await fichero(stage,ruta)).arrayBuffer());},
    };
    return await usar(a);
  }finally{
    signal?.removeEventListener("abort",cancelar);
    worker?.cerrar();
    try{
      await raiz.removeEntry(id,{recursive:true});
      limpio=!await raiz.getDirectoryHandle(id).catch(ausente);
    }catch{}
    if(!limpio)throw Error("No se pudo confirmar la limpieza de la firma temporal. No se ofrece una descarga.");
  }
}
export async function inspeccionarClaveReleaseGuardada({clave,storepass,signal}={}) {
  const idBuild=crypto.randomUUID();
  return conStaging(idBuild,signal,"/",async()=>{},a=>inspeccionarClaveReleaseCopia({...a,idBuild,clave,storepass,signal}));
}
export async function firmarReleaseGuardada(id,plan,permiso,{clave,storepass,signal}={}) {
  if(plan?.proyectoId!==id)throw Error("La firma no corresponde a este proyecto.");
  comprobar(signal);
  return conCapturaGuardada(id,signal,async({entradas},dir,ctx)=>{
    const opfs=await navigator.storage.getDirectory();
    if(await revision(entradas,signal)!==plan.revisionProyecto)
      throw Error("Las fuentes guardadas cambiaron. Vuelve a revisar la firma.");
    const descriptorId=plan.solicitud.sdk.seleccionSdk.descriptorId;
    const {ficha,ruta,bytes}=await sdkVerificado(opfs,ctx.identidad,descriptorId,signal);
    const sdk=metadataSdk(ctx.identidad,entradas,ficha,ruta);
    if(JSON.stringify(capturarSdkParaBuild(sdk.seleccionSdk))!==JSON.stringify(plan.solicitud.sdk.seleccionSdk)||
        ruta!==plan.solicitud.sdk.ruta)throw Error("La selección SDK cambió. Vuelve a revisar.");
    return conStaging(plan.idBuild,signal,ctx.rutas.raiz,async stage=>{
      for(const [r,b] of entradas){
        comprobar(signal);const destino=ctx.rutas.raiz+"/"+r;
        if(r.endsWith("/"))await carpeta(stage,destino,true);else await escribir(stage,destino,b);
      }
      await escribir(stage,ruta,bytes);
    },a=>ejecutarFirmaReleaseCopia(plan,permiso,{...a,clave,storepass,signal}));
  });
}
