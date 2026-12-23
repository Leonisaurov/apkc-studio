// Superficie explícita fuera de #vista: no abre diálogos ni mueve el foco
// durante una recarga, edición, evento remoto o confirmación de IndexedDB.
export function montarPanelBorradoresUuid({estadoGeneral,vista,almacen,recuperar,alResolver,fallo}) {
  const doc=vista.ownerDocument, crear=(tag,texto)=>{const e=doc.createElement(tag);if(texto)e.textContent=texto;return e;};
  const panel=crear("section");panel.id="borradores-privados-copia";
  panel.setAttribute("aria-label","Borradores privados");
  const status=crear("p");status.id="estado-borradores-privados";status.setAttribute("role","status");status.tabIndex=-1;
  const lista=crear("ul");lista.id="recuperar-borradores-copia";lista.setAttribute("aria-label","Borradores recuperables");
  const aviso=crear("p");aviso.setAttribute("role","status");
  const ayuda=crear("p","Revisa las copias privadas antes de editar. Recuperar sólo restaura un borrador sin guardar; nunca modifica las fuentes guardadas.");
  const reintentar=crear("button","Reintentar respaldo privado");reintentar.type="button";reintentar.hidden=true;
  reintentar.addEventListener("click",()=>almacen?.reintentar());
  panel.append(status,reintentar,ayuda,lista,aviso);estadoGeneral.after(panel);
  let ocupado=false;
  const estado=x=>{
    if(fallo){status.textContent="Respaldo privado no disponible. Los borradores no están protegidos ante recarga.";return;}
    const texto=x.estado==="error"?"No se confirmó el respaldo privado: "+x.error:
      x.estado==="pendiente"?"Confirmando respaldo privado…":
      x.pendientes?"Hay "+x.pendientes+" borrador(es) privado(s) recuperable(s).":
      x.confirmados?"Borrador privado confirmado. Aún no se guardó en el proyecto.":"Sin borradores privados pendientes.";
    if(status.textContent!==texto)status.textContent=texto;
    status.dataset.estado=x.estado;
    reintentar.hidden=x.estado!=="error";
  };
  function mostrar(foco=false){
    const pendientes=almacen?.recuperables()??[];
    vista.inert=pendientes.length>0;
    ayuda.hidden=lista.hidden=!pendientes.length;
    lista.replaceChildren();
    for(const d of pendientes){
      const nombre=d.ruta.split("/").slice(3).join("/");
      const li=crear("li"),titulo=crear("p",nombre);
      const botones=crear("p");botones.className="acciones-copia";
      const ver=crear("button","Ver copia privada");ver.type="button";
      const aplicar=crear("button","Recuperar borrador");aplicar.type="button";
      const descartar=crear("button","Descartar copia privada");descartar.type="button";
      for(const b of [ver,aplicar,descartar])b.setAttribute("aria-label",b.textContent+": "+nombre);
      const detalle=crear("textarea");detalle.readOnly=true;detalle.rows=5;detalle.hidden=true;
      detalle.setAttribute("aria-label","Contenido privado: "+nombre);
      detalle.spellcheck=false;detalle.autocomplete="off";
      detalle.value=d.texto;
      ver.addEventListener("click",()=>{detalle.hidden=!detalle.hidden;ver.setAttribute("aria-expanded",String(!detalle.hidden));});
      ver.setAttribute("aria-expanded","false");
      for(const [b,accion] of [[aplicar,()=>recuperar(d)],[descartar,()=>almacen.descartar(d.ruta)]]){
        b.addEventListener("click",async()=>{
          if(ocupado)return;ocupado=true;aviso.textContent="";
          for(const control of lista.querySelectorAll("button"))control.disabled=true;
          try{await accion();mostrar(true);alResolver?.();}
          catch(e){aviso.textContent=e?.message||"No se pudo resolver la copia privada.";detalle.hidden=false;ver.setAttribute("aria-expanded","true");}
          finally{
            ocupado=false;for(const control of lista.querySelectorAll("button"))control.disabled=false;
          }
        });
      }
      botones.append(ver,aplicar,descartar);li.append(titulo,botones,detalle);lista.append(li);
    }
    if(foco)(lista.querySelector("button")??status).focus({preventScroll:true});
  }
  if(fallo)estado({});mostrar();
  return Object.freeze({estado,mostrar});
}
