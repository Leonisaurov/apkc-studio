// Lado invitado del MessagePort de radio virtual. El transporte no decide
// permisos del Android: ambas fronteras deben estar habilitadas. No reintenta
// una petición cuyo resultado es incierto; cierra la concesión si vence.
const OPERACIONES=new Set(["estado","descubrir","vinculados","escuchar","dejarDeEscuchar","conectar",
  "aceptar","escribir","leer","disponibles","cerrar",
  "gattPublicar","gattRetirar","gattAnunciar","gattDescubrir","gattConectar","gattServicios",
  "gattSolicitar","gattSolicitud","gattResponder","gattResultado","gattCancelar","gattCerrar"]);
const error=codigo=>Object.assign(new Error(codigo),{codigo});
export function crearClienteRadioBluetoothVirtual(port,{plazo=5000,alCerrar=()=>{}}={}) {
  if(!port||typeof port.postMessage!=="function"||typeof port.start!=="function"||
     typeof alCerrar!=="function"||!Number.isSafeInteger(plazo)||plazo<1||plazo>30000)throw error("puerto-invalido");
  let id=0,pendiente=null,cerrado=false;
  function resolver(e,valor){
    const p=pendiente;if(!p)return;
    pendiente=null;clearTimeout(p.timer);
    p.signal?.removeEventListener("abort",p.abort);
    if(e)p.reject(e);else p.resolve(valor);
  }
  function cerrar(motivo="radio-cerrada"){
    if(cerrado)return;
    cerrado=true;resolver(error(motivo));
    port.removeEventListener("message",mensaje);
    port.removeEventListener("messageerror",fallo);
    port.removeEventListener("close",fallo);
    port.close();
    try{alCerrar(motivo);}catch{/* no reabrir una concesión cerrada */}
  }
  function fallo(){cerrar("radio-cerrada");}
  function mensaje(ev) {
    const r=ev.data;
    if(!pendiente||r?.id!==pendiente.id)return;
    if(r.ok===true&&r.resultado&&typeof r.resultado==="object")resolver(null,r.resultado);
    else if(r.ok===false&&typeof r.codigo==="string"&&/^[a-z-]{1,64}$/.test(r.codigo))resolver(error(r.codigo));
    else cerrar("respuesta-invalida");
  }
  port.addEventListener("message",mensaje);
  port.addEventListener("messageerror",fallo);
  port.addEventListener("close",fallo);port.start();
  const llamar=(op,args={},signal)=>{
    if(cerrado)return Promise.reject(error("radio-cerrada"));
    if(!OPERACIONES.has(op)||!args||typeof args!=="object"||Array.isArray(args))
      return Promise.reject(error("operacion-invalida"));
    if(signal?.aborted)return Promise.reject(error("radio-cancelada"));
    if(pendiente)return Promise.reject(error("radio-ocupada"));
    return new Promise((resolve,reject)=>{
      const actual=++id,abort=()=>cerrar("radio-cancelada");
      pendiente={id:actual,resolve,reject,signal,abort,timer:setTimeout(()=>cerrar("radio-timeout"),plazo)};
      signal?.addEventListener("abort",abort,{once:true});
      try{port.postMessage({...args,id:actual,op});}catch{cerrar("radio-cerrada");}
    });
  };
  // Contrato serializable para syscall/js. Los bytes sólo cruzan el puerto
  // como Uint8Array; el JSON acotado pertenece a la frontera Go/Wasm.
  function bytes(datos,maximo){
    if(!Array.isArray(datos)||datos.length>maximo||
       datos.some(n=>!Number.isInteger(n)||n<0||n>255))throw error("bytes-invalidos");
    return Uint8Array.from(datos);
  }
  async function rpc(op,crudo){
    try{
      if(typeof crudo!=="string"||crudo.length>100000)throw error("argumento-invalido");
      const args=JSON.parse(crudo);
      if(!args||typeof args!=="object"||Array.isArray(args))throw error("argumento-invalido");
      if(op==="escribir")args.datos=bytes(args.datos,16384);
      if((op==="gattSolicitar"||op==="gattResponder")&&Object.hasOwn(args,"datos"))
        args.datos=bytes(args.datos,512);
      if(op==="gattPublicar"){
        if(!Array.isArray(args.caracteristicas)||args.caracteristicas.length<1||
           args.caracteristicas.length>16)throw error("argumento-invalido");
        args.caracteristicas=args.caracteristicas.map(c=>{
          if(!c||typeof c!=="object"||Array.isArray(c))throw error("argumento-invalido");
          return {...c,datos:bytes(c.datos,512)};
        });
      }
      const resultado=await llamar(op,args);
      if(resultado.datos instanceof Uint8Array)resultado.datos=Array.from(resultado.datos);
      return JSON.stringify({ok:true,resultado});
    }catch(e){return JSON.stringify({ok:false,codigo:e.codigo||"argumento-invalido"});}
  }
  return Object.freeze({llamar,rpc,cerrar});
}
