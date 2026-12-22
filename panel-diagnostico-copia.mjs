import {crearDiagnosticoVivoCopia} from "./diagnostico-copia.mjs";

const coincide=(a,b)=>!!a&&!!b&&a.proyectoId===b.proyectoId&&a.ruta===b.ruta&&
  a.revision===b.revision&&a.contexto===b.contexto&&a.texto===b.texto;
export function montarDiagnosticoCopia({panel,resumen,estado,lista,obtener,ir}) {
  let ultima=null,resultado=null;
  function limpiar() {
    lista.replaceChildren();
    estado.textContent="";
    resumen.textContent="Diagnóstico local";
    resultado=null;
  }
  function publicar(informe) {
    limpiar();
    if(!informe)return;
    // También valida la instantánea directamente en la UI antes de mostrar
    // y en el momento del clic. El planificador ya descarta las respuestas tardías.
    if(!coincide(ultima,obtener())||informe.ruta!==ultima.ruta||
       informe.revision!==ultima.revision||informe.contexto!==ultima.contexto)return;
    resultado=informe;
    estado.textContent=informe.nota;
    if(informe.estado==="pendiente"){resumen.textContent="Diagnóstico local · comprobando…";return;}
    if(informe.estado==="limitado")resumen.textContent="Diagnóstico local · parcial";
    else resumen.textContent="Diagnóstico local · "+informe.avisos.length+" avisos";
    const fragmento=document.createDocumentFragment();
    for(const aviso of informe.avisos) {
      const li=document.createElement("li"),b=document.createElement("button");
      b.type="button";
      b.textContent="Línea "+aviso.linea+":"+aviso.columna+" · "+aviso.mensaje;
      b.addEventListener("click",()=>{
        if(resultado!==informe||!coincide(ultima,obtener())){
          limpiar();estado.textContent="El texto cambió; espera el siguiente diagnóstico.";return;
        }
        ir(aviso.inicio,aviso.fin);
      });
      li.append(b);fragmento.append(li);
    }
    lista.append(fragmento);
    if(!informe.avisos.length&&informe.estado==="listo")
      estado.textContent="Sin avisos en esta comprobación. "+informe.nota;
  }
  const servicio=crearDiagnosticoVivoCopia({publicar});
  return Object.freeze({
    actualizar() {
      const s=obtener();
      if(!s||! /\.(?:java|xml)$/i.test(s.ruta)) {
        if(ultima){ultima=null;servicio.cancelar();}
        panel.hidden=true;return;
      }
      panel.hidden=false;
      if(coincide(s,ultima))return;
      ultima=s;
      try{servicio.solicitar(s);}
      catch {limpiar();estado.textContent="Diagnóstico local no disponible para este archivo.";}
    },
    pausar() {ultima=null;servicio.cancelar();},
  });
}
