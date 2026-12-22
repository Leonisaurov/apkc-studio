import {capturarFuentesGuardadas,crearLockDependenciasCopia,activarDependenciasCopia} from "./proyecto-editable-opfs.mjs";
import {inventariarDependencias,RUTA_LOCK_DEPS} from "./inventario-dependencias-copia.mjs";
import {planificarActivacionDependencias} from "./plan-activacion-dependencias.mjs";
const el=id=>document.getElementById(id);
const id=location.hash.slice(1);
const valido=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
const ESTADOS={"sin-ficha":"Sin ficha de procedencia","coincide-legado":"Huella coincide con el registro anterior",
  "coincide-lock":"Huella coincide con el lock","nuevo":"No figura en el lock",
  "cambiado":"Bytes distintos del lock","ausente":"Falta el archivo"};
const estado=el("estado"), lista=el("archivos"), avisos=el("avisos"), filtro=el("filtrar");
let control=null, foto=null, limite=50;
let plan=null, preparacion=null, ocupadoActivacion=false, limiteActivacion=50;
const seleccion=el("seleccion-dependencias"), estadoActivacion=el("estado-activacion");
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
    seleccion.disabled=ocupadoActivacion; actualizarActivacion();
    filtro.disabled=false;el("crear-lock").disabled=foto.lockPresente||ocupadoActivacion;el("exportar-lock").disabled=false;render();return foto;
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
function actualizarActivacion() {
  el("preparar-activacion").disabled=!valido||!foto||ocupadoActivacion||!seleccion.files.length;
  el("confirmar-activacion").disabled=ocupadoActivacion||!plan||!plan.nuevos;
  el("cancelar-activacion").disabled=ocupadoActivacion;
  seleccion.disabled=!valido||!foto||ocupadoActivacion;
}
function descartarPlan() {
  preparacion?.abort();preparacion=null;plan=null;limiteActivacion=50;
  el("previsualizacion-activacion").hidden=true;
  el("rutas-activacion").replaceChildren();el("avisos-activacion").replaceChildren();
  actualizarActivacion();
}
function mostrarPlan() {
  const listado=el("rutas-activacion");listado.replaceChildren();
  if(!plan)return;
  el("resumen-activacion").textContent=plan.nuevos+" archivos nuevos · "+plan.existentes+" idénticos (sin cambios) · "+
    plan.nuevosBytes.toLocaleString("es")+" B nuevos. Mostrando "+Math.min(plan.archivos.length,limiteActivacion)+" de "+plan.archivos.length+
    ". "+(plan.lockPresente?"El lock existente se conserva.":"No se crea un lock automáticamente.");
  for(const f of plan.archivos.slice(0,limiteActivacion)) {
    const li=texto("li","");
    li.append(texto("strong",f.ruta),texto("p",(f.estado==="crear"?"Crear":"Ya existe: no se escribe")+" · "+f.bytes.toLocaleString("es")+" B"),
      texto("p","SHA-256: "+f.sha256),texto("p","Origen: "+f.origen));listado.append(li);
  }
  el("avisos-activacion").replaceChildren(...plan.avisos.slice(0,50).map(a=>texto("li",a)));
  if(plan.avisos.length>50)el("avisos-activacion").append(texto("li","Otros "+(plan.avisos.length-50)+" avisos."));
  el("mas-activacion").hidden=plan.archivos.length<=limiteActivacion;
  el("previsualizacion-activacion").hidden=false;actualizarActivacion();
}
seleccion.addEventListener("change",()=>{descartarPlan();estadoActivacion.textContent="";actualizarActivacion();});
el("mas-activacion").addEventListener("click",()=>{limiteActivacion+=50;mostrarPlan();});
el("cancelar-activacion").addEventListener("click",()=>{
  descartarPlan();seleccion.value="";estadoActivacion.textContent="Selección descartada. No se escribió nada.";actualizarActivacion();
});
el("preparar-activacion").addEventListener("click",async()=>{
  if(!valido||!foto||ocupadoActivacion||!seleccion.files.length)return;
  descartarPlan();const actual=new AbortController();preparacion=actual;
  ocupadoActivacion=true;actualizarActivacion();
  el("actualizar").disabled=true;el("crear-lock").disabled=true;el("exportar-lock").disabled=true;
  estadoActivacion.textContent="Preparando rutas y huellas…";
  try{
    const archivos=[...seleccion.files];
    if(archivos.length>9999||archivos.some(a=>!a.size)||archivos.reduce((s,a)=>s+a.size,0)>32*1024*1024)
      throw new Error("Selección vacía o fuera de 32 MiB y 9,999 archivos.");
    const captura=await capturarFuentesGuardadas(id,actual.signal);
    const fuentes=[];
    for(const a of archivos){actual.signal.throwIfAborted();fuentes.push({nombre:a.name,bytes:new Uint8Array(await a.arrayBuffer())});}
    const nuevo=await planificarActivacionDependencias(captura,fuentes,{signal:actual.signal});
    if(preparacion!==actual||actual.signal.aborted)return;
    plan=nuevo;mostrarPlan();
    estadoActivacion.textContent=plan.nuevos?"Vista previa lista. Nada se ha guardado.":"Todo coincide; no hay cambios que realizar.";
  }catch(e){if(preparacion===actual&&!actual.signal.aborted)estadoActivacion.textContent=e?.message??"No se pudo preparar la selección.";}
  finally{
    if(preparacion===actual){ocupadoActivacion=false;actualizarActivacion();el("actualizar").disabled=false;
      el("crear-lock").disabled=!foto||foto.lockPresente;el("exportar-lock").disabled=!foto;}
  }
});
el("confirmar-activacion").addEventListener("click",async()=>{
  if(!plan?.nuevos||ocupadoActivacion)return;
  const aprobado=plan;const actual=new AbortController();preparacion=actual;
  ocupadoActivacion=true;actualizarActivacion();
  el("actualizar").disabled=true;el("crear-lock").disabled=true;el("exportar-lock").disabled=true;
  estadoActivacion.textContent="Verificando el proyecto y guardando solo rutas nuevas…";
  try{
    const r=await activarDependenciasCopia(id,aprobado,{signal:actual.signal});
    estadoActivacion.textContent=r.creadas.length+(r.creadas.length===1?" archivo activado.":" archivos activados.")+" No se reemplazó el lock.";
    seleccion.value="";
  }catch(e){
    estadoActivacion.textContent=e?.message??"No se pudo activar la selección.";
  }finally{
    ocupadoActivacion=false;descartarPlan();el("actualizar").disabled=false;await obtener();actualizarActivacion();
  }
});
addEventListener("hashchange",()=>{control?.abort();preparacion?.abort();location.reload();});
addEventListener("pageshow",e=>{if(e.persisted&&valido)obtener();});
addEventListener("pagehide",()=>{control?.abort();preparacion?.abort();});
if(valido)obtener();else{el("actualizar").disabled=true;estado.textContent="Proyecto inválido.";}
