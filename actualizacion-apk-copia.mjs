// Una build guardada es una publicación UUID + SHA-256 + Blob inmutable.
// Se lee la fila y sus bytes en una misma recuperación verificada. No se
// consulta una ruta OPFS del proyecto para alimentar al Worker Android.
import {leerContextoProyectoEditable} from "./proyecto-editable-opfs.mjs";
import {recuperarApkVerificado} from "./apk-copia-registro.mjs";

export async function capturarApkCopia(id,{esperado,signal}={}){
  signal?.throwIfAborted();
  const contexto=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
  if(!contexto)throw Error("El proyecto editable no está listo.");
  signal?.throwIfAborted();
  const resultado=await recuperarApkVerificado(contexto,esperado);
  signal?.throwIfAborted();
  if(!resultado)return null;
  return Object.freeze({referencia:resultado.referencia,blob:resultado.blob,
    paquete:contexto.identidad.package});
}

// The registry's package is provenance metadata. Before replacing a live
// guest, parse the actual candidate with APKC itself, never execute its dex.
// This disposable Worker has only a copy of the verified Blob; the active
// Android lease, project, key and SDK are not accessible through its root.
export async function verificarPaqueteApkCopia(captura,signal){
  signal?.throwIfAborted();
  const [{abrirHospedadorCopia},{modeloDeSalida}]=await Promise.all([
    import("./hospedador-copia.mjs"),import("./vista-previa.js")]);
  signal?.throwIfAborted();
  const root=await navigator.storage.getDirectory(),
    base=await root.getDirectoryHandle("comprobaciones-apk-temporales",{create:true}),
    nombre=crypto.randomUUID();
  let worker=null;
  const abortar=()=>worker?.cerrar();
  try{
    const carpeta=await base.getDirectoryHandle(nombre,{create:true});
    const archivo=await carpeta.getFileHandle("app.apk",{create:true});
    const escritura=await archivo.createWritable();
    try{await escritura.write(captura.blob);await escritura.close();}
    catch(e){await escritura.abort().catch(()=>{});throw e;}
    signal?.throwIfAborted();
    worker=abrirHospedadorCopia();
    signal?.addEventListener("abort",abortar,{once:true});
    signal?.throwIfAborted();
    if((await worker.enviar({tipo:"raiz",raiz:carpeta})).tipo!=="raiz-recibida")
      throw Error("No se pudo preparar la comprobación.");
    signal?.throwIfAborted();
    const r=await worker.enviar({tipo:"ejecutar",argv:["preview","--sin-ejecutar","/app.apk"]});
    signal?.throwIfAborted();
    const modelo=r?.codigo===0?modeloDeSalida(r.consola):null;
    if(!modelo||modelo.paquete!==captura.paquete){
      const error=Error("El manifiesto de la APK no corresponde al paquete de esta copia.");
      error.name="PaqueteApkInvalido";throw error;
    }
  }finally{
    signal?.removeEventListener("abort",abortar);
    worker?.cerrar();
    await base.removeEntry(nombre,{recursive:true}).catch(()=>{});
  }
}

const estadoValido=s=>s?.visible===true&&!s.ocupada&&["lista","cerrada","error"].includes(s.fase);
const mismaSesion=(a,b)=>estadoValido(b)&&a.fase===b.fase&&a.sesion===b.sesion;

// UI exclusiva del editor de la copia. El botón de reinicio común se conserva:
// mientras se ejecuta A, su Blob sigue siendo A aunque la publicación local
// avance a B. Solo el usuario confirma abandonar esa sesión. Cerrar/cancelar
// durante la lectura no puede arrancar otro Worker ni modificar las fuentes.
export function montarActualizacionApkCopia(contenedor,{
  id,paquete,superficie,inicial=null,signal,capturar=capturarApkCopia,verificar=verificarPaqueteApkCopia,alCambiar=()=>{},antesDe=null,
}={}){
  if(!contenedor?.ownerDocument||!signal||signal.aborted||
     typeof superficie?.estado!=="function"||typeof superficie?.abrirReferencia!=="function")
    throw new TypeError("Faltan los adaptadores de actualización de APK.");
  const doc=contenedor.ownerDocument,raiz=doc.createElement("section");
  raiz.className="apkc-actualizar-build";
  const botones=doc.createElement("div"),buscar=doc.createElement("button"),cancelar=doc.createElement("button"),
    confirmar=doc.createElement("button"),estado=doc.createElement("p");
  estado.setAttribute("role","status");estado.style.overflowWrap="anywhere";
  Object.assign(botones.style,{display:"flex",flexWrap:"wrap",gap:".4rem"});
  for(const [b,t] of [[buscar,"Usar última APK guardada"],[confirmar,"Reiniciar con esta APK"],[cancelar,"Cancelar cambio de APK"]]){
    b.type="button";b.textContent=t;b.style.minBlockSize="44px";botones.append(b);
  }
  confirmar.hidden=cancelar.hidden=true;
  raiz.append(botones,estado);
  if(antesDe?.parentElement===contenedor)contenedor.insertBefore(raiz,antesDe);else contenedor.append(raiz);
  let seleccion=inicial,candidato=null,foto=null,lectura=null,turno=0,aplicando=false,destruido=false;
  const eventos=new AbortController();
  const resumen=r=>r?"SHA-256 "+r.referencia.sha256.slice(0,12):"ninguna APK seleccionada";
  function limpiarCandidato(){
    candidato=null;foto=null;
    confirmar.hidden=true;cancelar.hidden=true;
    buscar.disabled=false;
  }
  function cancelarCambio(mensaje="Cambio cancelado. Se conserva la sesión y "+resumen(seleccion)+"."){
    if(aplicando||destruido||(!lectura&&!candidato))return false;
    ++turno;lectura?.abort();lectura=null;limpiarCandidato();
    estado.textContent=mensaje;
    return true;
  }
  function vigente(t,s){return !destruido&&!signal.aborted&&t===turno&&mismaSesion(s,superficie.estado());}
  async function consultar(){
    if(destruido||aplicando||lectura||candidato)return;
    const s=superficie.estado();
    if(!estadoValido(s)){estado.textContent="Android está ocupado u oculto. Inténtalo cuando esté listo.";return;}
    const t=++turno,aborto=new AbortController();lectura=aborto;
    buscar.disabled=true;cancelar.hidden=false;confirmar.hidden=true;
    estado.textContent="Comprobando la última APK guardada…";
    try{
      const nueva=await capturar(id,{signal:aborto.signal});
      if(!vigente(t,s)){
        if(t===turno&&!destruido)cancelarCambio("La sesión cambió. No se modificó Android.");
        return;
      }
      if(!nueva||nueva.paquete!==paquete||nueva.referencia.proyecto!==id){
        cancelarCambio("No hay otra APK verificada para esta copia.");return;
      }
      if(seleccion?.referencia.sha256===nueva.referencia.sha256){
        seleccion=nueva;alCambiar(nueva.referencia);
        cancelarCambio("La última publicación tiene los mismos bytes. No se reinició Android.");return;
      }
      await verificar(nueva,aborto.signal);
      if(!vigente(t,s)){
        if(t===turno&&!destruido)cancelarCambio("La sesión cambió. No se modificó Android.");
        return;
      }
      candidato=nueva;foto=s;
      confirmar.textContent=s.fase==="lista"?"Reiniciar con esta APK":"Abrir esta APK";
      confirmar.hidden=false;
      estado.textContent="Nueva APK verificada · SHA-256 "+nueva.referencia.sha256+
        (s.fase==="lista"?". Reiniciar cerrará la sesión actual y perderá su estado Android.":"." );
      confirmar.focus({preventScroll:true});
    }catch(e){
      if(t===turno&&!destruido&&!aborto.signal.aborted)
        cancelarCambio(e?.name==="PaqueteApkInvalido"?"El manifiesto de la APK no corresponde a esta copia. La sesión actual no cambió.":"No se pudo verificar la última APK guardada. La sesión actual no cambió.");
    }finally{
      if(lectura===aborto)lectura=null;
    }
  }
  async function aplicar(){
    const nueva=candidato,s=foto,t=turno;
    if(!nueva||aplicando||!vigente(t,s)){
      cancelarCambio("La sesión cambió. Busca de nuevo la APK guardada.");return;
    }
    aplicando=true;buscar.disabled=true;confirmar.hidden=cancelar.hidden=true;
    estado.textContent=s.fase==="lista"?"Reiniciando Android con los bytes verificados…":"Abriendo Android…";
    try{
      const modelo=await superficie.abrirReferencia(nueva);
      if(destruido||signal.aborted||t!==turno)return;
      if(modelo?.paquete!==paquete||superficie.estado().fase!=="lista")
        throw Error("La APK no quedó abierta.");
      seleccion=nueva;alCambiar(nueva.referencia);
      estado.textContent="APK abierta · "+resumen(seleccion)+". Sesión nueva.";
    }catch{
      if(!destruido&&!signal.aborted&&t===turno)
        estado.textContent=mismaSesion(s,superficie.estado())?
          "No se pudo abrir esa APK. La sesión anterior sigue activa.":
          "No se pudo abrir esa APK. El reinicio solicitado terminó la sesión anterior; puedes volver a abrir su APK.";
    }finally{
      aplicando=false;
      if(!destruido&&t===turno)limpiarCandidato();
    }
  }
  buscar.addEventListener("click",()=>void consultar(),{signal:eventos.signal});
  cancelar.addEventListener("click",()=>cancelarCambio(),{signal:eventos.signal});
  confirmar.addEventListener("click",()=>void aplicar(),{signal:eventos.signal});
  function dispose(){
    if(destruido)return;
    destruido=true;++turno;lectura?.abort();eventos.abort();signal.removeEventListener("abort",dispose);
    candidato=foto=seleccion=lectura=null;raiz.remove();
  }
  signal.addEventListener("abort",dispose,{once:true});
  estado.textContent=inicial?"Seleccionada · "+resumen(inicial)+". Se conservan sus bytes hasta cambiarla.":
    "La publicación anterior ya no está disponible. Busca la última APK guardada.";
  return Object.freeze({referencia:()=>seleccion,cancelar:cancelarCambio,dispose});
}
