import { abrirArchivosEditables, formatoTexto } from "./editor-copia-opfs.mjs";
import { crearDocumentosEditor } from "./documentos-editor.mjs";

const el = id => document.getElementById(id);
const selector=el("archivos"), texto=el("texto"), estado=el("estado"), guardar=el("guardar"), descartar=el("descartar");
const id=location.hash.slice(1);
const compilar=el("compilar-copia"), sdk=el("sdk-copia"), descarga=el("descargar-apk");
const emulador=el("abrir-emulador"), ventanaAndroid=el("ventana-android");
const exportar=el("exportar-copia"), estadoExportar=el("estado-exportar");
const estadoBuild=el("estado-compilar"), estadoApk=el("estado-apk");
let apk=null, apkAnterior=false, moduloBuild=null, estadoSdk="pendiente", versionSdk=0, versionRecibo=0, compilando=false;
let documentos, ruta, formato, trabajando=false;
let mensaje="";
let mensajeZip="Incluye las fuentes y recursos guardados, sin APK, SDK ni claves.";
const actual=()=>ruta && documentos?.estado(ruta);
const sucio=()=>!!actual()?.sucio;
const conflicto=()=>ruta && documentos?.estadoAutoguardado(ruta)?.estado==="conflicto";

function cargarModuloBuild() {
  return moduloBuild ??= import("./build-copia-opfs.mjs").catch(e=>{moduloBuild=null;throw e;});
}

function estadoUI() {
  selector.disabled=trabajando || sucio() || conflicto();
  guardar.disabled=trabajando || !sucio() || conflicto() || !formato?.editable;
  descartar.hidden=!sucio() && !conflicto();
  descartar.disabled=trabajando;
  texto.readOnly=trabajando || !formato?.editable || conflicto();
  compilar.disabled=trabajando || sucio() || conflicto() || estadoSdk!=="listo" || !sdk.value;
  sdk.disabled=trabajando || estadoSdk!=="listo" || sdk.options.length<=1;
  descarga.disabled=trabajando;
  exportar.disabled=trabajando || sucio() || conflicto();
  estadoExportar.textContent=sucio() || conflicto()
    ? "Guarda o descarta el borrador para exportar el proyecto." : mensajeZip;
  emulador.hidden=!apk;
  emulador.disabled=trabajando || !crossOriginIsolated;
  emulador.textContent=apkAnterior || sucio() || conflicto() ? "Probar APK anterior" : "Probar APK";
  descarga.textContent=apkAnterior || sucio() || conflicto() ? "Descargar APK anterior" : "Descargar APK";
  estado.textContent=conflicto() ? "Otra pestaña cambió este archivo. Tu borrador no se guardó. Puedes copiarlo antes de descartarlo." :
    (mensaje || (sucio() ? "Cambios sin guardar." : "Guardado manual. La copia guardada no cambia."));
}

function actualizarContenido() {
  const doc=actual();
  if (!doc) return;
  formato=formatoTexto(doc.texto);
  if (texto.value!==formato.visible) texto.value=formato.visible;
  texto.hidden=false;
}

async function abrir(rutaNueva) {
  if (trabajando || sucio() || conflicto()) return;
  trabajando=true;
  ruta=null; formato=null;
  texto.hidden=true; texto.value="";
  mensaje="Abriendo el archivo…";
  estadoUI();
  try {
    const doc=await documentos.abrirRuta(rutaNueva);
    if (!doc) throw new Error("El archivo ya no existe.");
    ruta=rutaNueva;
    actualizarContenido();
    mensaje=formato.editable ? "" : "Este archivo mezcla finales de línea y se muestra en solo lectura.";
  } catch(e) { mensaje=e?.message || "No se pudo abrir el archivo."; }
  finally { trabajando=false; estadoUI(); }
}

try {
  const archivos=await abrirArchivosEditables(id);
  el("titulo").textContent=archivos.contexto.identidad.nombre;
  el("paquete").textContent=archivos.contexto.identidad.package;
  documentos=crearDocumentosEditor({
    proyectoId:archivos.contexto.documento, fs:archivos.fs, revisiones:archivos.revisiones,
    bloqueos:archivos.bloqueos,
    // Guardado solamente por acción de la persona; no se ejecuta la tarea de debounce.
    programar:()=>Symbol("guardado-manual"), cancelar:()=>{},
    alCambiar(foto,e) {
      if (e.motivo==="remoto" && !sucio() && !conflicto()) {
        actualizarContenido();
        apkAnterior=!!apk;
        mensaje="Archivo actualizado desde otra pestaña.";
      }
      estadoUI();
    },
  });
  const lista=await archivos.listar();
  if (!lista.length) throw new Error("No quedaron archivos editables en este proyecto.");
  const opciones=document.createDocumentFragment();
  for(const nombre of lista){
    const o=document.createElement("option"); o.value=nombre; o.textContent=nombre; opciones.append(o);
  }
  selector.replaceChildren(opciones);
  if(lista.includes("AndroidManifest.xml")) selector.value="AndroidManifest.xml";
  el("vista").hidden=false;
  await abrir(archivos.ruta(selector.value));

  selector.addEventListener("change",()=>{void abrir(archivos.ruta(selector.value));});
  texto.addEventListener("input",()=>{
    if(!ruta || trabajando || !formato?.editable || conflicto()) return;
    mensaje="";
    documentos.cambiarTexto(ruta,formato.textoExacto(texto.value));
    estadoUI();
  });
  async function guardarActual() {
    if (!ruta || guardar.disabled) return;
    trabajando=true; mensaje="Guardando…"; estadoUI();
    try {
      const r=await documentos.guardar(ruta);
      mensaje=r.ok ? "Guardado." : (r.motivo || "No se guardaron los cambios.");
      if(r.ok) {
        apkAnterior=!!apk;
        actualizarContenido();
      }
    } catch(e) { mensaje=e?.message || "No se guardó el archivo."; }
    finally { trabajando=false; estadoUI(); }
  }
  guardar.addEventListener("click",()=>{void guardarActual();});
  descartar.addEventListener("click",async()=>{
    if(!ruta || trabajando || (!sucio() && !conflicto())) return;
    const r=ruta;
    const cerrado=documentos.cerrar(r,{forzar:true});
    if(!cerrado?.ok){ mensaje="No se pudo descartar el borrador."; estadoUI(); return; }
    await abrir(r);
  });
  document.addEventListener("keydown",e=>{
    if((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==="s"){e.preventDefault();void guardarActual();}
  });
  addEventListener("beforeunload",e=>{if(sucio()||trabajando){e.preventDefault();e.returnValue="";}});
  addEventListener("hashchange",()=>{ if(location.hash.slice(1)!==id) history.replaceState(null,"","#"+id); });

  el("exportacion").hidden=false;
  exportar.addEventListener("click",async()=>{
    if (exportar.disabled) return;
    trabajando=true;
    mensajeZip="Preparando ZIP…";
    estadoUI();
    let url;
    try {
      const m=await import("./exportar-copia-opfs.mjs");
      const {nombre,bytes}=await m.exportarCopiaGuardada(id);
      url=URL.createObjectURL(new Blob([bytes],{type:"application/zip"}));
      const a=document.createElement("a");
      a.href=url;a.download=nombre;a.click();
      mensajeZip="ZIP del proyecto guardado listo.";
    } catch(e) { mensajeZip=e?.message || "No se pudo exportar el ZIP."; }
    finally {
      if(url) setTimeout(()=>URL.revokeObjectURL(url),30000);
      trabajando=false;estadoUI();
    }
  });

  el("compilacion").hidden=false;
  const build=el("compilacion").querySelector("details");
  build.addEventListener("toggle",async()=>{
    if(compilando) return;
    const version=++versionSdk;
    if(!build.open) return;
    // La recuperación usa solo el registro local, sin pedir Wasm, Android SDK
    // ni aislamiento del navegador. La comprobación no sustituye un build actual.
    const recibo=++versionRecibo;
    estadoApk.hidden=false;
    estadoApk.textContent="Buscando el último APK verificado…";
    void (async()=>{
      try {
        const m=await cargarModuloBuild();
        const ultima=await m.localizarUltimoApkDeCopia(id);
        if(version!==versionSdk || recibo!==versionRecibo)return;
        if(ultima?.publicacion!==apk?.publicacion) {
          apk=ultima; apkAnterior=!!ultima; descarga.hidden=!ultima;
        }
        estadoApk.textContent=ultima ? "Último APK verificado guardado en este navegador." :
          "Todavía no hay un APK verificado guardado para esta copia.";
      }catch(e){
        if(version!==versionSdk || recibo!==versionRecibo)return;
        apk=null; descarga.hidden=true; estadoApk.hidden=false;
        estadoApk.textContent=e?.message||"No se pudo recuperar el APK guardado.";
      }
      estadoUI();
    })();
    const api=archivos.contexto.identidad.build.compileSdk;
    if(!crossOriginIsolated) {
      estadoBuild.textContent="Abre APKC Studio desde el enlace de arriba y vuelve a abrir esta copia para poder compilar.";
      return;
    }
    estadoSdk="cargando"; estadoUI();
    estadoBuild.textContent="Consultando SDK instalados…";
    try {
      const m=await cargarModuloBuild();
      const fichas=await m.sdkInstaladosParaCopia(id);
      if(version!==versionSdk)return;
      const seleccionado=sdk.value;
      const opcionVacia=new Option("Elige un SDK instalado para API "+api,"");
      sdk.replaceChildren(opcionVacia,...fichas.map(f=>new Option(f.proveedor+" · API "+f.api+" · "+f.revision,f.id)));
      if(fichas.some(x=>x.id===seleccionado))sdk.value=seleccionado;
      else if(fichas.length===1)sdk.value=fichas[0].id;
      estadoSdk="listo";
      estadoBuild.textContent=fichas.length ? "Se compilan solo los cambios guardados." :
        "No hay un SDK instalado para API "+api+". Instálalo en el gestor de APKC Studio.";
    } catch(e) {
      if(version!==versionSdk)return;
      estadoSdk="error";
      estadoBuild.textContent=e?.message || "No se pudieron consultar los SDK.";
    }
    estadoUI();
  });
  sdk.addEventListener("change",()=>{
    apkAnterior=!!apk;
    estadoUI();
  });
  async function compilarGuardadoParaEmulador() {
    if(trabajando||sucio()||conflicto()||!crossOriginIsolated||estadoSdk!=="listo"||!sdk.value)
      throw new Error("Guarda el código y elige el SDK antes de compilar el HotSwap.");
    const elegido=sdk.value;
    ++versionRecibo;
    trabajando=true; compilando=true; estadoBuild.textContent="Compilando y verificando…";estadoUI();
    try {
      const m=await cargarModuloBuild();
      apk=await m.compilarCopiaDebug(id,elegido);
      apkAnterior=false; descarga.hidden=false; estadoApk.hidden=true;
      estadoBuild.textContent="APK de prueba verificado.";
      return apk;
    } catch(e) {
      apkAnterior=!!apk;
      estadoBuild.textContent=e?.message || "No se pudo compilar.";
      throw e;
    }
    finally { compilando=false; trabajando=false; estadoUI(); }
  }
  compilar.addEventListener("click",()=>{
    if(compilar.disabled)return;
    void compilarGuardadoParaEmulador().catch(()=>{});
  });
  let montaje=null, revisionAndroid=0;
  function cerrarEmulador() {
    ++revisionAndroid;
    const anterior=montaje;
    montaje=null;
    if(anterior) void anterior.dispose().catch(()=>{});
  }
  ventanaAndroid.addEventListener("close",()=>{if(!ventanaAndroid.open)cerrarEmulador();});
  el("cerrar-emulador").addEventListener("click",()=>{cerrarEmulador();ventanaAndroid.close();});
  addEventListener("pagehide",()=>{cerrarEmulador();if(ventanaAndroid.open)ventanaAndroid.close();});
  document.addEventListener("visibilitychange",()=>montaje?.visible(!document.hidden));
  emulador.addEventListener("click",async()=>{
    if(trabajando || !apk || ventanaAndroid.open || emulador.disabled)return;
    const referencia=apk, turno=++revisionAndroid;
    const aviso=el("estado-emulador");
    aviso.textContent="Preparando el emulador…";
    ventanaAndroid.showModal();
    try {
      const {montarEmuladorCopia}=await import("./emulador-copia.mjs");
      if(turno!==revisionAndroid || !ventanaAndroid.open)return;
      montaje=montarEmuladorCopia(el("montaje-emulador"),id,archivos.contexto.identidad.package,
        ()=>apk,()=>compilarGuardadoParaEmulador());
      montaje.visible(!document.hidden);
      aviso.textContent="Se probará el APK guardado, no los cambios posteriores.";
    } catch {
      if(turno===revisionAndroid && ventanaAndroid.open)
        aviso.textContent="No se pudo cargar el emulador. Cierra esta vista y vuelve a intentarlo.";
    }
  });
  descarga.addEventListener("click",async()=>{
    if(trabajando || !apk) return;
    ++versionRecibo;
    trabajando=true;estadoUI();
    let url;
    try {
      const m=await cargarModuloBuild();
      const fichero=await m.leerApkCompiladoDeCopia(id,apk);
      url=URL.createObjectURL(fichero);
      const a=document.createElement("a");
      a.href=url;a.download=archivos.contexto.identidad.package+"-debug.apk";a.click();
    } catch(e) {
      apk=null; descarga.hidden=true; estadoApk.hidden=false;
      estadoApk.textContent=e?.message || "No se pudo descargar.";
    }
    finally { if(url)setTimeout(()=>URL.revokeObjectURL(url),30000);trabajando=false;estadoUI(); }
  });
} catch(e) { estado.textContent=e?.message || "No se pudo abrir el proyecto."; }
