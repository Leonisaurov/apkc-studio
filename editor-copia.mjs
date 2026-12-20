import { abrirArchivosEditables, formatoTexto } from "./editor-copia-opfs.mjs";
import { registrarAperturaProyectoEditable } from "./proyecto-editable-opfs.mjs";
import { crearDocumentosEditor } from "./documentos-editor.mjs";
import { crearSesionVistaEditor, posicionCampoEditor, restaurarCampoEditor } from "./sesion-vista-editor.mjs";

const el = id => document.getElementById(id);
const selector=el("archivos"), texto=el("texto"), estado=el("estado"), guardar=el("guardar"), descartar=el("descartar");
const id=location.hash.slice(1);
const resumen=el("pendientes-copia");
const compilar=el("compilar-copia"), sdk=el("sdk-copia"), descarga=el("descargar-apk");
const emulador=el("abrir-emulador"), ventanaAndroid=el("ventana-android");
const exportar=el("exportar-copia"), estadoExportar=el("estado-exportar");
const estadoBuild=el("estado-compilar"), estadoApk=el("estado-apk");
let apk=null, apkAnterior=false, moduloBuild=null, estadoSdk="pendiente", versionSdk=0, versionRecibo=0, compilando=false;
let documentos, ruta, formato, trabajando=false, sesion, timerVista;
let mensaje="";
const opcionesArchivo=new Map();
let marcadas=new Set();
let mensajeZip="Incluye las fuentes y recursos guardados, sin APK, SDK ni claves.";
const actual=()=>ruta && documentos?.estado(ruta);
const sucio=()=>!!actual()?.sucio;
const conflicto=()=>ruta && documentos?.estadoAutoguardado(ruta)?.estado==="conflicto";

function documentosPendientes() {
  return documentos?.listar().flatMap(doc=>{
    const conflicto=documentos.estadoAutoguardado(doc.ruta)?.estado==="conflicto";
    return doc.sucio || conflicto ? [{ruta:doc.ruta,conflicto}] : [];
  })??[];
}

function pintarPendientes(pendientes) {
  const nuevas=new Set();
  for(const p of pendientes) {
    const entrada=opcionesArchivo.get(p.ruta);
    if(!entrada)continue;
    const etiqueta=entrada.rel+(p.conflicto ? " · Conflicto" : " · Sin guardar");
    if(entrada.opcion.textContent!==etiqueta)entrada.opcion.textContent=etiqueta;
    nuevas.add(p.ruta);
  }
  for(const vieja of marcadas)if(!nuevas.has(vieja)){
    const {opcion,rel}=opcionesArchivo.get(vieja);
    opcion.textContent=rel;
  }
  marcadas=nuevas;
  const restantes=pendientes.filter(p=>p.ruta!==ruta);
  const aviso=restantes.length
    ? restantes.length===1 ? "Hay cambios pendientes en otro archivo." : "Hay cambios pendientes en otros "+restantes.length+" archivos."
    : "";
  if(resumen.textContent!==aviso)resumen.textContent=aviso;
  resumen.hidden=!aviso;
}

function cargarModuloBuild() {
  return moduloBuild ??= import("./build-copia-opfs.mjs").catch(e=>{moduloBuild=null;throw e;});
}

function estadoUI() {
  const pendientes=documentosPendientes(), hayPendientes=pendientes.length>0;
  selector.disabled=trabajando;
  pintarPendientes(pendientes);
  guardar.disabled=trabajando || !sucio() || conflicto() || !formato?.editable;
  descartar.hidden=!sucio() && !conflicto();
  descartar.disabled=trabajando;
  texto.readOnly=trabajando || !formato?.editable || conflicto();
  compilar.disabled=trabajando || hayPendientes || estadoSdk!=="listo" || !sdk.value;
  sdk.disabled=trabajando || estadoSdk!=="listo" || sdk.options.length<=1;
  descarga.disabled=trabajando;
  exportar.disabled=trabajando || hayPendientes;
  estadoExportar.textContent=hayPendientes
    ? "Guarda o descarta los cambios pendientes para exportar el proyecto." : mensajeZip;
  emulador.hidden=!apk;
  emulador.disabled=trabajando || !crossOriginIsolated;
  emulador.textContent=apkAnterior || hayPendientes ? "Probar APK anterior" : "Probar APK";
  descarga.textContent=apkAnterior || hayPendientes ? "Descargar APK anterior" : "Descargar APK";
  estado.textContent=conflicto() ? "Otra pestaña cambió este archivo. Tu borrador no se guardó. Puedes copiarlo antes de descartarlo." :
    (mensaje || (sucio() ? "Cambios sin guardar." : "Guardado manual. La copia guardada no cambia."));
}

function recordarVista() {
  if(ruta && !texto.hidden)sesion?.recordar(ruta,posicionCampoEditor(texto));
}

function persistirVista() {
  clearTimeout(timerVista);
  recordarVista();
  sesion?.persistir();
}

function programarVista() {
  if(!ruta || trabajando || texto.hidden)return;
  clearTimeout(timerVista);
  timerVista=setTimeout(persistirVista,150);
}

function actualizarContenido() {
  const doc=actual();
  if (!doc) return;
  formato=formatoTexto(doc.texto);
  if (texto.value!==formato.visible) texto.value=formato.visible;
  texto.hidden=false;
}

async function abrir(rutaNueva) {
  if (trabajando) return;
  persistirVista();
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
    restaurarCampoEditor(texto,sesion.posicion(ruta));
    persistirVista();
    mensaje=formato.editable ? "" : "Este archivo mezcla finales de línea y se muestra en solo lectura.";
    return true;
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
    alCambiar(_foto,e) {
      if(e.motivo==="remoto") {
        apkAnterior=!!apk;
        if(ruta && !texto.hidden && !sucio() && !conflicto()) {
          const previo=texto.value, posicion=posicionCampoEditor(texto);
          actualizarContenido();
          if(texto.value!==previo) {
            restaurarCampoEditor(texto,posicion);
            mensaje="Archivo actualizado desde otra pestaña.";
          }
        }
      }
      estadoUI();
    },
  });
  const lista=await archivos.listar();
  if (!lista.length) throw new Error("No quedaron archivos editables en este proyecto.");
  const opciones=document.createDocumentFragment(), rutasValidas=new Map();
  for(const nombre of lista){
    const o=new Option(nombre,nombre), rutaArchivo=archivos.ruta(nombre);
    opcionesArchivo.set(rutaArchivo,{opcion:o,rel:nombre});
    rutasValidas.set(rutaArchivo,nombre);
    opciones.append(o);
  }
  selector.replaceChildren(opciones);
  sesion=crearSesionVistaEditor(id,[...rutasValidas.keys()]);
  const predeterminado=lista.includes("AndroidManifest.xml") ? "AndroidManifest.xml" : lista[0];
  const elegibles=new Set([rutasValidas.get(sesion.ultima)??predeterminado,predeterminado,...lista]);
  el("vista").hidden=false;
  // Si el archivo recordado desapareció o dejó de poder leerse, no bloquea
  // la entrada. La lista ya está confinada a la raíz del proyecto.
  for(const rel of elegibles) {
    selector.value=rel;
    if(await abrir(archivos.ruta(rel))) {
      void registrarAperturaProyectoEditable(id).catch(()=>{});
      break;
    }
  }

  selector.addEventListener("change",()=>{void abrir(archivos.ruta(selector.value));});
  for(const evento of ["select","scroll","keyup","pointerup","input"])texto.addEventListener(evento,programarVista);
  addEventListener("pagehide",persistirVista);
  document.addEventListener("visibilitychange",()=>{if(document.hidden)persistirVista();});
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
  addEventListener("beforeunload",e=>{if(documentosPendientes().length||trabajando){e.preventDefault();e.returnValue="";}});
  addEventListener("hashchange",()=>{ if(location.hash.slice(1)!==id) history.replaceState(null,"","#"+id); });

  el("exportacion").hidden=false;
  exportar.addEventListener("click",async()=>{
    if (exportar.disabled || documentosPendientes().length) return;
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
  const claveSdk=archivos.contexto.ajustesSdk;
  let sdkEnEstaPestana;
  let soloEnEstaPestana=false;
  function leerPreferenciaSdk() {
    if(soloEnEstaPestana)return sdkEnEstaPestana;
    try { return localStorage.getItem(claveSdk); }
    catch { return sdkEnEstaPestana??null; }
  }
  function guardarPreferenciaSdk(seleccion) {
    sdkEnEstaPestana=seleccion;
    try {
      if(seleccion) localStorage.setItem(claveSdk,seleccion);
      else localStorage.removeItem(claveSdk);
      soloEnEstaPestana=false;return true;
    } catch { soloEnEstaPestana=true;return false; }
  }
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
      const preferido=leerPreferenciaSdk();
      const fichas=await m.sdkInstaladosParaCopia(id,{verificarId:preferido});
      if(version!==versionSdk)return;
      const opcionVacia=new Option("Elige un SDK instalado para API "+api,"");
      sdk.replaceChildren(opcionVacia,...fichas.map(f=>new Option(f.proveedor+" · API "+f.api+" · "+f.revision,f.id)));
      const recuperado=preferido!==null && fichas.some(x=>x.id===preferido);
      if(recuperado)sdk.value=preferido;
      else if(preferido===null && fichas.length===1)sdk.value=fichas[0].id;
      estadoSdk="listo";
      if(preferido!==null && !recuperado) {
        estadoBuild.textContent=fichas.length
          ? "El SDK guardado no está disponible. Elige otro SDK para este proyecto."
          : "El SDK guardado no está disponible. Instala un SDK de API "+api+" en el gestor de APKC Studio.";
      } else estadoBuild.textContent=fichas.length ? "Se compilan solo los cambios guardados." :
        "No hay un SDK instalado para API "+api+". Instálalo en el gestor de APKC Studio.";
    } catch(e) {
      if(version!==versionSdk)return;
      estadoSdk="error";
      estadoBuild.textContent=e?.message || "No se pudieron consultar los SDK.";
    }
    estadoUI();
  });
  sdk.addEventListener("change",()=>{
    if(estadoSdk!=="listo" || trabajando)return;
    const guardado=guardarPreferenciaSdk(sdk.value || null);
    estadoBuild.textContent=!guardado ? "La selección solo se conserva en esta pestaña." :
      (sdk.value ? "SDK recordado para este proyecto." : "Se quitó la preferencia de SDK.");
    apkAnterior=!!apk;
    estadoUI();
  });
  compilar.addEventListener("click",async()=>{
    if(compilar.disabled || documentosPendientes().length) return;
    const elegido=sdk.value;
    ++versionRecibo;
    trabajando=true; compilando=true; estadoBuild.textContent="Compilando y verificando…";estadoUI();
    try {
      const m=await cargarModuloBuild();
      apk=await m.compilarCopiaDebug(id,elegido);
      apkAnterior=false; descarga.hidden=false; estadoApk.hidden=true;
      estadoBuild.textContent="APK de prueba verificado.";
    } catch(e) {
      apkAnterior=!!apk;
      estadoBuild.textContent=e?.message || "No se pudo compilar.";
    }
    finally { compilando=false; trabajando=false; estadoUI(); }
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
      montaje=montarEmuladorCopia(el("montaje-emulador"),id,archivos.contexto.identidad.package,()=>referencia);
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
