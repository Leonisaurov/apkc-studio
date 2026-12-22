// Sólo laboratorio. La revisión de selección es irrevocable: un restore
// permite volver a seleccionar la misma UUID, no revivir el handle antiguo.
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export function vigenciaSeleccionFixture(actual,{id,revision,identidad}={}){
  if(!actual)return "ausente";
  if(actual.identidad?.id!==id||actual.proveedor!=="v2"||
    actual.estado!=="listo"||typeof actual.papelera!=="boolean"||
    !Number.isSafeInteger(actual.revision)||actual.revision<revision)return "no-verificable";
  if(identidad&&(actual.identidad.package!==identidad.package||actual.identidad.root!==identidad.root||
      actual.identidad.creadoEn!==identidad.creadoEn||JSON.stringify(actual.identidad.build)!==JSON.stringify(identidad.build)))return "no-verificable";
  if(actual.papelera)return "papelera";
  if(actual.revision===revision&&identidad&&JSON.stringify(actual.identidad)!==JSON.stringify(identidad))return "no-verificable";
  return actual.revision===revision?"vigente":"obsoleta";
}
const texto=Object.freeze({
  ausente:"El proyecto ya no está registrado. No se abrirá otro proveedor.",
  "no-verificable":"No se pudo verificar el registro de este proyecto. No se abrirá otro proveedor.",
  papelera:"Este proyecto está en papelera. Restáuralo desde la lista de proyectos de laboratorio.",
  obsoleta:"La selección de este proyecto cambió. Puedes volver a abrir exactamente esta copia.",
});
export function montarRecuperacionSeleccionFixture({montaje,registro,id,revision,identidad,alInvalidar}={}){
  if(!montaje||!UUID.test(id??"")||!Number.isSafeInteger(revision)||revision<0||identidad?.id!==id||
    typeof registro?.consultarMetadatos!=="function"||typeof registro?.seleccionar!=="function"||typeof alInvalidar!=="function")
      throw Error("Recuperación fixture sin selección explícita.");
  const panel=document.createElement("section");panel.className="acciones-copia";panel.hidden=true;
  const aviso=document.createElement("p");aviso.setAttribute("role","alert");
  const nota=document.createElement("p");nota.textContent="Esta ventana conserva lo que estabas editando, pero ya no puede guardar en el proyecto. Los borradores no se trasladan automáticamente: copia manualmente el texto antes de cerrar esta pestaña.";
  const consultar=document.createElement("button");consultar.type="button";consultar.textContent="Actualizar estado";
  const reabrir=document.createElement("a");reabrir.href="./editor-copia.html#"+id;reabrir.target="_blank";reabrir.rel="noopener";
  reabrir.textContent="Reabrir esta misma copia (nueva pestaña)";reabrir.hidden=true;
  panel.append(aviso,nota,consultar,reabrir);montaje.append(panel);
  const listeners=new AbortController(),{signal}=listeners;
  const canal=typeof BroadcastChannel==="function"?new BroadcastChannel("fixture-v2:metadatos-ui"):null;
  let obsoleta=false,turno=0,disposed=false;
  async function revisar(){
    const n=++turno;
    let estado;
    try{const actual=await registro.consultarMetadatos(id);estado=vigenciaSeleccionFixture(actual,{id,revision,identidad});}
    catch{estado="no-verificable";}
    if(disposed||n!==turno)return;
    if(estado==="vigente"&&!obsoleta)return;
    // Aunque luego el registro vuelva a activo, esta selección ya venció.
    if(!obsoleta){obsoleta=true;try{alInvalidar();}catch{}}
    panel.hidden=false;
    aviso.textContent=texto[estado]||texto.obsoleta;reabrir.hidden=true;
    if(estado==="obsoleta"||estado==="vigente"){
      try{
        const nueva=await registro.seleccionar(id,2); // lee y verifica catálogo, no promueve
        if(disposed||n!==turno)return;
        if(nueva?.identidad?.id===id&&nueva.proveedor==="v2"&&vigenciaSeleccionFixture({
          identidad:nueva.identidad,revision:nueva.revisionMetadatos,estado:"listo",proveedor:"v2",papelera:false,
        },{id,revision,identidad})!=="no-verificable")reabrir.hidden=false;
      }catch{if(!disposed&&n===turno)aviso.textContent=texto["no-verificable"];}
    }
  }
  consultar.addEventListener("click",()=>void revisar(),{signal});
  addEventListener("focus",()=>void revisar(),{signal});
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)void revisar();},{signal});
  canal?.addEventListener("message",e=>{if(e.data==="actualizar")void revisar();},{signal});
  void revisar();
  return Object.freeze({revisar,dispose(){disposed=true;++turno;listeners.abort();canal?.close();panel.remove();}});
}
