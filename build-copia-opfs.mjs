// Compilación debug de una copia registrada. El worker recibe solo el mango de
// una carpeta de trabajo, nunca el OPFS del origen ni el del proyecto original.
import { CATALOGO_SDK, crearSeleccionSdk } from "./catalogo-sdk.mjs";
import { leerContextoProyectoEditable } from "./proyecto-editable-opfs.mjs";
import { analizarXml } from "./android-diseno/vista-xml.mjs";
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

let politicaWorker;
function workerCompilacion() {
  const ruta = new URL("./hospedador.js",import.meta.url).href;
  if (globalThis.trustedTypes) {
    // Nombre que permiten tanto el editor como la CSP del Service Worker. Este
    // documento independiente no monta tt.js ni expone esta política a otros módulos.
    politicaWorker ??= trustedTypes.createPolicy("apkc-studio",{
      createScriptURL(entrada) {
        if (entrada!==ruta) throw new TypeError("Trabajador ajeno a esta aplicación.");
        return ruta;
      },
    });
  }
  const worker = new Worker(politicaWorker ? politicaWorker.createScriptURL(ruta) : ruta,{type:"module"});
  let id=0, pendiente=null;
  function resolver(error,m) {
    if (!pendiente) return;
    const tarea=pendiente;
    pendiente=null;
    clearTimeout(tarea.timer);
    if (error) tarea.reject(error); else tarea.resolve(m);
  }
  worker.onmessage=({data:m})=>{
    if (!pendiente || m?.id!==pendiente.id || m.tipo==="salida") return;
    resolver(m.tipo==="error" ? new Error("Falló el trabajador de compilación.") : null,m);
  };
  worker.onerror=()=>resolver(new Error("Falló el trabajador de compilación."));
  worker.onmessageerror=()=>resolver(new Error("No se pudo leer la respuesta del trabajador."));
  return {
    enviar(m) {
      if (pendiente) throw new Error("Ya hay un comando en curso.");
      return new Promise((resolve,reject)=>{
        const actual=++id;
        pendiente={id:actual,resolve,reject,timer:setTimeout(()=>
          resolver(new Error("La compilación excedió el tiempo de espera.")),120000)};
        try { worker.postMessage({...m,id:actual}); } catch(e) { resolver(e); }
      });
    },
    cerrar() { worker.terminate(); },
  };
}

export async function compilarCopiaDebug(id, descriptorId) {
  if (!globalThis.crossOriginIsolated || !navigator.locks)
    throw new Error("Esta página no puede iniciar una compilación aislada.");
  const contexto=await leerContextoProyectoEditable(id);
  if (!contexto) throw new Error("El proyecto editable no está listo.");
  const {identidad,rutas}=contexto;
  const ficha=CATALOGO_SDK.porId(descriptorId);
  if (!ficha || ficha.api!==identidad.build.compileSdk)
    throw new Error("Selecciona un SDK del catálogo para la API de este proyecto.");
  const rutaSdk=CATALOGO_SDK.rutaCanonica(ficha);
  const rutaJks=rutas.llavesPrivadas+"/"+JKS;
  const rutaApk=rutas.raiz+"/build/app.apk";
  return navigator.locks.request(contexto.candado,async()=>{
    const opfs=await navigator.storage.getDirectory();
    const jar=await fichero(opfs,rutaSdk);
    if (jar.size!==ficha.bytes) throw new Error("El JAR no coincide con el SDK seleccionado.");
    const bytesJar=await jar.arrayBuffer();
    if (await sha256(bytesJar)!==ficha.sha256) throw new Error("El JAR no coincide con el SDK seleccionado.");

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
        proyectoId:rutas.raiz,descriptorId,compileSdk:ficha.api,minSdk,targetSdk,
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
        if (ultima?.size) throw new Error("Falta la clave debug de la última APK. No se cambió su firma.");
      }

      work=workerCompilacion();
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
      const iApk=contexto.ultimaApk.lastIndexOf("/");
      await escribir(await carpeta(opfs,contexto.ultimaApk.slice(0,iApk),true),
        contexto.ultimaApk.slice(iApk+1),datos);
      return artefacto;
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
  const compatibles=CATALOGO_SDK.porApi(contexto.identidad.build.compileSdk);
  const instalados=[];
  for (const ficha of compatibles) {
    try {
      const jar=await fichero(opfs,CATALOGO_SDK.rutaCanonica(ficha));
      if (jar.size===ficha.bytes) instalados.push(ficha);
    } catch(e) { if (e.name!=="NotFoundError") throw e; }
  }
  return instalados;
}

export async function leerApkCompiladoDeCopia(id,artefacto) {
  const contexto=await leerContextoProyectoEditable(id);
  if (!contexto || artefacto?.ruta!==contexto.ultimaApk) throw new Error("APK ajeno a esta copia.");
  return navigator.locks.request(contexto.candado,async()=>{
    const opfs=await navigator.storage.getDirectory();
    const apk=await fichero(opfs,contexto.ultimaApk);
    if(apk.size!==artefacto.bytes) throw new Error("Otra compilación reemplazó este APK.");
    const bytes=await apk.arrayBuffer();
    if(await sha256(bytes)!==artefacto.sha256) throw new Error("Otra compilación reemplazó este APK.");
    // El archivo de OPFS puede ser reemplazado al soltar el candado. Solo se
    // entrega un Blob inmutable de los bytes ya verificados, no el File vivo.
    return new Blob([bytes],{type:"application/vnd.android.package-archive"});
  });
}
