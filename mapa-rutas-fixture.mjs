// Prototipo aislado: nombres lógicos -> ruta física estable. No se importa
// desde Studio ni se conecta a proyectos, OPFS o BuildService reales.
// Un único registro IDB limita el coste y permite CAS atómico del fixture.
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const MAX_ARCHIVOS=64, MAX_TOTAL=1024*1024;
const DB="apkc-fixture-mapa-rutas-v1", STORE="fixtures";
const error=m=>Error(m);
const id=x=>typeof x==="string"&&UUID.test(x);
const ruta=x=>typeof x==="string"&&x.length<=240&&x.split("/").every(p=>/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(p));
const iguales=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
function validarFilas(filas){
  if(!Array.isArray(filas)||!filas.length||filas.length>MAX_ARCHIVOS)throw error("Inventario fuera de cota.");
  const nombres=new Set, fisicos=new Set();let total=0;
  const resultado=filas.map(f=>{
    if(!ruta(f?.ruta)||!/^objetos\/[a-f0-9-]{36}$/.test(f.fisica??"")||
      !id(f.fisica.slice(8))||!(f.datos instanceof Uint8Array)||
      nombres.has(f.ruta)||fisicos.has(f.fisica)||(total+=f.datos.length)>MAX_TOTAL)
      throw error("Entrada inválida, repetida o fuera de cota.");
    nombres.add(f.ruta);fisicos.add(f.fisica);
    return {ruta:f.ruta,fisica:f.fisica,datos:f.datos.slice()};
  });
  for(const n of nombres){const p=n.split("/");for(let i=1;i<p.length;i++)if(nombres.has(p.slice(0,i).join("/")))throw error("Colisión archivo/directorio.");}
  if(!nombres.has("AndroidManifest.xml"))throw error("Falta manifiesto del fixture.");
  return resultado.sort((a,b)=>a.ruta<b.ruta?-1:a.ruta>b.ruta?1:0);
}
function estado(r,p){
  if(!r||r.proyecto!==p||!id(p)||!Number.isSafeInteger(r.revision)||r.revision<0||r.revision===Number.MAX_SAFE_INTEGER)
    throw error("Estado del mapa inválido.");
  const filas=validarFilas(r.filas);
  let anterior=null;
  if(r.anterior!==null){
    const a=r.anterior;
    if(!a||!ruta(a.origen)||!ruta(a.destino)||a.origen===a.destino||typeof a.fisica!=="string"||
      !filas.some(f=>f.ruta===a.destino&&f.fisica===a.fisica)||filas.some(f=>f.ruta===a.origen))
      throw error("Reversión inválida.");
    anterior={origen:a.origen,destino:a.destino,fisica:a.fisica};
  }
  return {proyecto:p,revision:r.revision,filas,anterior};
}
export function validarEstadoMapaFixture(mapa){return estado(mapa,mapa?.proyecto);}
export function inicialMapaFixture(proyecto,entradas,identidad=()=>crypto.randomUUID()){
  if(!id(proyecto)||!Array.isArray(entradas)||!entradas.length||entradas.length>MAX_ARCHIVOS)throw error("Fixture inválido.");
  return estado({proyecto,revision:0,anterior:null,filas:entradas.map(([ruta,datos])=>({ruta,fisica:"objetos/"+identidad(),datos}))},proyecto);
}
export function resolverMapaFixture(r,consulta){
  const s=estado(r,r.proyecto);
  if(!ruta(consulta))throw error("Ruta inválida.");
  return s.filas.find(f=>f.ruta===consulta)??null;
}
export function entradasZipMapaFixture(r){
  const s=estado(r,r.proyecto),dirs=new Set(),entradas=[];
  for(const f of s.filas){const p=f.ruta.split("/");for(let i=1;i<p.length;i++)dirs.add(p.slice(0,i).join("/")+"/");entradas.push([f.ruta,f.datos.slice()]);}
  for(const d of dirs)entradas.push([d,new Uint8Array()]);
  return entradas.sort(([a],[b])=>a<b?-1:a>b?1:0);
}
export function cambiarMapaFixture(r,esperada,s){
  const actual=estado(r,r.proyecto);
  if(esperada!==actual.revision)throw error("Revisión obsoleta.");
  const f=actual.filas.find(f=>f.ruta===s?.origen);
  if(s?.tipo==="revertir"){
    const a=actual.anterior;
    if(!a)throw error("No hay renombre inmediatamente reversible.");
    const fila=actual.filas.find(f=>f.fisica===a.fisica);
    fila.ruta=a.origen;
    actual.anterior=null;
  }else if(s?.tipo==="renombrar"){
    if(!f||f.ruta==="AndroidManifest.xml"||!ruta(s.destino)||s.destino===s.origen||
      actual.filas.some(x=>x.ruta===s.destino)||
      f.ruta.split("/").slice(0,-1).join("/")!==s.destino.split("/").slice(0,-1).join("/"))
      throw error("Renombre fuera de ámbito o destino ocupado.");
    actual.anterior={origen:f.ruta,destino:s.destino,fisica:f.fisica};f.ruta=s.destino;
  }else if(s?.tipo==="escribir"){
    if(!f||f.fisica!==s.fisica||!(s.antes instanceof Uint8Array)||!iguales(f.datos,s.antes)||!(s.datos instanceof Uint8Array))
      throw error("Conflicto de identidad o bytes.");
    f.datos=s.datos.slice();
    // No deshacer un cambio de nombre sobre una edición posterior sin revisión.
    actual.anterior=null;
  }else throw error("Operación desconocida.");
  actual.revision++;
  return estado(actual,actual.proyecto);
}
function abrir(idb){
  return new Promise((resolve,reject)=>{
    const q=idb.open(DB,1);q.onupgradeneeded=()=>q.result.createObjectStore(STORE,{keyPath:"proyecto"});
    q.onerror=()=>reject(q.error);q.onblocked=()=>reject(error("Fixture bloqueado."));
    q.onsuccess=()=>{q.result.onversionchange=()=>q.result.close();resolve(q.result);};
  });
}
export function crearAlmacenMapaFixture(proyecto,{indexedDB=globalThis.indexedDB}={}){
  if(!id(proyecto)||!indexedDB?.open)throw error("Entorno fixture no válido.");
  async function tx(modo,operacion){
    const db=await abrir(indexedDB);
    try{return await new Promise((resolve,reject)=>{
      let t,resultado,fallo;
      try{t=modo==="readonly"?db.transaction(STORE,modo):db.transaction(STORE,modo,{durability:"strict"});}
      catch(e){reject(e);return;}
      t.onabort=()=>reject(fallo??t.error??error("Transacción no confirmada."));
      t.oncomplete=()=>resolve(resultado);
      const fail=e=>{fallo=e;t.abort();};
      if(modo!=="readonly"&&t.durability!=="strict"){fail(error("Durabilidad no confirmada."));return;}
      const store=t.objectStore(STORE),q=store.get(proyecto);
      q.onsuccess=()=>{
        try{
          const r=q.result===undefined?null:estado(q.result,proyecto);
          const siguiente=operacion(r);
          if(modo==="readonly"){resultado=siguiente;return;}
          const w=r===null?store.add(siguiente):store.put(siguiente);
          w.onsuccess=()=>{resultado=estado(siguiente,proyecto);};
        }catch(e){fail(e);}
      };
    });}finally{db.close();}
  }
  return Object.freeze({
    inicializar(entradas){return tx("readwrite",r=>{if(r!==null)throw error("Fixture ya existe.");return inicialMapaFixture(proyecto,entradas);});},
    leer(){return tx("readonly",r=>{if(!r)throw error("Fixture ausente.");return r;});},
    cambiar(esperada,s){return tx("readwrite",r=>{if(!r)throw error("Fixture ausente.");return cambiarMapaFixture(r,esperada,s);});},
  });
}
