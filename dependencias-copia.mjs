import {capturarFuentesGuardadas,crearLockDependenciasCopia} from "./proyecto-editable-opfs.mjs";
import {inventariarDependencias,RUTA_LOCK_DEPS} from "./inventario-dependencias-copia.mjs";
const el=id=>document.getElementById(id);
const id=location.hash.slice(1);
const valido=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
const ESTADOS={"sin-ficha":"Sin ficha de procedencia","coincide-legado":"Huella coincide con el registro anterior",
  "coincide-lock":"Huella coincide con el lock","nuevo":"No figura en el lock",
  "cambiado":"Bytes distintos del lock","ausente":"Falta el archivo"};
const estado=el("estado"), lista=el("archivos"), avisos=el("avisos"), filtro=el("filtrar");
let control=null, foto=null, limite=50;
const texto=(tag,valor)=>{const n=document.createElement(tag);n.textContent=valor;return n;};
function render() {
  lista.replaceChildren();
  const q=filtro.value.trim().toLowerCase();
  const filas=(foto?.archivos??[]).filter(a=>[a.ruta,a.tipo,a.coordenada??""].some(x=>x.toLowerCase().includes(q)));
  for(const a of filas.slice(0,limite)) {
    const li=document.createElement("li"), detalle=document.createElement("details");
    const titulo=texto("summary",a.ruta+" · "+a.tipo+" · "+a.bytes.toLocaleString("es")+" B");
    detalle.append(titulo,texto("p",ESTADOS[a.estado]??a.estado),texto("p","SHA-256: "+a.sha256),
      texto("p","Coordenada declarada: "+(a.coordenada??"desconocida")),
      texto("p","Fuente declarada: "+(a.fuente??"desconocida")),
      texto("p","Licencia declarada: "+(a.licencia??"sin declarar")),
      texto("p","Transitivas declaradas: "+(a.transitivas?.join(", ")??"no verificadas")));
    li.append(detalle);lista.append(li);
  }
  el("conteo").textContent="Mostrando "+Math.min(limite,filas.length)+" de "+filas.length+" archivos.";
  el("mas").hidden=filas.length<=limite;
}
async function obtener() {
  control?.abort();const actual=new AbortController();control=actual;foto=null;limite=50;
  filtro.disabled=true;el("crear-lock").disabled=true;el("exportar-lock").disabled=true;avisos.replaceChildren();render();
  if(!valido){estado.textContent="Proyecto inválido.";return null;}
  estado.textContent="Leyendo archivos guardados…";
  try {
    const captura=await capturarFuentesGuardadas(id,actual.signal);
    const resultado=await inventariarDependencias(captura.entradas,{signal:actual.signal});
    if(control!==actual||actual.signal.aborted)return null;
    foto=resultado;el("nombre-proyecto").textContent=captura.identidad.nombre;
    estado.textContent=foto.coincide?"El lock coincide con los archivos guardados.":
      foto.lockPresente?"El lock guardado no coincide o no es válido. Revisa los avisos.":
        "No hay lock guardado. Puedes exportar una propuesta descriptiva.";
    for(const a of foto.avisos)avisos.append(texto("li",a));
    for(const a of foto.inconsistencias)avisos.append(texto("li",a.ruta+": "+ESTADOS[a.estado]));
    filtro.disabled=false;el("crear-lock").disabled=foto.lockPresente;el("exportar-lock").disabled=false;render();return foto;
  }catch(e) {
    if(control===actual&&!actual.signal.aborted)estado.textContent="No se pudo leer el proyecto: "+(e?.message??"error de lectura");
    return null;
  }
}
if(valido) {el("volver").href="./editor-copia.html#"+id;el("volver").textContent="Volver al editor";}
el("actualizar").addEventListener("click",obtener);
filtro.addEventListener("input",()=>{limite=50;render();});
el("mas").addEventListener("click",()=>{limite+=50;render();});
el("crear-lock").addEventListener("click",async()=>{
  if(!foto||foto.lockPresente)return;
  const propuesta=foto.propuesta.slice();
  el("crear-lock").disabled=true;el("exportar-lock").disabled=true;el("actualizar").disabled=true;
  try {
    await crearLockDependenciasCopia(id,propuesta);
    await obtener();
    estado.textContent="Lock guardado en este proyecto. Las dependencias no se modificaron.";
  } catch(e) {
    await obtener();
    estado.textContent=e?.message??"No se pudo guardar el lock.";
  } finally {el("actualizar").disabled=false;}
});
el("exportar-lock").addEventListener("click",async()=>{
  // No descargar un snapshot obsoleto tras una actualización de otra pestaña.
  const antes=foto?.propuesta;if(!antes)return;
  const nueva=await obtener();if(!nueva)return;
  if(antes.length!==nueva.propuesta.length||!antes.every((b,i)=>b===nueva.propuesta[i])) {
    estado.textContent="Los archivos cambiaron. Revisa el inventario actualizado antes de exportar de nuevo.";return;
  }
  // Generar solo metadatos del proyecto: nunca descargar la dependencia por
  // sí misma, ni escribir el lock sobre los archivos guardados.
  const url=URL.createObjectURL(new Blob([nueva.propuesta],{type:"application/json"}));
  const a=document.createElement("a");a.href=url;a.download=RUTA_LOCK_DEPS;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
  estado.textContent="Propuesta exportada; no se modificó el proyecto.";
});
addEventListener("hashchange",()=>{control?.abort();location.reload();});
addEventListener("pageshow",e=>{if(e.persisted&&valido)obtener();});
addEventListener("pagehide",()=>control?.abort());
if(valido)obtener();else{el("actualizar").disabled=true;estado.textContent="Proyecto inválido.";}
