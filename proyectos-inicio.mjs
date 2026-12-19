import { listarProyectosEditables, renombrarProyectoEditable } from "./proyecto-editable-opfs.mjs";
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
  canal?.addEventListener("message",e=>{if(e.data==="actualizar")void actualizar();});
  addEventListener("focus",actualizar);
  addEventListener("pageshow",actualizar);
  document.addEventListener("visibilitychange",actualizar);
  document.addEventListener(EVENTO_VISTA,actualizar);
  document.addEventListener("apkc:idioma",pintarEstado);
  void actualizar();
}
