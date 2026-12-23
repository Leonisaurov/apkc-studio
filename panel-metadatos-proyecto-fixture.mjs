// Laboratorio exclusivamente. Recibe el registro fixture explícitamente;
// no abre bases de datos, crea proyectos ni decide el proveedor de producto.
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const el=(tag,texto)=>{const e=document.createElement(tag);if(texto!==undefined)e.textContent=texto;return e;};
const boton=texto=>{const e=el("button",texto);e.type="button";return e;};
const nombreValido=s=>!!s&&s.length<=120&&!/[\x00-\x1f\x7f]/.test(s);

export function montarPanelMetadatosFixture(root,{registro}={}){
  if(!root||["listarMetadatos","renombrar","cambiarPapelera","seleccionar","duplicar","listar","reanudar"].some(k=>typeof registro?.[k]!=="function"))
    throw Error("Panel de ciclo de vida fixture sin registro.");
  const panel=el("section");panel.className="metadatos-fixture";
  const h=el("h2","Proyectos del laboratorio"),nota=el("p","Sólo proyectos de prueba locales. La papelera conserva archivos y APK.");
  const estado=el("p");estado.setAttribute("role","status");
  const lista=el("ul");lista.setAttribute("aria-label","Proyectos activos");
  const pendientes=el("section"),hPendientes=el("h3","Creaciones pendientes"),listaPendientes=el("ul");
  listaPendientes.setAttribute("aria-label","Creaciones pendientes");pendientes.append(hPendientes,listaPendientes);pendientes.hidden=true;
  const papelera=el("details"),resumen=el("summary","Papelera"),listaPapelera=el("ul");
  listaPapelera.setAttribute("aria-label","Proyectos en papelera");papelera.append(resumen,listaPapelera);
  const actualizarBoton=boton("Actualizar");
  panel.append(h,nota,actualizarBoton,estado,lista,pendientes,papelera);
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
  let turno=0,seleccion=null,ocupado=false,capturando=false,obsoleto=false,desmontado=false;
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
      for(const [accion,texto] of enPapelera?[["restaurar","Restaurar"]]:[["renombrar","Renombrar"],["duplicar","Duplicar"],["mover","Mover a papelera"]]){
        const b=boton(texto);b.dataset.proyecto=id;b.dataset.accion=accion;b.setAttribute("aria-label",texto+" "+nombre);
        b.addEventListener("click",()=>abrir(p,accion),{signal});acciones.append(b);
      }
      li.append(acciones);frag.append(li);
    }
    if(!datos.length)frag.append(el("li",enPapelera?"Papelera vacía.":"No hay proyectos activos."));
    return frag;
  }
  function filasPendientes(datos){
    const frag=document.createDocumentFragment();
    for(const p of datos){
      const {id,nombre}=p.identidad;
      if(!UUID.test(id))throw Error("UUID de creación pendiente no válido.");
      const li=el("li"),texto=el("div"),n=el("strong",nombre),nota=el("small","Captura registrada, todavía no disponible para abrir.");
      texto.append(n,nota);
      const b=boton("Reanudar");b.dataset.proyecto=id;b.dataset.accion="reanudar";b.setAttribute("aria-label","Reanudar "+nombre);
      b.addEventListener("click",()=>abrir(p,"reanudar"),{signal});li.append(texto,b);frag.append(li);
    }
    return frag;
  }
  async function actualizar(mensaje=""){
    const revision=++turno;
    if(mensaje)mensajePendiente=mensaje;
    try{
      const [activos,retirados,registros]=await Promise.all([registro.listarMetadatos(),registro.listarMetadatos({papelera:true}),registro.listar()]);
      if(desmontado||revision!==turno)return;
      const foco=document.activeElement?.dataset;
      const restaurar=panel.contains(document.activeElement)&&foco?.proyecto?{id:foco.proyecto,accion:foco.accion}:null;
      lista.replaceChildren(filas(activos,false));listaPapelera.replaceChildren(filas(retirados,true));
      const idsListos=new Set([...activos,...retirados].map(p=>p.identidad.id));
      const incompletos=registros.filter(p=>p.estado==="pendiente"&&!idsListos.has(p.identidad.id));
      listaPendientes.replaceChildren(filasPendientes(incompletos));pendientes.hidden=!incompletos.length;
      resumen.textContent="Papelera ("+retirados.length+")";
      estado.textContent=mensajePendiente||activos.length+" proyectos activos · "+retirados.length+" en papelera"+(incompletos.length?" · "+incompletos.length+" pendientes de reanudar.":".");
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
      lista.replaceChildren();listaPapelera.replaceChildren();listaPendientes.replaceChildren();pendientes.hidden=true;estado.textContent="No se pudo consultar el registro de laboratorio. Actualiza para reintentar.";
      mensajePendiente="";
      if(focoPendiente&&!dialogo.open){focoPendiente=null;actualizarBoton.focus({preventScroll:true});}
    }}
  }
  async function abrir(p,accion){
    if(ocupado||dialogo.open||desmontado)return;
    // Fotografía de CAS; nunca actualizarla silenciosamente mientras se
    // confirma el diálogo. Duplicar fija también la revisión de fuentes.
    focoPendiente=null;mensajePendiente="";
    const inicial=Object.freeze({id:p.identidad.id,nombre:p.identidad.nombre,revision:p.revision,accion});
    seleccion=inicial;let capturaFinal=null;obsoleto=false;alerta.textContent="";
    const renombrar=accion==="renombrar",duplicar=accion==="duplicar",mover=accion==="mover",reanudar=accion==="reanudar",conNombre=renombrar||duplicar;
    titulo.textContent=renombrar?"Renombrar proyecto":duplicar?"Duplicar proyecto":mover?"Mover a papelera":reanudar?"Reanudar creación":"Restaurar proyecto";
    descripcion.textContent=renombrar?"Cambia únicamente el nombre visible.":duplicar?
      "Duplicar «"+inicial.nombre+"». Consultando revisión de fuentes guardadas…":mover?
      "Mover «"+inicial.nombre+"» a la papelera. Es reversible: no se borrarán archivos, claves ni APK.":reanudar?
      "Reanudar la captura registrada de «"+inicial.nombre+"». No se crearán nuevas copias ni se volverá a leer el origen.":
      "Restaurar «"+inicial.nombre+"» a los proyectos activos.";
    label.hidden=!conNombre;entrada.required=conNombre;entrada.disabled=!conNombre;
    entrada.value=renombrar?inicial.nombre:"";
    confirmar.textContent=renombrar?"Guardar nombre":duplicar?"Duplicar":mover?"Mover a papelera":reanudar?"Reanudar":"Restaurar";
    capturando=duplicar;estadoOcupado(false);dialogo.showModal();(conNombre?entrada:cancelar).focus();
    if(renombrar)entrada.select();
    if(!duplicar)return;
    try{
      const origen=await registro.seleccionar(inicial.id,2);
      if(origen.revisionMetadatos!==inicial.revision||origen.identidad.nombre!==inicial.nombre)throw Error("Selección cambió.");
      const cat=await origen.host.catalogo();
      if(!Number.isSafeInteger(cat.revision)||cat.revision<0||cat.proyecto!==inicial.id)throw Error("Captura obsoleta.");
      if(desmontado||!dialogo.open||seleccion!==inicial)return;
      seleccion=capturaFinal=Object.freeze({...inicial,revisionSnapshot:cat.revision});
      descripcion.textContent="Duplicar «"+inicial.nombre+"» con fuentes guardadas de revisión "+cat.revision+
        ". No se copian borradores, claves ni APK. Introduce un nombre para la nueva copia.";
    }catch(e){
      if(desmontado||!dialogo.open||seleccion!==inicial)return;
      obsoleto=true;alerta.textContent="No se pudo confirmar la revisión guardada del proyecto. Cierra el diálogo y vuelve a intentarlo.";
      cancelar.focus();
    }finally{
      // Si se canceló y reabrió, una respuesta tardía no puede habilitar
      // el botón de confirmación del siguiente diálogo.
      if(!desmontado&&dialogo.open&&(seleccion===inicial||capturaFinal!==null&&seleccion===capturaFinal)){
        capturando=false;estadoOcupado(false);
      }
    }
  }
  function estadoOcupado(valor){ocupado=valor;entrada.readOnly=valor;cancelar.disabled=valor;confirmar.disabled=valor||obsoleto||capturando;form.setAttribute("aria-busy",String(valor||capturando));}
  cancelar.addEventListener("click",()=>{if(!ocupado)dialogo.close();},{signal});
  dialogo.addEventListener("cancel",e=>{if(ocupado)e.preventDefault();},{signal});
  dialogo.addEventListener("close",()=>{
    if(dialogo.open||desmontado)return;
    const previa=seleccion;seleccion=null;capturando=false;
    if(previa)(focoFila(previa.id,previa.accion)||actualizarBoton).focus({preventScroll:true});
  },{signal});
  form.addEventListener("submit",async e=>{
    e.preventDefault();
    if(!e.isTrusted||ocupado||capturando||obsoleto||!seleccion||desmontado)return;
    const p=seleccion,nuevo=entrada.value.trim();
    if((p.accion==="renombrar"||p.accion==="duplicar")&&!nombreValido(nuevo)){alerta.textContent="Introduce un nombre válido de hasta 120 caracteres.";entrada.focus();return;}
    estadoOcupado(true);alerta.textContent="";
    try{
      let creada=null;
      if(p.accion==="duplicar")creada=await registro.duplicar(p.id,{nombre:nuevo,revision:p.revision,nombreEsperado:p.nombre,revisionSnapshot:p.revisionSnapshot});
      else if(p.accion==="reanudar")creada=await registro.reanudar(p.id);
      else if(p.accion==="renombrar")await registro.renombrar(p.id,{nombre:nuevo,revision:p.revision,nombreEsperado:p.nombre});
      else await registro.cambiarPapelera(p.id,{mover:p.accion==="mover",revision:p.revision,nombre:p.nombre});
      if(desmontado)return;
      if(p.accion==="mover")papelera.open=true;
      const accion=creada?"abrir":p.accion==="mover"?"restaurar":p.accion==="restaurar"?"abrir":"renombrar";
      focoPendiente={id:creada?.id??p.id,accion};
      seleccion=null;dialogo.close();
      canal?.postMessage("actualizar");
      await actualizar(creada?"Proyecto «"+creada.nombre+"» disponible.":p.accion==="renombrar"?"Nombre guardado.":p.accion==="mover"?"Proyecto en papelera. Puedes restaurarlo.":"Proyecto restaurado.");
    }catch(e){
      if(desmontado)return;
      obsoleto=true;alerta.textContent=p.accion==="duplicar"||p.accion==="reanudar"?
        "No se confirmó la creación. Cierra el diálogo y revisa los proyectos activos y las creaciones pendientes. Si quedó una captura registrada, usa Reanudar; no inicies otra copia.":
        "No se confirmó el cambio. El proyecto puede haber cambiado en otra pestaña. Cierra el diálogo y vuelve a intentarlo.";
      await actualizar();
    }finally{if(!desmontado){estadoOcupado(false);if(obsoleto&&dialogo.open)cancelar.focus();}}
  },{signal});
  actualizarBoton.addEventListener("click",()=>void actualizar(),{signal});
  addEventListener("focus",()=>void actualizar(),{signal});
  canal?.addEventListener("message",e=>{if(e.data==="actualizar")void actualizar();},{signal});
  void actualizar();
  return Object.freeze({actualizar,dispose(){desmontado=true;++turno;listeners.abort();canal?.close();if(dialogo.open)dialogo.close();panel.remove();}});
}
