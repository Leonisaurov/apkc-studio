// Contrato de completado local para el editor de copias UUID. Sólo datos
// positivos leídos del SDK seleccionado; nunca descarga ni escribe un JAR.
import {CATALOGO_SDK,capturarSdkParaBuild} from "./catalogo-sdk.mjs";
import {buscarFinDirectorio,leerEntradasDirectorio,clasesDelJar,offsetDeDatosLocales,infoDeClase,
  contextoDeCompletado,agregarIdsDeXml} from "./autocompletado-datos.js";
import {contextoXml,sugerenciasXml,TIPOS_VERIFICABLES} from "./xml-editor.js";
export const COTAS_COMPLETADO=Object.freeze({texto:128*1024,xml:32*1024,jar:64*1024*1024,directorio:8*1024*1024,
  entradas:30000,clase:4*1024*1024,herencia:16,cache:48,metodosPorClase:2048,metodosTotales:4096,lista:50,recursos:4096});
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CLASE=/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;
const METODO=/^[A-Za-z_$][\w$]*$/;
const decoder=new TextDecoder();
const epoch=n=>Number.isSafeInteger(n)&&n>=0||typeof n==="string"&&n.length<=512;
const orden=(a,b)=>a<b?-1:a>b?1:0;
function validarConsulta(q) {
  if(!q||typeof q.proyectoId!=="string"||!UUID.test(q.proyectoId)||typeof q.ruta!=="string"||
    !q.ruta.startsWith("/proyectos/"+q.proyectoId+"/")||!epoch(q.epoca)||
    !epoch(q.contexto??q.epoca)||typeof q.texto!=="string"||
    !Number.isSafeInteger(q.cursor)||q.cursor<0||q.cursor>q.texto.length)throw new TypeError("Consulta fuera de ámbito UUID.");
  const partes=q.ruta.slice(12+q.proyectoId.length).split("/");
  if(partes.some(p=>!p||p==="."||p===".."||/[\\\x00-\x1f\x7f]/.test(p))||partes[0]==="build")
    throw new TypeError("Ruta fuera de las fuentes editables.");
}
function salida(q,ctx,estado,nota,lista=[],sdk=null,alternativas=[]) {
  return Object.freeze({proyectoId:q.proyectoId,ruta:q.ruta,epoca:q.epoca,contexto:q.contexto??q.epoca,cursor:q.cursor,
    desde:ctx?.desde??q.cursor,hasta:ctx?.hasta??q.cursor,modo:ctx?.modo??null,estado,nota,sdk,
    alternativas:Object.freeze([...alternativas]),lista:Object.freeze(lista.map(x=>Object.freeze(x)))});
}
function mapaRecursos(q) {
  const r=q.inventario,datos=Object.create(null);
  if(!r||r.proyectoId!==q.proyectoId||r.contexto!==(q.contexto??q.epoca)||!r.recursos)return datos;
  let suma=0;
  for(const tipo of [...TIPOS_VERIFICABLES,"id"]) {
    if(!Object.hasOwn(r.recursos,tipo))continue;
    const nombres=r.recursos[tipo];
    if(!(nombres instanceof Set)||(suma+=nombres.size)>COTAS_COMPLETADO.recursos)return Object.create(null);
    datos[tipo]=new Set();
    for(const n of nombres) {
      if(typeof n!=="string"||!/^\w[\w.-]{0,255}$/.test(n))continue;
      datos[tipo].add(n);
    }
  }
  return datos;
}
async function verificarBytes(leer,captura,control) {
  const raw=await leer(captura.rutaCanonica,{maximo:captura.bytes,signal:control.signal});
  control.signal.throwIfAborted();
  if(raw===null||raw===undefined)return {estado:"sin-sdk"};
  let bytes;
  if(raw instanceof Blob) {
    if(raw.size!==captura.bytes)return {estado:"sdk-invalido"};
    bytes=new Uint8Array(await raw.arrayBuffer());
  } else if(raw instanceof Uint8Array&&raw.byteLength===captura.bytes)bytes=new Uint8Array(raw);
  else if(raw instanceof ArrayBuffer&&raw.byteLength===captura.bytes)bytes=new Uint8Array(raw.slice(0));
  else return {estado:"sdk-invalido"};
  control.signal.throwIfAborted();
  const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
  control.signal.throwIfAborted();
  return sha===captura.sha256?{estado:"verificado",bytes}:{estado:"sdk-invalido"};
}
function indiceJar(bytes) {
  const fin=buscarFinDirectorio(bytes);
  if(!fin||fin.zip64||fin.entradas>COTAS_COMPLETADO.entradas||fin.tamanoDirectorio>COTAS_COMPLETADO.directorio||
    fin.inicioDirectorio+fin.tamanoDirectorio>bytes.length-22)return null;
  const entradas=leerEntradasDirectorio(bytes.subarray(fin.inicioDirectorio,fin.inicioDirectorio+fin.tamanoDirectorio));
  if(entradas.length!==fin.entradas)return null;
  const porSimple=new Map(),porRuta=new Map(),ambiguas=new Set();
  let parcial=false;
  for(const c of clasesDelJar(entradas)) {
    if(!CLASE.test(c.ruta)){parcial=true;continue;}
    if(ambiguas.has(c.ruta))continue;
    if(porRuta.has(c.ruta)){ambiguas.add(c.ruta);porRuta.delete(c.ruta);parcial=true;continue;}
    if(c.entrada.local<0||c.entrada.local+30>fin.inicioDirectorio){parcial=true;continue;}
    porRuta.set(c.ruta,{...c.entrada,ruta:c.ruta,simple:c.simple});
  }
  for(const c of porRuta.values()) {
    const lista=porSimple.get(c.simple)??[];lista.push(c);porSimple.set(c.simple,lista);
  }
  return {bytes,porRuta,porSimple,parcial,limite:fin.inicioDirectorio,leidas:new Map()};
}
async function inflar(bytes,maximo) {
  const lector=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const trozos=[];let n=0;
  try {
    for(;;){const {done,value}=await lector.read();if(done)break;
      if((n+=value.length)>maximo){await lector.cancel();return null;}
      trozos.push(value);
    }
  } finally {lector.releaseLock();}
  const resultado=new Uint8Array(n);let i=0;
  for(const t of trozos){resultado.set(t,i);i+=t.length;}
  return resultado;
}
async function leerClase(indice,c) {
  if(indice.leidas.has(c.ruta))return indice.leidas.get(c.ruta);
  const promesa=(async()=>{
    try {
      const b=indice.bytes,h=b.subarray(c.local,c.local+30),offset=offsetDeDatosLocales(h);
      const dv=new DataView(h.buffer,h.byteOffset,h.byteLength),inicio=c.local+offset;
      if(offset<0||inicio>indice.limite||dv.getUint16(8,true)!==c.metodo||
         decoder.decode(b.subarray(c.local+30,c.local+30+dv.getUint16(26,true)))!==c.nombre||
         c.comprimido>COTAS_COMPLETADO.clase||c.descomprimido>COTAS_COMPLETADO.clase||
         inicio+c.comprimido>indice.limite)return null;
      const bruto=b.subarray(inicio,inicio+c.comprimido);
      const datos=c.metodo===0?bruto:c.metodo===8?await inflar(bruto,c.descomprimido):null;
      if(!datos||datos.length!==c.descomprimido)return null;
      const info=infoDeClase(datos);
      return info.nombre===c.ruta?{...info,metodos:info.metodos.slice(0,COTAS_COMPLETADO.metodosPorClase),
        parcial:info.metodos.length>COTAS_COMPLETADO.metodosPorClase}:null;
    }catch(_){return null;}
  })();
  indice.leidas.set(c.ruta,promesa);
  if(indice.leidas.size>COTAS_COMPLETADO.cache)indice.leidas.delete(indice.leidas.keys().next().value);
  return promesa;
}
function limitar(lista,prefijo) {
  const p=String(prefijo??"").toLowerCase();
  const nombre=x=>String(x.filtro||x.texto).toLowerCase();
  return lista.filter(x=>nombre(x).includes(p)).sort((a,b)=>
    Number(!nombre(a).startsWith(p))-Number(!nombre(b).startsWith(p))||
    orden(a.texto,b.texto)||orden(a.pista,b.pista)).slice(0,COTAS_COMPLETADO.lista);
}
function clases(indice,prefijo) {
  const lista=[];
  for(const [simple,entradas] of indice.porSimple) {
    for(const c of entradas)lista.push({texto:simple,insertar:c.ruta,pista:c.ruta,clase:"clase-sdk"});
  }
  return limitar(lista,prefijo);
}
async function metodos(indice,ctx,vigente) {
  const candidatas=ctx.clase.includes(".")?[indice.porRuta.get(ctx.clase)].filter(Boolean):indice.porSimple.get(ctx.clase)??[];
  if(!candidatas.length)return {lista:[],estado:"sin-coincidencias",alternativas:[]};
  if(candidatas.length>1)return {lista:[],estado:"ambiguo",alternativas:candidatas.map(c=>c.ruta).sort(orden)};
  let c=candidatas[0],nivel=0,parcial=false;
  const nombres=new Set(),visitadas=new Set(),lista=[];
  while(c&&vigente()) {
    if(visitadas.has(c.ruta)||nivel>=COTAS_COMPLETADO.herencia){parcial=true;break;}
    visitadas.add(c.ruta);nivel++;
    const info=await leerClase(indice,c);
    if(!vigente())break;
    if(!info){parcial=true;break;}
    if(info.parcial)parcial=true;
    for(const m of info.metodos) {
      if(!m.publico||!METODO.test(m.nombre)||m.descriptor.length>512)continue;
      if(lista.length>=COTAS_COMPLETADO.metodosTotales){parcial=true;break;}
      const k=m.nombre+"\0"+m.descriptor;
      if(nombres.has(k))continue;nombres.add(k);
      lista.push({texto:m.nombre,insertar:m.nombre,pista:c.ruta+" · "+(m.estatico?"static ":"")+m.descriptor,clase:"metodo-sdk"});
    }
    c=info.superclase?indice.porRuta.get(info.superclase):null;
    if(info.superclase&&!c)parcial=true;
  }
  return {lista:limitar(lista,ctx.prefijo),estado:parcial?"parcial":"listo",alternativas:[]};
}
const NOTA_SDK="Sugerencias del android.jar verificado, aproximadas: no resuelven imports, acceso de clase, interfaces, genéricos ni tipos Java. Ausencia no implica que una API no exista.";
export function crearAutocompletadoCopia({leerJar,catalogo=CATALOGO_SDK}={}) {
  if(typeof leerJar!=="function")throw new TypeError("Falta lector local del SDK.");
  let serie=0,cache=null,cola=Promise.resolve(),colaMetodos=Promise.resolve(),cerrado=false;
  function invalidar(){serie++;if(cache){const anterior=cache;cache=null;anterior.control.abort();}}
  function preparar(captura,epoca) {
    const clave=JSON.stringify([captura.proyectoId,captura.descriptorId,captura.sha256,captura.revision,epoca]);
    if(cache?.clave===clave)return cache;
    if(cache)cache.control.abort();
    const f={clave,control:new AbortController(),promesa:null};
    cache=f;
    f.promesa=cola.catch(()=>{}).then(async()=>{
      if(cache!==f||cerrado)return {estado:"obsoleto"};
      try {
        if(captura.bytes>COTAS_COMPLETADO.jar)return {estado:"limitado"};
        const r=await verificarBytes(leerJar,captura,f.control);
        if(r.estado!=="verificado")return r;
        const indice=indiceJar(r.bytes);
        return indice?{estado:"verificado",indice}:{estado:"sdk-no-indexado"};
      }catch(_){return {estado:cache===f?"sdk-no-disponible":"obsoleto"};}
    });
    cola=f.promesa.catch(()=>{});
    return f;
  }
  async function consultar(q0) {
    if(cerrado)return null;
    const mi=++serie;
    let q;
    try {validarConsulta(q0);q={...q0};}catch(e){invalidar();throw e;}
    const vigente=()=>!cerrado&&mi===serie;
    const obsoleto=()=>salida(q,null,"obsoleto","Solicitud reemplazada.");
    if(q.texto.length>COTAS_COMPLETADO.texto)return salida(q,null,"limitado","Fuente demasiado grande para completado local.");
    if(/\.xml$/i.test(q.ruta)) {
      if(q.texto.length>COTAS_COMPLETADO.xml||(q.texto.match(/[<=]/g)||[]).length>512)
        return salida(q,null,"limitado","XML demasiado grande para sugerencias locales.");
      const ctx=contextoXml(q.texto,q.cursor);
      if(!ctx)return salida(q,ctx,"sin-contexto","Contexto XML no reconocido.");
      const recursos=mapaRecursos(q);
      const r=sugerenciasXml(ctx,{recursos,id:agregarIdsDeXml(q.texto,{}).id??null,ruta:q.ruta});
      return salida(q,ctx,"parcial","Sólo sugerencias positivas del catálogo XML y recursos locales de esta generación.",
        limitar(r.lista,ctx.prefijo));
    }
    if(!/\.java$/i.test(q.ruta))return salida(q,null,"sin-contexto","Extensión no analizada.");
    const ctx=contextoDeCompletado(q.texto,q.cursor);
    if(!ctx)return salida(q,ctx,"sin-contexto","Contexto léxico no reconocido.");
    if(ctx.modo!=="clases"&&ctx.modo!=="metodos")return salida(q,ctx,"sin-contexto","No se mezclan los recursos R del proyecto con los del sistema.");
    if(!q.seleccion){if(cache){cache.control.abort();cache=null;}return salida(q,ctx,"sin-sdk","No hay SDK seleccionado; no se usa otro JAR.");}
    let captura;
    try {captura=capturarSdkParaBuild(q.seleccion,{catalogo});}catch(_){invalidar();return salida(q,ctx,"sdk-invalido","La selección SDK no coincide con el catálogo.");}
    if(captura.proyectoId!==q.proyectoId){invalidar();return salida(q,ctx,"sdk-invalido","La selección pertenece a otro proyecto.");}
    const sdk=Object.freeze({id:captura.descriptorId,sha256:captura.sha256,revision:captura.revision,
      proveedor:captura.proveedor,api:captura.compileSdk,cobertura:catalogo.porId(captura.descriptorId).cobertura.estado});
    const f=preparar(captura,q.epoca),r=await f.promesa;
    if(!vigente()||cache!==f)return obsoleto();
    if(r.estado!=="verificado")return salida(q,ctx,r.estado,"No se dispone de un índice SDK verificado.",[],sdk);
    if(ctx.modo==="clases")return salida(q,ctx,"parcial",NOTA_SDK,clases(r.indice,ctx.prefijo),sdk);
    const trabajo=colaMetodos.catch(()=>{}).then(()=>vigente()&&cache===f?metodos(r.indice,ctx,vigente):null);
    colaMetodos=trabajo.catch(()=>{});
    const m=await trabajo;
    if(!m||!vigente()||cache!==f)return obsoleto();
    return salida(q,ctx,m.estado==="ambiguo"?"ambiguo":"parcial",m.estado==="ambiguo"?
      "Nombre de clase ambiguo. Escribe su nombre cualificado antes del punto. "+NOTA_SDK:NOTA_SDK,
      m.lista,sdk,m.alternativas);
  }
  return Object.freeze({consultar,invalidar,cerrar(){invalidar();cerrado=true;}});
}
