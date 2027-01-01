import { abrirHospedadorCopia } from "./hospedador-copia.mjs";
// Compilación debug de una copia registrada. El worker recibe solo el mango de
// una carpeta de trabajo, nunca el OPFS del origen ni el del proyecto original.
import { crearSeleccionSdk } from "./catalogo-sdk.mjs";
import { CATALOGO_SDK_RECUPERADO as CATALOGO_SDK, SDK_PAGES_ANTERIOR } from "./sdk-instalado.mjs";
import { CANDADO_COPIA_LEGACY } from "./copia-proyecto-legacy.mjs";
import { leerContextoProyectoEditable } from "./proyecto-editable-opfs.mjs";
import { analizarXml } from "./android-diseno/vista-xml.mjs";
import { existeApkPublicado, publicarApkVerificado, recuperarApkVerificado } from "./apk-copia-registro.mjs";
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

// La instalación desde el gestor clásico guarda /sdk/android.jar. Una
// copia puede utilizar esos bytes, pero nunca modifica ni migra el alias del
// proyecto original. Lee una instantánea y verifica tamaño Y SHA-256.
const noExiste=e=>{if(e?.name==="NotFoundError")return null;throw e;};
async function jarOpcional(opfs,ruta) {
  return fichero(opfs,ruta).catch(noExiste);
}
async function datosSdk(jar) {
  const bytes=await jar.arrayBuffer();
  return {bytes,sha256:await sha256(bytes)};
}
function correspondeSdk(datos,ficha) {
  return datos?.bytes.byteLength===ficha.bytes && datos.sha256===ficha.sha256;
}
async function leerLegacyVerificado(opfs,fichas) {
  if(!fichas.length)return new Map();
  return navigator.locks.request(CANDADO_COPIA_LEGACY,{mode:"shared"},async()=>{
    const rutas=new Set(["/sdk/android.jar",...fichas.map(f=>CATALOGO_SDK.rutaLegacy(f))]);
    const encontrados=new Map();
    for(const ruta of rutas) {
      const jar=await jarOpcional(opfs,ruta);
      // Evita leer un archivo arbitrariamente grande que no es ningún SDK solicitado.
      if(!jar || !fichas.some(f=>f.bytes===jar.size))continue;
      const datos=await datosSdk(jar);
      const ficha=fichas.find(f=>correspondeSdk(datos,f));
      if(ficha)encontrados.set(ficha.id,datos.bytes);
    }
    return encontrados;
  });
}
function sdkAptoParaCopia(ficha) {
  // El descriptor histórico permanece disponible en el catálogo de migración,
  // pero no se vuelve a elegir la revisión publicada que perdió genéricos.
  return ficha.id!==SDK_PAGES_ANTERIOR.id;
}
async function leerSdkVerificado(opfs,ficha) {
  const jar=await jarOpcional(opfs,CATALOGO_SDK.rutaCanonica(ficha));
  if(jar) {
    // Si existe la ruta exacta del descriptor pero está alterada, no ocultar
    // el problema usando otra copia del mismo archivo.
    if(jar.size!==ficha.bytes)throw new Error("El JAR no coincide con el SDK seleccionado.");
    const datos=await datosSdk(jar);
    if(!correspondeSdk(datos,ficha))throw new Error("El JAR no coincide con el SDK seleccionado.");
    return datos.bytes;
  }
  const legado=await leerLegacyVerificado(opfs,[ficha]);
  if(!legado.has(ficha.id))throw new Error("El JAR no coincide con el SDK seleccionado.");
  return legado.get(ficha.id);
}

async function copiarFuentes(origen,destino) {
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
        pendientes.push([h,await dst.getDirectoryHandle(h.name,{create:true}),ruta]);
      } else {
        const f=await h.getFile();
        suma+=f.size;
        if (suma>MAX_FUENTES) throw new Error("El proyecto supera 32 MiB de fuentes y recursos.");
        const bytes=await f.arrayBuffer();
        await escribir(dst,h.name,bytes);
        entradas.push([ruta,await sha256(bytes)]);
      }
    }
  }
  entradas.sort(([a],[b])=>a<b ? -1 : a>b ? 1 : 0);
  return sha256(new TextEncoder().encode(JSON.stringify(entradas)));
}

export async function compilarCopiaDebug(id, descriptorId) {
  if (!globalThis.crossOriginIsolated || !navigator.locks)
    throw new Error("Esta página no puede iniciar una compilación aislada.");
  const contexto=await leerContextoProyectoEditable(id);
  if (!contexto) throw new Error("El proyecto editable no está listo.");
  const {identidad,rutas}=contexto;
  const ficha=CATALOGO_SDK.porId(descriptorId);
  if (!ficha || !sdkAptoParaCopia(ficha) || ficha.api!==identidad.build.compileSdk)
    throw new Error("Selecciona un SDK del catálogo para la API de este proyecto.");
  const rutaSdk=CATALOGO_SDK.rutaCanonica(ficha);
  const rutaJks=rutas.llavesPrivadas+"/"+JKS;
  const rutaApk=rutas.raiz+"/build/app.apk";
  return navigator.locks.request(contexto.candado,async()=>{
    const opfs=await navigator.storage.getDirectory();
    const bytesJar=await leerSdkVerificado(opfs,ficha);

    const temporales=await opfs.getDirectoryHandle("compilaciones-temporales",{create:true});
    const nombre=crypto.randomUUID();
    const staging=await temporales.getDirectoryHandle(nombre,{create:true});
    let work;
    try {
      const origen=await carpeta(opfs,rutas.raiz);
      const destino=await carpeta(staging,rutas.raiz,true);
      const revisionProyecto=await copiarFuentes(origen,destino);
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
      const seleccionSdk=crearSeleccionSdk({
        proyectoId:rutas.raiz,descriptorId,compileSdk:ficha.api,minSdk,targetSdk,catalogo:CATALOGO_SDK,
      });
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
      if (!resultadoTerminadoOk(r)) throw new Error("APKC no compiló esta copia.");
      if (!veredictoVerificacionValido(await correr(["verify",rutaApk])))
        throw new Error("El APK de la copia no pasó la verificación.");
      const datos=await (await fichero(staging,rutaApk)).arrayBuffer();
      const artefacto=await crearArtefactoBuild(solicitud,{ruta:contexto.ultimaApk,bytes:datos});
      if (!existente) await escribir(llaves,JKS,await fichero(llavesTemporales,"/"+JKS));
      return await publicarApkVerificado(contexto,solicitud,artefacto,datos);
    } finally {
      work?.cerrar();
      // Un fallo de limpieza no invalida un APK ya verificado. Solo borramos nuestra carpeta.
      await temporales.removeEntry(nombre,{recursive:true}).catch(()=>{});
    }
  });
}

// Muestra solo SDK instalados para la API del proyecto; la compilación siempre
// relee y verifica la huella, incluso si este inventario lo encontró.
export async function sdkInstaladosParaCopia(id) {
  const contexto=await leerContextoProyectoEditable(id);
  if (!contexto) return [];
  const opfs=await navigator.storage.getDirectory();
  const compatibles=CATALOGO_SDK.porApi(contexto.identidad.build.compileSdk).filter(sdkAptoParaCopia);
  const instalados=[], sinCanonica=[];
  for (const ficha of compatibles) {
    const jar=await jarOpcional(opfs,CATALOGO_SDK.rutaCanonica(ficha));
    if(!jar) { sinCanonica.push(ficha); continue; }
    if(jar.size===ficha.bytes && correspondeSdk(await datosSdk(jar),ficha))instalados.push(ficha);
  }
  const legado=await leerLegacyVerificado(opfs,sinCanonica);
  instalados.push(...sinCanonica.filter(f=>legado.has(f.id)));
  return instalados;
}

export async function localizarUltimoApkDeCopia(id) {
  const contexto=await leerContextoProyectoEditable(id);
  if (!contexto) throw new Error("El proyecto editable no está listo.");
  const resultado=await recuperarApkVerificado(contexto);
  return resultado?.referencia??null;
}

export async function leerApkCompiladoDeCopia(id,artefacto) {
  const contexto=await leerContextoProyectoEditable(id);
  if (!contexto || artefacto?.ruta!==contexto.ultimaApk) throw new Error("APK ajeno a esta copia.");
  return (await recuperarApkVerificado(contexto,artefacto)).blob;
}
