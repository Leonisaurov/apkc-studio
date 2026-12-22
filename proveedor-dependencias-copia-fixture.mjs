// Sólo el servidor de pruebas puede sustituir el módulo de producto.
// No se distribuye ni selecciona por parámetro de URL.
import {abrirRegistroNuevosV2Fixture} from "./registro-proyectos-v2-fixture.mjs";
import {crearSelectorProveedorProyecto} from "./selector-proveedor-proyecto.mjs";
import {capturarLecturaMapaFixture} from "./lectura-mapa-fixture.mjs";
import {inspeccionarCopiaGuardada} from "./migracion-proyectos.mjs";
import {revalidarActivacionDependencias} from "./plan-activacion-dependencias.mjs";
import {planificarEscrituraLock} from "./inventario-dependencias-copia.mjs";
import {nombreCanalProyecto} from "./documentos-proyecto.mjs";
import {revisionConHuella} from "./documentos-adaptador.mjs";
const prohibido=()=>{throw Error("Proveedor legacy no disponible en el laboratorio.");};
async function abrir(id){
  const registro=abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:a=>a.version===1&&a.espacio==="apkc-registro-nuevos-v2-fixture-v1"});
  const seleccionar=crearSelectorProveedorProyecto({
    leerLegacy:async()=>null,abrirLegacy:prohibido,
    leerVersionado:p=>registro.consultar(p),
    abrirVersionado:r=>registro.seleccionar(r.identidad.id,r.versionLector),
    permitirVersionado:"laboratorio",
  });
  return seleccionar(id);
}
async function capturar({identidad,host},signal){
  signal?.throwIfAborted();
  const cap=await capturarLecturaMapaFixture(host,identidad);
  const {huella}=await inspeccionarCopiaGuardada({fs:cap.fs,identidad});
  const entradas=await cap.fuentesVerificadas(huella);
  signal?.throwIfAborted();
  if(!await cap.sigueVigente())throw Error("La revisión de dependencias cambió.");
  return Object.freeze({identidad,revision:cap.revision,entradas,sigueVigente:cap.sigueVigente});
}
function avisar(id,recibo,cambios){
  // El canal notifica, no escribe ni repone borradores. DocumentStore relee
  // bajo su candado y conserva un conflicto dirty cuando cambia el lock.
  try{
    const canal=new BroadcastChannel("fixture-v2:"+nombreCanalProyecto(id)),dec=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
    try{
      for(const {nueva} of recibo.cambios){
        if(!/\.json$/.test(nueva.ruta))continue;
        const x=cambios.find(c=>c.ruta===nueva.ruta);
        canal.postMessage({tipo:"guardado",proyectoId:id,origen:"lote-deps-"+recibo.operacion,
          ruta:"/proyectos/"+id+"/"+nueva.ruta,revision:revisionConHuella(nueva.blob,dec.decode(x.datos))});
      }
    }finally{canal.close();}
  }catch{/* notificación best effort, commit durable */}
  try{const c=new BroadcastChannel("fixture-v2:"+id+"/inventario");c.postMessage("inventario actualizado");c.close();}catch{}
}
async function conLote(id,signal,preparar){
  const proyecto=await abrir(id);
  return navigator.locks.request("fixture-v2:documentos:"+id,{mode:"exclusive",...(signal?{signal}:{})},async lock=>{
    if(!lock)throw Error("Candado de dependencias no confirmado.");
    const captura=await capturar(proyecto,signal),{cambios,respuesta}=await preparar(captura);
    if(!cambios.length)return respuesta;
    if(!await captura.sigueVigente())throw Error("La revisión de dependencias cambió.");
    const operacion=crypto.randomUUID();
    // Un rechazo antes del commit no toca nada. Si la transacción se confirmó,
    // el recibo es durable y reapertura consulta el catálogo íntegro.
    const recibo=await proyecto.host.aplicarLote({revision:captura.revision,cambios,operacion,signal});
    avisar(id,recibo,cambios);
    return respuesta;
  });
}
export const proveedorDependenciasCopia=Object.freeze({
  escritura:true,catalogo:false,modo:"fixture-v2",
  async capturar(id,signal){return capturar(await abrir(id),signal);},
  async crearLock(id,propuesta,{signal,revision}={}){
    return conLote(id,signal,async cap=>{
      if(revision!==cap.revision)throw Error("La revisión del proyecto cambió; vuelve a revisar el lock.");
      return {cambios:[await planificarEscrituraLock(cap.entradas,propuesta,null,{signal})],respuesta:true};
    });
  },
  async actualizarLock(id,propuesta,hashAnterior,{signal,revision}={}){
    if(typeof hashAnterior!=="string"||!(/^[a-f0-9]{64}$/).test(hashAnterior))throw Error("Revisión de lock inválida.");
    return conLote(id,signal,async cap=>{
      if(revision!==cap.revision)throw Error("La revisión del proyecto cambió; vuelve a revisar el lock.");
      return {cambios:[await planificarEscrituraLock(cap.entradas,propuesta,hashAnterior,{signal})],respuesta:true};
    });
  },
  async activar(id,plan,{signal}={}){
    if(plan?.proyectoId!==id)throw Error("La selección pertenece a otro proyecto.");
    return conLote(id,signal,async cap=>{
      const q=await revalidarActivacionDependencias(plan,cap,{signal});
      const cambios=q.crear.map(f=>({ruta:f.ruta,anterior:null,datos:f.bytes}));
      if(q.legado)cambios.push({ruta:q.legado.ruta,anterior:q.legado.anterior,datos:q.legado.bytes});
      return {cambios,respuesta:{creadas:q.crear.map(f=>f.ruta),existentes:plan.existentes,registroActualizado:!!q.legado}};
    });
  },
});
