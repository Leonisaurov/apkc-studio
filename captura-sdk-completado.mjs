// Read-only completion snapshot. The current durable project settings, not
// the provider's opening identity, define the selected SDK's applicability.
import {CATALOGO_SDK,crearSeleccionSdk,capturarSdkParaBuild} from "./catalogo-sdk.mjs";
import {validarCompileSdkManifiesto} from "./compile-sdk-proyecto.mjs";
export function capturarSdkCompletado({proyectoId,descriptorId,ajuste,fixture=false,catalogo=CATALOGO_SDK}) {
  if(!ajuste||ajuste.id!==proyectoId||!Number.isSafeInteger(ajuste.revisionSdk)||ajuste.revisionSdk<0||
      (!fixture&&(!Number.isSafeInteger(ajuste.revisionPapelera)||ajuste.revisionPapelera<0||ajuste.revisionPapelera%2!==0||
        !/^[a-f0-9]{64}$/.test(ajuste.manifiestoSha256??""))))
    throw TypeError("La revisión del proyecto no está disponible.");
  let seleccion=null;
  if(descriptorId){
    try{
      if(!fixture)validarCompileSdkManifiesto(ajuste,ajuste.compileSdk);
      seleccion=capturarSdkParaBuild(crearSeleccionSdk({proyectoId,descriptorId,
        compileSdk:ajuste.compileSdk,minSdk:ajuste.minSdk,targetSdk:ajuste.targetSdk,catalogo}),{catalogo});
    }catch{/* incompatible or unknown, never substitute a descriptor */}
  }
  return Object.freeze({proyectoId,descriptorId:descriptorId||null,revisionSdk:ajuste.revisionSdk,
    revisionPapelera:ajuste.revisionPapelera??null,manifiestoSha256:ajuste.manifiestoSha256??null,
    compileSdk:ajuste.compileSdk,minSdk:ajuste.minSdk,targetSdk:ajuste.targetSdk,seleccion});
}
export function mismaCapturaSdkCompletado(a,b){
  return !!a&&!!b&&["proyectoId","descriptorId","revisionSdk","revisionPapelera","manifiestoSha256","compileSdk","minSdk","targetSdk"]
    .every(k=>a[k]===b[k])&&
    ["descriptorId","proveedor","revision","sha256","bytes","rutaCanonica"].every(k=>a.seleccion?.[k]===b.seleccion?.[k]);
}
