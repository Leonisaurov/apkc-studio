import { abrirArchivosEditables, formatoTexto } from "./editor-copia-opfs.mjs";
import { crearDocumentosEditor } from "./documentos-editor.mjs";

const el = id => document.getElementById(id);
const selector=el("archivos"), texto=el("texto"), estado=el("estado"), guardar=el("guardar"), descartar=el("descartar");
const id=location.hash.slice(1);
let documentos, ruta, formato, trabajando=false;
let mensaje="";
const actual=()=>ruta && documentos?.estado(ruta);
const sucio=()=>!!actual()?.sucio;
const conflicto=()=>ruta && documentos?.estadoAutoguardado(ruta)?.estado==="conflicto";

function estadoUI() {
  selector.disabled=trabajando || sucio() || conflicto();
  guardar.disabled=trabajando || !sucio() || conflicto() || !formato?.editable;
  descartar.hidden=!sucio() && !conflicto();
  descartar.disabled=trabajando;
  texto.readOnly=trabajando || !formato?.editable || conflicto();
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
      if(r.ok) actualizarContenido();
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
} catch(e) { estado.textContent=e?.message || "No se pudo abrir el proyecto."; }
