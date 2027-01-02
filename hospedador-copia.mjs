const CLAVE_POLITICA_WORKER=Symbol.for("apkc-studio.politica-worker.v1");
export function abrirHospedadorCopia({android=false}={}) {
  const ruta = new URL("./hospedador.js",import.meta.url).href;
  if (globalThis.trustedTypes) {
    // Nombre que permiten tanto el editor como la CSP del Service Worker. Este
    // documento independiente no monta tt.js ni expone esta política a otros módulos.
    globalThis[CLAVE_POLITICA_WORKER] ??= trustedTypes.createPolicy("apkc-worker",{
      createScriptURL(entrada) {
        const url=new URL(String(entrada),location.href);
        if(url.origin!==location.origin||url.pathname!==new URL(ruta).pathname||url.search||url.hash)
          throw new TypeError("Trabajador ajeno a esta aplicación.");
        return url.href;
      },
    });
  }
  const politicaWorker=globalThis[CLAVE_POLITICA_WORKER];
  const worker = new Worker(politicaWorker ? politicaWorker.createScriptURL(ruta) : ruta,{type:"module"});
  let id=0, pendiente=null, cerrado=false, retirarRadio=null, retirarRed=null, radioMontada=false, redMontada=false;
  function resolver(error,m) {
    if (!pendiente) return;
    const tarea=pendiente;
    pendiente=null;
    clearTimeout(tarea.timer);
    if (error) tarea.reject(error); else tarea.resolve(m);
  }
  function quitarRadio(){const retirar=retirarRadio;retirarRadio=null;retirar?.();}
  function quitarRed(){const retirar=retirarRed;retirarRed=null;retirar?.();}
  const errorWorker=()=>new Error(android ? "Falló el hospedador Android." : "Falló el trabajador de compilación.");
  worker.onmessage=({data:m})=>{
    if(android&&m?.tipo==="radio-virtual-cerrada"){quitarRadio();return;}
    if(android&&m?.tipo==="red-local-virtual-cerrada"){quitarRed();return;}
    if (android && m?.tipo==="apkc:fin-orden" && Number.isSafeInteger(m.id) &&
        m.id>0 && Number.isInteger(m.codigo)) {
      try { worker.postMessage({tipo:"fin-orden",id:m.id,codigo:m.codigo}); }
      catch(e) { resolver(e); }
      return;
    }
    if (m?.tipo==="fin-orden-recibido" || !pendiente || m?.id!==pendiente.id || m.tipo==="salida") return;
    resolver(m.tipo==="error" ? errorWorker() : null,m);
  };
  worker.onerror=()=>{try{quitarRadio();quitarRed();}finally{resolver(errorWorker());}};
  worker.onmessageerror=()=>{try{quitarRadio();quitarRed();}finally{resolver(new Error("No se pudo leer la respuesta del trabajador."));}};
  function enviarInterno(m,transferencia=[]) {
      if (cerrado) throw new Error("El hospedador está cerrado.");
      if (pendiente) throw new Error("Ya hay un comando en curso.");
      return new Promise((resolve,reject)=>{
        const actual=++id;
        pendiente={id:actual,resolve,reject,timer:setTimeout(()=>{
          try{quitarRadio();}finally{resolver(new Error("El hospedador excedió el tiempo de espera."));}
        },120000)};
        try { worker.postMessage({...m,id:actual},transferencia); } catch(e) { resolver(e); }
      });
  }
  return {
    enviar(m){return enviarInterno(m);},
    async montarRadio(port,retirar,{cooperativa=false}={}) {
      if(!android||cerrado||radioMontada||!(port instanceof MessagePort)||typeof retirar!=="function")
        throw new Error("Montaje de radio virtual inválido.");
      radioMontada=true;retirarRadio=retirar;
      try{
        const r=await enviarInterno({tipo:"radio-virtual-montar",port,cooperativa:cooperativa===true},[port]);
        if(r.tipo!=="radio-virtual-montada")throw new Error("No se montó la radio virtual.");
      }catch(e){quitarRadio();throw e;}
    },
    async montarRedLocal(port,retirar) {
      if(!android||cerrado||redMontada||!(port instanceof MessagePort)||typeof retirar!=="function")
        throw new Error("Montaje de red local virtual inválido.");
      redMontada=true;retirarRed=retirar;
      try{
        const r=await enviarInterno({tipo:"red-local-virtual-montar",port},[port]);
        if(r.tipo!=="red-local-virtual-montada")throw new Error("No se montó la red local virtual.");
      }catch(e){quitarRed();throw e;}
    },
    cerrar() {
      cerrado=true;
      try{quitarRadio();quitarRed();}finally{worker.terminate();resolver(new Error("Sesión cerrada."));}
    },
  };
}
