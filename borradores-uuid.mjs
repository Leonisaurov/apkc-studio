// Respaldo privado por UUID de proyecto y sesión de pestaña. No recibe un
// proveedor de proyecto ni handles OPFS: únicamente escribe su propia BD.
const BD="apkc-studio:borradores-uuid-v1", TABLA="sesiones";
const CLAVE="apkc-studio:borradores-uuid:v1:ventana";
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const MAX_ARCHIVOS=24, MAX_TEXTO=512*1024, MAX_TOTAL=4*1024*1024, MAX_SESIONES=64;
const CONTROL=/[\u0000-\u001f\u007f\\]/;
const enc=new TextEncoder();
function exigirUuid(id) {if(typeof id!=="string"||!UUID.test(id))throw Error("Identificador UUID inválido.");return id;}
function rutaValida(raiz,ruta) {
  return typeof ruta==="string"&&ruta.length<=1024&&ruta.startsWith(raiz+"/")&&
    ruta.slice(raiz.length+1).split("/").every((p,i)=>p&&p!=="."&&p!==".."&&!CONTROL.test(p)&&(i!==0||p!=="build"));
}
function bytesTexto(s) {
  if(typeof s!=="string"||s.length>MAX_TEXTO)throw Error("Un borrador supera 512 KiB.");
  const n=enc.encode(s).byteLength;
  if(n>MAX_TEXTO)throw Error("Un borrador supera 512 KiB.");
  return n;
}
function par(x,max) {
  return Array.isArray(x)&&x.length===2&&x.every(v=>Number.isSafeInteger(v)&&v>=0&&v<=max);
}
function direccionValida(direccion,seleccion) {
  const valor=direccion??"none";
  if(!["none","forward","backward"].includes(valor))throw Error("La dirección de selección es inválida.");
  return seleccion[0]===seleccion[1]?"none":valor;
}
function normalizar(raiz,lista) {
  if(!Array.isArray(lista)||lista.length>MAX_ARCHIVOS)throw Error("Se superó el límite de 24 borradores privados.");
  const rutas=new Set();let total=0;
  return Object.freeze(lista.map(d=>{
    if(!d||!rutaValida(raiz,d.ruta)||rutas.has(d.ruta)||typeof d.revision!=="string"||
       !d.revision.trim()||d.revision.length>256||CONTROL.test(d.revision)||
       !par(d.seleccion,MAX_TEXTO)||d.seleccion[0]>d.seleccion[1]||!par(d.scroll,10000000))
      throw Error("El respaldo privado tiene un registro inválido.");
    total+=bytesTexto(d.base)+bytesTexto(d.texto)+enc.encode(d.ruta).byteLength+enc.encode(d.revision).byteLength+128;
    if(total>MAX_TOTAL)throw Error("Los borradores privados superan 4 MiB.");
    if(d.seleccion[1]>d.texto.length)throw Error("La selección del borrador es inválida.");
    rutas.add(d.ruta);
    return Object.freeze({ruta:d.ruta,base:d.base,texto:d.texto,revision:d.revision,
      seleccion:Object.freeze([...d.seleccion]),scroll:Object.freeze([...d.scroll]),direccion:direccionValida(d.direccion,d.seleccion)});
  }));
}
function mismas(a,b) {
  return a.length===b.length&&a.every((x,i)=>{
    const y=b[i];
    return x.ruta===y.ruta&&x.base===y.base&&x.texto===y.texto&&x.revision===y.revision&&
      x.direccion===y.direccion&&x.seleccion.every((v,j)=>v===y.seleccion[j])&&x.scroll.every((v,j)=>v===y.scroll[j]);
  });
}
async function abrirBD(indexedDB) {
  return new Promise((ok,no)=>{
    const q=indexedDB.open(BD,1);
    q.onupgradeneeded=()=>q.result.createObjectStore(TABLA,{keyPath:["proyecto","ventana"]});
    let bloqueada=false;
    q.onblocked=()=>{bloqueada=true;no(Error("La base privada de borradores está bloqueada."));};
    q.onsuccess=()=>{if(bloqueada)q.result.close();else ok(q.result);};
    q.onerror=()=>no(q.error||Error("No se abrió el respaldo privado."));
  });
}
async function operar(indexedDB,modo,usar) {
  const db=await abrirBD(indexedDB);
  try{return await new Promise((ok,no)=>{
    const tx=modo==="readwrite"?db.transaction(TABLA,modo,{durability:"strict"}):db.transaction(TABLA,modo);
    let valor,causa;
    const abortar=e=>{causa=e;try{tx.abort();}catch{/* cerrada */}};
    tx.oncomplete=()=>ok(valor);
    tx.onabort=()=>no(causa||tx.error||Error("No se confirmó el respaldo privado."));
    try{
      if(modo==="readwrite"&&tx.durability!=="strict")throw Error("El navegador no confirma durabilidad estricta para el respaldo.");
      usar(tx.objectStore(TABLA),v=>{valor=v;},abortar);
    }catch(e){abortar(e);}
  });}finally{db.close();}
}
// La sesión se conserva en sessionStorage durante una recarga, pero una
// pestaña duplicada puede heredar esa clave. La exclusión real evita que
// dos editores vivos compartan el mismo respaldo por accidente.
async function arrendar(locks,ventana) {
  const nombre="apkc-studio:borradores-uuid:v1:"+ventana;
  let soltar,entregar,fallar,adquirido=false;
  const listo=new Promise((ok,no)=>{entregar=ok;fallar=no;});
  const retener=new Promise(ok=>{soltar=ok;});
  try{
    Promise.resolve(locks.request(nombre,{mode:"exclusive",ifAvailable:true},lock=>{
      if(!lock){entregar(null);return;}
      if(lock.name!==nombre||lock.mode!=="exclusive")throw Error("No se confirmó la sesión privada.");
      adquirido=true;entregar(()=>soltar());return retener;
    })).then(()=>{if(!adquirido)entregar(null);},e=>fallar(e));
  }catch(e){fallar(e);}
  return listo;
}

export async function abrirBorradoresUuid(proyecto,{raiz="/proyectos/"+proyecto,
  indexedDB=globalThis.indexedDB,almacen=globalThis.sessionStorage,locks=globalThis.navigator?.locks,
  crearUuid=()=>globalThis.crypto.randomUUID(),alEstado=()=>{}}={}) {
  exigirUuid(proyecto);
  if(raiz!=="/proyectos/"+proyecto||!indexedDB?.open||!locks?.request||!almacen?.getItem||!almacen?.setItem)
    throw Error("El respaldo privado UUID no está disponible.");
  let ventana=almacen.getItem(CLAVE);
  if(typeof ventana!=="string"||!UUID.test(ventana))ventana=exigirUuid(crearUuid());
  let liberar=await arrendar(locks,ventana);
  if(!liberar){ventana=exigirUuid(crearUuid());liberar=await arrendar(locks,ventana);}
  if(!liberar)throw Error("No se pudo aislar el respaldo de esta pestaña.");
  const clave=[proyecto,ventana];
  let inicial;
  try{
    almacen.setItem(CLAVE,ventana);
    if(almacen.getItem(CLAVE)!==ventana)throw Error("No se pudo conservar la identidad de recuperación.");
    const fila=await operar(indexedDB,"readonly",(o,resultado)=>{
      const q=o.get(clave);q.onsuccess=()=>resultado(q.result??null);
    });
    if(fila!==null&&(fila.version!==1||fila.proyecto!==proyecto||fila.ventana!==ventana||fila.raiz!==raiz))
      throw Error("El respaldo pertenece a otra sesión o versión.");
    inicial=normalizar(raiz,fila?.borradores??[]);
  }catch(e){liberar();throw e;}
  const pendientes=new Map(inicial.map(d=>[d.ruta,d]));
  let confirmados=inicial,deseados=inicial,curso=null,error=null,estado="confirmado",ultimoFoto=[];
  let cerrado=false;
  const avisar=()=>{try{alEstado(Object.freeze({estado,pendientes:pendientes.size,confirmados:confirmados.length,error}));}catch{/* observador */}};
  const escribir=lista=>operar(indexedDB,"readwrite",(o,resultado,abortar)=>{
    if(!lista.length){o.delete(clave);resultado(true);return;}
    const q=o.get(clave);
    q.onsuccess=()=>{
      const guardar=()=>{o.put({version:1,proyecto,ventana,raiz,borradores:lista});resultado(true);};
      if(q.result){guardar();return;}
      const contar=o.count();
      contar.onsuccess=()=>{if(contar.result>=MAX_SESIONES)abortar(Error("Hay demasiadas sesiones de respaldo. No se borró ninguna."));else guardar();};
    };
  });
  function ejecutar(){
    if(cerrado||curso||mismas(confirmados,deseados))return;
    const lista=deseados;
    estado="pendiente";error=null;avisar();
    curso=escribir(lista).then(()=>{
      confirmados=lista;
      if(!error)estado=mismas(confirmados,deseados)?"confirmado":"pendiente";
    },e=>{error=e?.message||"No se confirmó el respaldo.";estado="error";})
      .finally(()=>{
        curso=null;avisar();
        // Un fallo de la misma foto no genera un bucle de escritura.
        if(!cerrado&&!mismas(confirmados,deseados)&&!mismas(lista,deseados))ejecutar();
      });
  }
  function actualizar(foto){
    if(cerrado)return false;
    ultimoFoto=foto;
    try{
      const lista=[...pendientes.values()];
      for(const doc of foto){
        if(pendientes.has(doc.ruta)||!doc.sucio&&doc.autoguardado?.estado!=="conflicto")continue;
        // La vista inactiva no actualiza el cursor del DocumentStore al
        // perder foco. Conserva la última posición observada del mismo
        // texto/base/revisión, nunca una de un documento cambiado.
        const previa=!doc.posicionActual&&deseados.find(d=>d.ruta===doc.ruta&&
          d.texto===doc.texto&&d.base===doc.guardado&&d.revision===doc.revision);
        const pos=previa||doc;
        lista.push({ruta:doc.ruta,base:doc.guardado,texto:doc.texto,revision:doc.revision,
          seleccion:pos.seleccion,scroll:pos.scroll,direccion:pos.direccion});
      }
      const nueva=normalizar(raiz,lista.sort((a,b)=>a.ruta.localeCompare(b.ruta)));
      if(mismas(nueva,deseados)){
        if(mismas(confirmados,nueva)&&!curso&&estado!=="confirmado"){error=null;estado="confirmado";avisar();}
        return estado!=="error";
      }
      deseados=nueva;error=null;estado=mismas(confirmados,deseados)&&!curso?"confirmado":"pendiente";avisar();ejecutar();
      return true;
    }catch(e){error=e?.message||"No se pudo preparar el respaldo.";estado="error";avisar();return false;}
  }
  async function esperar(){
    while(curso)await curso;
    if(estado==="error"||!mismas(deseados,confirmados))throw Error(error||"El respaldo no se confirmó.");
  }
  avisar();
  return Object.freeze({
    recuperables:()=>Object.freeze([...pendientes.values()]),
    bloqueada:()=>pendientes.size>0,
    actualizar,
    pendiente:()=>estado!=="confirmado"||!!curso,
    esperar,
    reintentar(){
      if(cerrado)return;
      const anterior=deseados;
      actualizar(ultimoFoto);
      if(mismas(anterior,deseados)&&estado==="error"&&!mismas(confirmados,deseados)){
        error=null;estado="pendiente";avisar();ejecutar();
      }
    },
    recuperado(ruta,foto){
      if(!pendientes.has(ruta))throw Error("El borrador ya no está disponible.");
      const doc=foto.find(d=>d.ruta===ruta);
      const copia=pendientes.get(ruta);
      if(!doc?.sucio||doc.texto!==copia.texto||doc.guardado!==copia.base||doc.revision!==copia.revision)
        throw Error("No se confirmó la recuperación del borrador.");
      pendientes.delete(ruta);actualizar(foto);avisar();
    },
    async descartar(ruta){
      const copia=pendientes.get(ruta);
      if(!copia)return false;
      pendientes.delete(ruta);
      try{
        if(!actualizar(ultimoFoto))throw Error(error);
        await esperar();return true;
      }catch(e){
        pendientes.set(ruta,copia);actualizar(ultimoFoto);throw e;
      }
    },
    cerrar(){cerrado=true;liberar();}, // sólo después de cerrar el editor
  });
}
