// An explicit, project-scoped SDK selection. Read-only list and CAS are supplied
// by the authoritative provider, never inferred from UI state or file names.
export function montarAjustesSdkCopia({boton,dialogo,actual,selector,confirmar,cancelar,estado,puerta,listar,cambiar,alCambiar}) {
  let sesion=null,ocupado=false;
  const habilitar=()=>{ confirmar.disabled=ocupado||!sesion?.ajuste||!selector.value||!sesion.opciones?.some(o=>o.descriptorId===selector.value&&o.seleccionable&&o.api!==sesion.ajuste.compileSdk); };
  function limpiar(){selector.replaceChildren(new Option("Elige una API de compilación instalada",""));selector.disabled=true;actual.textContent="";confirmar.disabled=true;}
  function cerrar(){
    if(ocupado)return;sesion?.control.abort();sesion=null;
    if(dialogo.open)dialogo.close();limpiar();if(boton.isConnected)boton.focus({preventScroll:true});
  }
  async function abrir(){
    if(!puerta()||dialogo.open||document.querySelector("dialog[open]"))return;
    const control=new AbortController(),s={control,ajuste:null,opciones:null};sesion=s;limpiar();estado.textContent="Comprobando los SDK locales…";dialogo.showModal();
    try{
      const r=await listar({signal:control.signal});
      if(sesion!==s||!dialogo.open||control.signal.aborted)return;
      s.ajuste=r.ajuste;s.opciones=r.opciones;
      actual.textContent=`API actual ${r.ajuste.compileSdk} · minSdk ${r.ajuste.minSdk} · targetSdk ${r.ajuste.targetSdk}`;
      for(const o of r.opciones){const misma=o.api===r.ajuste.compileSdk;
        const texto=`API ${o.api} · ${o.proveedor} · ${o.revision} · ${misma?"API actual":o.motivo||o.estado}`;
        const opcion=new Option(texto,o.descriptorId);opcion.disabled=misma||!o.seleccionable;selector.append(opcion);
      }
      selector.disabled=false;estado.textContent=r.opciones.some(o=>o.seleccionable&&o.api!==r.ajuste.compileSdk)?"El cambio se aplica sólo a este proyecto. No modifica el manifiesto ni descarga archivos.":"No hay otra API compatible con un SDK instalado y verificado.";
    }catch(e){if(sesion===s&&!control.signal.aborted)estado.textContent=e?.message||"No se pudieron consultar los SDK.";}
    finally{if(sesion===s)habilitar();}
  }
  boton.addEventListener("click",()=>void abrir());cancelar.addEventListener("click",cerrar);dialogo.addEventListener("cancel",e=>{e.preventDefault();cerrar();});selector.addEventListener("change",habilitar);
  confirmar.addEventListener("click",async()=>{
    const s=sesion,elegido=selector.value;if(ocupado||confirmar.disabled||!s?.ajuste||!puerta())return;
    const opcion=s.opciones.find(o=>o.descriptorId===elegido&&o.seleccionable&&o.api!==s.ajuste.compileSdk);if(!opcion)return;
    ocupado=true;cancelar.disabled=true;selector.disabled=true;habilitar();estado.textContent="Verificando y guardando el ajuste…";
    try{const r=await cambiar({esperado:s.ajuste,descriptorId:elegido,signal:s.control.signal});
      if(sesion!==s)throw Error("Se perdió la sesión de ajustes.");
      await alCambiar(r,elegido);ocupado=false;cerrar();
    }catch(e){estado.textContent=e?.message||"No se pudo cambiar la API. Vuelve a abrir el panel para revisar su estado.";s.ajuste=null;}
    finally{ocupado=false;cancelar.disabled=false;if(sesion===s)habilitar();}
  });
}
