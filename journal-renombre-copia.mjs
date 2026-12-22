// Contrato preparatorio. Deliberadamente NO publica, mueve ni borra ningún
// archivo del proyecto. Solo revalida y guarda una copia de respaldo en un
// staging privado con journal duradero. No montar en UI hasta disponer de
// commit/rollback recuperable y coordinación de DocumentStore entre ventanas.
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const SHA=/^[a-f0-9]{64}$/;
const MAX_BYTES=8*1024*1024;
const ESTADOS=new Set(["preparado","respaldo-verificado","cancelando","cancelado"]);
const PLANES=new WeakMap();
const campos=["version","proyecto","operacion","origen","destino","bytes","sha256","estado"];
const protegidos=new Set(["AndroidManifest.xml","deps.lock.json","deps.importado.json","project.json"]);
function error(mensaje){return new Error(mensaje);}
function exigirId(id){if(typeof id!=="string"||!UUID.test(id))throw error("Identidad UUID inválida.");return id;}
function partes(ruta){
  if(typeof ruta!=="string"||ruta.length>512)throw error("Ruta no válida.");
  const p=ruta.split("/");
  if(!p.length||p.some(v=>!v||v==="."||v===".."||v.length>255||/[\\\u0000-\u001f\u007f]/.test(v))||
     ["build","jar","lib",".git",".apkc","sdk","deps","llaves"].includes(p[0])||
     p.includes("__deps")||p.some(v=>v.startsWith(".apkc-"))||protegidos.has(p.at(-1)))throw error("Ruta reservada o fuera del alcance.");
  return p;
}
// Reutilizadas por un anfitrión, sin perder la validación en cada frontera.
export const partesRutaRenombre = ruta => Object.freeze(partes(ruta));
function validarRutas(origen,destino){
  const a=partes(origen),b=partes(destino);
  if(origen===destino||a.length!==b.length||a.slice(0,-1).join("/")!==b.slice(0,-1).join("/"))
    throw error("Solo se prepara un cambio de nombre en el mismo directorio.");
}
function normalizar(r){
  if(!r||typeof r!=="object"||Object.keys(r).length!==campos.length||!campos.every(k=>Object.hasOwn(r,k))||
     r.version!==1||!ESTADOS.has(r.estado)||typeof r.sha256!=="string"||!SHA.test(r.sha256)||
     !Number.isSafeInteger(r.bytes)||r.bytes<0||r.bytes>MAX_BYTES)throw error("Journal inválido.");
  exigirId(r.proyecto);exigirId(r.operacion);
  if(r.proyecto===r.operacion)throw error("Identidad de operación inválida.");
  validarRutas(r.origen,r.destino);
  return Object.freeze(Object.fromEntries(campos.map(k=>[k,r[k]])));
}
export const validarRegistroRenombre=normalizar;
const mismo=(a,b)=>campos.every(k=>a?.[k]===b?.[k]);
function marca(r){
  // No se obtiene la propiedad del respaldo de su nombre ni de una bolsa de
  // bytes iguales: debe coincidir una marca duradera de la operación completa.
  return JSON.stringify({version:r.version,propietario:"renombre-copia-staging",proyecto:r.proyecto,
    operacion:r.operacion,origen:r.origen,destino:r.destino,bytes:r.bytes,sha256:r.sha256});
}
export const marcaRespaldoRenombre = r => marca(normalizar(r));
async function sha(bytes){
  const d=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  return Array.from(d,b=>b.toString(16).padStart(2,"0")).join("");
}
async function coincide(bytes,r){
  return bytes instanceof Uint8Array && bytes.byteLength===r.bytes && await sha(bytes)===r.sha256;
}
const resultado=(estado,r)=>Object.freeze({estado,registro:r});
function exigirFunciones(a,nombres){
  if(!a||nombres.some(n=>typeof a[n]!=="function"))throw error("Adaptador de journal incompleto.");
}
const leerFunciones=["conCandadoProyecto","validarProyecto","leerEntrada","estadoDocumentos","leerRegistro","leerStaging"];
const escribirFunciones=["crearRegistroExclusivo","actualizarRegistroCAS","crearStagingExclusivo","retirarStagingPropio"];
async function bajoCandado(a,proyecto,usar){
  exigirId(proyecto);exigirFunciones(a,leerFunciones);
  // El anfitrión debe utilizar el MISMO candado exclusivo UUID que guardados,
  // exportación, mutaciones y papelera. No se simula exclusión con una mera cola.
  return a.conCandadoProyecto(proyecto,async()=>{
    if(await a.validarProyecto(proyecto)!==true)throw error("Proyecto no disponible.");
    return usar();
  });
}
async function documentosLibres(a,p,o,d){
  // Antes de un futuro movimiento el huésped necesita una guardia de todas
  // las ventanas. Un estado desconocido no se toma por documento limpio.
  const estados=await a.estadoDocumentos(p,[o,d]);
  if(!Array.isArray(estados)||estados.length!==2)return false;
  return [o,d].every(ruta=>estados.filter(x=>x?.ruta===ruta).length===1&&
    estados.some(x=>x?.ruta===ruta&&x.conocido===true&&x.abierto===false&&
      x.sucio===false&&x.conflicto===false&&x.guardando===false));
}
async function entrada(a,p,ruta){
  const e=await a.leerEntrada(p,ruta);
  if(e===null)return null;
  if(e?.tipo==="directorio")return Object.freeze({tipo:"directorio"});
  if(e?.tipo!=="archivo"||!(e.bytes instanceof Uint8Array)||e.bytes.byteLength>MAX_BYTES)
    throw error("Entrada no verificable o demasiado grande (8 MiB).");
  return Object.freeze({tipo:"archivo",bytes:e.bytes.slice()});
}
async function leerRegistro(a,p,op){
  exigirId(p);exigirId(op);
  const bruto=await a.leerRegistro(p,op);
  if(bruto===null)return null;
  const r=normalizar(bruto);
  if(r.proyecto!==p||r.operacion!==op)throw error("Journal de otra operación.");
  return r;
}
async function etapas(a,r){
  const origen=await entrada(a,r.proyecto,r.origen);
  const destino=await entrada(a,r.proyecto,r.destino);
  const libre=await documentosLibres(a,r.proyecto,r.origen,r.destino);
  if(await a.validarProyecto(r.proyecto)!==true)return {estado:"proyecto-cambio"};
  if(destino!==null)return {estado:"colision-destino"};
  if(origen?.tipo!=="archivo"||!await coincide(origen.bytes,r))return {estado:"origen-cambio"};
  if(!libre)return {estado:"documentos-ocupados"};
  return {estado:"listo",bytes:origen.bytes};
}
async function inspeccionStaging(a,r){
  const s=await a.leerStaging(r.proyecto,r.operacion);
  if(s===null)return "ausente";
  if(s?.marca!==marca(r)||!(s.bytes instanceof Uint8Array))return "ajeno";
  if(!await coincide(s.bytes,r))return "corrupto";
  return "propio";
}
async function actualizar(a,r,estado){
  const siguiente=normalizar({...r,estado});
  if(await a.actualizarRegistroCAS(r.proyecto,r.operacion,r,siguiente)!==true)
    throw error("Journal cambió o no pudo confirmarse; conservar.");
  const leido=await leerRegistro(a,r.proyecto,r.operacion);
  if(!mismo(leido,siguiente))throw error("Estado de journal no verificable; conservar.");
  return leido;
}
export async function revisarRenombreArchivo({proyecto,origen,destino,operacion=crypto.randomUUID()}={},a){
  exigirId(proyecto);exigirId(operacion);validarRutas(origen,destino);
  if(operacion===proyecto)throw error("La operación no puede ser el proyecto.");
  return bajoCandado(a,proyecto,async()=>{
    const o=await entrada(a,proyecto,origen),d=await entrada(a,proyecto,destino);
    if(o?.tipo!=="archivo"||d!==null||!await documentosLibres(a,proyecto,origen,destino))
      throw error("Origen no verificable, destino ocupado o documentos abiertos/desconocidos.");
    const r=normalizar({version:1,proyecto,operacion,origen,destino,bytes:o.bytes.byteLength,
      sha256:await sha(o.bytes),estado:"preparado"});
    if(await leerRegistro(a,proyecto,operacion)!==null||await inspeccionStaging(a,r)!=="ausente")
      throw error("Identidad de operación ocupada.");
    PLANES.set(r,a);
    return r;
  });
}
export async function prepararRespaldoRenombre(plan,a){
  if(PLANES.get(plan)!==a)throw error("Falta una revisión auténtica para este anfitrión.");
  exigirFunciones(a,escribirFunciones);
  return bajoCandado(a,plan.proyecto,async()=>{
    if(await leerRegistro(a,plan.proyecto,plan.operacion)!==null||await inspeccionStaging(a,plan)!=="ausente")
      throw error("Operación ya existe; inspecciona su journal.");
    const e=await etapas(a,plan);
    if(e.estado!=="listo")return resultado(e.estado,plan);
    // No se crea el respaldo hasta confirmar intención durable y exclusiva.
    if(await a.crearRegistroExclusivo(plan.proyecto,plan.operacion,plan)!==true)
      throw error("No se confirmó el journal; no se creó respaldo.");
    const r=await leerRegistro(a,plan.proyecto,plan.operacion);
    if(!mismo(r,plan))throw error("Journal inicial no verificable; conservar.");
    return continuarBajoCandado(a,r);
  });
}
async function continuarBajoCandado(a,r){
  if(r.estado==="respaldo-verificado"){
    const e=await etapas(a,r);if(e.estado!=="listo")return resultado(e.estado,r);
    const s=await inspeccionStaging(a,r);
    return resultado(s==="propio"?"solo-respaldo-verificado":s==="ausente"?"respaldo-perdido":"respaldo-"+s,r);
  }
  if(r.estado!=="preparado")return resultado("fase-no-preparable",r);
  let e=await etapas(a,r);if(e.estado!=="listo")return resultado(e.estado,r);
  let s=await inspeccionStaging(a,r);
  if(s==="ausente"){
    // El adaptador real aún debe probar creación exclusiva y marca duradera
    // fuera del árbol de proyecto. No se interpreta create:true como exclusión.
    if(await a.crearStagingExclusivo(r.proyecto,r.operacion,marca(r),e.bytes.slice())!==true)
      throw error("Respaldo no confirmado; inspecciona el journal.");
    s=await inspeccionStaging(a,r);
  }
  if(s!=="propio")return resultado("respaldo-"+s,r);
  e=await etapas(a,r);if(e.estado!=="listo")return resultado(e.estado,r);
  const listo=await actualizar(a,r,"respaldo-verificado");
  return resultado("solo-respaldo-verificado",listo);
}
export async function continuarRespaldoRenombre(proyecto,operacion,a){
  exigirFunciones(a,escribirFunciones);
  return bajoCandado(a,proyecto,async()=>{
    const r=await leerRegistro(a,proyecto,operacion);
    if(!r)return resultado("sin-journal",null);
    return continuarBajoCandado(a,r);
  });
}
// Inspección no destructiva. Incluso un respaldo verificado NO significa que
// se haya publicado el destino o retirado el origen.
export async function inspeccionarJournalRenombre(proyecto,operacion,a){
  return bajoCandado(a,proyecto,async()=>{
    const r=await leerRegistro(a,proyecto,operacion);
    if(!r)return resultado("sin-journal",null);
    const e=await etapas(a,r);if(e.estado!=="listo")return resultado(e.estado,r);
    const s=await inspeccionStaging(a,r);
    if(s==="ajeno"||s==="corrupto")return resultado("respaldo-"+s,r);
    if(r.estado==="cancelado")return resultado(s==="ausente"?"cancelado":"cancelacion-inconsistente",r);
    if(r.estado==="cancelando")return resultado("cancelacion-pendiente",r);
    if(r.estado==="preparado")return resultado(s==="propio"?"respaldo-confirmable":"respaldo-pendiente",r);
    return resultado(s==="propio"?"solo-respaldo-verificado":"respaldo-perdido",r);
  });
}
// Rollback SOLO del staging. Nunca quita un origen, destino o datos ajenos.
// Una copia de seguridad puede ser la única recuperación si el origen cambió;
// por eso ni siquiera el staging propio se elimina en ese caso.
export async function cancelarRespaldoRenombre(proyecto,operacion,a){
  exigirFunciones(a,escribirFunciones);
  return bajoCandado(a,proyecto,async()=>{
    let r=await leerRegistro(a,proyecto,operacion);
    if(!r)return resultado("sin-journal",null);
    let e=await etapas(a,r);if(e.estado!=="listo")return resultado(e.estado,r);
    let s=await inspeccionStaging(a,r);
    if(s==="ajeno"||s==="corrupto")return resultado("respaldo-"+s,r);
    if(r.estado==="cancelado")return resultado(s==="ausente"?"cancelado":"cancelacion-inconsistente",r);
    if(r.estado==="respaldo-verificado"&&s==="ausente")return resultado("respaldo-perdido",r);
    if(r.estado!=="cancelando")r=await actualizar(a,r,"cancelando");
    e=await etapas(a,r);if(e.estado!=="listo")return resultado(e.estado,r);
    s=await inspeccionStaging(a,r);
    if(s==="ajeno"||s==="corrupto")return resultado("respaldo-"+s,r);
    if(s==="propio"){
      e=await etapas(a,r);if(e.estado!=="listo")return resultado(e.estado,r);
      // El anfitrión debe retirar exclusivamente el marcador/bytes exactos del
      // staging privado; no recibe ninguna ruta del proyecto para eliminar.
      if(await a.retirarStagingPropio(proyecto,operacion,marca(r),r.sha256,r.bytes)!==true)
        throw error("Retirada no confirmada; conservar el journal cancelando.");
    }
    if(await inspeccionStaging(a,r)!=="ausente")throw error("No se confirmó ausencia de respaldo.");
    e=await etapas(a,r);if(e.estado!=="listo")return resultado(e.estado,r);
    const cancelado=await actualizar(a,r,"cancelado");
    return resultado("cancelado",cancelado);
  });
}
