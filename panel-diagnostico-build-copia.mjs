export function montarFallosBuildCopia({panel,lista,nota,navegar}) {
  let actual=null,turno=0,navegacion=0;
  function limpiar() {turno++;actual=null;panel.hidden=true;lista.replaceChildren();nota.textContent="";}
  function mostrar(informe) {
    limpiar();if(!informe?.avisos?.length)return;
    actual=informe; const version=turno;
    panel.hidden=false; panel.open=true;
    nota.textContent="Último intento de compilación. Las ubicaciones pertenecen a la versión guardada que se compiló.";
    for(const x of informe.avisos) {
      const li=document.createElement("li"),label=x.ruta
        ? x.ruta+":"+x.numero+(x.columna?":"+x.columna:"")+" · "+x.mensaje
        : "["+x.fase+"] "+x.mensaje;
      if(x.ruta) {
        const b=document.createElement("button");b.type="button";b.textContent=label;
        b.addEventListener("click",async()=>{
          if(actual!==informe||turno!==version)return;
          const intento=++navegacion;
          const vigente=()=>actual===informe&&turno===version&&navegacion===intento;
          b.disabled=true;
          try {
            const r=await navegar(x,informe,vigente);
            if(vigente())nota.textContent=r;
          } catch {if(vigente())nota.textContent="No se pudo comprobar el archivo de esta compilación.";}
          finally{if(actual===informe&&turno===version)b.disabled=false;}
        });
        li.append(b);
      } else li.textContent=label;
      lista.append(li);
    }
  }
  return Object.freeze({limpiar,mostrar});
}
