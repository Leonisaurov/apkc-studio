import { leerZip, normalizarEntradas, rutaSegura } from "./proyecto.js";
import { analizarXml } from "./android-diseno/vista-xml.mjs";
import { CATALOGO_SDK } from "./catalogo-sdk.mjs";

const MAX_BYTES = 32 * 1024 * 1024;
const MAX_NODOS = 9999;
const MAX_RUTA_BYTES = 1024;
const RESERVADOS = new Set([
  "build", "sdk", "llaves", "estado-proyectos", "apks-instaladas", "compilaciones-temporales", "emuladores-temporales",
]);
const PRIVADOS = new Set([".git", ".gradle", ".apkc", "local.properties", "keystore.properties", "android.jar"]);
const CODIFICADOR = new TextEncoder();

export function excluirFuenteZip(nombre, enRaiz) {
  const n = nombre.toLowerCase();
  return (enRaiz && RESERVADOS.has(n)) || PRIVADOS.has(n) || /^\.env(?:\.|$)/.test(n) ||
    /\.(?:apk|aab|apks|jks|keystore|p12|pfx|key|pk8)$/.test(n);
}


export { MAX_BYTES, MAX_NODOS };
export function rutaDeFuentesZip(ruta) {
  return rutaSegura(ruta) && !/[\x00-\x1f\x7f]/.test(ruta) && CODIFICADOR.encode(ruta).length<=MAX_RUTA_BYTES;
}

export async function leerProyectoZip(archivo, api, signal) {
  signal?.throwIfAborted();
  if (!(archivo instanceof Blob) || archivo.size > 54*1024*1024)
    throw new Error("Selecciona un ZIP de fuentes de hasta 54 MiB.");
  if (!Number.isSafeInteger(api) || !CATALOGO_SDK.porApi(api).length)
    throw new Error("Selecciona un nivel de compilación que figure en el catálogo de Studio.");
  const fuente=new Uint8Array(await archivo.arrayBuffer());
  signal?.throwIfAborted();
  const bruto=normalizarEntradas(await leerZip(fuente,{maxTotal:MAX_BYTES,maxEntradas:MAX_NODOS}));
  signal?.throwIfAborted();
  const arbol=new Map(), explicitas=new Set();
  function agregar(ruta,dir,bytes) {
    const previa=arbol.get(ruta);
    if (previa && (!dir || !previa.dir)) throw new Error("Hay archivos o carpetas en conflicto en el ZIP.");
    if (!previa && arbol.size>=MAX_NODOS) throw new Error("El proyecto supera el límite de entradas.");
    arbol.set(ruta,{dir,bytes});
  }
  for (const e of bruto) {
    const ruta=e.dir ? e.ruta.slice(0,-1) : e.ruta;
    if (!rutaDeFuentesZip(ruta) || ruta.endsWith("/")) throw new Error("Ruta no válida en el proyecto ZIP.");
    if (explicitas.has(ruta)) throw new Error("El ZIP contiene una ruta repetida.");
    explicitas.add(ruta);
    const partes=ruta.split("/");
    if (partes.some((p,i)=>excluirFuenteZip(p,i===0))) continue;
    for(let i=1;i<partes.length;i++) agregar(partes.slice(0,i).join("/"),true,new Uint8Array());
    agregar(ruta,e.dir,e.datos??new Uint8Array());
  }
  const manifiesto=arbol.get("AndroidManifest.xml");
  if (!manifiesto || manifiesto.dir || manifiesto.bytes.length>1024*1024)
    throw new Error("El ZIP necesita un AndroidManifest.xml de texto de hasta 1 MiB.");
  return {
    ...validarManifiestoFuentes(new TextDecoder("utf-8",{fatal:true}).decode(manifiesto.bytes),api),
    fuente,
    entradas:[...arbol].map(([ruta,e])=>[ruta+(e.dir?"/":""),e.bytes]),
  };
}

export function validarManifiestoFuentes(texto,api) {
  if (!Number.isSafeInteger(api) || !CATALOGO_SDK.porApi(api).length)
    throw new Error("Selecciona un nivel de compilación que figure en el catálogo de Studio.");
  const m=analizarXml(texto);
  const android="http://schemas.android.com/apk/res/android";
  if (m.nombre!=="manifest" || !m.atributos.package) throw new Error("El manifiesto no declara un paquete.");
  const usos=m.hijos.filter(x=>x.nombre==="uses-sdk");
  const leerApi=(nodo,local,namespaces)=>{
    const valores=Object.entries(nodo?.atributos??{}).filter(([k])=>{
      const [p,l]=k.split(":");return l===local && namespaces["xmlns:"+p]===android;
    }).map(([,v])=>v);
    if(!valores.length)return null;
    const v=valores[0];
    return valores.length===1 && /^[1-9][0-9]*$/.test(v) && Number.isSafeInteger(Number(v)) ? Number(v) : NaN;
  };
  const min=leerApi(usos[0],"minSdkVersion",{...m.atributos,...usos[0]?.atributos});
  const target=leerApi(usos[0],"targetSdkVersion",{...m.atributos,...usos[0]?.atributos});
  const compile=leerApi(m,"compileSdkVersion",m.atributos);
  if(usos.length!==1 || !Number.isSafeInteger(min) || !Number.isSafeInteger(target) || target<min)
    throw new Error("Declara minSdkVersion y targetSdkVersion numéricas en AndroidManifest.xml.");
  if(target>api || (compile!==null && compile!==api))
    throw new Error("Elige una API que coincida con compileSdkVersion (si se declara) y cubra targetSdkVersion.");
  return {
    package:m.atributos.package,
    build:{minSdk:min,targetSdk:target,compileSdk:api},
  };
}
