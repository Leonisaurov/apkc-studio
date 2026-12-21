// Vista neutral y efímera: la vista no ejecuta contenido del archivo.
export const MAX_BYTES_PNG=8*1024*1024;
const MAX_LADO=4096, MAX_PIXELES=4*1024*1024;
const FIRMA=[137,80,78,71,13,10,26,10];

export function esPng(ruta) { return /\.png$/i.test(ruta); }

export async function medirPng(archivo) {
  if(archivo.size>MAX_BYTES_PNG)throw new Error("La imagen PNG supera 8 MiB.");
  const cabecera=new Uint8Array(await archivo.slice(0,33).arrayBuffer());
  const v=new DataView(cabecera.buffer);
  if(cabecera.length<33 || !FIRMA.every((b,i)=>cabecera[i]===b) ||
    v.getUint32(8)!==13 || v.getUint32(12)!==0x49484452)
    throw new Error("Este archivo no es un PNG válido.");
  const ancho=v.getUint32(16), alto=v.getUint32(20);
  if(!ancho || !alto || ancho>MAX_LADO || alto>MAX_LADO || ancho*alto>MAX_PIXELES)
    throw new Error("Las dimensiones del PNG superan el límite de la vista previa.");
  return {ancho,alto};
}

export async function decodificarPng(archivo) {
  const {ancho,alto}=await medirPng(archivo);
  let imagen;
  try { imagen=await createImageBitmap(archivo.slice(0,archivo.size,"image/png")); }
  catch { throw new Error("No se pudo decodificar este PNG."); }
  if (imagen.width!==ancho || imagen.height!==alto) {
    imagen.close();
    throw new Error("El PNG no coincide con sus dimensiones declaradas.");
  }
  return imagen;
}

export function crearVisorPng({dialogo,canvas,nombre,estado,cerrar,leer,botonDescarga,descargar,botonRuta,mostrarRuta}) {
  let version=0, copia=null;
  botonDescarga.addEventListener("click",()=>{
    if(!dialogo.open || !copia)return;
    try { descargar(copia.archivo,copia.rel); }
    catch { estado.textContent="No se pudo descargar el PNG guardado."; }
  });
  botonRuta?.addEventListener("click",()=>{
    if(dialogo.open && copia)mostrarRuta(copia.rel,botonRuta);
  });
  function limpiar() {
    version++;copia=null;botonDescarga.disabled=true;
    if(botonRuta)botonRuta.disabled=true;
    canvas.hidden=true;canvas.width=0;canvas.height=0;
  }
  cerrar.addEventListener("click",()=>dialogo.close());
  dialogo.addEventListener("close",()=>{if(!dialogo.open)limpiar();});
  return async (ruta,rel,origen)=>{
    if(dialogo.ownerDocument.querySelector("dialog[open]"))return;
    origen?.focus({preventScroll:true});
    limpiar();
    const v=version;
    nombre.textContent=rel;
    estado.textContent="Abriendo PNG…";
    dialogo.showModal();
    const vigente=()=>dialogo.open && version===v;
    let imagen;
    try {
      const archivo=await leer(ruta);
      if(!vigente())return;
      imagen=await decodificarPng(archivo);
      if(!vigente())return;
      const {width:ancho,height:alto}=imagen;
      canvas.width=ancho;canvas.height=alto;
      canvas.getContext("2d").drawImage(imagen,0,0);
      canvas.hidden=false;
      copia={archivo:archivo.slice(0,archivo.size,"application/octet-stream"),rel};
      botonDescarga.disabled=false;
      if(botonRuta)botonRuta.disabled=false;
      estado.textContent=ancho+" × "+alto+" px · Solo lectura";
    } catch(e) {
      if(vigente())estado.textContent=e?.message || "No se pudo mostrar la imagen.";
    } finally { imagen?.close(); }
  };
}
