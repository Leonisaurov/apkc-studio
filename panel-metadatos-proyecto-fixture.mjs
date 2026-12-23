// Laboratorio exclusivamente. Recibe el registro fixture explícitamente;
// no abre bases de datos, crea proyectos ni decide el proveedor de producto.
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const el=(tag,texto)=>{const e=document.createElement(tag);if(texto!==undefined)e.textContent=texto;return e;};
const boton=texto=>{const e=el("button",texto);e.type="button";return e;};
const nombreValido=s=>!!s&&s.length<=120&&!/[\x00-\x1f\x7f]/.test(s);

export function montarPanelMetadatosFixture(root,{registro}={}){
  if(!root||["listarMetadatos","renombrar","cambiarPapelera"].some(k=>typeof registro?.[k]!=="function"))
    throw Error("Panel de ciclo de vida fixture sin registro.");
  const panel=el("section");panel.className="metadatos-fixture";
  const h=el("h2","Proyectos del laboratorio"),nota=el("p","Sólo proyectos de prueba locales. La papelera conserva archivos y APK.");
  const estado=el("p");estado.setAttribute("role","status");
  const lista=el("ul");lista.setAttribute("aria-label","Proyectos activos");
  const papelera=el("details"),resumen=el("summary","Papelera"),listaPapelera=el("ul");
  listaPapelera.setAttribute("aria-label","Proyectos en papelera");papelera.append(resumen,listaPapelera);
  const actualizarBoton=boton("Actualizar");
  panel.append(h,nota,actualizarBoton,estado,lista,papelera);
  const dialogo=el("dialog"),form=el("form"),titulo=el("h3"),descripcion=el("p"),label=el("label","Nombre del proyecto");
  const entrada=el("input");entrada.type="text";entrada.maxLength=120;entrada.required=true;label.append(entrada);
  const alerta=el("p");alerta.setAttribute("role","alert");const acciones=el("div");acciones.className="acciones-fixture";
  const cancelar=boton("Cancelar"),confirmar=el("button");confirmar.type="submit";
  acciones.append(cancelar,confirmar);form.append(titulo,descripcion,label,alerta,acciones);dialogo.append(form);
  const prefijo="metadatos-fixture-"+crypto.randomUUID();
  titulo.id=prefijo+"-titulo";dialogo.setAttribute("aria-labelledby",titulo.id);
  descripcion.id=prefijo+"-descripcion";dialogo.setAttribute("aria-describedby",descripcion.id);
  panel.append(dialogo);root.append(panel);
  const listeners=new AbortController(),{signal}=listeners;
  const canal=typeof BroadcastChannel==="function"?new BroadcastChannel("fixture-v2:metadatos-ui"):null;
  let turno=0,seleccion=null,ocupado=false,obsoleto=false,desmontado=false;
  // La intención de foco pertenece a la operación confirmada, no al turno
  // asíncrono de consulta que puede quedar obsoleto por otra notificación.
  let focoPendiente=null,mensajePendiente="";
  const focoFila=(id,accion)=>[...panel.querySelectorAll("[data-proyecto][data-accion]")].find(e=>e.dataset.proyecto===id&&e.dataset.accion===accion);
  function filas(datos,enPapelera){
    const frag=document.createDocumentFragment();
    for(const p of datos){
      const {id,nombre,package:paquete}=p.identidad;
      if(!UUID.test(id))throw Error("UUID de proyecto no válido.");
      const li=el("li"),datos=el("div"),n=el(enPapelera?"strong":"a",nombre),small=el("small",paquete);
      if(!enPapelera){n.href="./editor-copia.html#"+id;n.target="_blank";n.rel="noopener";n.dataset.proyecto=id;n.dataset.accion="abrir";}
      datos.append(n,small);li.append(datos);
      const acciones=el("div");acciones.className="acciones-fixture";
      for(const [accion,texto] of enPapelera?[["restaurar","Restaurar"]]:[["renombrar","Renombrar"],["mover","Mover a papelera"]]){
        const b=boton(texto);b.dataset.proyecto=id;b.dataset.accion=accion;b.setAttribute("aria-label",texto+" "+nombre);
        b.addEventListener("click",()=>abrir(p,accion),{signal});acciones.append(b);
      }
      li.append(acciones);frag.append(li);
    }
    if(!datos.length)frag.append(el("li",enPapelera?"Papelera vacía.":"No hay proyectos activos."));
    return frag;
  }
  async function actualizar(mensaje=""){
    const revision=++turno;
    if(mensaje)mensajePendiente=mensaje;
    try{
      const [activos,retirados]=await Promise.all([registro.listarMetadatos(),registro.listarMetadatos({papelera:true})]);
      if(desmontado||revision!==turno)return;
      const foco=document.activeElement?.dataset;
      const restaurar=panel.contains(document.activeElement)&&foco?.proyecto?{id:foco.proyecto,accion:foco.accion}:null;
      lista.replaceChildren(filas(activos,false));listaPapelera.replaceChildren(filas(retirados,true));
      resumen.textContent="Papelera ("+retirados.length+")";
      estado.textContent=mensajePendiente||activos.length+" proyectos activos · "+retirados.length+" en papelera.";
      mensajePendiente="";
      if(!dialogo.open){
        const destino=focoPendiente??restaurar;
        focoPendiente=null;
        if(destino){
          const objetivo=focoFila(destino.id,destino.accion);
          // El usuario puede haber cerrado Papelera entretanto. No enfocar
          // un control oculto ni un UUID que ya no se encuentre.
          (objetivo?.getClientRects().length?objetivo:objetivo?resumen:actualizarBoton).focus({preventScroll:true});
        }
      }
    }catch(e){if(!desmontado&&revision===turno){
      lista.replaceChildren();listaPapelera.replaceChildren();estado.textContent="No se pudo consultar el registro de laboratorio. Actualiza para reintentar.";
      mensajePendiente="";
      if(focoPendiente&&!dialogo.open){focoPendiente=null;actualizarBoton.focus({preventScroll:true});}
    }}
  }
  function abrir(p,accion){
    if(ocupado||dialogo.open||desmontado)return;
    // Fotografía de CAS, nunca se actualiza silenciosamente con la fila
    // nueva mientras la persona llena/acepta el diálogo.
    focoPendiente=null;mensajePendiente="";
    seleccion=Object.freeze({id:p.identidad.id,nombre:p.identidad.nombre,revision:p.revision,accion});
    obsoleto=false;alerta.textContent="";
    const renombrar=accion==="renombrar",mover=accion==="mover";
    titulo.textContent=renombrar?"Renombrar proyecto":mover?"Mover a papelera":"Restaurar proyecto";
    descripcion.textContent=renombrar?"Cambia únicamente el nombre visible.":mover?
      "Mover «"+seleccion.nombre+"» a la papelera. Es reversible: no se borrarán archivos, claves ni APK.":
      "Restaurar «"+seleccion.nombre+"» a los proyectos activos.";
    label.hidden=!renombrar;entrada.required=renombrar;entrada.disabled=!renombrar;
    entrada.value=renombrar?seleccion.nombre:"";
    confirmar.textContent=renombrar?"Guardar nombre":mover?"Mover a papelera":"Restaurar";
    confirmar.disabled=false;dialogo.showModal();(renombrar?entrada:cancelar).focus();
    if(renombrar)entrada.select();
  }
  function estadoOcupado(valor){ocupado=valor;entrada.readOnly=valor;cancelar.disabled=valor;confirmar.disabled=valor||obsoleto;form.setAttribute("aria-busy",String(valor));}
  cancelar.addEventListener("click",()=>{if(!ocupado)dialogo.close();},{signal});
  dialogo.addEventListener("cancel",e=>{if(ocupado)e.preventDefault();},{signal});
  dialogo.addEventListener("close",()=>{
    if(dialogo.open||desmontado)return;
    const previa=seleccion;seleccion=null;
    if(previa)(focoFila(previa.id,previa.accion)||actualizarBoton).focus({preventScroll:true});
  },{signal});
  form.addEventListener("submit",async e=>{
    e.preventDefault();
    if(!e.isTrusted||ocupado||obsoleto||!seleccion||desmontado)return;
    const p=seleccion,nuevo=entrada.value.trim();
    if(p.accion==="renombrar"&&!nombreValido(nuevo)){alerta.textContent="Introduce un nombre válido de hasta 120 caracteres.";entrada.focus();return;}
    estadoOcupado(true);alerta.textContent="";
    try{
      if(p.accion==="renombrar")await registro.renombrar(p.id,{nombre:nuevo,revision:p.revision,nombreEsperado:p.nombre});
      else await registro.cambiarPapelera(p.id,{mover:p.accion==="mover",revision:p.revision,nombre:p.nombre});
      if(desmontado)return;
      if(p.accion==="mover")papelera.open=true;
      const accion=p.accion==="mover"?"restaurar":p.accion==="restaurar"?"abrir":"renombrar";
      focoPendiente={id:p.id,accion};
      seleccion=null;dialogo.close();
      canal?.postMessage("actualizar");
      await actualizar(p.accion==="renombrar"?"Nombre guardado.":p.accion==="mover"?"Proyecto en papelera. Puedes restaurarlo.":"Proyecto restaurado.");
    }catch(e){
      if(desmontado)return;
      obsoleto=true;alerta.textContent="No se confirmó el cambio. El proyecto puede haber cambiado en otra pestaña. Cierra el diálogo y vuelve a intentarlo.";
      await actualizar();
    }finally{if(!desmontado){estadoOcupado(false);if(obsoleto&&dialogo.open)cancelar.focus();}}
  },{signal});
  actualizarBoton.addEventListener("click",()=>void actualizar(),{signal});
  addEventListener("focus",()=>void actualizar(),{signal});
  canal?.addEventListener("message",e=>{if(e.data==="actualizar")void actualizar();},{signal});
  void actualizar();
  return Object.freeze({actualizar,dispose(){desmontado=true;++turno;listeners.abort();canal?.close();if(dialogo.open)dialogo.close();panel.remove();}});
}
