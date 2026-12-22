// Servicios de página del proveedor v2 experimental. Sólo el servidor de
// test carga este módulo. No hay publicación de APK de producción.
import {capturarLecturaMapaFixture} from "./lectura-mapa-fixture.mjs";
import {inspeccionarCopiaGuardada} from "./migracion-proyectos.mjs";
import {abrirFuenteSnapshotBuild} from "./fuente-snapshot-build.mjs";
import {revisionConHuella} from "./documentos-adaptador.mjs";
import {nombreDeZip,zipDelArbol} from "./proyecto.js";
import {validarManifiestoFuentes} from "./zip-fuentes.mjs";
import {crearLectorSdkProyecto} from "./gestor-sdk.mjs";
import {CATALOGO_SDK} from "./catalogo-sdk.mjs";
import {crearRegistroApkDebug} from "./apk-copia-registro.mjs";
import {abrirClaveDebugFixture} from "./clave-debug-fixture.mjs";
import {conLeaseCatalogoFixture} from "./escritor-snapshot-fixture.mjs";
import {abrirHospedadorCopia} from "./hospedador-copia.mjs";
import {argvDeSolicitud,crearSolicitudBuild,crearArtefactoBuild,resultadoTerminadoOk,veredictoVerificacionValido} from "./servicio-build.mjs";

const STAGING="apkc-build-fixture-v2";
const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
const decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
async function carpeta(raiz,ruta,create=false){for(const p of ruta.split("/").filter(Boolean))raiz=await raiz.getDirectoryHandle(p,{create});return raiz;}
async function archivo(raiz,ruta){const p=ruta.split("/").filter(Boolean),d=await carpeta(raiz,p.slice(0,-1).join("/"));return (await d.getFileHandle(p.at(-1))).getFile();}
async function escribir(raiz,ruta,bytes){
  const p=ruta.split("/").filter(Boolean),d=await carpeta(raiz,p.slice(0,-1).join("/"),true);
  const h=await d.getFileHandle(p.at(-1),{create:true}),w=await h.createWritable();
  try{await w.write(bytes);await w.close();}catch(e){try{await w.abort();}catch{}throw e;}
}
export function crearServiciosEditorFixture({identidad,host,documentos,exigir,confirmarIdentidad}){
  const id=identidad.id,raiz=identidad.root;
  const lectorSdk=crearLectorSdkProyecto({identidad,confirmar:async()=>{exigir();return true;}});
  const verificarId=p=>{exigir();if(p!==id)throw Error("UUID ajeno al fixture.");};
  if(typeof confirmarIdentidad!=="function")throw Error("Falta confirmar la identidad registrada.");
  const registroLectura=crearRegistroApkDebug(identidad,{confirmar:()=>false});
  const clave=abrirClaveDebugFixture(identidad,{existePublicado:registroLectura.existe});
  async function recuperar(referencia){exigir();return registroLectura.recuperar(referencia);}
  async function capturar(){
    exigir();
    const docs=documentos()?.foto().documentos;
    if(!docs||docs.some(d=>d.sucio||["guardando","conflicto","pendiente","error"].includes(d.autoguardado.estado)))
      throw Error("Guarda o resuelve los documentos antes de continuar.");
    const cap=await capturarLecturaMapaFixture(host,identidad);
    const {huella}=await inspeccionarCopiaGuardada({fs:cap.fs,identidad});
    const fuente=await abrirFuenteSnapshotBuild({version:1,captura:cap,huella,proyecto:id});
    for(const d of docs){
      const rel=d.ruta.slice(raiz.length+1);
      const f=await host.leerDocumento(rel);
      if(!f||f.revision!==cap.revision||d.revision!==revisionConHuella(f.blob,decoder.decode(f.datos))||d.guardado!==decoder.decode(f.datos))
        throw Error("Una pestaña está obsoleta; reabre el documento.");
    }
    async function vigente(){
      exigir();
      const ahora=documentos()?.foto().documentos;
      if(!ahora||ahora.some(d=>d.sucio||["guardando","conflicto","pendiente","error"].includes(d.autoguardado.estado))||
        !await fuente.sigueVigente())throw Error("La revisión cambió; resultado no disponible.");
      for(const d of ahora){
        const f=await host.leerDocumento(d.ruta.slice(raiz.length+1));
        if(!f||f.revision!==cap.revision||d.revision!==revisionConHuella(f.blob,decoder.decode(f.datos))||d.guardado!==decoder.decode(f.datos))
          throw Error("Una pestaña está obsoleta; resultado no disponible.");
      }
      if(!await fuente.sigueVigente())throw Error("La revisión cambió; resultado no disponible.");
      exigir();
    }
    await vigente();
    return {cap,huella,fuente,vigente};
  }
  const build=Object.freeze({
    async sdkInstaladosParaCopia(p){verificarId(p);return lectorSdk.listar(p);},
    async localizarUltimoApkDeCopia(p){verificarId(p);return (await recuperar())?.referencia??null;},
    async compilarCopiaDebug(p,descriptorId){
      verificarId(p);
      return navigator.locks.request("fixture-v2:build:"+id,{mode:"exclusive"},async lock=>{
      if(!lock)throw Error("Lease de compilación no disponible.");
      exigir();
      const snapshot=await capturar(),{ficha,ruta:rutaSdk,datos:jar}=await lectorSdk.leer(p,descriptorId),opfs=await navigator.storage.getDirectory();
      const temporales=await opfs.getDirectoryHandle(STAGING,{create:true}),nombre=crypto.randomUUID();
      try{await temporales.getDirectoryHandle(nombre);throw Error("Staging fixture ya existe; conservar.");}
      catch(e){if(e.name!=="NotFoundError")throw e;}
      const stage=await temporales.getDirectoryHandle(nombre,{create:true});
      let work;
      try{
        const destino=await carpeta(stage,raiz,true);
        const revisionProyecto=await snapshot.fuente.procesar(destino);
        const manifest=await archivo(destino,"AndroidManifest.xml");
        const datosManifest=validarManifiestoFuentes(await manifest.text(),ficha.api);
        if(datosManifest.package!==identidad.package)throw Error("El manifiesto no corresponde al fixture.");
        const {minSdk,targetSdk}=datosManifest.build;
        const rutaJks="/llaves-fixture/debug.jks";
        const retenida=await clave.leer();
        await escribir(stage,rutaSdk,jar);await carpeta(stage,"/llaves-fixture",true);
        if(retenida)await escribir(stage,rutaJks,retenida.blob);
        const seleccionSdk=lectorSdk.seleccion(p,descriptorId,{minSdk,targetSdk});
        const solicitud=crearSolicitudBuild({proyecto:raiz,revisionProyecto,tipo:"debug",incremental:false,v4:false,
          sdk:{api:ficha.api,codename:CATALOGO_SDK.plataforma(ficha.api).codename,ruta:rutaSdk,seleccionSdk},
          keystore:{ruta:rutaJks,alias:"androiddebugkey"}});
        work=abrirHospedadorCopia();
        await work.enviar({tipo:"raiz",raiz:stage});await work.enviar({tipo:"cwd",ruta:raiz});
        const correr=argv=>work.enviar({tipo:"ejecutar",argv});
        if(!retenida&&!resultadoTerminadoOk(await correr(["create-keystore","--out",rutaJks,"--storepass","android","--keyalias","androiddebugkey","--common-name","Android Debug","--country","US"])))
          throw Error("No se pudo crear clave debug temporal.");
        await snapshot.vigente();
        if(!resultadoTerminadoOk(await correr(argvDeSolicitud(solicitud,{storepass:"android"}))))throw Error("APKC no compiló las fuentes fixture.");
        const rutaApk=raiz+"/build/app.apk";
        if(!veredictoVerificacionValido(await correr(["verify",rutaApk])))throw Error("APK fixture no verificada.");
        const bytes=await (await archivo(stage,rutaApk)).arrayBuffer();
        const firma=await archivo(stage,rutaJks),digestFirma=await sha(await firma.arrayBuffer());
        return await conLeaseCatalogoFixture(id,async()=>{
          await snapshot.vigente();
          if(await confirmarIdentidad()!==true)throw Error("Identidad v2 obsoleta.");
          if(!retenida)await clave.conservarNueva(firma);
          const registro=crearRegistroApkDebug(identidad,{confirmar:async()=>{
            await snapshot.vigente();
            const ok=await confirmarIdentidad()===true&&await clave.coincide(digestFirma);
            exigir();
            return ok;
          }});
          const artefacto=await crearArtefactoBuild(solicitud,{ruta:registro.ruta,bytes});
          return registro.publicar({solicitud,artefacto,datos:bytes,revisionProyecto});
        });
      }finally{work?.cerrar();await temporales.removeEntry(nombre,{recursive:true}).catch(()=>{});}
      });
    },
    async compararFuentesConApkDeCopia(p,referencia){
      verificarId(p);const ultima=await recuperar(referencia);
      const s=await capturar(),r=await s.fuente.procesar();await s.vigente();return r===ultima.referencia.revisionProyecto;
    },
    async leerApkCompiladoDeCopia(p,referencia){
      verificarId(p);const ultima=await recuperar(referencia);
      const s=await capturar();
      if(await s.fuente.procesar()!==ultima.referencia.revisionProyecto)throw Error("APK de prueba obsoleta.");
      await s.vigente();
      return ultima.blob;
    },
  });
  return Object.freeze({
    async exportar(){const s=await capturar(),entradas=await s.cap.fuentesVerificadas(s.huella);const bytes=zipDelArbol(entradas);
      await s.vigente();return {nombre:nombreDeZip(identidad.package),bytes};},
    cargarBuild:async()=>build,
  });
}
