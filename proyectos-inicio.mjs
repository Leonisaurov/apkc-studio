import { listarProyectosEditables, renombrarProyectoEditable, importarProyectoEditableZip,
  crearProyectoEditablePlantilla, PLANTILLAS_EDITABLES } from "./proyecto-editable-opfs.mjs";
import { CATALOGO_SDK, PLATAFORMAS_SDK } from "./catalogo-sdk.mjs";
import { EVENTO_VISTA } from "./vistas.js";
import { textoIdioma } from "./idioma.js";

const seccion=document.getElementById("proyectos-editables-inicio");
if(seccion) {
  const lista=seccion.querySelector("ul"), estado=seccion.querySelector('[role="status"]');
  const dialogo=document.getElementById("renombrar-proyecto-editable"), form=dialogo.querySelector("form");
  const entrada=form.elements.nombre, cancelar=form.querySelector("[data-cancelar]");
  const guardar=form.querySelector('[type="submit"]'), alerta=form.querySelector('[role="alert"]');
  const canal=typeof BroadcastChannel==="function" ? new BroadcastChannel("apkc-studio:proyectos-editables-v1") : null;
  let revision=0, huella=null, mensaje="inicio.proyectosBuscando", errorClave=null;
  let seleccion=null, guardando=false, botones=new Map();
  function pintarEstado() {
    estado.textContent=mensaje ? textoIdioma(mensaje) : "";
    alerta.textContent=errorClave ? textoIdioma(errorClave) : "";
    for(const [boton,nombre] of botones.values()) {
      boton.textContent=textoIdioma("inicio.renombrarProyecto");
      boton.setAttribute("aria-label",boton.textContent+": "+nombre);
    }
  }
  estado.removeAttribute("data-i18n");
  pintarEstado();
  async function actualizar() {
    if(document.hidden || !seccion.closest(".vista")?.classList.contains("activa")) return;
    const turno=++revision;
    try {
      const proyectos=await listarProyectosEditables();
      if(turno!==revision)return;
      const firma=JSON.stringify(proyectos);
      if(firma!==huella) {
        const lote=document.createDocumentFragment(), controles=new Map();
        for(const {id,nombre,paquete} of proyectos) {
          const li=document.createElement("li");
          const a=document.createElement("a");
          a.href="./editor-copia.html#"+id;
          a.target="_blank"; a.rel="noopener";
          a.textContent=nombre;
          const app=document.createElement("small");
          app.textContent=paquete;
          const editar=document.createElement("button");
          editar.type="button";
          editar.addEventListener("click",()=>{
            if(guardando || dialogo.open)return;
            seleccion={id,nombre};
            entrada.value=nombre;
            errorClave=null;
            pintarEstado();
            dialogo.showModal();
            entrada.select();
          });
          controles.set(id,[editar,nombre]);
          li.append(a,app,editar); lote.append(li);
        }
        botones=controles;
        lista.replaceChildren(lote);
        huella=firma;
      }
      mensaje=proyectos.length ? "" : "inicio.proyectosVacio";
      pintarEstado();
    } catch {
      if(turno!==revision)return;
      lista.replaceChildren();
      botones.clear();
      huella=null;
      mensaje="inicio.proyectosError";
      pintarEstado();
    }
  }
  cancelar.addEventListener("click",()=>dialogo.close());
  dialogo.addEventListener("cancel",e=>{if(guardando)e.preventDefault();});
  entrada.addEventListener("input",()=>{errorClave=null;pintarEstado();});
  form.addEventListener("submit",async e=>{
    e.preventDefault();
    if(!seleccion || guardando)return;
    const {id,nombre}=seleccion;
    const nuevo=entrada.value.trim();
    if(!nuevo || nuevo.length>120 || /[\x00-\x1f\x7f]/.test(nuevo)){
      errorClave="inicio.renombrarInvalido";pintarEstado();return;
    }
    guardando=true;entrada.readOnly=true;guardar.disabled=cancelar.disabled=true;
    try {
      await renombrarProyectoEditable(id,nuevo,nombre);
      dialogo.close();
      canal?.postMessage("actualizar");
      await actualizar();
      if(mensaje!=="inicio.proyectosError") mensaje="inicio.renombrado";
      pintarEstado();
      botones.get(id)?.[0].focus();
    } catch(e) {
      errorClave=e.codigo==="EDITABLE_NOMBRE_CAMBIO" ? "inicio.renombrarConflicto" : "inicio.renombrarError";
      pintarEstado();
    } finally {
      guardando=false;entrada.readOnly=false;guardar.disabled=cancelar.disabled=false;
    }
  });
  const lanzarImportacion=document.getElementById("importar-zip-editable");
  const dialogoZip=document.getElementById("importar-proyecto-editable");
  const formZip=dialogoZip.querySelector("form");
  const archivoZip=document.getElementById("archivo-zip-editable");
  const nombreZip=document.getElementById("nombre-zip-editable");
  const apiZip=document.getElementById("api-zip-editable");
  const errorZip=formZip.querySelector('[role="alert"]'), estadoZip=formZip.querySelector('[role="status"]');
  const cancelarZip=formZip.querySelector("[data-cancelar]"), importar=formZip.querySelector('[type="submit"]');
  let importacion=null;
  function opcionesApi(select,clave) {
    const valor=select.value;
    select.replaceChildren(new Option(textoIdioma(clave),""),
      ...Object.values(PLATAFORMAS_SDK).filter(p=>CATALOGO_SDK.porApi(p.api).length)
        .map(p=>new Option("API "+p.api+" · Android "+p.codename,p.api)));
    select.value=valor;
  }
  const opcionesZip=()=>opcionesApi(apiZip,"inicio.eligeApiZip");
  opcionesZip();
  document.addEventListener("apkc:idioma",opcionesZip);
  lanzarImportacion.addEventListener("click",()=>{
    if(dialogoZip.open)return;
    formZip.reset();errorZip.textContent=estadoZip.textContent="";
    dialogoZip.showModal();
  });
  archivoZip.addEventListener("change",()=>{
    if(!nombreZip.value && archivoZip.files[0])
      nombreZip.value=archivoZip.files[0].name.replace(/\\.zip$/i,"").slice(0,120);
  });
  function cancelarImportacion() {
    if(!importacion) {dialogoZip.close();return;}
    importacion.abort();
    cancelarZip.disabled=true;
    estadoZip.textContent=textoIdioma("inicio.cancelandoZip");
  }
  cancelarZip.addEventListener("click",cancelarImportacion);
  dialogoZip.addEventListener("cancel",e=>{e.preventDefault();cancelarImportacion();});
  formZip.addEventListener("submit",async e=>{
    e.preventDefault();
    if(importacion || !archivoZip.files[0])return;
    importacion=new AbortController();
    archivoZip.disabled=nombreZip.disabled=apiZip.disabled=importar.disabled=true;
    errorZip.textContent="";
    estadoZip.textContent=textoIdioma("inicio.importandoZip");
    try {
      await importarProyectoEditableZip(archivoZip.files[0],{
        nombre:nombreZip.value,api:Number(apiZip.value),signal:importacion.signal,
      });
      dialogoZip.close();
      canal?.postMessage("actualizar");
      await actualizar();
      if(mensaje!=="inicio.proyectosError") mensaje="inicio.importadoZip";
      pintarEstado();
    } catch(e) {
      if(e.name==="AbortError") dialogoZip.close();
      else errorZip.textContent=e.message || textoIdioma("inicio.proyectosError");
    } finally {
      estadoZip.textContent="";
      importacion=null;
      archivoZip.disabled=nombreZip.disabled=apiZip.disabled=importar.disabled=cancelarZip.disabled=false;
    }
  });
  const lanzarPlantilla=document.getElementById("crear-plantilla-editable");
  const dialogoPlantilla=document.getElementById("crear-proyecto-editable");
  const formPlantilla=dialogoPlantilla.querySelector("form");
  const nombrePlantilla=document.getElementById("nombre-plantilla-editable");
  const paquetePlantilla=document.getElementById("paquete-plantilla-editable");
  const tipoPlantilla=document.getElementById("tipo-plantilla-editable");
  const apiPlantilla=document.getElementById("api-plantilla-editable");
  const errorPlantilla=formPlantilla.querySelector('[role="alert"]');
  const estadoPlantilla=formPlantilla.querySelector('[role="status"]');
  const cancelarPlantilla=formPlantilla.querySelector("[data-cancelar]");
  const crear=formPlantilla.querySelector('[type="submit"]');
  let creacion=null;
  function opcionesPlantilla() {
    const seleccion=tipoPlantilla.value || PLANTILLAS_EDITABLES[0];
    tipoPlantilla.replaceChildren(...PLANTILLAS_EDITABLES.map(p=>new Option(textoIdioma("inicio.plantilla."+p),p)));
    tipoPlantilla.value=seleccion;
    opcionesApi(apiPlantilla,"inicio.eligeApiPlantilla");
  }
  opcionesPlantilla();
  document.addEventListener("apkc:idioma",opcionesPlantilla);
  lanzarPlantilla.addEventListener("click",()=>{
    if(dialogoPlantilla.open)return;
    formPlantilla.reset();errorPlantilla.textContent=estadoPlantilla.textContent="";
    dialogoPlantilla.showModal();
  });
  function cancelarCreacion() {
    if(!creacion) {dialogoPlantilla.close();return;}
    creacion.abort();cancelarPlantilla.disabled=true;
    estadoPlantilla.textContent=textoIdioma("inicio.cancelandoEditable");
  }
  cancelarPlantilla.addEventListener("click",cancelarCreacion);
  dialogoPlantilla.addEventListener("cancel",e=>{e.preventDefault();cancelarCreacion();});
  formPlantilla.addEventListener("submit",async e=>{
    e.preventDefault();
    if(creacion)return;
    creacion=new AbortController();
    const campos=[nombrePlantilla,paquetePlantilla,tipoPlantilla,apiPlantilla,crear];
    campos.forEach(c=>c.disabled=true);
    errorPlantilla.textContent="";
    estadoPlantilla.textContent=textoIdioma("inicio.creandoEditable");
    try {
      await crearProyectoEditablePlantilla({nombre:nombrePlantilla.value,paquete:paquetePlantilla.value,
        plantilla:tipoPlantilla.value,api:Number(apiPlantilla.value),signal:creacion.signal});
      dialogoPlantilla.close();
      canal?.postMessage("actualizar");
      await actualizar();
      if(mensaje!=="inicio.proyectosError") mensaje="inicio.creadoEditable";
      pintarEstado();
    } catch(e) {
      if(e.name==="AbortError") dialogoPlantilla.close();
      else errorPlantilla.textContent=e.message || textoIdioma("inicio.proyectosError");
    } finally {
      estadoPlantilla.textContent="";creacion=null;
      campos.forEach(c=>c.disabled=false);cancelarPlantilla.disabled=false;
    }
  });
  canal?.addEventListener("message",e=>{if(e.data==="actualizar")void actualizar();});
  addEventListener("focus",actualizar);
  addEventListener("pageshow",actualizar);
  document.addEventListener("visibilitychange",actualizar);
  document.addEventListener(EVENTO_VISTA,actualizar);
  document.addEventListener("apkc:idioma",pintarEstado);
  void actualizar();
}
