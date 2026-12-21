import { MAX_RESULTADOS_ARCHIVOS } from "./inventario-copia.mjs";

// Presenta un índice ya autorizado. El propietario del editor conserva la
// apertura, el foco de código, el visor de PNG y las comprobaciones de OPFS.
export function montarBuscadorArchivos({vista,boton,buscador,consulta,resultados,resumenBusqueda,cancelar,buscar,abrirEntrada}) {
  const doc=buscador.ownerDocument;
  const devolverFoco=origen=>(origen?.isConnected && !origen.disabled ? origen : boton).focus({preventScroll:true});
  let regresoBuscador=null;
  function pintarBusquedaArchivos() {
    const {archivos:encontrados,total:n}=buscar(consulta.value);
    const foco=resultados.contains(doc.activeElement) ? doc.activeElement.dataset.rel : null;
    let conservarFoco;
    const fragmento=doc.createDocumentFragment();
    for(const f of encontrados) {
      const li=doc.createElement("li"), b=doc.createElement("button");
      const nombre=doc.createElement("span"), carpeta=doc.createElement("small");
      b.type="button";
      b.dataset.rel=f.rel;
      if (f.rel===foco) conservarFoco=b;
      nombre.textContent=f.nombre;
      carpeta.textContent=f.carpeta || "Raíz del proyecto";
      b.append(nombre,carpeta);
      b.addEventListener("click",async()=>{
        if(boton.disabled || !buscador.open)return;
        const origen=regresoBuscador;
        regresoBuscador=null;
        buscador.close();
        if(!await abrirEntrada(f,origen)) devolverFoco(origen);
      });
      li.append(b);fragmento.append(li);
    }
    resultados.replaceChildren(fragmento);
    if (foco) (conservarFoco??consulta).focus({preventScroll:true});
    resumenBusqueda.textContent=n===0 ? "No se encontraron archivos." :
      n===1 ? "1 archivo encontrado." :
      n>MAX_RESULTADOS_ARCHIVOS ? "Mostrando "+MAX_RESULTADOS_ARCHIVOS+" de "+n+" archivos. Escribe más para acotar." : n+" archivos encontrados.";
  }
  function mostrarBuscador() {
    if(boton.disabled || doc.querySelector("dialog[open]"))return;
    regresoBuscador=doc.activeElement;
    consulta.value="";
    pintarBusquedaArchivos();
    buscador.showModal();
    consulta.focus();
  }
  boton.addEventListener("click",mostrarBuscador);
  cancelar.addEventListener("click",()=>buscador.close());
  buscador.addEventListener("close",()=>{
    if(buscador.open)return;
    const origen=regresoBuscador;
    regresoBuscador=null;
    if(origen) devolverFoco(origen);
  });
  consulta.addEventListener("input",pintarBusquedaArchivos);
  buscador.addEventListener("keydown",e=>{
    if(e.defaultPrevented || e.isComposing || e.keyCode===229 || e.ctrlKey || e.metaKey || e.altKey)return;
    // Escape cierra el buscador, incluso si la consulta contiene texto.
    if(e.key==="Escape") {e.preventDefault();buscador.close();return;}
    const botones=Array.from(resultados.querySelectorAll("button"));
    const i=botones.indexOf(e.target);
    if(e.target===consulta && e.key==="Enter") {e.preventDefault();botones[0]?.click();return;}
    if(!botones.length || (e.target!==consulta && i<0))return;
    if(e.key==="ArrowDown") {e.preventDefault();botones[Math.min(i+1,botones.length-1)].focus();}
    if(e.key==="ArrowUp" && i>=0) {e.preventDefault();(botones[i-1]??consulta).focus();}
  });
  vista.addEventListener("keydown",e=>{
    if(boton.disabled || e.defaultPrevented || e.isComposing || e.keyCode===229 ||
      e.altKey || e.shiftKey || e.ctrlKey===e.metaKey || e.key.toLowerCase()!=="p" ||
      doc.querySelector("dialog[open]"))return;
    e.preventDefault();mostrarBuscador();
  });
  return Object.freeze({
    actualizar(){ if(buscador.open) pintarBusquedaArchivos(); },
  });
}
