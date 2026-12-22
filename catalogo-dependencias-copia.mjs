// A7.2: catálogo estático del mismo origen. Reutiliza el contrato del resolver
// legado para interpretar índice, coordenadas, límites, tamaño y SHA. No abre
// relays, no navega URLs declaradas, no ejecuta código ni escribe en OPFS.
import {leerIndice,validarEntrada,buscarArtefacto,ficheroDelOrigenSeguro} from "./indice-dependencias.js";
import {MAX_ARTEFACTO,sha256Hex} from "./planes-dependencias.js";
import {leerBytesAcotado} from "./wisp.js"; // únicamente lector acotado común al resolver local

export const MAX_ACTIVACION_CATALOGO=32*1024*1024;
const LOCK_CACHE_LEGADO="apkc-studio:/proyecto";
const PRIVADOS=new WeakMap();
const nombreDe=e=>e.fichero.slice(e.fichero.lastIndexOf("/")+1);
const revisar=s=>s?.throwIfAborted();
const normalizar=x=>String(x??"").normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
const textoOpcional=(x,max=512)=>typeof x==="string"&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x)?x:"";
function validar(e){
  const problema=validarEntrada(e);
  if(problema)throw new Error("Descriptor del catálogo no válido: "+problema);
}
function fichaDe(e){
  validar(e);
  return Object.freeze({
    coordenada:e.coordenada,grupo:e.grupo,artefacto:e.artefacto,version:e.version,
    extension:e.extension,fichero:e.fichero,nombre:nombreDe(e),bytes:e.bytes,sha256:e.sha256,
    licencia:textoOpcional(e.licencia),licencia_url:textoOpcional(e.licencia_url,1024),
    fecha:textoOpcional(e.fecha),proveedor:textoOpcional(e.proveedor),fuente:textoOpcional(e.fuente,1024),
    descripcion:textoOpcional(e.descripcion,1024),
  });
}
export function rutaCacheCatalogo(e) {
  validar(e);
  // Misma ruta que resolverDependencia; no confundir con el fichero HTTP
  // ni con jar/ del proyecto independiente.
  return "/deps/"+e.grupo+"/"+e.artefacto+"/"+e.version+"/"+nombreDe(e);
}

export function esActivableCatalogo(e) {
  return ["jar","aar"].includes(e?.extension)&&e.bytes<=MAX_ACTIVACION_CATALOGO;
}

// Lee únicamente la caché canónica que ya crea el resolver legado. Su
// descriptor deps.json no se usa como prueba de integridad: el catálogo
// elegido sigue siendo la referencia y los bytes han de concordar.
export async function leerCacheCatalogo(e,{storage=globalThis.navigator?.storage,locks=globalThis.navigator?.locks,signal}={}) {
  const ruta=rutaCacheCatalogo(e);revisar(signal);
  if(!storage?.getDirectory||!locks?.request)return {estado:"no-disponible"};
  try {
    const opciones=signal?{mode:"shared",signal}:{mode:"shared"};
    return await locks.request(LOCK_CACHE_LEGADO,opciones,async()=>{
      revisar(signal);
      const tramos=ruta.slice(1).split("/");let d=await storage.getDirectory();
      revisar(signal);
      for(const t of tramos.slice(0,-1)){d=await d.getDirectoryHandle(t);revisar(signal);}
      const file=await (await d.getFileHandle(tramos.at(-1))).getFile();
      revisar(signal);
      if(file.size!==e.bytes)return {estado:"invalido"};
      const bytes=new Uint8Array(await file.arrayBuffer());revisar(signal);
      return {estado:"leido",bytes};
    });
  } catch(err) {
    revisar(signal);
    return {estado:err?.name==="NotFoundError"?"ausente":"no-disponible"};
  }
}

export function crearCatalogoDependenciasCopia({
  base=new URL("./",import.meta.url), fetchImpl=globalThis.fetch,
  leerCache=leerCacheCatalogo,
}={}) {
  const b=new URL(base);
  // El consumidor real no acepta entradas de URL de la persona; usa el
  // directorio del módulo en el origen de la página. La inyección de base es
  // solo para harness local. En navegador, incluso una base inyectada debe
  // coincidir con el origen real.
  if(!/^https?:$/.test(b.protocol)||b.username||b.password||b.search||b.hash||
     !b.pathname.endsWith("/")||(globalThis.location&&b.origin!==globalThis.location.origin))
    throw new TypeError("El catálogo debe pertenecer al mismo origen HTTP(S).");
  if(typeof fetchImpl!=="function"||typeof leerCache!=="function")throw new TypeError("Falta lector de catálogo.");
  const pedir=async(r,op={},signal)=>{
    revisar(signal);
    const u=new URL(r,b),rel=u.pathname.slice(b.pathname.length);
    if(u.origin!==b.origin||!u.pathname.startsWith(b.pathname)||u.username||u.password||u.search||u.hash||
      !(rel==="deps-index.json"||ficheroDelOrigenSeguro(rel)))throw new Error("Ruta fuera del catálogo del origen.");
    const respuesta=await fetchImpl(u.href,{...op,cache:"no-store",credentials:"same-origin",mode:"same-origin",redirect:"error",signal});
    revisar(signal);
    if(respuesta.redirected||(respuesta.url&&respuesta.url!==u.href))throw new Error("La respuesta no pertenece al fichero solicitado.");
    return respuesta;
  };
  async function cargar(signal) {
    const datos=await leerIndice({ruta:new URL("deps-index.json",b).href,fetchImpl:(r,o)=>pedir(r,o,signal)});
    revisar(signal);
    const indice=Object.freeze({version:datos.version,generado:textoOpcional(datos.generado),
      origen:b.origin,artefactos:Object.freeze(datos.artefactos.map(fichaDe))});
    PRIVADOS.set(indice,b.href);
    return indice;
  }
  function buscar(indice,consulta,modo="metadatos") {
    if(PRIVADOS.get(indice)!==b.href)throw new Error("Índice no cargado desde este origen.");
    if(typeof consulta!=="string"||consulta.length>520)throw new TypeError("Consulta demasiado larga.");
    if(modo==="exacta"){
      const a=buscarArtefacto(indice,consulta);return a?[a]:[];
    }
    if(modo!=="metadatos")throw new TypeError("Modo de búsqueda desconocido.");
    const terminos=normalizar(consulta.trim()).split(/\s+/).filter(Boolean);
    if(!terminos.length)return [...indice.artefactos];
    return indice.artefactos.filter(a=>{
      const texto=normalizar([a.coordenada,a.extension,a.fichero,a.licencia,a.proveedor,a.fuente,a.descripcion,a.fecha].join(" "));
      return terminos.every(t=>texto.includes(t));
    });
  }
  async function obtener(indice,coordenada,{signal}={}) {
    revisar(signal);
    if(PRIVADOS.get(indice)!==b.href)throw new Error("Vuelve a consultar el catálogo del origen.");
    const e=buscarArtefacto(indice,coordenada);
    if(!e)throw new Error("La coordenada exacta no está en este catálogo.");
    validar(e);
    const cache=await leerCache(e,{signal});revisar(signal);
    const verificar=async bytes=>{
      if(!(bytes instanceof Uint8Array)||bytes.length!==e.bytes)return false;
      const hash=await sha256Hex(bytes);revisar(signal);return hash===e.sha256;
    };
    let bytes,fuente,estadoCache=cache?.estado??"no-disponible";
    if(estadoCache==="leido"&&cache?.bytes instanceof Uint8Array&&cache.bytes.length===e.bytes){
      // Copia antes de hash para no depender de almacenamiento o proveedor
      // mutable durante una validación asíncrona.
      const copia=new Uint8Array(cache.bytes);
      if(await verificar(copia)){bytes=copia;fuente="cache-canonica";estadoCache="verificado";}
      else estadoCache="invalido";
    }else if(estadoCache==="leido")estadoCache="invalido";
    if(!bytes){
      let respuesta;
      try{respuesta=await pedir("./"+e.fichero,{},signal);}
      catch(err){
        revisar(signal);
        if(estadoCache==="invalido")throw new Error("La caché canónica no coincide y el origen no respondió: "+(err?.message??"error de red"));
        throw err;
      }
      if(!respuesta.ok)throw new Error("El artefacto respondió "+respuesta.status+": "+e.fichero);
      const tipo=String(respuesta.headers.get("content-type")||"application/octet-stream");
      if(/text\/html/i.test(tipo))throw new Error("El origen devolvió HTML, no el artefacto.");
      // Igual que resolverDependencia: cota durante la lectura y tamaño
      // exacto + SHA antes de entregar bytes. El tamaño declarado permite
      // cortar antes si una respuesta es mayor que la ficha revisada.
      bytes=await leerBytesAcotado(respuesta,Math.min(MAX_ARTEFACTO,e.bytes));revisar(signal);
      if(bytes.length!==e.bytes)throw new Error("El tamaño no coincide con el índice.");
      if(!await verificar(bytes))throw new Error("El SHA-256 no coincide con el índice.");
      fuente="origen";
    }
    revisar(signal);
    // Blob inmutable: el plan obtiene copia propia, no se altera entre
    // revisión y activación. No se escribe caché adicional ni proyecto.
    return Object.freeze({ficha:e,archivo:new Blob([bytes],{type:"application/octet-stream"}),
      procedencia:Object.freeze({coordenada:e.coordenada,fuente:new URL(e.fichero,b).href,
        licencia:e.licencia||null,artefacto:Object.freeze({fichero:e.fichero,extension:e.extension,bytes:e.bytes,sha256:e.sha256})}),
      fuente,estadoCache});
  }
  return Object.freeze({cargar,buscar,obtener});
}
