// Preserve the old immutable descriptor catalog and supplement it with the
// two exact API 34 Pages revisions actually measured in the recovery.
import {crearCatalogoSdk, DESCRIPTORES_SDK} from "./catalogo-sdk.mjs";

const descriptor34 = (id, revision, bytes, sha256, nota, compilar) => ({
  id, api:34, proveedor:"apkc", tipo:"aosp", revision, bytes, sha256,
  origen:"APKC Pages AOSP Android 14", fuente:"AOSP/APKC tools/androidjar",
  cobertura:{tipo:"stub-publico-aosp",estado:"parcial",nota},
  licencia:"Apache-2.0 y avisos AOSP; ver NOTICE del JAR",
  capacidades:{identificarPorHuella:"medida",compilar},
});
export const SDK_PAGES_ANTERIOR=Object.freeze(descriptor34(
  "apkc-34-pages-legacy-52224055219","52224055219",3201318,
  "747c4824e9205e64347ba7fc137e7c9b9661adc220ec03b008eb802af85d4674",
  "JAR histórico: faltan firmas genéricas verificadas en List y ArrayAdapter.","no-medida"));
export const SDK_PAGES_CORREGIDO=Object.freeze(descriptor34(
  "apkc-34-pages-generics-52639926821","52639926821",3089587,
  "520e51f40735aef6864404382b28b2a0e718e1b6dde1a14ee18e9819fd0c6ae1",
  "Firmas genéricas de API 34: compilación de ApkShare y pruebas focales medidas.","medida"));
export const CATALOGO_SDK_RECUPERADO=crearCatalogoSdk({
  descriptores:[...DESCRIPTORES_SDK,SDK_PAGES_ANTERIOR,SDK_PAGES_CORREGIDO],
});

const RE_SHA=/^[0-9a-f]{64}$/;
export function apiSdk(raw) {
  const texto=String(raw??"");
  const n=/^[1-9]\d*$/.test(texto)?Number(texto):NaN;
  if (!Number.isSafeInteger(n)) throw Error("La API de compilación no es válida.");
  return n;
}
export function mismoSdk(a,b) {
  return !!a && !!b && Number.isSafeInteger(a.bytes) && a.bytes>0 && RE_SHA.test(a.sha256) &&
    a.bytes===b.bytes && a.sha256===b.sha256;
}
export function identidadCatalogoSdk(actual) {
  if (!actual || typeof actual.sha256!=="string" || !RE_SHA.test(actual.sha256) ||
      !Number.isSafeInteger(actual.bytes) || actual.bytes<1) return null;
  return CATALOGO_SDK_RECUPERADO.identificarPorHuella(actual);
}
export function metadatoSdk({tipo,api,bytes,sha256}) {
  if (!["manual","publicado"].includes(tipo) || !Number.isSafeInteger(bytes) || bytes<=0 ||
      typeof sha256!=="string" || !RE_SHA.test(sha256)) throw Error("Procedencia SDK inválida.");
  return Object.freeze({tipo,api:apiSdk(api),bytes,sha256});
}
export function decidirSdkInstalado({actual,meta,seleccion,publicado}) {
  const api=apiSdk(seleccion);
  if (!actual) return {accion:"falta"};
  if(typeof actual.sha256!=="string" || !RE_SHA.test(actual.sha256))
    return {accion:"rechazar",motivo:"No se pudo verificar la huella del android.jar instalado."};
  const ficha=identidadCatalogoSdk(actual);
  let dato=null;
  if(meta!=null) {
    try { dato=metadatoSdk(meta); }
    catch { return {accion:"rechazar",motivo:"La procedencia guardada del SDK es inválida; vuelve a elegir el JAR."}; }
    if(!mismoSdk(actual,dato)) {
      if(dato.tipo==="publicado" && dato.api===api && publicado?.version===api &&
          mismoSdk(dato,publicado))
        return {accion:"actualizar",motivo:"Recuperando el android.jar publicado cuya copia cambió."};
      return {accion:"rechazar",motivo:"El SDK instalado no coincide con su procedencia guardada; vuelve a elegir el JAR."};
    }
  }
  const anotada=mismoSdk(actual,dato) && ["manual","publicado"].includes(dato?.tipo) &&
    Number.isSafeInteger(dato.api) && dato.api>0 ? dato : null;
  const apiConocida=ficha?.api ?? anotada?.api ?? null;
  if (apiConocida!==null && apiConocida!==api)
    return {accion:"rechazar",motivo:"El android.jar instalado corresponde a API "+apiConocida+", no a API "+api+"."};
  if (ficha?.id===SDK_PAGES_ANTERIOR.id) {
    if (anotada?.tipo==="manual")
      return {accion:"conservar",aviso:"Conservando el SDK API 34 elegido manualmente; esta revisión carece de firmas genéricas corregidas.",ficha};
    if (api===34 && publicado?.version===34 && mismoSdk(publicado,SDK_PAGES_CORREGIDO))
      return {accion:"actualizar",ficha};
    return {accion:"rechazar",motivo:"El SDK API 34 publicado anteriormente requiere la revisión verificada; no se pudo verificar su reemplazo."};
  }
  return {accion:"conservar",ficha};
}
