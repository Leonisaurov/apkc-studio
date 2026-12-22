import {previsualizarFormatoJavaCopia,aplicarFormatoJavaCopia} from "./formato-java-copia.mjs";
import {previsualizarFormatoCopia,aplicarFormatoCopia} from "./formato-copia.mjs";

// Mapea una posición cruda de fuente por los cambios ordenados de espacios,
// sin atravesar el contenido que el formateador no ha tocado.
export function posicionFormateada(n,cambios) {
  let delta=0;
  for(const c of cambios) {
    if(n<c.inicio)break;
    if(n<=c.fin) {
      if(n===c.fin)return c.inicio+delta+c.despues.length;
      return c.inicio+delta+Math.min(n-c.inicio,c.despues.length);
    }
    delta+=c.despues.length-(c.fin-c.inicio);
  }
  return n+delta;
}
export function montarFormatoCopia({boton,dialogo,titulo,estado,comparacion,antes,despues,aplicar,cerrar,obtener,insertar,enfocar}) {
  let plan=null,confirmado=false;
  function valido(s) {return !!plan&&!!s&&s.ruta===plan.ruta&&s.revision===plan.revision&&s.texto===plan.texto;}
  function limpiar() {plan=null;comparacion.hidden=true;aplicar.disabled=true;antes.textContent="";despues.textContent="";}
  boton.addEventListener("click",()=>{
    if(boton.disabled||document.querySelector("dialog[open]"))return;
    const s=obtener();if(!s)return;
    limpiar();confirmado=false;
    const java=/\.java$/i.test(s.ruta);
    titulo.textContent="Previsualizar formato "+(java?"Java":"XML");
    plan=java?previsualizarFormatoJavaCopia(s):previsualizarFormatoCopia(s);
    estado.textContent=plan.motivo;
    if(plan.estado==="listo") {
      estado.textContent=plan.cambios.length+" cambios de espacio. "+plan.motivo;
      antes.textContent=plan.texto;despues.textContent=plan.propuesto;
      comparacion.hidden=false;aplicar.disabled=false;
    } else if(plan.estado==="sin-cambios")estado.textContent="El archivo ya tiene este formato.";
    dialogo.showModal();
  });
  aplicar.addEventListener("click",()=>{
    const actual=obtener();
    const nuevo=valido(actual)?(/\.java$/i.test(actual.ruta)
      ?aplicarFormatoJavaCopia(plan,actual):aplicarFormatoCopia(plan,actual)):null;
    if(nuevo===null) {
      limpiar();estado.textContent="El documento cambió o ya no es editable. No se aplicó el formato.";return;
    }
    const cambios=plan.cambios;
    confirmado=true;dialogo.close();insertar(nuevo,cambios);
  });
  cerrar.addEventListener("click",()=>dialogo.close());
  dialogo.addEventListener("close",()=>{
    limpiar();if(!confirmado)enfocar();
  });
  return Object.freeze({actualizar(){
    const s=obtener();
    boton.hidden=!s||!/\.(?:java|xml)$/i.test(s.ruta);
    if(!boton.hidden)boton.textContent=/\.java$/i.test(s.ruta)?"Formato Java":"Formato XML";
    boton.disabled=boton.hidden;
    if(dialogo.open&&!valido(s)) {
      limpiar();estado.textContent="La fuente cambió. Cierra y vuelve a previsualizar.";
    }
  }});
}
