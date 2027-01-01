let politicaWorker;
export function abrirHospedadorCopia({android=false}={}) {
  const ruta = new URL("./hospedador.js",import.meta.url).href;
  if (globalThis.trustedTypes) {
    // Nombre que permiten tanto el editor como la CSP del Service Worker. Este
    // documento independiente no monta tt.js ni expone esta política a otros módulos.
    politicaWorker ??= trustedTypes.createPolicy("apkc-studio",{
      createScriptURL(entrada) {
        if (entrada!==ruta) throw new TypeError("Trabajador ajeno a esta aplicación.");
        return ruta;
      },
    });
  }
  const worker = new Worker(politicaWorker ? politicaWorker.createScriptURL(ruta) : ruta,{type:"module"});
  let id=0, pendiente=null, cerrado=false;
  function resolver(error,m) {
    if (!pendiente) return;
    const tarea=pendiente;
    pendiente=null;
    clearTimeout(tarea.timer);
    if (error) tarea.reject(error); else tarea.resolve(m);
  }
  const errorWorker=()=>new Error(android ? "Falló el hospedador Android." : "Falló el trabajador de compilación.");
  worker.onmessage=({data:m})=>{
    if (android && m?.tipo==="apkc:fin-orden" && Number.isSafeInteger(m.id) &&
        m.id>0 && Number.isInteger(m.codigo)) {
      try { worker.postMessage({tipo:"fin-orden",id:m.id,codigo:m.codigo}); }
      catch(e) { resolver(e); }
      return;
    }
    if (m?.tipo==="fin-orden-recibido" || !pendiente || m?.id!==pendiente.id || m.tipo==="salida") return;
    resolver(m.tipo==="error" ? errorWorker() : null,m);
  };
  worker.onerror=()=>resolver(errorWorker());
  worker.onmessageerror=()=>resolver(new Error("No se pudo leer la respuesta del trabajador."));
  return {
    enviar(m) {
      if (cerrado) throw new Error("El hospedador está cerrado.");
      if (pendiente) throw new Error("Ya hay un comando en curso.");
      return new Promise((resolve,reject)=>{
        const actual=++id;
        pendiente={id:actual,resolve,reject,timer:setTimeout(()=>
          resolver(new Error("El hospedador excedió el tiempo de espera.")),120000)};
        try { worker.postMessage({...m,id:actual}); } catch(e) { resolver(e); }
      });
    },
    cerrar() { cerrado=true; worker.terminate(); resolver(new Error("Sesión cerrada.")); },
  };
}
