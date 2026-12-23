import { montarCuotaAlmacenamiento } from "./cuota-almacenamiento.mjs";
import { crearLecturaProyectosPorTurno, renombrarProyectoEditable, importarProyectoEditableZip,
  crearProyectoEditablePlantilla, duplicarProyectoEditable, cambiarPapeleraProyectoEditable, PLANTILLAS_EDITABLES, CANAL_PROYECTOS_EDITABLES } from "./proyecto-editable-opfs.mjs";
import { CATALOGO_SDK, PLATAFORMAS_SDK } from "./catalogo-sdk.mjs";
import { EVENTO_VISTA } from "./vistas.js";
import { motivoSalidaProyectoClasico, guardarPersistencia, volcarHistorial } from "./pestana.js";
import { textoIdioma } from "./idioma.js";

const leerProyectos=crearLecturaProyectosPorTurno();

// El enlace principal conserva la pestaña de trabajo; la flecha es un
// segundo enlace nativo y no altera el editor que la persona está usando.
function clicOrdinario(e) {
  return !e.defaultPrevented&&e.button===0&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey;
}
function pintarAlternativa(enlace) {
  const etiqueta=textoIdioma("selector.otraPestana")+": "+enlace.dataset.nombreProyecto;
  if(enlace.getAttribute("aria-label")!==etiqueta)enlace.setAttribute("aria-label",etiqueta);
  if(enlace.title!==etiqueta)enlace.title=etiqueta;
}
function pintarBloqueo(estado,motivo) {
  estado.dataset.motivo=motivo;
  estado.textContent=motivo?textoIdioma("selector.salida."+motivo):"";
}
function enlaceEditable({id,nombre},estado,permitir=()=>{}) {
  const local=document.createElement("a"),externa=document.createElement("a");
  local.href=externa.href="./editor-copia.html#"+id;
  local.dataset.abrirProyecto="local";externa.dataset.abrirProyecto="externo";
  local.textContent=nombre;
  externa.target="_blank";externa.rel="noopener";externa.textContent="↗";
  externa.dataset.nombreProyecto=nombre;pintarAlternativa(externa);
  local.addEventListener("click",e=>{
    if(!clicOrdinario(e))return;
    const motivo=motivoSalidaProyectoClasico();
    if(motivo){e.preventDefault();pintarBloqueo(estado,motivo);return;}
    pintarBloqueo(estado,"");
    volcarHistorial();guardarPersistencia();
    if(document.body.dataset.vista==="crear")try{
      const volver=new URL(location.href);volver.searchParams.set("inicio","proyectos");
      volver.hash="#crear";history.replaceState(history.state,"",volver);
    }catch{/* La navegación mantiene su destino aunque no se pueda marcar Back. */}
    permitir();
  });
  externa.addEventListener("click",e=>{if(clicOrdinario(e)){pintarBloqueo(estado,"");permitir();}});
  return {local,externa};
}
function montarSelectorProyectos() {
  const dialogo=document.getElementById("selector-proyectos");
  const filtro=document.getElementById("selector-proyectos-filtrar");
  const lista=document.getElementById("selector-proyectos-lista");
  const cerrar=document.getElementById("selector-proyectos-cerrar");
  const estado=dialogo.querySelector('[role="status"]'),estadoNavegacion=document.getElementById("estado-navegacion-selector");
  const texto=s=>s.normalize("NFD").replace(/\p{M}/gu,"").toLocaleLowerCase();
  let revisar=0, datos=[], firma=null, mensaje="", focoAnterior;
  function pintar() {
    const token=texto(filtro.value.trim()).split(/\s+/u).filter(Boolean);
    const visibles=datos.filter(p=>token.every(t=>texto(p.nombre+" "+p.paquete).includes(t)));
    estado.textContent=mensaje ? textoIdioma(mensaje) : visibles.length ? "" :
      textoIdioma(datos.length ? "selector.sinResultados" : "inicio.proyectosVacio");
    const siguiente=JSON.stringify(visibles);
    for(const a of lista.querySelectorAll('a[data-abrir-proyecto="externo"]'))pintarAlternativa(a);
    if(estadoNavegacion.dataset.motivo)pintarBloqueo(estadoNavegacion,motivoSalidaProyectoClasico());
    if(siguiente===firma)return;
    const foco=lista.contains(document.activeElement) ? {href:document.activeElement.getAttribute("href"),tipo:document.activeElement.dataset.abrirProyecto} : null;
    const lote=document.createDocumentFragment();
    for(const proyecto of visibles) {
      const nodo=document.createElement("li"),{local,externa}=enlaceEditable(proyecto,estadoNavegacion,()=>dialogo.close()),paquete=document.createElement("small");
      paquete.textContent=proyecto.paquete;local.append(paquete);
      nodo.append(local,externa);lote.append(nodo);
    }
    lista.replaceChildren(lote);firma=siguiente;
    if(foco) ([...lista.querySelectorAll("a")].find(a=>a.getAttribute("href")===foco.href&&a.dataset.abrirProyecto===foco.tipo) ?? filtro).focus({preventScroll:true});
  }
  async function actualizar() {
    if(!dialogo.open)return;
    const turno=++revisar;
    try {
      const proyectos=await leerProyectos();
      if(turno!==revisar || !dialogo.open)return;
      datos=proyectos;mensaje="";
    } catch {
      if(turno!==revisar || !dialogo.open)return;
      datos=[];mensaje="inicio.proyectosError";
    }
    pintar();
  }
  for(const b of document.querySelectorAll("[data-abrir-proyectos]")) b.addEventListener("click",()=>{
    if(dialogo.open || document.querySelector("dialog[open]"))return;
    focoAnterior=document.activeElement;
    filtro.value="";datos=[];mensaje="inicio.proyectosBuscando";pintarBloqueo(estadoNavegacion,"");
    pintar();dialogo.showModal();
    void actualizar();
  });
  cerrar.addEventListener("click",()=>dialogo.close());
  dialogo.addEventListener("close",()=>{
    // El evento se encola. Otra apertura puede haber iniciado una lectura
    // nueva antes de recibir el cierre anterior.
    if(dialogo.open)return;
    ++revisar;
    if(focoAnterior instanceof HTMLElement && focoAnterior.isConnected)focoAnterior.focus({preventScroll:true});
  });
  filtro.addEventListener("input",pintar);
  dialogo.addEventListener("keydown",e=>{
    if(e.defaultPrevented || e.isComposing || e.keyCode===229)return;
    // type=search consume Escape con texto y no emite cancel del diálogo.
    if(e.key==="Escape") {e.preventDefault();dialogo.close();return;}
    if(e.target===filtro && e.key==="ArrowDown" && lista.firstElementChild) {
      e.preventDefault();lista.querySelector("a").focus();
    }
  });
  addEventListener("focus",actualizar);
  document.addEventListener("apkc:idioma",pintar);
  return actualizar;
}

const seccion=document.getElementById("proyectos-editables-inicio");
if(seccion) {
  montarCuotaAlmacenamiento(seccion);
  const lista=document.getElementById("proyectos-activos"), estado=seccion.querySelector('[role="status"]');
  const estadoNavegacion=document.getElementById("estado-navegacion-inicio");
  const dialogo=document.getElementById("renombrar-proyecto-editable"), form=dialogo.querySelector("form");
  const entrada=form.elements.nombre, cancelar=form.querySelector("[data-cancelar]");
  const guardar=form.querySelector('[type="submit"]'), alerta=form.querySelector('[role="alert"]');
  const actualizarSelector=montarSelectorProyectos();
  const canal=typeof BroadcastChannel==="function" ? new BroadcastChannel(CANAL_PROYECTOS_EDITABLES) : null;
  let revision=0, huella=null, mensaje="inicio.proyectosBuscando", errorClave=null;
  let seleccion=null, guardando=false, botones=new Map();
  const papelera=document.getElementById("papelera-proyectos");
  const resumenPapelera=papelera.querySelector("summary");
  const listaPapelera=papelera.querySelector("ul");
  const estadoPapelera=papelera.querySelector('[role="status"]');
  const confirmarMover=document.getElementById("mover-proyecto-editable");
  const formMover=confirmarMover.querySelector("form");
  const cancelarMover=formMover.querySelector("[data-cancelar]");
  const mover=formMover.querySelector('[type="submit"]');
  const errorMover=formMover.querySelector('[role="alert"]');
  let seleccionMover, ocupadoPapelera=false, revisionPapelera=0, firmaPapelera=null;
  let mensajePapelera="", claveErrorMover="", filasPapelera=new Map();
  const clavePapelera=e=>e.codigo==="EDITABLE_PAPELERA_CAMBIO" ? "papelera.conflicto" : "papelera.error";
  function pintarPapelera() {
    estadoPapelera.textContent=mensajePapelera ? textoIdioma(mensajePapelera) : "";
    errorMover.textContent=claveErrorMover ? textoIdioma(claveErrorMover) : "";
    for(const {boton,nombre} of filasPapelera.values()) {
      boton.textContent=textoIdioma("papelera.restaurar");
      boton.setAttribute("aria-label",boton.textContent+": "+nombre);
      boton.disabled=ocupadoPapelera;
    }
  }
  async function actualizarPapelera() {
    if(!papelera.open || document.hidden || !seccion.closest(".vista")?.classList.contains("activa"))return;
    const turno=++revisionPapelera;
    try {
      const proyectos=await leerProyectos(true);
      if(turno!==revisionPapelera || !papelera.open)return;
      const firma=JSON.stringify(proyectos);
      if(firma!==firmaPapelera) {
        const foco=[...filasPapelera].find(([,fila])=>fila.boton===document.activeElement)?.[0];
        const lote=document.createDocumentFragment();
        filasPapelera=new Map();
        for(const proyecto of proyectos) {
          const li=document.createElement("li"), nombre=document.createElement("strong");
          const paquete=document.createElement("small"), boton=document.createElement("button");
          nombre.textContent=proyecto.nombre;paquete.textContent=proyecto.paquete;
          boton.type="button";boton.addEventListener("click",()=>{void cambiarPapelera(proyecto,false);});
          filasPapelera.set(proyecto.id,{boton,nombre:proyecto.nombre});
          li.append(nombre,paquete,boton);lote.append(li);
        }
        listaPapelera.replaceChildren(lote);
        firmaPapelera=firma;
        if(foco) (filasPapelera.get(foco)?.boton ?? resumenPapelera).focus({preventScroll:true});
      }
      mensajePapelera=proyectos.length ? "" : "papelera.vacia";
    } catch {
      if(turno!==revisionPapelera || !papelera.open)return;
      firmaPapelera=null;filasPapelera.clear();listaPapelera.replaceChildren();
      mensajePapelera="papelera.error";
    }
    pintarPapelera();
  }
  async function cambiarPapelera(proyecto, mandar) {
    if(ocupadoPapelera)return;
    ocupadoPapelera=mover.disabled=cancelarMover.disabled=true;
    claveErrorMover="";pintarPapelera();
    try {
      await cambiarPapeleraProyectoEditable(proyecto.id,{mover:mandar,
        revision:proyecto.revisionPapelera,nombre:proyecto.nombre});
      if(mandar) confirmarMover.close();
      await Promise.all([actualizar(),actualizarPapelera(),actualizarSelector()]);
      if(mensaje!=="inicio.proyectosError")mensaje=mandar ? "papelera.movido" : "papelera.restaurado";
      pintarEstado();
      (mandar ? resumenPapelera : botones.get(proyecto.id)?.[3] ?? resumenPapelera).focus({preventScroll:true});
    } catch(e) {
      await Promise.all([actualizar(),actualizarPapelera(),actualizarSelector()]);
      if(mandar)claveErrorMover=clavePapelera(e);
      else mensajePapelera=clavePapelera(e);
    } finally {
      ocupadoPapelera=mover.disabled=cancelarMover.disabled=false;pintarPapelera();
    }
  }
  function abrirMover(proyecto) {
    if(ocupadoPapelera || document.querySelector("dialog[open]"))return;
    seleccionMover=proyecto;claveErrorMover="";
    formMover.querySelector("[data-proyecto]").textContent=proyecto.nombre;
    pintarPapelera();confirmarMover.showModal();
  }
  cancelarMover.addEventListener("click",()=>confirmarMover.close());
  confirmarMover.addEventListener("cancel",e=>{if(ocupadoPapelera)e.preventDefault();});
  formMover.addEventListener("submit",e=>{e.preventDefault();if(seleccionMover)void cambiarPapelera(seleccionMover,true);});
  papelera.addEventListener("toggle",()=>{if(papelera.open)void actualizarPapelera();else ++revisionPapelera;});
  addEventListener("focus",actualizarPapelera);
  addEventListener("pageshow",actualizarPapelera);
  document.addEventListener("visibilitychange",actualizarPapelera);
  document.addEventListener(EVENTO_VISTA,actualizarPapelera);
  document.addEventListener("apkc:idioma",pintarPapelera);
  const dialogoCopia=document.getElementById("duplicar-proyecto-editable"), formCopia=dialogoCopia.querySelector("form");
  const nombreCopia=formCopia.elements.nombre, cancelarCopia=formCopia.querySelector("[data-cancelar]");
  const duplicar=formCopia.querySelector('[type="submit"]'), alertaCopia=formCopia.querySelector('[role="alert"]');
  const estadoCopia=formCopia.querySelector('[role="status"]');
  let origenCopia, operacionCopia;
  function abrirCopia(id,nombre) {
    if(dialogoCopia.open)return;
    const sufijo=textoIdioma("inicio.sufijoCopia");
    const prefijo=nombre.slice(0,120-sufijo.length).replace(/[\uD800-\uDBFF]$/u,"");
    origenCopia=id; nombreCopia.value=prefijo+sufijo;
    alertaCopia.textContent="";
    dialogoCopia.showModal(); nombreCopia.select();
  }
  function abortarCopia() {
    if(!operacionCopia) {dialogoCopia.close();return;}
    operacionCopia.abort();
    estadoCopia.textContent=textoIdioma("inicio.cancelandoCopia");
    cancelarCopia.disabled=true;
  }
  cancelarCopia.addEventListener("click",abortarCopia);
  dialogoCopia.addEventListener("cancel",e=>{e.preventDefault();abortarCopia();});
  nombreCopia.addEventListener("input",()=>{alertaCopia.textContent="";});
  formCopia.addEventListener("submit",async e=>{
    e.preventDefault();
    if(operacionCopia || !origenCopia)return;
    const nombre=nombreCopia.value.trim();
    if(!nombre || nombre.length>120 || /[\x00-\x1f\x7f]/.test(nombre)) {
      alertaCopia.textContent=textoIdioma("inicio.renombrarInvalido"); return;
    }
    operacionCopia=new AbortController();
    nombreCopia.readOnly=duplicar.disabled=true;
    alertaCopia.textContent="";estadoCopia.textContent=textoIdioma("inicio.duplicando");
    try {
      const {identidad}=await duplicarProyectoEditable(origenCopia,{nombre,signal:operacionCopia.signal});
      dialogoCopia.close();
      canal?.postMessage("actualizar");
      await actualizar();
      if(mensaje!=="inicio.proyectosError") mensaje="inicio.duplicado";
      pintarEstado();
      lista.querySelector('a[data-abrir-proyecto="local"][href="./editor-copia.html#'+identidad.id+'"]')?.focus();
    } catch(e) {
      if(e.name==="AbortError") dialogoCopia.close();
      else alertaCopia.textContent=textoIdioma("inicio.duplicarError");
    } finally {
      operacionCopia=null;nombreCopia.readOnly=duplicar.disabled=cancelarCopia.disabled=false;
      estadoCopia.textContent="";
    }
  });
  function pintarEstado() {
    estado.textContent=mensaje ? textoIdioma(mensaje) : "";
    alerta.textContent=errorClave ? textoIdioma(errorClave) : "";
    if(estadoNavegacion.dataset.motivo)pintarBloqueo(estadoNavegacion,motivoSalidaProyectoClasico());
    for(const [editar,nombre,copiar,,moverFila,externa] of botones.values()) {
      pintarAlternativa(externa);
      for(const [boton,clave] of [[editar,"inicio.renombrarProyecto"],[copiar,"inicio.duplicarProyecto"],[moverFila,"papelera.mover"]]) {
        boton.textContent=textoIdioma(clave);
        boton.setAttribute("aria-label",boton.textContent+": "+nombre);
      }
    }
  }
  estado.removeAttribute("data-i18n");
  pintarEstado();
  async function actualizar() {
    if(document.hidden || !seccion.closest(".vista")?.classList.contains("activa")) return;
    const turno=++revision;
    try {
      const proyectos=await leerProyectos();
      if(turno!==revision)return;
      const firma=JSON.stringify(proyectos);
      if(firma!==huella) {
        const lote=document.createDocumentFragment(), controles=new Map();
        const foco=document.activeElement;
        const focoAnterior=[...botones].find(([,grupo])=>
          foco===grupo[0] || foco===grupo[2] || foco===grupo[3] || foco===grupo[4] || foco===grupo[5]);
        const indiceFoco=focoAnterior?.[1].indexOf(foco);
        for(const proyecto of proyectos) {
          const {id,nombre,paquete}=proyecto;
          const li=document.createElement("li");
          const {local:a,externa}=enlaceEditable(proyecto,estadoNavegacion);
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
          const copiar=document.createElement("button");
          copiar.type="button";
          copiar.addEventListener("click",()=>abrirCopia(id,nombre));
          const acciones=document.createElement("div");
          acciones.className="acciones-proyecto-editable";
          const moverFila=document.createElement("button");
          moverFila.type="button";
          moverFila.addEventListener("click",()=>abrirMover(proyecto));
          acciones.append(editar,copiar,moverFila);
          controles.set(id,[editar,nombre,copiar,a,moverFila,externa]);
          li.append(a,externa,app,acciones); lote.append(li);
        }
        botones=controles;
        lista.replaceChildren(lote);
        if(focoAnterior) controles.get(focoAnterior[0])?.[indiceFoco]?.focus({preventScroll:true});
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
  canal?.addEventListener("message",e=>{
    if(e.data==="actualizar"){void actualizar();void actualizarSelector();void actualizarPapelera();}
  });
  addEventListener("focus",actualizar);
  addEventListener("pageshow",actualizar);
  document.addEventListener("visibilitychange",actualizar);
  document.addEventListener(EVENTO_VISTA,actualizar);
  document.addEventListener("apkc:idioma",pintarEstado);
  void actualizar();
}
