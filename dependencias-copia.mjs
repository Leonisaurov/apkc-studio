import {proveedorDependenciasCopia as proveedor} from "./proveedor-dependencias-copia.mjs";
import {leerInventarioDependenciasProyecto,mismaPropuestaDependencias,RUTA_LOCK_DEPS} from "./inventario-dependencias-copia.mjs";
import {planificarActivacionDependencias} from "./plan-activacion-dependencias.mjs";
import {crearCatalogoDependenciasCopia,esActivableCatalogo} from "./catalogo-dependencias-copia.mjs";
const el=id=>document.getElementById(id);
const id=location.hash.slice(1);
const valido=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
const ESTADOS={"sin-ficha":"Sin ficha de procedencia","coincide-legado":"Huella coincide con el registro anterior",
  "coincide-lock":"Huella coincide con el lock","nuevo":"No figura en el lock",
  "cambiado":"Bytes distintos del lock","ausente":"Falta el archivo"};
const estado=el("estado"), lista=el("archivos"), avisos=el("avisos"), filtro=el("filtrar");
const soloLectura=proveedor.escritura!==true;
let control=null, foto=null, fotoCaptura=null, limite=50;
let plan=null, preparacion=null, ocupadoActivacion=false, limiteActivacion=50, procedenciaPlan=null;
let revisionLock=null,ocupadoLock=false,controlLock=null,limiteLock=50;
let indiceCatalogo=null,fichaCatalogo=null,archivoCatalogo=null,controlCatalogo=null,
  ocupadoCatalogo=false,limiteCatalogo=50;
let catalogo=null;
try{if(proveedor.catalogo===true)catalogo=crearCatalogoDependenciasCopia();}catch{/* origen no apto; solo importación local */}
const estadoCatalogo=el("estado-catalogo"), estadoArchivoCatalogo=el("estado-archivo-catalogo");
const seleccion=el("seleccion-dependencias"), estadoActivacion=el("estado-activacion");
if(soloLectura){
  el("modo-dependencias-lectura").hidden=false;
  el("activacion-local").hidden=true;
}
if(proveedor.catalogo!==true)el("catalogo-dependencias").hidden=true;
if(proveedor.modo==="fixture-v2")el("modo-dependencias-versionado").hidden=false;
const texto=(tag,valor)=>{const n=document.createElement(tag);n.textContent=valor;return n;};
function actualizarCatalogo() {
  el("consultar-catalogo").disabled=!valido||!foto||!catalogo||ocupadoCatalogo||ocupadoActivacion||ocupadoLock;
  el("consultar-catalogo").textContent=indiceCatalogo?"Volver a consultar catálogo":"Consultar catálogo";
  el("buscar-catalogo").disabled=ocupadoCatalogo||ocupadoActivacion||ocupadoLock;
  el("modo-catalogo").disabled=el("buscar-catalogo").disabled;
  for(const b of el("lista-catalogo").querySelectorAll("button"))b.disabled=ocupadoCatalogo||ocupadoActivacion||ocupadoLock;
  el("mas-catalogo").disabled=ocupadoCatalogo||ocupadoActivacion||ocupadoLock;
  el("obtener-artefacto-catalogo").disabled=!fichaCatalogo||!!archivoCatalogo||ocupadoCatalogo||ocupadoActivacion||ocupadoLock;
  el("descargar-artefacto-catalogo").disabled=!archivoCatalogo||ocupadoCatalogo||ocupadoActivacion||ocupadoLock;
  el("preparar-catalogo").disabled=!foto||!archivoCatalogo||!esActivableCatalogo(fichaCatalogo)||ocupadoCatalogo||ocupadoActivacion||ocupadoLock;
  el("cerrar-ficha-catalogo").disabled=ocupadoActivacion||ocupadoLock;
  if(!catalogo&&!soloLectura)estadoCatalogo.textContent="El catálogo necesita un origen HTTP(S) propio; la importación local sigue disponible.";
}
function renderCatalogo() {
  const lista=el("lista-catalogo");lista.replaceChildren();
  el("filtros-catalogo").hidden=!indiceCatalogo;
  if(!indiceCatalogo){el("conteo-catalogo").textContent="";return;}
  const filas=catalogo.buscar(indiceCatalogo,el("buscar-catalogo").value,el("modo-catalogo").value);
  for(const a of filas.slice(0,limiteCatalogo)){
    const li=texto("li",""),boton=texto("button",a.coordenada+" · "+a.extension.toUpperCase()+" · "+a.bytes.toLocaleString("es")+" B");
    boton.type="button";boton.dataset.coordenada=a.coordenada;boton.setAttribute("aria-pressed",String(fichaCatalogo===a));
    boton.addEventListener("click",()=>seleccionarFicha(a));
    li.append(boton);lista.append(li);
  }
  el("conteo-catalogo").textContent="Mostrando "+Math.min(filas.length,limiteCatalogo)+" de "+filas.length+
    (filas.length===1?" artefacto.":" artefactos.");
  el("mas-catalogo").hidden=filas.length<=limiteCatalogo;
  actualizarCatalogo();
}
function cerrarFichaCatalogo(devolverFoco=false) {
  const anterior=fichaCatalogo?.coordenada;
  controlCatalogo?.abort();controlCatalogo=null;ocupadoCatalogo=false;
  if(procedenciaPlan){descartarPlan();estadoActivacion.textContent="Selección de catálogo descartada. No se escribió nada.";}
  fichaCatalogo=null;archivoCatalogo=null;
  el("ficha-catalogo").hidden=true;el("descriptor-catalogo").replaceChildren();estadoArchivoCatalogo.textContent="";
  renderCatalogo();actualizarActivacion();
  if(devolverFoco){
    const boton=[...el("lista-catalogo").querySelectorAll("button")].find(b=>b.dataset.coordenada===anterior);
    (boton??el("consultar-catalogo")).focus({preventScroll:true});
  }
}
function seleccionarFicha(a) {
  if(ocupadoCatalogo||ocupadoActivacion||ocupadoLock||!indiceCatalogo||!indiceCatalogo.artefactos.includes(a))return;
  if(fichaCatalogo===a)return;
  cerrarFichaCatalogo();
  fichaCatalogo=a;
  const filas=[
    ["Coordenada exacta",a.coordenada],["Formato",a.extension.toUpperCase()],
    ["Archivo del origen",a.fichero],["Tamaño declarado",a.bytes.toLocaleString("es")+" B"],
    ["SHA-256 declarado",a.sha256],["Proveedor del catálogo",indiceCatalogo.origen],
    ["Proveedor declarado",a.proveedor||"No declarado"],["Fuente declarada",a.fuente||"No declarada"],
    ["Licencia declarada",a.licencia||"No declarada"],["URL de licencia (texto)",a.licencia_url||"No declarada"],
    ["Fecha declarada",a.fecha||"No declarada"],["Fecha del índice",indiceCatalogo.generado||"No declarada"],
    ["Descripción",a.descripcion||"No declarada"],["Transitivas","No verificadas ni resueltas."],
  ];
  if(!esActivableCatalogo(a))filas.push(["Activación",a.extension==="pom"?"POM: descriptor, no activable.":"El archivo supera la cota de 32 MiB del plan de proyecto."]);
  el("descriptor-catalogo").replaceChildren(...filas.flatMap(([k,v])=>[texto("dt",k),texto("dd",v)]));
  estadoArchivoCatalogo.textContent="Ficha declarada por el índice; aún no se han leído ni verificado los bytes.";
  el("ficha-catalogo").hidden=false;renderCatalogo();actualizarCatalogo();
  el("titulo-ficha-catalogo").focus({preventScroll:true});
  el("ficha-catalogo").scrollIntoView({block:"nearest"});
}
el("consultar-catalogo").addEventListener("click",async()=>{
  if(!valido||!foto||!catalogo||ocupadoCatalogo||ocupadoActivacion||ocupadoLock)return;
  cerrarFichaCatalogo();indiceCatalogo=null;limiteCatalogo=50;renderCatalogo();
  const actual=new AbortController();controlCatalogo=actual;ocupadoCatalogo=true;actualizarActivacion();
  estadoCatalogo.textContent="Consultando el índice del propio origen…";
  try{
    const indice=await catalogo.cargar(actual.signal);
    if(controlCatalogo!==actual||actual.signal.aborted)return;
    indiceCatalogo=indice;
    estadoCatalogo.textContent=indice.artefactos.length+" artefactos declarados en el índice. Selecciona una ficha para revisar.";
    renderCatalogo();
  }catch(e){
    if(controlCatalogo===actual&&!actual.signal.aborted)
      estadoCatalogo.textContent="No se pudo consultar el catálogo: "+(e?.message??"error de lectura")+
        ". Sin un índice cargado no se ofrecen artefactos; puedes importar archivos locales.";
  }finally{
    if(controlCatalogo===actual){controlCatalogo=null;ocupadoCatalogo=false;actualizarActivacion();}
  }
});
for(const [idControl,event] of [["buscar-catalogo","input"],["modo-catalogo","change"]])
  el(idControl).addEventListener(event,()=>{limiteCatalogo=50;renderCatalogo();});
el("mas-catalogo").addEventListener("click",()=>{limiteCatalogo+=50;renderCatalogo();});
el("cerrar-ficha-catalogo").addEventListener("click",()=>cerrarFichaCatalogo(true));
el("obtener-artefacto-catalogo").addEventListener("click",async()=>{
  if(!fichaCatalogo||!indiceCatalogo||archivoCatalogo||ocupadoCatalogo||ocupadoActivacion||ocupadoLock)return;
  const actual=new AbortController(),ficha=fichaCatalogo,indice=indiceCatalogo;
  controlCatalogo=actual;ocupadoCatalogo=true;actualizarActivacion();
  estadoArchivoCatalogo.textContent="Obteniendo y comprobando tamaño y SHA-256…";
  try{
    const resultado=await catalogo.obtener(indice,ficha.coordenada,{signal:actual.signal});
    if(controlCatalogo!==actual||actual.signal.aborted||ficha!==fichaCatalogo||indice!==indiceCatalogo)return;
    archivoCatalogo=resultado;
    estadoArchivoCatalogo.textContent=(resultado.fuente==="cache-canonica"?
      "Archivo verificado desde la caché canónica de OPFS.":"Archivo verificado desde el propio origen." )+
      (resultado.estadoCache==="invalido"?" La copia de caché no coincidía y no se usó ni reemplazó.":"")+
      " Está disponible en memoria; no se escribió nada al proyecto ni se creó otra caché."+
      (esActivableCatalogo(ficha)?" Puedes revisar las rutas antes de activar.":" No es activable por este plan de proyecto.");
  }catch(e){
    if(controlCatalogo===actual&&!actual.signal.aborted)
      estadoArchivoCatalogo.textContent="No se obtuvo un archivo verificado: "+(e?.message??"error de lectura")+
      ". No se modificó el proyecto.";
  }finally{
    if(controlCatalogo===actual){controlCatalogo=null;ocupadoCatalogo=false;actualizarActivacion();}
  }
});
el("descargar-artefacto-catalogo").addEventListener("click",()=>{
  if(!archivoCatalogo||ocupadoCatalogo||ocupadoActivacion||ocupadoLock)return;
  const url=URL.createObjectURL(archivoCatalogo.archivo);
  const a=document.createElement("a");a.href=url;a.download=archivoCatalogo.ficha.nombre;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
  estadoArchivoCatalogo.textContent="Descarga del archivo verificado iniciada. No se activó en el proyecto.";
});
el("preparar-catalogo").addEventListener("click",()=>{
  if(!archivoCatalogo||!esActivableCatalogo(fichaCatalogo)||!foto||ocupadoCatalogo||ocupadoActivacion||ocupadoLock)return;
  const aprobado=archivoCatalogo;
  seleccion.value="";
  void prepararPlan(async signal=>{
    const bytes=new Uint8Array(await aprobado.archivo.arrayBuffer());signal.throwIfAborted();
    return [{nombre:aprobado.ficha.nombre,bytes,catalogo:aprobado.procedencia}];
  },aprobado.ficha);
});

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
    if(a.catalogo)detalle.append(texto("p","Artefacto original "+a.catalogo.artefacto.extension.toUpperCase()+" · "+a.catalogo.artefacto.bytes+" B · SHA-256: "+a.catalogo.artefacto.sha256),
      texto("p",a.catalogo.relacion==="identico"?"JAR idéntico al archivo de catálogo.":"Componente de AAR: huella propia distinta de la procedencia del archivo original."));
    li.append(detalle);lista.append(li);
  }
  el("conteo").textContent="Mostrando "+Math.min(limite,filas.length)+" de "+filas.length+" archivos.";
  el("mas").hidden=filas.length<=limite;
}
async function obtener() {
  if(!ocupadoLock)descartarRevisionLock();
  control?.abort();const actual=new AbortController();control=actual;foto=null;fotoCaptura=null;limite=50;
  filtro.disabled=true;el("crear-lock").disabled=true;el("exportar-lock").disabled=true;avisos.replaceChildren();render();actualizarActivacion();
  if(!valido){estado.textContent="Proyecto inválido.";return null;}
  estado.textContent="Leyendo archivos guardados…";
  try {
    const captura=await leerInventarioDependenciasProyecto({id,capturar:proveedor.capturar,signal:actual.signal});
    const resultado=captura.inventario;
    if(control!==actual||actual.signal.aborted)return null;
    foto=resultado;fotoCaptura=captura;el("nombre-proyecto").textContent=captura.identidad.nombre;
    estado.textContent=foto.coincide?"El lock coincide con los archivos guardados.":
      foto.lockPresente?"El lock guardado no coincide o no es válido. Revisa los avisos.":
        "No hay lock guardado. Puedes exportar una propuesta descriptiva.";
    for(const a of foto.avisos)avisos.append(texto("li",a));
    for(const a of foto.inconsistencias)avisos.append(texto("li",a.ruta+": "+ESTADOS[a.estado]));
    seleccion.disabled=ocupadoActivacion; actualizarActivacion();
    filtro.disabled=false;el("crear-lock").disabled=soloLectura||foto.lockPresente||ocupadoActivacion;el("exportar-lock").disabled=false;render();return foto;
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
  if(soloLectura||!foto||foto.lockPresente||ocupadoLock)return;
  const propuesta=foto.propuesta.slice(),revision=fotoCaptura.revision;
  el("crear-lock").disabled=true;el("exportar-lock").disabled=true;el("actualizar").disabled=true;
  try {
    await proveedor.crearLock(id,propuesta,{revision});
    await obtener();
    estado.textContent="Lock guardado en este proyecto. Las dependencias no se modificaron.";
  } catch(e) {
    await obtener();
    estado.textContent=e?.message??"No se pudo guardar el lock.";
  } finally {el("actualizar").disabled=false;}
});
el("exportar-lock").addEventListener("click",async()=>{
  // No descargar un snapshot obsoleto tras una actualización de otra pestaña.
  const antes=fotoCaptura;if(!antes)return;
  const nueva=await obtener();if(!nueva)return;
  if(!mismaPropuestaDependencias(antes,fotoCaptura)) {
    estado.textContent="Los archivos cambiaron. Revisa el inventario actualizado antes de exportar de nuevo.";return;
  }
  // Generar solo metadatos del proyecto: nunca descargar la dependencia por
  // sí misma, ni escribir el lock sobre los archivos guardados.
  const url=URL.createObjectURL(new Blob([nueva.propuesta],{type:"application/json"}));
  const a=document.createElement("a");a.href=url;a.download=RUTA_LOCK_DEPS;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
  estado.textContent="Propuesta exportada; no se modificó el proyecto.";
});
function actualizarRevisionLock() {
  el("revisar-lock").disabled=soloLectura||!foto?.lockPresente||!foto.lockValido||!foto.diferenciasLock?.length||
    ocupadoLock||ocupadoActivacion||ocupadoCatalogo;
  el("confirmar-revision-lock").disabled=soloLectura||!revisionLock||ocupadoLock||ocupadoActivacion||ocupadoCatalogo;
  el("cancelar-revision-lock").disabled=ocupadoLock;
  el("mas-revision-lock").disabled=ocupadoLock;
}
function descartarRevisionLock() {
  revisionLock=null;limiteLock=50;el("revision-lock").hidden=true;
  el("cambios-revision-lock").replaceChildren();actualizarRevisionLock();
}
function mostrarRevisionLock() {
  if(!revisionLock)return;
  const {cambios,hash}=revisionLock;
  const lista=el("cambios-revision-lock");lista.replaceChildren();
  el("resumen-revision-lock").textContent=cambios.length+" cambios. Lock anterior SHA-256: "+hash+
    ". Solo se reemplazará el descriptor si el lock y los archivos guardados siguen coincidiendo con esta revisión.";
  for(const c of cambios.slice(0,limiteLock)){
    const li=texto("li","");li.append(texto("strong",c.ruta+" · "+c.tipo));
    for(const [etiqueta,a] of [["Antes",c.antes],["Después",c.despues]]){
      li.append(texto("p",etiqueta+": "+(a?a.bytes+" B · SHA-256 "+a.sha256+" · "+(a.coordenada??"sin coordenada")+
        " · "+(a.licencia??"sin licencia")+" · "+(a.fuente??"sin fuente")+
        (a.catalogo?" · Artefacto "+a.catalogo.artefacto.sha256+" ("+a.catalogo.relacion+")":""):"ausente")));
    }
    lista.append(li);
  }
  el("mas-revision-lock").hidden=cambios.length<=limiteLock;
  el("revision-lock").hidden=false;actualizarRevisionLock();
}
el("revisar-lock").addEventListener("click",()=>{
  if(el("revisar-lock").disabled||!foto)return;
  revisionLock={hash:foto.lockSha256,revision:fotoCaptura.revision,propuesta:foto.propuesta.slice(),cambios:structuredClone(foto.diferenciasLock)};
  limiteLock=50;mostrarRevisionLock();el("titulo-revision-lock").focus({preventScroll:true});
  el("revision-lock").scrollIntoView({block:"nearest"});
});
el("mas-revision-lock").addEventListener("click",()=>{limiteLock+=50;mostrarRevisionLock();});
el("cancelar-revision-lock").addEventListener("click",()=>{descartarRevisionLock();estado.textContent="Actualización del lock cancelada. No se escribió nada.";});
el("confirmar-revision-lock").addEventListener("click",async()=>{
  if(soloLectura||!revisionLock||ocupadoLock||ocupadoActivacion||ocupadoCatalogo)return;
  const aprobado=revisionLock,actual=new AbortController();controlLock=actual;ocupadoLock=true;actualizarActivacion();
  el("actualizar").disabled=true;el("crear-lock").disabled=true;el("exportar-lock").disabled=true;
  let mensaje;
  try{
    await proveedor.actualizarLock(id,aprobado.propuesta,aprobado.hash,{signal:actual.signal,revision:aprobado.revision});
    mensaje="Lock actualizado tras verificar la revisión. No se modificaron las dependencias.";
  }catch(e){mensaje=e?.message??"No se pudo actualizar el lock.";}
  finally{
    ocupadoLock=false;controlLock=null;descartarRevisionLock();el("actualizar").disabled=false;
    await obtener();actualizarActivacion();estado.textContent=mensaje;
  }
});
function actualizarActivacion() {
  el("preparar-activacion").disabled=soloLectura||!valido||!foto||ocupadoActivacion||ocupadoCatalogo||ocupadoLock||!seleccion.files.length;
  el("confirmar-activacion").disabled=soloLectura||ocupadoActivacion||ocupadoCatalogo||ocupadoLock||!plan||!(plan.nuevos||plan.metadatosNuevos);
  el("cancelar-activacion").disabled=ocupadoActivacion;
  seleccion.disabled=soloLectura||!valido||!foto||ocupadoActivacion||ocupadoCatalogo||ocupadoLock;
  actualizarCatalogo();actualizarRevisionLock();
}
function descartarPlan() {
  preparacion?.abort();preparacion=null;plan=null;procedenciaPlan=null;limiteActivacion=50;
  el("previsualizacion-activacion").hidden=true;el("procedencia-activacion").hidden=true;el("procedencia-activacion").textContent="";
  el("rutas-activacion").replaceChildren();el("avisos-activacion").replaceChildren();
  actualizarActivacion();
}
function mostrarPlan() {
  const listado=el("rutas-activacion");listado.replaceChildren();
  if(!plan)return;
  const procedencia=el("procedencia-activacion");
  procedencia.hidden=!procedenciaPlan;
  procedencia.textContent=procedenciaPlan?"Selección del catálogo: "+procedenciaPlan.coordenada+
    " · archivo original SHA-256 "+procedenciaPlan.sha256+
    ". Cada ruta conserva su huella propia y la procedencia del artefacto cotejado. La licencia es declarada; no se verifican transitivas. El lock se actualiza solo con otra confirmación explícita.":"";
  el("resumen-activacion").textContent=plan.nuevos+" archivos nuevos · "+plan.existentes+" idénticos (sin cambios) · "+
    plan.nuevosBytes.toLocaleString("es")+" B nuevos. Mostrando "+Math.min(plan.archivos.length,limiteActivacion)+" de "+plan.archivos.length+
    ". "+plan.metadatosNuevos+" fichas de procedencia nuevas. "+(plan.lockPresente?"El lock existente se conserva.":"No se crea un lock automáticamente.");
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
async function prepararPlan(cargarFuentes,procedencia=null) {
  if(soloLectura||!valido||!foto||ocupadoActivacion||ocupadoCatalogo||ocupadoLock)return;
  descartarPlan();const actual=new AbortController();preparacion=actual;
  ocupadoActivacion=true;actualizarActivacion();
  el("actualizar").disabled=true;el("crear-lock").disabled=true;el("exportar-lock").disabled=true;
  estadoActivacion.textContent="Preparando rutas y huellas…";
  try{
    const captura=await proveedor.capturar(id,actual.signal);
    const fuentes=await cargarFuentes(actual.signal);
    const nuevo=await planificarActivacionDependencias(captura,fuentes,{signal:actual.signal});
    if(preparacion!==actual||actual.signal.aborted)return;
    plan=nuevo;procedenciaPlan=procedencia;mostrarPlan();
    estadoActivacion.textContent=plan.nuevos||plan.metadatosNuevos?"Vista previa lista. Nada se ha guardado.":"Todo coincide; no hay cambios que realizar.";
    if(procedencia)el("previsualizacion-activacion").scrollIntoView({block:"nearest"});
  }catch(e){if(preparacion===actual&&!actual.signal.aborted)estadoActivacion.textContent=e?.message??"No se pudo preparar la selección.";}
  finally{
    if(preparacion===actual){ocupadoActivacion=false;actualizarActivacion();el("actualizar").disabled=false;
      el("crear-lock").disabled=soloLectura||!foto||foto.lockPresente;el("exportar-lock").disabled=!foto;}
  }
}
el("preparar-activacion").addEventListener("click",()=>{
  if(soloLectura||!valido||!foto||ocupadoActivacion||ocupadoCatalogo||ocupadoLock||!seleccion.files.length)return;
  const archivos=[...seleccion.files];
  void prepararPlan(async signal=>{
    if(archivos.length>9999||archivos.some(a=>!a.size)||archivos.reduce((s,a)=>s+a.size,0)>32*1024*1024)
      throw new Error("Selección vacía o fuera de 32 MiB y 9,999 archivos.");
    const fuentes=[];
    for(const a of archivos){signal.throwIfAborted();fuentes.push({nombre:a.name,bytes:new Uint8Array(await a.arrayBuffer())});}
    return fuentes;
  });
});
el("confirmar-activacion").addEventListener("click",async()=>{
  if(soloLectura||!(plan?.nuevos||plan?.metadatosNuevos)||ocupadoActivacion||ocupadoCatalogo||ocupadoLock)return;
  const aprobado=plan;const actual=new AbortController();preparacion=actual;
  ocupadoActivacion=true;actualizarActivacion();
  el("actualizar").disabled=true;el("crear-lock").disabled=true;el("exportar-lock").disabled=true;
  estadoActivacion.textContent="Verificando el proyecto y guardando solo rutas nuevas…";
  try{
    const r=await proveedor.activar(id,aprobado,{signal:actual.signal});
    estadoActivacion.textContent=r.creadas.length?r.creadas.length+(r.creadas.length===1?" archivo activado.":" archivos activados.")+" No se reemplazó el lock.":
      "Procedencia registrada sin reescribir archivos. No se reemplazó el lock.";
    seleccion.value="";
  }catch(e){
    estadoActivacion.textContent=e?.message??"No se pudo activar la selección.";
  }finally{
    ocupadoActivacion=false;descartarPlan();el("actualizar").disabled=false;await obtener();actualizarActivacion();
  }
});
addEventListener("hashchange",()=>{control?.abort();preparacion?.abort();controlCatalogo?.abort();controlLock?.abort();location.reload();});
addEventListener("pageshow",e=>{
  if(e.persisted&&valido){
    if(ocupadoCatalogo&&controlCatalogo?.signal.aborted){controlCatalogo=null;ocupadoCatalogo=false;
      estadoArchivoCatalogo.textContent="Consulta interrumpida. Vuelve a obtener el archivo.";}
    obtener();
  }
});
addEventListener("pagehide",()=>{control?.abort();preparacion?.abort();controlCatalogo?.abort();controlLock?.abort();});
if(valido)obtener();else{el("actualizar").disabled=true;estado.textContent="Proyecto inválido.";actualizarCatalogo();}
