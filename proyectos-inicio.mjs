import { listarProyectosEditables } from "./proyecto-editable-opfs.mjs";
import { EVENTO_VISTA } from "./vistas.js";
import { textoIdioma } from "./idioma.js";

const seccion=document.getElementById("proyectos-editables-inicio");
if(seccion) {
  const lista=seccion.querySelector("ul"), estado=seccion.querySelector('[role="status"]');
  let revision=0, huella=null, mensaje="inicio.proyectosBuscando";
  function pintarEstado() { estado.textContent=mensaje ? textoIdioma(mensaje) : ""; }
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
        const lote=document.createDocumentFragment();
        for(const {id,nombre,paquete} of proyectos) {
          const li=document.createElement("li");
          const a=document.createElement("a");
          a.href="./editor-copia.html#"+id;
          a.target="_blank"; a.rel="noopener";
          a.textContent=nombre;
          const app=document.createElement("small");
          app.textContent=paquete;
          li.append(a,app); lote.append(li);
        }
        lista.replaceChildren(lote);
        huella=firma;
      }
      mensaje=proyectos.length ? "" : "inicio.proyectosVacio";
      pintarEstado();
    } catch {
      if(turno!==revision)return;
      lista.replaceChildren();
      huella=null;
      mensaje="inicio.proyectosError";
      pintarEstado();
    }
  }
  addEventListener("focus",actualizar);
  addEventListener("pageshow",actualizar);
  document.addEventListener("visibilitychange",actualizar);
  document.addEventListener(EVENTO_VISTA,actualizar);
  document.addEventListener("apkc:idioma",pintarEstado);
  void actualizar();
}
