// Persistencia del registro, independiente del almacenamiento de documentos.
// La configuración es una dependencia del código llamante, no una opción de URL.
export function abrirRegistroProveedor({espacio,tabla="proyectos",indexedDB=globalThis.indexedDB,certificar=()=>false,normalizar}={}){
  if(typeof espacio!=="string"||!espacio||!indexedDB?.open||typeof certificar!=="function"||typeof normalizar!=="function")
    throw Error("Registro de proveedor no disponible.");
  function abrir(){return new Promise((res,rej)=>{
    const q=indexedDB.open(espacio,1);let bloqueada=false;
    q.onupgradeneeded=()=>{if(bloqueada){q.transaction.abort();return;}q.result.createObjectStore(tabla,{keyPath:"identidad.id"});};
    q.onblocked=()=>{bloqueada=true;rej(Error("Registro de nuevos proyectos bloqueado."));};
    q.onerror=()=>rej(q.error);q.onsuccess=()=>{if(bloqueada){q.result.close();return;}q.result.onversionchange=()=>q.result.close();res(q.result);};
  });}
  async function tx(modo,id,fn){
    if(await certificar(id)!==true)throw Error("Registro de proveedor no certificado.");
    const db=await abrir();
    try{return await new Promise((res,rej)=>{
      let t,valor,causa;
      try{t=modo==="readonly"?db.transaction(tabla,modo):db.transaction(tabla,modo,{durability:"strict"});}catch(e){rej(e);return;}
      t.onabort=()=>rej(causa??t.error??Error("Registro de proveedor no confirmado."));t.oncomplete=()=>res(valor);
      const fail=e=>{causa=e;t.abort();},next=(q,f)=>{q.onsuccess=()=>{try{f(q.result);}catch(e){fail(e);}};};
      if(modo==="readwrite"&&t.durability!=="strict"){fail(Error("Durabilidad estricta no confirmada."));return;}
      try{fn(t.objectStore(tabla),next,v=>{valor=v;});}catch(e){fail(e);}
    });}finally{db.close();}
  }
  const validar=r=>normalizar(r,r?.identidad?.id);
  const leer=id=>tx("readonly",id,(s,next,ret)=>next(s.get(id),r=>ret(r===undefined?null:normalizar(r,id))));
  return Object.freeze({
    leer,
    listar:()=>tx("readonly",null,(s,next,ret)=>next(s.getAll(),rows=>ret(rows.map(validar)))),
    agregar:async(r,maximo)=>{
      if(!Number.isSafeInteger(maximo)||maximo<1)throw Error("Cota de registros inválida.");
      const nuevo=validar(r),id=nuevo.identidad.id;
      return tx("readwrite",id,(s,next,ret)=>next(s.count(),n=>{
        if(n>=maximo)throw Error("Cota de nuevos proyectos.");
        next(s.add(nuevo),()=>ret(true));
      }));
    },
    cambiar:async(anterior,nuevo)=>{
      const a=validar(anterior),b=validar(nuevo),id=a.identidad.id;
      if(b.identidad.id!==id)throw Error("CAS no puede cambiar UUID.");
      return tx("readwrite",id,(s,next,ret)=>next(s.get(id),actual=>{
        if(JSON.stringify(normalizar(actual,id))!==JSON.stringify(a))throw Error("CAS del registro cambió.");
        next(s.put(b),()=>ret(b));
      }));
    },
  });
}
