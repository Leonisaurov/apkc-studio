// Protocolo cooperativo, no certificación de todas las ventanas del origen.
// Los editores nuevos adquieren el lock compartido antes del DocumentStore
// y lo conservan mientras el documento viva. La preparación del journal
// necesita un lock exclusivo y una atestación explícita de alcance conocido.
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const leases=new WeakSet();
const exclusivas=new WeakMap();
export const PROTOCOLO_PRESENCIA_EDITOR="apkc-studio-presencia-editor-v1";
export function nombrePresenciaEditor(proyecto){
  if(typeof proyecto!=="string"||!UUID.test(proyecto))throw Error("Proyecto UUID inválido para presencia.");
  // El nombre de exclusión es estable entre revisiones del protocolo:
  // los futuros editores deben seguir participando en este mismo lock.
  return "apkc-studio:presencia-editor-proyecto:"+proyecto;
}

export async function adquirirPresenciaEditor(proyecto,{locks=globalThis.navigator?.locks,signal}={}){
  const nombre=nombrePresenciaEditor(proyecto);
  if(!locks?.request)throw Error("No hay candado de presencia del editor.");
  signal?.throwIfAborted();
  let resolver, rechazar, soltar;
  const adquirida=new Promise((res,rej)=>{resolver=res;rechazar=rej;});
  const retener=new Promise(res=>{soltar=res;});
  let activa=false,entregada=false;
  const lease=Object.freeze({
    proyecto,protocolo:PROTOCOLO_PRESENCIA_EDITOR,
    vigente:()=>activa,
    // Solo liberar tras cerrar/desconectar el DocumentStore o si nunca se
    // abrió. La página UUID normal conserva la presencia hasta destruirse.
    liberar(){activa=false;soltar();},
  });
  leases.add(lease);
  try {
    const opciones=signal?{mode:"shared",signal}:{mode:"shared"};
    const solicitud=locks.request(nombre,opciones,lock=>{
      if(!lock||lock.name!==nombre||lock.mode!=="shared")throw Error("Presencia del editor no confirmada.");
      activa=true;entregada=true;resolver(lease);
      return retener;
    });
    // Si falla antes de adquirir, no se abre el editor sin guarda. El lock
    // se mantiene por la promesa retornada, no por una marca localStorage.
    Promise.resolve(solicitud).then(()=>{activa=false;if(!entregada)rechazar(Error("Presencia no adquirida."));},
      e=>{activa=false;if(!entregada)rechazar(e);});
  }catch(e){rechazar(e);}
  return adquirida;
}

// La referencia debe proceder del adquiridor real de este módulo, para el
// UUID esperado y aún activa. No aceptar un objeto con un método fingido.
export function presenciaEditorVigente(proyecto,lease){
  return !!lease&&leases.has(lease)&&lease.proyecto===proyecto&&lease.vigente();
}

// Entrada de operaciones de proyecto que no tienen DocumentStore vivo
// (capturas de fuentes y activación/escritura de dependencias). El orden
// presencia compartida -> candado ordinario es el mismo que el del editor.
export async function conPresenciaOperacion(proyecto,usar,{locks=globalThis.navigator?.locks,signal}={}){
  const nombre=nombrePresenciaEditor(proyecto);
  if(!locks?.request||typeof usar!=="function")throw Error("Presencia de operación no disponible.");
  signal?.throwIfAborted();
  return locks.request(nombre,{mode:"shared",...(signal?{signal}:{})},async lock=>{
    if(!lock||lock.name!==nombre||lock.mode!=="shared")throw Error("Presencia de operación no confirmada.");
    signal?.throwIfAborted();return usar();
  });
}

// Una operación ya dentro de una guarda exclusiva genuina puede reutilizarla
// sin pedir un lock compartido del mismo nombre (eso se autobloquearía).
// La capacidad es opaca, válida para un UUID y una sola adquisición. Retener
// explícitamente las operaciones registradas hasta terminar también cubre a
// un consumidor que por error no espere su promesa antes de salir del callback.
export async function conPresenciaExclusivaAdquirida(proyecto,lease,usar){
  const estado=exclusivas.get(lease);
  if(!estado||estado.proyecto!==proyecto||!estado.acepta||typeof usar!=="function")
    throw Error("Presencia exclusiva de captura inválida o vencida.");
  const tarea=Promise.resolve().then(usar);
  estado.operaciones.add(tarea);
  try{return await tarea;}finally{estado.operaciones.delete(tarea);}
}

/**
 * El consumidor debe poder certificar el conjunto de ventanas pertinentes.
 * El protocolo no descubre ventanas anteriores, páginas no cooperantes,
 * herramientas que no usan el editor o código del mismo origen. Por ello
 * el valor por defecto nunca certifica el alcance.
 */
export function crearGuardaPresenciaRenombre(proyecto,{
  locks=globalThis.navigator?.locks, certificarAlcance=()=>false,
}={}){
  const nombre=nombrePresenciaEditor(proyecto);
  if(!locks?.request||typeof certificarAlcance!=="function")throw Error("Guarda de presencia no disponible.");
  const alcance=Object.freeze({proyecto,protocolo:PROTOCOLO_PRESENCIA_EDITOR});
  let activa=false;
  async function certificado(){
    try {return await certificarAlcance(alcance)===true;}
    catch {return false;}
  }
  return Object.freeze({
    async conExclusiva(p,usar){
      if(p!==proyecto||typeof usar!=="function")throw Error("Guarda de otro proyecto.");
      if(!await certificado())throw Error("No se puede certificar el alcance de las ventanas cooperativas.");
      // No tratar locks.query() como una autorización: siAvailable es
      // adquisición exclusiva real, sin carrera entre consulta y uso.
      return locks.request(nombre,{mode:"exclusive",ifAvailable:true},async lock=>{
        if(!lock)throw Error("Hay un editor cooperativo abierto u otra preparación activa; cierra las ventanas o espera antes de preparar el respaldo.");
        if(lock.name!==nombre||lock.mode!=="exclusive"||activa)throw Error("Guarda exclusiva no confirmada.");
        activa=true;
        const lease=Object.freeze({}), estado={proyecto,acepta:true,operaciones:new Set()};
        try{
          if(!await certificado())throw Error("El alcance de ventanas dejó de estar certificado.");
          exclusivas.set(lease,estado);
          return await usar(lease);
        }finally{
          estado.acepta=false;
          // No soltar presencia antes de finalizar capturas ya registradas.
          await Promise.allSettled([...estado.operaciones]);
          exclusivas.delete(lease);activa=false;
        }
      });
    },
    async estadoDocumentos(p,rutas){
      if(p!==proyecto||!activa||!Array.isArray(rutas)||!await certificado())return [];
      // Bajo exclusión no hay DocumentStores COOPERATIVOS en este UUID,
      // ni nuevos editores pueden abrirse. El certificado externo es el
      // requisito adicional para tratar dicha ausencia como alcance conocido.
      return rutas.map(ruta=>Object.freeze({ruta,conocido:true,abierto:false,sucio:false,conflicto:false,guardando:false}));
    },
  });
}
