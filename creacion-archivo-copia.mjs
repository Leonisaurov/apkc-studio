// Solo fuentes nuevas y explícitas: no ruta arbitraria, no importación de
// archivos, no refactor de rutas ni sobrescritura de documentos guardados.
const IDENT=/^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/;
const RECURSO=/^[a-z][a-z0-9_]{0,47}$/;
const RESERVADAS=new Set(("abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null _ var yield record sealed permits").split(" "));
const idValido=n=>typeof n==="string"&&IDENT.test(n)&&!RESERVADAS.has(n);
const esJava=r=>/^(?:src\/main\/java\/|src\/(?!main\/))(?:(?:[A-Za-z_$][A-Za-z0-9_$]{0,63})\/)*[A-Za-z_$][A-Za-z0-9_$]{0,63}\.java$/.test(r);
const esLayout=r=>/^(?:src\/main\/)?res\/layout\/[a-z][a-z0-9_]{0,47}\.xml$/.test(r);
export const esFuenteNuevaCopia=r=>esJava(r)||esLayout(r);

export function prepararFuenteNueva(paquete,tipo,nombre,rutas) {
  if(typeof paquete!=="string"||paquete.length>200||!paquete.split(".").every(idValido)||
    !Array.isArray(rutas)||rutas.some(r=>typeof r!=="string"))
    throw Error("Paquete o inventario no válido para crear fuentes.");
  let ruta,texto;
  if(tipo==="java") {
    if(!idValido(nombre))throw Error("Escribe un identificador Java válido de hasta 64 caracteres, sin extensión.");
    const plano=rutas.some(r=>/^src\/(?!main\/).*\.(?:java|kt)$/.test(r));
    const gradle=rutas.some(r=>/^src\/main\/java\/.*\.(?:java|kt)$/.test(r));
    if(plano&&gradle)throw Error("El proyecto tiene dos raíces de fuentes Java. No se eligió una automáticamente.");
    const base=(gradle?"src/main/java/":"src/")+paquete.replaceAll(".","/")+"/"+nombre;
    ruta=base+".java";
    if(rutas.includes(base+".kt"))throw Error("Ya hay una fuente Kotlin con ese nombre.");
    texto="package "+paquete+";\n\npublic class "+nombre+" {\n}\n";
  } else if(tipo==="layout") {
    if(typeof nombre!=="string"||!RECURSO.test(nombre))throw Error("Escribe de 1 a 48 letras minúsculas, números o guiones bajos; comienza con letra.");
    const plano=rutas.some(r=>r.startsWith("res/")),gradle=rutas.some(r=>r.startsWith("src/main/res/"));
    if(plano&&gradle)throw Error("El proyecto tiene dos raíces de recursos. No se eligió una automáticamente.");
    const base=gradle?"src/main/res/":"res/";
    if(rutas.some(r=>r.startsWith(base)&&/^layout(?:-|\/)/.test(r.slice(base.length))&&r.split("/").at(-1)===nombre+".xml"))
      throw Error("Ya existe un layout con ese nombre, incluso en otra configuración.");
    ruta=base+"layout/"+nombre+".xml";
    texto='<?xml version="1.0" encoding="utf-8"?>\n<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"\n    android:layout_width="match_parent"\n    android:layout_height="match_parent"\n    android:orientation="vertical">\n</LinearLayout>\n';
  }else throw Error("Solo se admite clase Java o layout XML.");
  if(!esFuenteNuevaCopia(ruta)||rutas.includes(ruta))throw Error("Ya existe el archivo o la ruta no es válida.");
  return Object.freeze({tipo,nombre,ruta,texto});
}

const iguales=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
async function obtener(padre,nombre,tipo="file") {
  try{return await padre[tipo==="file"?"getFileHandle":"getDirectoryHandle"](nombre);}
  catch(e){if(e.name==="NotFoundError")return null;throw e;}
}

// Cliente del candado EXCLUSIVO del proyecto: todos los productores y
// consumidores cooperativos de OPFS comparten ese candado. move() no ofrece
// CAS contra escritores arbitrarios de mismo origen; no es frontera de sandbox.
export async function publicarFuenteNueva({raiz,staging,plan,signal}) {
  const revisar=()=>signal?.throwIfAborted();
  if(!plan||!esFuenteNuevaCopia(plan.ruta)||typeof plan.texto!=="string"||!plan.texto.length||plan.texto.length>2048)
    throw Error("Propuesta de fuente inválida.");
  const bytes=new TextEncoder().encode(plan.texto),partes=plan.ruta.split("/"),nombre=partes.pop();
  // No crear un archivo vacío en la raíz fuente antes de tener contenido.
  // Esta entrada de staging pertenece exclusivamente al generador de
  // plantillas y nunca es visible para build/export. Un cierre abrupto deja
  // como máximo esa plantilla temporal (se reutiliza en el próximo intento).
  revisar();
  const h=await staging.getFileHandle("pendiente-v1",{create:true});
  const limpiarTemporal=async()=>{
    try{
      const actual=await obtener(staging,"pendiente-v1");
      if(actual&&await h.isSameEntry(actual))await staging.removeEntry("pendiente-v1");
    }catch{/* A lo sumo queda la única plantilla reservada, nunca una fuente. */}
  };
  if(typeof h.move!=="function"){
    await limpiarTemporal();
    throw Error("El navegador no admite publicar archivos con movimiento OPFS; no se creó ningún archivo fuente.");
  }
  const leer=async f=>new Uint8Array(await (await f.getFile()).arrayBuffer());
  let w;
  try{
    revisar();w=await h.createWritable();await w.write(bytes);revisar();await w.close();
    if(!iguales(await leer(h),bytes))throw Error("La plantilla temporal no coincide; no se creó el archivo.");
  }catch(e){try{await w?.abort();}catch{}await limpiarTemporal();throw e;}
  const nuevasCarpetas=[];
  let padre=raiz,publicacionIntentada=false;
  try{
    for(const parte of partes){
      revisar();
      let siguiente=await obtener(padre,parte,"directory");
      if(!siguiente){siguiente=await padre.getDirectoryHandle(parte,{create:true});nuevasCarpetas.push({padre,parte,h:siguiente});}
      padre=siguiente;
    }
    revisar();
    // TypeMismatchError (carpeta homónima) también rechaza.
    if(await obtener(padre,nombre))throw Error("Ya existe el archivo; no se reemplazó.");
    revisar();
    publicacionIntentada=true;
    let fallo;
    try{await h.move(padre,nombre);}catch(e){fallo=e;}
    // Tras intentar publicar no asumir que un rechazo significa ausencia
    // de commit; sólo confirmar si identidad y bytes son exactos.
    let destino;
    try{destino=await obtener(padre,nombre);}
    catch(e){throw Error("No se pudo verificar la publicación. Actualiza el inventario antes de reintentar.",{cause:e});}
    if(destino&&await h.isSameEntry(destino)&&iguales(await leer(destino),bytes))return plan.ruta;
    if(!destino){
      publicacionIntentada=false;
      throw fallo??Error("No se publicó el archivo fuente.");
    }
    throw Error("Publicación no verificable: se conservó el destino. Actualiza el inventario antes de reintentar.",{cause:fallo});
  }catch(e){
    // Antes del intento de movimiento podemos limpiar únicamente las
    // carpetas nuevas propias y vacías; nunca borrar entradas existentes.
    if(!publicacionIntentada){
      for(const {padre,parte,h} of nuevasCarpetas.reverse()){
        try{const actual=await obtener(padre,parte,"directory");if(actual&&await h.isSameEntry(actual))await padre.removeEntry(parte);}catch{}
      }
      await limpiarTemporal();
    }
    throw e;
  }
}
