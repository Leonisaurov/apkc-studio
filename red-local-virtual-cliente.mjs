// RPC del invitado para un objeto LAN aislado. Sólo reenvía operaciones al
// MessagePort concedido por el anfitrión; nunca abre sockets del navegador.
const OPS=new Set(["estado","escuchar","dejarDeEscuchar","conectar","aceptar","escribir","leer","disponibles","cerrar"]);
const err=codigo=>Object.assign(new Error(codigo),{codigo});
export function crearClienteRedLocalVirtual(port,{plazo=5000,alCerrar=()=>{}}={}){
  if(!port||typeof port.postMessage!=="function"||typeof port.start!=="function"||
     !Number.isSafeInteger(plazo)||plazo<1||plazo>30000||typeof alCerrar!=="function")throw err("puerto-invalido");
  let id=0,pendiente=null,cerrado=false;
  const resolver=(e,v)=>{const p=pendiente;if(!p)return;pendiente=null;clearTimeout(p.timer);e?p.reject(e):p.resolve(v);};
  const cerrar=(motivo="red-cerrada")=>{if(cerrado)return;cerrado=true;resolver(err(motivo));port.removeEventListener("message",mensaje);port.removeEventListener("messageerror",fallo);port.close();try{alCerrar(motivo);}catch{}};
  const fallo=()=>cerrar();
  function mensaje(e){const r=e.data;if(!pendiente||r?.id!==pendiente.id)return;if(r.ok===true&&r.resultado&&typeof r.resultado==="object")resolver(null,r.resultado);else if(r.ok===false&&typeof r.codigo==="string"&&/^[a-z-]{1,64}$/.test(r.codigo))resolver(err(r.codigo));else cerrar("respuesta-invalida");}
  port.addEventListener("message",mensaje);port.addEventListener("messageerror",fallo);port.start();
  const llamar=(op,args={})=>{if(cerrado)return Promise.reject(err("red-cerrada"));if(!OPS.has(op)||!args||typeof args!=="object"||Array.isArray(args))return Promise.reject(err("operacion-invalida"));if(pendiente)return Promise.reject(err("red-ocupada"));return new Promise((resolve,reject)=>{const actual=++id;pendiente={id:actual,resolve,reject,timer:setTimeout(()=>cerrar("red-timeout"),plazo)};try{port.postMessage({...args,id:actual,op});}catch{cerrar();}});};
  async function rpc(op,crudo){try{if(typeof crudo!=="string"||crudo.length>100000)throw err("argumento-invalido");const args=JSON.parse(crudo);if(!args||typeof args!=="object"||Array.isArray(args))throw err("argumento-invalido");if(op==="escribir"&&(!Array.isArray(args.datos)||args.datos.length>16384||args.datos.some(n=>!Number.isInteger(n)||n<0||n>255)))throw err("bytes-invalidos");return JSON.stringify({ok:true,resultado:await llamar(op,args)});}catch(e){return JSON.stringify({ok:false,codigo:e.codigo||"argumento-invalido"});}}
  return Object.freeze({llamar,rpc,cerrar});
}
