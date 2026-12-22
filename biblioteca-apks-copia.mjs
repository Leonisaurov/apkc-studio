import {abrirBibliotecaApks} from "./biblioteca-apks-registro.mjs";
import {crearInventarioApksCopia} from "./inventario-apks-copia.mjs";
import {montarInventarioApksCopia} from "./panel-inventario-apks-copia.mjs";
import {montarEmuladorApk} from "./emulador-copia.mjs";
import {RAIZ_INSTALADAS} from "./instaladas.js";
import {SESION_INSTALADAS,conBloqueoInstaladas} from "./instaladas-sesion.js";

const el=id=>document.getElementById(id);
const estado=el("estado-biblioteca");
function decir(t){estado.textContent=t;}
try{
  const biblioteca=abrirBibliotecaApks();
  const almacen={
    async leer(ruta){
      if(typeof ruta!=="string"||!ruta.startsWith(RAIZ_INSTALADAS+"/")||
         ruta.slice(1).split("/").some(p=>!p||p==="."||p===".."||/[\\\0]/.test(p)))
        throw Error("Ruta fuera del registro de instaladas.");
      try{
        let d=await navigator.storage.getDirectory();
        const partes=ruta.slice(1).split("/");
        for(const p of partes.slice(0,-1))d=await d.getDirectoryHandle(p);
        const f=await (await d.getFileHandle(partes.at(-1))).getFile();
        return {tipo:"contenido",bytes:new Uint8Array(await f.arrayBuffer())};
      }catch(e){if(e.name==="NotFoundError")return {tipo:"contenido",bytes:null};throw e;}
    },
  };
  const inventario=crearInventarioApksCopia({biblioteca,instaladas:{hospedador:almacen,
    sesion:SESION_INSTALADAS,conBloqueo:conBloqueoInstaladas}});
  let seleccion=null,activa=null,abriendo=false;
  const superficie=montarEmuladorApk(el("montaje-emulador"),{clave:"biblioteca-local",
    obtenerReferencia:()=>{if(!seleccion)throw Error("Selecciona una APK.");return seleccion;},
    leerApk:r=>r.blob,paqueteEsperado:r=>r.paquete});
  function vista(android){
    el("vista-biblioteca").hidden=android;el("vista-android").hidden=!android;
    el("ver-biblioteca").setAttribute("aria-pressed",String(!android));
    el("ver-android").setAttribute("aria-pressed",String(android));
    superficie.visible(android);
  }
  vista(false);
  el("ver-biblioteca").addEventListener("click",()=>vista(false));
  el("ver-android").addEventListener("click",()=>vista(true));
  const dialogo=el("confirmar-eliminar");
  const confirmar=fuentes=>new Promise(resolve=>{
    if(dialogo.open){resolve(false);return;}
    const lista=Array.isArray(fuentes)?fuentes:[fuentes];
    el("titulo-eliminar").textContent=lista.length===1?"Eliminar importación":"Eliminar "+lista.length+" importaciones";
    el("detalle-eliminar").textContent=lista.map(f=>f.nombre+" · SHA-256 "+f.sha256.slice(0,12)).join("\n");
    dialogo.returnValue="cancelar";
    dialogo.addEventListener("close",()=>resolve(dialogo.returnValue==="eliminar"),{once:true});
    dialogo.showModal();
  });
  const panel=montarInventarioApksCopia(el("inventario"),{inventario,
    async abrir(dato,f,{signal}){
      signal.throwIfAborted();
      if(abriendo)throw Error("Android está ocupado.");
      if(activa===dato.sha256&&superficie.estado().fase==="lista"){vista(true);return;}
      abriendo=true;
      try{
        // Solo el usuario eligió abrir otro archivo; alternar entre vistas
        // nunca crea una sesión nueva. El montaje es temporal y exclusivo.
        seleccion=Object.freeze({blob:dato.blob,sha256:dato.sha256,paquete:f.origen==="nombre-de-fichero"?null:f.paquete});
        vista(true);
        const modelo=await superficie.abrirReferencia(seleccion);
        activa=dato.sha256;el("apk-activa").textContent=(modelo.nombre||modelo.paquete)+" · "+dato.sha256.slice(0,12);
        // Un fallo al guardar el metadato no invalida la sesión ya abierta.
        if(f.tipo==="importada")try{
          if(await biblioteca.registrarModelo(f,modelo))await panel.refrescar();
        }catch{decir("Android está abierto; no se pudo guardar su identidad de preview.");}
      }catch(e){activa=null;el("apk-activa").textContent="No se pudo abrir esta APK.";throw e;}
      finally{abriendo=false;}
    },
    async eliminar(f){
      const plan=biblioteca.planEliminar(f);
      if(!await confirmar(f))return false;
      return biblioteca.eliminar(plan,{confirmado:true});
    },
    async eliminarLote(fuentes){
      const plan=biblioteca.planEliminarLote(fuentes);
      if(!await confirmar(plan))return false;
      return biblioteca.eliminarLote(plan,{confirmado:true});
    },
  });
  const form=el("form-importar-apk"), entrada=el("archivo-apk"), importar=form.querySelector("button");
  let importando=false;
  form.addEventListener("submit",async e=>{
    e.preventDefault();
    if(importando||!entrada.files?.length)return;
    importando=true;importar.disabled=true;
    try{
      decir("Verificando el archivo…");
      const resultado=await biblioteca.importar(entrada.files[0]);
      decir(resultado.cambio==="importada"?"APK importada.":"Esta APK ya está en la biblioteca.");
      entrada.value="";await panel.refrescar();
    }catch{decir("No se pudo importar la APK. Comprueba el formato y el espacio local.");}
    finally{importando=false;importar.disabled=false;}
  });
  await panel.refrescar();
  // No desmontar una vista oculta ni un documento en BFCache.
  addEventListener("pagehide",e=>{if(!e.persisted){panel.desmontar();void superficie.dispose();}});
}catch{decir("No se pudo iniciar la biblioteca local de APK.");}
