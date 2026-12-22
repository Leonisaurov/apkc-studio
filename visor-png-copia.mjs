// Vista neutral y efímera: la vista no ejecuta contenido del archivo.
export const MAX_BYTES_PNG=8*1024*1024;
const MAX_LADO=4096, MAX_PIXELES=4*1024*1024;
const FIRMA=[137,80,78,71,13,10,26,10];

export function esPng(ruta) { return /\.png$/i.test(ruta); }

// Frontera común para archivos físicos o bytes de una revisión lógica.
// El adaptador valida ámbito e identidad y entrega una captura inmutable;
// el visor sigue siendo el único que interpreta y decodifica PNG.
export function crearLecturaPngGuardado({relativa,abrir}={}){
  if(typeof relativa!=="function"||typeof abrir!=="function")throw new TypeError("Lector PNG incompleto.");
  return async (ruta,signal)=>{
    signal?.throwIfAborted();
    if(!esPng(relativa(ruta)))throw Error("Solo se pueden previsualizar PNG.");
    const recurso=await abrir(ruta,signal);
    signal?.throwIfAborted();
    if(recurso===null)throw Error("La imagen ya no existe.");
    if(recurso instanceof Blob){
      if(recurso.size>MAX_BYTES_PNG)throw Error("La imagen PNG supera 8 MiB.");
      // Un File físico puede invalidarse si el proveedor lo reescribe.
      // Materializar una copia acotada una sola vez para vista y descarga.
      const bytes=await recurso.arrayBuffer();
      signal?.throwIfAborted();
      if(bytes.byteLength!==recurso.size)throw Error("Tamaño PNG no coincide con la captura.");
      return new Blob([bytes],{type:"image/png"});
    }
    if(!(recurso instanceof Uint8Array))throw Error("Bytes de imagen no verificables.");
    if(recurso.byteLength>MAX_BYTES_PNG)throw Error("La imagen PNG supera 8 MiB.");
    return new Blob([recurso],{type:"image/png"});
  };
}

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
  let version=0, copia=null, regreso=null;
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
  function capturarRetorno(){
    if(!regreso)return;
    const t=regreso.elemento;
    // La selección visible puede restaurarse de forma asíncrona tras cerrar
    // el buscador. Tomarla justo ANTES de cerrar el visor, no después de
    // que el navegador haya restituido el foco y colapsado la selección.
    if(!t.isConnected||t.hidden||t.value!==regreso.valor){regreso=null;return;}
    regreso.posicion={inicio:t.selectionStart,fin:t.selectionEnd,direccion:t.selectionDirection,top:t.scrollTop,left:t.scrollLeft};
  }
  cerrar.addEventListener("click",()=>{capturarRetorno();dialogo.close();});
  dialogo.addEventListener("cancel",capturarRetorno);
  dialogo.addEventListener("close",()=>{
    if(dialogo.open)return;
    limpiar();
    const g=regreso;regreso=null;
    if(!g?.posicion||dialogo.ownerDocument.querySelector("dialog[open]"))return;
    const t=g.elemento,p=g.posicion,activo=dialogo.ownerDocument.activeElement;
    if(!t.isConnected||t.hidden||t.disabled||t.value!==g.valor)return;
    // No robar foco a otro control o documento que haya sido seleccionado.
    if(activo!==t&&activo!==dialogo.ownerDocument.body&&!dialogo.contains(activo))return;
    t.focus({preventScroll:true});
    t.setSelectionRange(p.inicio,p.fin,p.direccion);
    t.scrollTop=p.top;t.scrollLeft=p.left;
  });
  return async (ruta,rel,origen)=>{
    if(dialogo.ownerDocument.querySelector("dialog[open]"))return;
    origen?.focus({preventScroll:true});
    regreso=origen?.tagName==="TEXTAREA"?{elemento:origen,valor:origen.value,posicion:null}:null;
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
