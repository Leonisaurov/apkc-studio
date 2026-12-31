// Contrato del ajuste de compilación de un UUID. No escribe fuentes ni
// selecciona un proveedor global. El proveedor conserva el CAS de identidad.
import { analizarXml } from "./vista-xml.js";
const ANDROID="http://schemas.android.com/apk/res/android";

function nivel(atributos,local,namespaces) {
  const valores=Object.entries(atributos).filter(([clave])=>{
    const p=clave.split(":");
    return p.length===2 && p[1]===local && namespaces["xmlns:"+p[0]]===ANDROID;
  });
  if(!valores.length)return null;
  const v=valores[0][1];
  if(valores.length!==1 || !/^[1-9][0-9]*$/.test(v) || !Number.isSafeInteger(Number(v)))
    throw Error("AndroidManifest.xml contiene un nivel de SDK inválido: "+local+".");
  return Number(v);
}

export function nivelesSdkManifiesto(texto,paquete) {
  const xml=analizarXml(texto,{estricto:true});
  if(xml.nombre!=="manifest" || typeof xml.atributos.package!=="string" || !xml.atributos.package.trim() ||
     (paquete!==undefined && xml.atributos.package!==paquete))
    throw Error("El manifiesto no corresponde al proyecto.");
  const usos=xml.hijos.filter(x=>x.nombre==="uses-sdk");
  if(usos.length>1)throw Error("El manifiesto declara más de un uses-sdk.");
  const a=usos[0]?.atributos??{}, ns={...xml.atributos,...a};
  // Valores predeterminados de Android si no hay uses-sdk; no se modifica XML.
  const minSdk=nivel(a,"minSdkVersion",ns)??1;
  const targetSdk=nivel(a,"targetSdkVersion",ns)??minSdk;
  const compileDeclarado=nivel(xml.atributos,"compileSdkVersion",xml.atributos);
  if(targetSdk<minSdk)throw Error("El manifiesto tiene targetSdkVersion menor que minSdkVersion.");
  return Object.freeze({minSdk,targetSdk,compileDeclarado});
}

export function validarCompileSdkManifiesto(niveles,api) {
  if(!Number.isSafeInteger(api) || api<niveles.targetSdk || api<niveles.minSdk)
    throw Error("La API de compilación debe cubrir minSdkVersion y targetSdkVersion del manifiesto.");
  if(niveles.compileDeclarado!==null && niveles.compileDeclarado!==api)
    throw Error("compileSdkVersion del manifiesto no coincide con la API elegida; edita el manifiesto explícitamente.");
}

export function mismoAjusteCompileSdk(actual,esperado) {
  return esperado!==null && typeof esperado==="object" &&
    ["id","revisionSdk","revisionPapelera","compileSdk","manifiestoSha256"].every(k=>
      Object.hasOwn(esperado,k)&&actual[k]===esperado[k]);
}

// Current single-project Studio supplies its saved manifest rather than a UUID
// contract. The historical strict XML rules still apply before invoking build.
export function validarSdkParaCompilar(texto, version) {
  if(!/^[1-9][0-9]*$/.test(String(version))) throw Error("La API de compilación no es válida.");
  const api=Number(version);
  const niveles=nivelesSdkManifiesto(texto);
  validarCompileSdkManifiesto(niveles,api);
  return niveles;
}
