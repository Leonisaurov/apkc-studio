import {abrirHospedadorCopia} from "./hospedador-copia.mjs";
import {modeloDeSalida} from "./vista-previa.js";
import {argumentosPerfilInvitado,modeloConfirmaPerfil} from "./perfil-invitado.mjs";

// Comprobación estática de una copia inmutable; no recibe el Worker activo.
export async function preflightPerfilStudio(blob,perfil,paquete,signal){
  const args=argumentosPerfilInvitado(perfil);
  signal.throwIfAborted();
  const origen=await navigator.storage.getDirectory(),
    base=await origen.getDirectoryHandle("apkc-perfil-preflight",{create:true}),nombre=crypto.randomUUID();
  let worker=null;
  const abortar=()=>worker?.cerrar();
  try{
    const carpeta=await base.getDirectoryHandle(nombre,{create:true});
    const archivo=await carpeta.getFileHandle("app.apk",{create:true}),w=await archivo.createWritable();
    try{await w.write(blob);await w.close();}catch(e){await w.abort().catch(()=>{});throw e;}
    signal.throwIfAborted();
    worker=abrirHospedadorCopia();
    signal.addEventListener("abort",abortar,{once:true});
    signal.throwIfAborted();
    if((await worker.enviar({tipo:"raiz",raiz:carpeta})).tipo!=="raiz-recibida")throw Error("No se pudo montar la comprobación.");
    signal.throwIfAborted();
    const r=await worker.enviar({tipo:"ejecutar",argv:["preview","--sin-ejecutar",...args,"/app.apk"]});
    signal.throwIfAborted();
    const modelo=r?.codigo===0?modeloDeSalida(r.consola):null;
    if(!modelo||modelo.paquete!==paquete||!modeloConfirmaPerfil(modelo,perfil)||modelo.ejecucion)
      throw Error("El preflight no confirmó los recursos de esta APK sin ejecución.");
  }finally{
    signal.removeEventListener("abort",abortar);worker?.cerrar();
    for(let intento=0;;intento++){
      try{await base.removeEntry(nombre,{recursive:true});break;}
      catch(e){
        if(e?.name==="NotFoundError")break;
        if(intento>=3)throw Object.assign(Error("No se pudo retirar la comprobación temporal propia."),{code:"PERFIL_TEMPORAL_NO_RETIRADO"});
        await new Promise(r=>setTimeout(r,25));
      }
    }
  }
}
