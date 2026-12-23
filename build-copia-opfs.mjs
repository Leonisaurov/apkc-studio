import { diagnosticarFalloBuildCopia } from "./diagnostico-build-copia.mjs";
import { abrirHospedadorCopia } from "./hospedador-copia.mjs";
// Compilación debug de una copia registrada. El worker recibe solo el mango de
// una carpeta de trabajo, nunca el OPFS del origen ni el del proyecto original.
import { crearLectorSdkProyecto } from "./gestor-sdk.mjs";
import { CATALOGO_SDK } from "./catalogo-sdk.mjs";
import { leerContextoProyectoEditable } from "./proyecto-editable-opfs.mjs";
import { analizarXml } from "./android-diseno/vista-xml.mjs";
import { existeApkPublicado, crearRegistroApkDebug, recuperarApkVerificado } from "./apk-copia-registro.mjs";
import { argvDeSolicitud, crearSolicitudBuild, crearArtefactoBuild, resultadoTerminadoOk,
  veredictoVerificacionValido } from "./servicio-build.mjs";

const MAX_FUENTES = 32 * 1024 * 1024;
const MAX_NODOS = 10000;
const DEBUG_ALIAS = "androiddebugkey";
const DEBUG_PASS = "android";
const JKS = "debug.jks";
const MANIFEST = "/AndroidManifest.xml";
const ANDROID = "http://schemas.android.com/apk/res/android";

async function carpeta(raiz, ruta, create = false) {
  for (const tramo of ruta.slice(1).split("/"))
    raiz = await raiz.getDirectoryHandle(tramo, {create});
  return raiz;
}

async function fichero(raiz, ruta) {
  const i = ruta.lastIndexOf("/");
  const padre = i > 0 ? await carpeta(raiz, ruta.slice(0,i)) : raiz;
  return (await padre.getFileHandle(ruta.slice(i+1))).getFile();
}

async function escribir(padre, nombre, bytes) {
  const f = await padre.getFileHandle(nombre,{create:true});
  const w = await f.createWritable();
  try { await w.write(bytes); await w.close(); }
  catch (e) { try { await w.abort(); } catch { /* cerrado */ } throw e; }
}

async function sha256(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),
    x=>x.toString(16).padStart(2,"0")).join("");
}

export async function procesarFuentes(origen,destino=null,mapaFuentes=null) {
  let suma=0, nodos=0;
  const pendientes=[[origen,destino,""]];
  const entradas=[];
  while (pendientes.length) {
    const [src,dst,base]=pendientes.pop();
    for await (const h of src.values()) {
      if (++nodos>MAX_NODOS) throw new Error("El proyecto supera el límite de archivos de compilación.");
      if (!base && h.name==="build") continue;
      const ruta=base+"/"+h.name;
      if (h.kind==="directory") {
        entradas.push([ruta,null]);
        pendientes.push([h,dst && await dst.getDirectoryHandle(h.name,{create:true}),ruta]);
      } else {
        const f=await h.getFile();
        suma+=f.size;
        if (suma>MAX_FUENTES) throw new Error("El proyecto supera 32 MiB de fuentes y recursos.");
        const bytes=await f.arrayBuffer();
        if (dst) await escribir(dst,h.name,bytes);
        const digest=await sha256(bytes);
        entradas.push([ruta,digest]);
        if(mapaFuentes && /\.(?:java|xml)$/i.test(ruta))mapaFuentes.set(ruta.slice(1),digest);
      }
    }
  }
  entradas.sort(([a],[b])=>a<b ? -1 : a>b ? 1 : 0);
  return sha256(new TextEncoder().encode(JSON.stringify(entradas)));
}

// El Run captura la revisión de las fuentes antes de crear una build. La
// comprobación se repite bajo el candado exclusivo que usa el compilador.
export async function revisionGuardadaParaRun(id,{signal}={}) {
  signal?.throwIfAborted();
  const inicial=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
  if(!inicial||!navigator.locks?.request)throw Error("El proyecto editable no está listo.");
  return navigator.locks.request(inicial.candado,{mode:"shared",...(signal&&{signal})},async()=>{
    const contexto=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
    if(!contexto||contexto.candado!==inicial.candado)throw Error("El proyecto editable no está listo.");
    const origen=await carpeta(await navigator.storage.getDirectory(),contexto.rutas.raiz);
    const revision=await procesarFuentes(origen);
    signal?.throwIfAborted();return revision;
  });
}

// Mantén el candado compartido hasta que Android haya abierto el Blob exacto.
// Ningún escritor cooperativo puede cambiar las fuentes mientras arranca.
export async function conApkActualParaRun(id,recibo,{signal,usar}={}) {
  if(typeof usar!=="function")throw TypeError("Falta el destino Android.");
  signal?.throwIfAborted();
  const inicial=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
  if(!inicial||!navigator.locks?.request)throw Error("El proyecto editable no está listo.");
  return navigator.locks.request(inicial.candado,{mode:"shared",...(signal&&{signal})},async()=>{
    const contexto=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
    if(!contexto||contexto.candado!==inicial.candado)throw Error("El proyecto editable no está listo.");
    const {referencia,blob}=await recuperarApkVerificado(contexto,recibo);
    const origen=await carpeta(await navigator.storage.getDirectory(),contexto.rutas.raiz);
    if(referencia.sdk!==recibo.sdk||referencia.revisionProyecto!==recibo.revisionProyecto||
      CATALOGO_SDK.porId(referencia.sdk)?.api!==contexto.identidad.build.compileSdk||
      referencia.revisionSdk!==contexto.revisionSdk||recibo.revisionSdk!==referencia.revisionSdk||
      await procesarFuentes(origen)!==referencia.revisionProyecto)
      throw Error("Las fuentes o el SDK cambiaron. Ejecuta una compilación nueva.");
    signal?.throwIfAborted();
    const resultado=await usar(Object.freeze({referencia,blob,paquete:contexto.identidad.package}));
    signal?.throwIfAborted();
    const actual=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
    if(!actual||actual.candado!==contexto.candado||actual.identidad.package!==contexto.identidad.package||
      actual.identidad.build.compileSdk!==contexto.identidad.build.compileSdk||
      actual.revisionSdk!==contexto.revisionSdk||
      await procesarFuentes(origen)!==referencia.revisionProyecto)
      throw Error("Las fuentes cambiaron durante el arranque. No se conservó esta sesión.");
    signal?.throwIfAborted();return resultado;
  });
}

export async function compilarCopiaDebug(id, descriptorId,{revisionEsperada,revisionSdkEsperada,signal}={}) {
  if (!globalThis.crossOriginIsolated || !navigator.locks)
    throw new Error("Esta página no puede iniciar una compilación aislada.");
  const contexto=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
  if (!contexto) throw new Error("El proyecto editable no está listo.");
  const {identidad,rutas,revisionSdk}=contexto;
  if(revisionSdkEsperada!==undefined&&revisionSdkEsperada!==revisionSdk)
    throw Error("La selección SDK ya está obsoleta. Vuelve a confirmarla.");
  const ficha=CATALOGO_SDK.porId(descriptorId);
  if (!ficha || ficha.api!==identidad.build.compileSdk)
    throw new Error("Selecciona un SDK del catálogo para la API de este proyecto.");
  const rutaSdk=CATALOGO_SDK.rutaCanonica(ficha);
  const rutaJks=rutas.llavesPrivadas+"/"+JKS;
  const rutaApk=rutas.raiz+"/build/app.apk";
  signal?.throwIfAborted();
  return navigator.locks.request(contexto.candado,signal?{signal}:{},async()=>{
    signal?.throwIfAborted();
    const vigente=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
    if (!vigente)throw new Error("El proyecto editable no está listo.");
    if(vigente.revisionSdk!==revisionSdk||vigente.identidad.build.compileSdk!==ficha.api)
      throw Error("La selección SDK ya está obsoleta. Vuelve a confirmarla.");
    const opfs=await navigator.storage.getDirectory();
    const lectorSdk=crearLectorSdkProyecto({identidad,abrirJar:ruta=>fichero(opfs,ruta),
      confirmar:async x=>{const y=await leerContextoProyectoEditable(x.id,{errorSiPapelera:true});
        return y?.revisionSdk===revisionSdk&&y.identidad.build.compileSdk===x.build.compileSdk;}});
    const {datos:bytesJar}=await lectorSdk.leer(id,descriptorId);

    const temporales=await opfs.getDirectoryHandle("compilaciones-temporales",{create:true});
    const nombre=crypto.randomUUID();
    const staging=await temporales.getDirectoryHandle(nombre,{create:true});
    let work;
    const cancelar=()=>work?.cerrar();
    signal?.addEventListener("abort",cancelar,{once:true});
    try {
      signal?.throwIfAborted();
      const origen=await carpeta(opfs,rutas.raiz);
      const destino=await carpeta(staging,rutas.raiz,true);
      const mapaFuentes=new Map();
      const revisionProyecto=await procesarFuentes(origen,destino,mapaFuentes);
      signal?.throwIfAborted();
      if(revisionEsperada!==undefined&&revisionEsperada!==revisionProyecto)
        throw Error("Las fuentes cambiaron antes de compilar. Ejecuta de nuevo.");
      // El mismo analizador inerte del editor evita pasar XML no confiable a
      // un sumidero de TrustedHTML. APKC valida el documento al compilar.
      const xml=analizarXml(await (await fichero(destino,MANIFEST)).text());
      if (xml.nombre!=="manifest" || xml.atributos.package!==identidad.package)
        throw new Error("El manifiesto no corresponde al proyecto.");
      const declaraciones=xml.hijos.filter(e=>e.nombre==="uses-sdk");
      const sdkXml=declaraciones[0]?.atributos ?? {};
      const atributos={...xml.atributos,...sdkXml};
      const nivel=nombre=>{
        const valores=Object.entries(sdkXml).filter(([clave])=>{
          const [prefijo,local]=clave.split(":");
          return local===nombre && atributos["xmlns:"+prefijo]===ANDROID;
        });
        return valores.length===1 ? Number(valores[0][1]) : (valores.length ? NaN : null);
      };
      const minSdk=nivel("minSdkVersion")??1;
      const targetSdk=nivel("targetSdkVersion")??minSdk;
      if (declaraciones.length>1 || !Number.isSafeInteger(minSdk) || !Number.isSafeInteger(targetSdk) ||
          minSdk<1 || targetSdk<minSdk || targetSdk>ficha.api)
        throw new Error("El manifiesto necesita versiones mínima y objetivo válidas para este SDK.");
      const seleccionSdk=lectorSdk.seleccion(id,descriptorId,{minSdk,targetSdk});
      const solicitud=crearSolicitudBuild({
        proyecto:rutas.raiz,revisionProyecto,tipo:"debug",incremental:false,v4:false,
        sdk:{api:ficha.api,codename:CATALOGO_SDK.plataforma(ficha.api).codename,ruta:rutaSdk,seleccionSdk},
        keystore:{ruta:rutaJks,alias:DEBUG_ALIAS},
      });
      const i=rutaSdk.lastIndexOf("/");
      await escribir(await carpeta(staging,rutaSdk.slice(0,i),true),rutaSdk.slice(i+1),bytesJar);

      const llaves=await carpeta(opfs,rutas.llavesPrivadas,true);
      const llavesTemporales=await carpeta(staging,rutas.llavesPrivadas,true);
      const opcional=e=>{if(e.name==="NotFoundError")return null;throw e;};
      const anterior=await fichero(llaves,"/"+JKS).catch(opcional);
      const existente=anterior?.size ? anterior : null;
      if (existente) await escribir(llavesTemporales,JKS,existente);
      else {
        // Un primer createFile puede haber dejado cero bytes tras un cierre. No
        // rota una firma si alguna vez se publicó un APK útil para esta copia.
        const ultima=await fichero(opfs,contexto.ultimaApk).catch(opcional);
        if (ultima?.size || await existeApkPublicado(contexto)) throw new Error("Falta la clave debug de la última APK. No se cambió su firma.");
      }

      signal?.throwIfAborted();
      work=abrirHospedadorCopia();
      await work.enviar({tipo:"raiz",raiz:staging});
      await work.enviar({tipo:"cwd",ruta:rutas.raiz});
      const correr=argv=>work.enviar({tipo:"ejecutar",argv});
      if (!existente) {
        const r=await correr(["create-keystore","--out",rutaJks,"--storepass",DEBUG_PASS,
          "--keyalias",DEBUG_ALIAS,"--common-name","Android Debug","--country","US"]);
        if (!resultadoTerminadoOk(r)) throw new Error("No se pudo generar la clave debug de esta copia.");
      }

      const r=await correr(argvDeSolicitud(solicitud,{storepass:DEBUG_PASS}));
      if (!resultadoTerminadoOk(r)) {
        const error=new Error("APKC no compiló esta copia.");
        if(r?.tipo==="terminado" && Number.isInteger(r.codigo) && r.codigo!==0) {
          error.diagnostico=diagnosticarFalloBuildCopia({raiz:rutas.raiz,revision:revisionProyecto,
            archivos:mapaFuentes,consola:r.consola,codigo:r.codigo});
        }
        throw error;
      }
      if (!veredictoVerificacionValido(await correr(["verify",rutaApk])))
        throw new Error("El APK de la copia no pasó la verificación.");
      signal?.throwIfAborted();
      const datos=await (await fichero(staging,rutaApk)).arrayBuffer();
      const artefacto=await crearArtefactoBuild(solicitud,{ruta:contexto.ultimaApk,bytes:datos});
      if (!existente) await escribir(llaves,JKS,await fichero(llavesTemporales,"/"+JKS));
      const firmaCompilada=await sha256(await (await fichero(llavesTemporales,"/"+JKS)).arrayBuffer());
      const registro=crearRegistroApkDebug(identidad,{revisionSdk,confirmar:async({referencia})=>{
        // Este callback corre bajo el mismo candado de copia que protege todo
        // el build. Verifica fuente actual y que la firma usada se conserve.
        signal?.throwIfAborted();
        const actual=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
        if(!actual||actual.identidad.id!==identidad.id||actual.identidad.package!==identidad.package||
          actual.identidad.root!==identidad.root||actual.identidad.build.compileSdk!==ficha.api||
          actual.revisionSdk!==revisionSdk||referencia.revisionSdk!==revisionSdk||
          referencia.revisionProyecto!==revisionProyecto||
          await procesarFuentes(origen)!==revisionProyecto)return false;
        return await sha256(await (await fichero(llaves,"/"+JKS)).arrayBuffer())===firmaCompilada;
      }});
      signal?.throwIfAborted();
      return await registro.publicar({solicitud,artefacto,datos,revisionProyecto});
    } finally {
      signal?.removeEventListener("abort",cancelar);
      work?.cerrar();
      // Un fallo de limpieza no invalida un APK ya verificado. Solo borramos nuestra carpeta.
      await temporales.removeEntry(nombre,{recursive:true}).catch(()=>{});
    }
  });
}

// Inventario del catálogo canónico por API y huella exacta. La compilación
// relee los bytes: el inventario previo nunca autoriza una revisión cambiada.
export async function sdkInstaladosParaCopia(id,{verificarId=null}={}) {
  const contexto=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
  if (!contexto) return [];
  return crearLectorSdkProyecto({identidad:contexto.identidad,
    confirmar:async x=>{const actual=await leerContextoProyectoEditable(x.id,{errorSiPapelera:true});
      return actual?.revisionSdk===contexto.revisionSdk&&actual.identidad.build.compileSdk===x.build.compileSdk;},
  }).listar(id);
}

export async function localizarUltimoApkDeCopia(id) {
  const contexto=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
  if (!contexto) throw new Error("El proyecto editable no está listo.");
  const resultado=await recuperarApkVerificado(contexto);
  return resultado?.referencia??null;
}

export async function leerApkCompiladoDeCopia(id,artefacto) {
  const contexto=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
  if (!contexto || artefacto?.ruta!==contexto.ultimaApk) throw new Error("APK ajeno a esta copia.");
  return (await recuperarApkVerificado(contexto,artefacto)).blob;
}

// Comparación puntual, sin copiar fuentes, modificar OPFS ni arrancar el compilador.
export async function compararFuentesConApkDeCopia(id, artefacto) {
  if (!navigator.locks?.request) throw new Error("Falta el candado entre pestañas.");
  const inicial=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
  if (!inicial || artefacto?.ruta!==inicial.ultimaApk) throw new Error("APK ajeno a esta copia.");
  return navigator.locks.request(inicial.candado,{mode:"shared"},async()=>{
    const contexto=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
    if (!contexto || contexto.candado!==inicial.candado || artefacto.ruta!==contexto.ultimaApk)
      throw new Error("El proyecto editable no está listo.");
    const {referencia}=await recuperarApkVerificado(contexto,artefacto);
    const origen=await carpeta(await navigator.storage.getDirectory(),contexto.rutas.raiz);
    return await procesarFuentes(origen)===referencia.revisionProyecto;
  });
}
