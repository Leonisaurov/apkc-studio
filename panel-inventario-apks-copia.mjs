// Panel autónomo; el anfitrión sigue siendo dueño de la instancia de Emulator.
// El panel no instala, no reinicia ni da de baja una APK por visualizarla.
export function montarInventarioApksCopia(root,{inventario,abrir,exportar,eliminar,eliminarLote}={}){
  if(!root?.ownerDocument||!inventario?.listar||!inventario?.leerFuente)throw TypeError("Falta el inventario local.");
  const doc=root.ownerDocument,controlador=new AbortController();
  let turno=0,ocupado=false,desmontado=false,lectura=null;
  const n=(tag,text)=>{const e=doc.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
  const panel=n("section");panel.setAttribute("aria-label","Inventario de APK locales");
  const cabecera=n("h2","APK locales"),estado=n("p"),lista=n("ul"),noDisponibles=n("ul");
  estado.setAttribute("role","status");lista.setAttribute("aria-label","APK verificadas");
  noDisponibles.setAttribute("aria-label","No disponibles");
  const actualizar=n("button","Actualizar");actualizar.type="button";
  const seleccionadas=new Map(),borrarLote=n("button","Eliminar seleccionadas (0)");
  borrarLote.type="button";borrarLote.disabled=true;borrarLote.hidden=!eliminarLote;
  panel.append(cabecera,actualizar,borrarLote,estado,lista,noDisponibles);root.append(panel);
  const etiqueta=f=>f.tipo==="compilacion"?"Última compilación de "+f.nombre:
    f.tipo==="importada"?"Importada · "+f.nombre:
    f.origen==="nombre-de-fichero"?"Instalada · identidad sin verificar (nombre del fichero)":"Instalada · "+(f.nombre||f.paquete);
  function estadoLote(){
    borrarLote.disabled=ocupado||seleccionadas.size<2;
    borrarLote.textContent="Eliminar seleccionadas ("+seleccionadas.size+")";
  }
  function desactivar(valor){
    for(const b of panel.querySelectorAll("button[data-accion],input[data-seleccion-importada]"))b.disabled=valor;
    estadoLote();
  }
  async function descargar(dato){
    if(exportar)return exportar(dato,{signal:controlador.signal});
    const URL=doc.defaultView.URL,url=URL.createObjectURL(dato.blob),a=n("a");
    a.href=url;a.download=dato.nombre;a.hidden=true;panel.append(a);a.click();a.remove();
    doc.defaultView.setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async function ejecutar(accion,f,b){
    if(desmontado||ocupado||!b.isConnected||!panel.contains(b))return;
    const actual=turno;ocupado=true;desactivar(true);estado.textContent="Verificando APK…";
    try{
      if(accion==="eliminar"){
        const confirmado=await eliminar(f,{signal:controlador.signal});
        if(confirmado!==false&&!desmontado&&actual===turno)await refrescar();
        return;
      }
      const dato=await inventario.leerFuente(f,{signal:controlador.signal});
      if(desmontado||actual!==turno)return;
      if(accion==="exportar")await descargar(dato);
      else await abrir(dato,f,{signal:controlador.signal});
      if(!desmontado&&actual===turno)estado.textContent=accion==="exportar"?"APK verificada para exportación.":"Solicitud de apertura entregada al anfitrión.";
    }catch{
      if(!desmontado&&actual===turno)estado.textContent="No se pudo usar esa APK. Actualiza el inventario.";
    }finally{ocupado=false;if(!desmontado)desactivar(false);}
  }
  async function ejecutarLote(){
    if(desmontado||ocupado||seleccionadas.size<2)return;
    const actual=turno,fotos=[...seleccionadas.values()];
    ocupado=true;desactivar(true);
    try{
      const confirmado=await eliminarLote(fotos,{signal:controlador.signal});
      if(confirmado!==false&&!desmontado&&actual===turno)await refrescar();
    }catch{
      if(!desmontado&&actual===turno)estado.textContent="No se eliminó el lote. Actualiza el inventario.";
    }finally{ocupado=false;if(!desmontado)desactivar(false);}
  }
  borrarLote.addEventListener("click",()=>void ejecutarLote(),{signal:controlador.signal});
  function pintar(dato){
    seleccionadas.clear();estadoLote();
    lista.replaceChildren();noDisponibles.replaceChildren();
    for(const apk of dato.apks){
      const fila=n("li"),titulo=n("strong",apk.paquete??"Identidad de paquete no verificada");
      fila.dataset.sha=apk.sha256;
      fila.append(titulo,n("p",apk.bytes+" bytes · SHA-256 "+apk.sha256.slice(0,12)));
      if(apk.conflictoMetadatos)fila.append(n("p","Las fuentes discrepan en sus metadatos."));
      for(const f of apk.fuentes){
        const origen=n("div");origen.append(n("span",etiqueta(f)));
        if(eliminarLote&&f.tipo==="importada"){
          const marcar=n("input");marcar.type="checkbox";marcar.dataset.seleccionImportada=f.sha256;
          marcar.setAttribute("aria-label","Seleccionar para eliminar "+f.nombre);
          marcar.disabled=ocupado;
          marcar.addEventListener("change",()=>{
            if(marcar.checked)seleccionadas.set(f.sha256,f);else seleccionadas.delete(f.sha256);
            estadoLote();
          },{signal:controlador.signal});
          origen.append(marcar);
        }
        for(const accion of ["exportar",...(abrir?["abrir"]:[]),...(eliminar&&f.tipo==="importada"?["eliminar"]:[])]){
          const b=n("button",accion==="abrir"?"Abrir":accion==="eliminar"?"Eliminar":"Exportar");b.type="button";b.dataset.accion=accion;
          b.setAttribute("aria-label",b.textContent+" "+etiqueta(f));b.disabled=ocupado;
          b.addEventListener("click",()=>void ejecutar(accion,f,b),{signal:controlador.signal});
          origen.append(b);
        }
        fila.append(origen);
      }
      lista.append(fila);
    }
    for(const f of dato.noDisponibles)noDisponibles.append(n("li",[f.nombre||f.paquete,f.motivo].filter(Boolean).join(" · ")));
    estado.textContent=(dato.apks.length?dato.apks.length+" APK verificadas.":"No hay APK verificadas.")+
      (dato.registro==="no conectado"?" Registro de instaladas no conectado.":dato.registro==="no disponible"?" Registro de instaladas no disponible.":"");
  }
  async function refrescar(){
    if(desmontado)return;
    lectura?.abort();lectura=new AbortController();
    const m=++turno,signal=lectura.signal;
    estado.textContent="Consultando APK locales…";seleccionadas.clear();estadoLote();lista.replaceChildren();noDisponibles.replaceChildren();
    try{const dato=await inventario.listar({signal});if(!desmontado&&m===turno)pintar(dato);}
    catch{if(!desmontado&&m===turno)estado.textContent="No se pudo consultar el inventario.";}
  }
  actualizar.addEventListener("click",()=>void refrescar(),{signal:controlador.signal});
  return Object.freeze({refrescar,desmontar(){
    if(desmontado)return;
    desmontado=true;++turno;lectura?.abort();controlador.abort();panel.remove();
  }});
}
