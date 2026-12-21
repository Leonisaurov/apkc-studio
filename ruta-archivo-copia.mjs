// El visor y el editor entregan la ruta relativa ya validada por su inventario.
export function montarRutaArchivo({dialogo,campo,estado,copiar,cerrar}) {
  let apertura=0;
  cerrar.addEventListener("click",()=>dialogo.close());
  dialogo.addEventListener("close",()=>{
    if(!dialogo.open){apertura++;campo.value="";estado.textContent="";}
  });
  copiar.addEventListener("click",async()=>{
    if(!dialogo.open || copiar.disabled)return;
    const version=apertura, ruta=campo.value;
    copiar.disabled=true;
    try {
      await navigator.clipboard.writeText(ruta);
      if(dialogo.open && version===apertura)estado.textContent="Ruta relativa copiada.";
    } catch {
      if(dialogo.open && version===apertura) {
        estado.textContent="No se pudo acceder al portapapeles. La ruta está seleccionada para copiarla.";
        campo.focus({preventScroll:true});
        campo.select();
      }
    } finally {
      if(dialogo.open && version===apertura)copiar.disabled=false;
    }
  });
  return (ruta,origen)=>{
    if(!ruta || dialogo.open)return;
    apertura++;
    copiar.disabled=false;
    estado.textContent="";
    campo.value=ruta;
    origen?.focus({preventScroll:true});
    dialogo.showModal();
    campo.focus({preventScroll:true});
    campo.select();
  };
}
