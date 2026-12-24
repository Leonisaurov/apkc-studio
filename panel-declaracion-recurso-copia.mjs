export function montarDeclaracionRecurso({boton,dialogo,lista,estado,cerrar,obtener,capturar,navegar}) {
  let control=null, elegido=false;
  const vigente=c=>control===c&&!c.signal.aborted&&dialogo.open;
  function error(e){estado.textContent=e?.message||"No se pudo comprobar la referencia.";}
  boton.addEventListener("click",async()=>{
    if(boton.disabled||document.querySelector("dialog[open]"))return;
    const origen=obtener(); if(!origen)return;
    const c=control=new AbortController();elegido=false;
    lista.replaceChildren();estado.textContent="Comprobando referencia local…";dialogo.showModal();
    try{
      const plan=await capturar(origen,c.signal);
      if(!vigente(c))return;
      const java=typeof plan.ref.contexto==="string";
      if(!plan.coincidencias.length){estado.textContent="No hay una declaración local de "+plan.ref.literal+(java?". Búsqueda sintáctica, no semántica.":".");return;}
      estado.textContent=plan.ref.literal+(java?" · Coincidencia local por nombre cualificado (aproximación sintáctica).":" · Elige una declaración; no se resuelve la variante automáticamente.");
      for(const d of plan.coincidencias){
        const li=document.createElement("li"),b=document.createElement("button");
        b.type="button";b.textContent=d.rel;
        b.addEventListener("click",async()=>{
          if(!vigente(c)||b.disabled)return;
          for(const x of lista.querySelectorAll("button"))x.disabled=true;
          try{
            const enfocar=await navegar(origen,plan,d,c.signal,()=>vigente(c));
            if(!vigente(c))return;
            elegido=true;dialogo.close();enfocar();
          }catch(e){if(vigente(c))error(e);}
        });
        li.append(b);lista.append(li);
      }
    }catch(e){if(vigente(c))error(e);}
  });
  cerrar.addEventListener("click",()=>dialogo.close());
  dialogo.addEventListener("close",()=>{
    if(dialogo.open)return;
    control?.abort();control=null;
    if(!elegido&&!boton.disabled)boton.focus({preventScroll:true});
  });
  return {actualizar(){const disabled=!obtener();if(boton.disabled!==disabled)boton.disabled=disabled;}};
}
