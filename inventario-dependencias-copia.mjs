// A7.1. Inventario descriptivo de los archivos realmente presentes en una
// captura guardada. La coordenada y las transitivas no se deducen de nombres.
// Los bytes de proyecto son la fuente; una ficha legado solo aporta procedencia
// declarada cuando ruta, longitud y huella coinciden. Sin red ni escrituras.
import {validarIdentidadProyecto} from "./almacen-proyectos.mjs";
import {parsearCoordenada} from "./deps-coordenada.js";
import {ficheroDelOrigenSeguro} from "./indice-dependencias.js";

const MAX_ARCHIVOS=9999, MAX_TOTAL=32*1024*1024, MAX_DESCRIPTOR=2*1024*1024;
const DIGEST=/^[0-9a-f]{64}$/;
const ABI=new Set(["armeabi","armeabi-v7a","arm64-v8a","x86","x86_64","mips","mips64","riscv64"]);
const cmp=(a,b)=>a<b?-1:a>b?1:0;
export const RUTA_LOCK_DEPS="deps.lock.json";
const RUTA_LEGADO="deps.importado.json";
function rutaSegura(ruta) {
  return typeof ruta==="string" && new TextEncoder().encode(ruta).length<=1024 && !/[\\\x00-\x1f\x7f]/.test(ruta) &&
    !/^[A-Za-z]:/.test(ruta) && ruta.replace(/\/$/,"").split("/").every(p=>p && p!=="." && p!=="..");
}
export function tipoDependencia(ruta) {
  if(!rutaSegura(ruta) || ruta.endsWith("/"))return null;
  const p=ruta.split("/");
  if(p.length===2 && p[0]==="jar" && /\.jar$/i.test(p[1]))return "jar";
  if(p.length===3 && p[0]==="lib" && ABI.has(p[1]) && /\.so$/i.test(p[2]))return "nativa";
  if(p.length>=5 && p[0]==="res" && p[1]==="__deps")return "recurso";
  return null;
}
const objeto=x=>x!==null && typeof x==="object" && !Array.isArray(x);
const texto=(x,n)=>typeof x==="string" && x.length<=n && !/[\x00-\x1f\x7f]/.test(x);
const hex=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),x=>x.toString(16).padStart(2,"0")).join("");
const codificar=x=>new TextEncoder().encode(JSON.stringify(x,null,2)+"\n");
function leerJson(bytes) {
  if(!(bytes instanceof Uint8Array)||bytes.length>MAX_DESCRIPTOR)throw new Error("descriptor fuera de cota");
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
function exacta(c) {
  if(!texto(c,520))return false;
  const p=parsearCoordenada(c);
  return p.ok && !p.sinVersion && !/[\[\]()]/.test(p.version) && p.coord===c;
}
// Declared origin of the verified archive, distinct from each resulting
// file's digest. Never infer transitives or licenses from a name.
export function normalizarProcedenciaCatalogo(c,bytes,sha256) {
  if(!objeto(c)||!exacta(c.coordenada)||!texto(c.fuente,1024)||
    !(c.licencia===null||texto(c.licencia,256))||!objeto(c.artefacto))
    throw new Error("Procedencia de catálogo inválida.");
  const a=c.artefacto;
  if(!["jar","aar"].includes(a.extension)||!ficheroDelOrigenSeguro(a.fichero)||
     !a.fichero.toLowerCase().endsWith("."+a.extension)||
     !Number.isSafeInteger(a.bytes)||a.bytes<=0||a.bytes>MAX_TOTAL||!DIGEST.test(a.sha256??""))
    throw new Error("Artefacto de catálogo inválido.");
  let url;
  try{url=new URL(c.fuente);}catch{throw new Error("Fuente de catálogo inválida.");}
  if(!/^https?:$/.test(url.protocol)||url.username||url.password||url.search||url.hash||
     !url.pathname.endsWith("/"+a.fichero))throw new Error("Fuente de catálogo inválida.");
  if(a.extension==="jar"&&(c.relacion!=="identico"||a.bytes!==bytes||a.sha256!==sha256)||
     a.extension==="aar"&&c.relacion!=="componente")
    throw new Error("La procedencia no corresponde al archivo resultante.");
  return Object.freeze({coordenada:c.coordenada,fuente:c.fuente,licencia:c.licencia,
    artefacto:Object.freeze({fichero:a.fichero,extension:a.extension,bytes:a.bytes,sha256:a.sha256}),
    relacion:c.relacion});
}
function catalogoIgual(a,b){return JSON.stringify(a??null)===JSON.stringify(b??null);}
function atribuirCatalogo(f,c) {
  f.coordenada=c.coordenada;f.fuente=c.fuente;f.licencia=c.licencia;f.catalogo=c;
}
function componentesFicha(f) {
  return [f.ruta,f.tipo,f.bytes,f.sha256,f.coordenada,f.fuente,f.licencia,f.transitivas,f.catalogo??null];
}
function registroLegado(bytes) {
  if(!bytes)return new Map();
  const d=leerJson(bytes);
  if(!objeto(d)||d.version!==1||!Array.isArray(d.artefactos)||d.artefactos.length>MAX_ARCHIVOS)
    throw new Error("descriptor legado inválido");
  const r=new Map();
  for(const a of d.artefactos) {
    if(!objeto(a)||!tipoDependencia(a.ruta)||!DIGEST.test(a.sha256??"")||
      !Number.isSafeInteger(a.bytes)||a.bytes<0||a.bytes>MAX_TOTAL||r.has(a.ruta)||
      !(a.origen===undefined||texto(a.origen,1024)))throw new Error("entrada legado inválida");
    const catalogo=a.catalogo===undefined?null:normalizarProcedenciaCatalogo(a.catalogo,a.bytes,a.sha256);
    r.set(a.ruta,{bytes:a.bytes,sha256:a.sha256,origen:a.origen||null,catalogo});
  }
  return r;
}
// Valida toda la identidad del lock antes de aceptar cualquiera de sus fichas.
function leerLock(bytes) {
  if(!bytes)return null;
  const d=leerJson(bytes);
  if(!objeto(d)||d.version!==1||!Array.isArray(d.archivos)||d.archivos.length>MAX_ARCHIVOS)
    throw new Error("lock de dependencias inválido");
  const mapa=new Map(), extrasPorRuta=new Map();
  // Preserve unknown root fields and annotations of byte-identical entries
  // on explicit update. Never carry an old file annotation onto new bytes.
  const conocidos=new Set(["ruta","tipo","bytes","sha256","coordenada","fuente","licencia","transitivas","catalogo"]);
  mapa.extras=Object.fromEntries(Object.entries(d).filter(([k])=>k!=="version"&&k!=="archivos"));
  mapa.extrasPorRuta=extrasPorRuta;
  for(const a of d.archivos) {
    if(!objeto(a)||!tipoDependencia(a.ruta)||tipoDependencia(a.ruta)!==a.tipo||mapa.has(a.ruta)||
      !DIGEST.test(a.sha256??"")||!Number.isSafeInteger(a.bytes)||a.bytes<0||a.bytes>MAX_TOTAL||
      (a.coordenada!==null&&!exacta(a.coordenada))||
      (a.fuente!==null&&!texto(a.fuente,1024))||(a.licencia!==null&&!texto(a.licencia,256))||
      !(a.transitivas===null||Array.isArray(a.transitivas)&&a.transitivas.length<=MAX_ARCHIVOS&&
      a.transitivas.every(exacta)&&new Set(a.transitivas).size===a.transitivas.length))
      throw new Error("ficha lock inválida");
    const catalogo=a.catalogo===undefined?null:normalizarProcedenciaCatalogo(a.catalogo,a.bytes,a.sha256);
    if(catalogo&&(a.coordenada!==catalogo.coordenada||a.fuente!==catalogo.fuente||a.licencia!==catalogo.licencia))
      throw new Error("Metadatos del lock no cuadran con su procedencia.");
    extrasPorRuta.set(a.ruta,Object.fromEntries(Object.entries(a).filter(([k])=>!conocidos.has(k))));
    mapa.set(a.ruta,{ruta:a.ruta,tipo:a.tipo,bytes:a.bytes,sha256:a.sha256,coordenada:a.coordenada,
      fuente:a.fuente,licencia:a.licencia,transitivas:a.transitivas===null?null:[...a.transitivas].sort(cmp),
      ...(catalogo?{catalogo}:{})});
  }
  return mapa;
}
function sinMetadatos(ruta,tipo,bytes,sha256) {
  return {ruta,tipo,bytes,sha256,coordenada:null,fuente:null,licencia:null,transitivas:null};
}
export async function inventariarDependencias(entradas,{signal}={}) {
  if(!Array.isArray(entradas)||entradas.length>MAX_ARCHIVOS)throw new Error("captura fuera de cota");
  const vistos=new Set(), datos=new Map();
  let suma=0;
  for(const e of entradas) {
    signal?.throwIfAborted();
    if(!Array.isArray(e)||e.length!==2||!rutaSegura(e[0])||vistos.has(e[0].replace(/\/$/,""))||
       !(e[1] instanceof Uint8Array) || (e[0].endsWith("/")&&e[1].length))
      throw new Error("captura de proyecto inválida");
    vistos.add(e[0].replace(/\/$/,""));suma+=e[1].length;
    if(suma>MAX_TOTAL)throw new Error("captura supera 32 MiB");
    if(tipoDependencia(e[0])||[RUTA_LOCK_DEPS,RUTA_LEGADO].includes(e[0]))
      datos.set(e[0],e[1].slice());
  }
  const avisos=[];
  let legacy=new Map(),lock=null,lockInvalido=false;
  try {legacy=registroLegado(datos.get(RUTA_LEGADO));}
  catch {avisos.push("descriptor legado inválido; no se atribuyó procedencia");}
  try {lock=leerLock(datos.get(RUTA_LOCK_DEPS));}
  catch {lockInvalido=true;avisos.push("lock inválido; no se debe reemplazar implícitamente");}
  const archivos=[];
  const inconsistencias=[];
  for(const [ruta,b] of [...datos].sort(([a],[b])=>cmp(a,b))) {
    signal?.throwIfAborted();
    const tipo=tipoDependencia(ruta);
    if(!tipo)continue;
    const sha256=await hex(b), ficha=sinMetadatos(ruta,tipo,b.length,sha256);
    const l=lock?.get(ruta), anterior=legacy.get(ruta);
    let estado="sin-ficha";
    if(l) {
      if(l.bytes===ficha.bytes && l.sha256===sha256) {
        // La integridad del archivo sí está comprobada; su procedencia y
        // coordenadas son declaraciones del lock, no atestaciones externas.
        Object.assign(ficha,l);estado="coincide-lock";
      } else {estado="cambiado";inconsistencias.push({ruta,estado});}
    } else if(lock) {estado="nuevo";inconsistencias.push({ruta,estado});}
    if(anterior) {
      if(anterior.bytes===ficha.bytes&&anterior.sha256===sha256) {
        if(estado!=="coincide-lock"){
          if(anterior.catalogo)atribuirCatalogo(ficha,anterior.catalogo);
          else ficha.fuente=anterior.origen;
          if(!lock)estado="coincide-legado";
        }else if(anterior.catalogo){
          // Enrich a matching lock only if no conflicting declaration exists.
          const c=anterior.catalogo;
          if(!ficha.catalogo&&[["coordenada",c.coordenada],["fuente",c.fuente],["licencia",c.licencia]]
            .every(([k,v])=>ficha[k]===null||ficha[k]===v||
              k==="fuente"&&ficha.fuente===anterior.origen&&ficha.coordenada===null&&ficha.licencia===null))atribuirCatalogo(ficha,c);
          else if(!catalogoIgual(ficha.catalogo,c))avisos.push("Procedencia del lock y catálogo legado distintas: "+ruta);
        }
      } else avisos.push("huella legado distinta: "+ruta);
    }
    archivos.push({...ficha,estado});
  }
  for(const ruta of lock?.keys()??[])if(!datos.has(ruta))inconsistencias.push({ruta,estado:"ausente"});
  for(const ruta of legacy.keys())if(!datos.has(ruta))avisos.push("archivo legado ausente: "+ruta);
  signal?.throwIfAborted();
  const descriptor={...lock?.extras,version:1,archivos:archivos.map(({estado,...a})=>{
    // Old annotations are descriptive and only survive with the same bytes.
    const anterior=lock?.get(a.ruta);
    return anterior?.sha256===a.sha256&&anterior?.bytes===a.bytes?
      {...lock.extrasPorRuta.get(a.ruta),...a}:a;
  })};
  const diferenciasLock=[];
  if(lock){
    for(const a of descriptor.archivos){
      const antes=lock.get(a.ruta);
      if(!antes)diferenciasLock.push({ruta:a.ruta,tipo:"agregado",antes:null,despues:a});
      else if(JSON.stringify(componentesFicha(antes))!==JSON.stringify(componentesFicha(a)))
        diferenciasLock.push({ruta:a.ruta,tipo:antes.sha256!==a.sha256||antes.bytes!==a.bytes?"bytes":"metadatos",antes,despues:a});
    }
    const actuales=new Set(descriptor.archivos.map(a=>a.ruta));
    for(const antes of lock.values())if(!actuales.has(antes.ruta))
      diferenciasLock.push({ruta:antes.ruta,tipo:"quitado",antes,despues:null});
  }
  const lockSha256=datos.has(RUTA_LOCK_DEPS)?await hex(datos.get(RUTA_LOCK_DEPS)):null;
  signal?.throwIfAborted();
  const propuesta=codificar(descriptor);
  if(propuesta.byteLength>MAX_DESCRIPTOR)throw new Error("El inventario supera la cota del descriptor.");
  return {archivos,avisos,inconsistencias:inconsistencias.sort((a,b)=>cmp(a.ruta,b.ruta)),
    lockPresente:datos.has(RUTA_LOCK_DEPS),lockValido:!lockInvalido,
    coincide:!!lock && inconsistencias.length===0&&diferenciasLock.length===0,lockSha256,diferenciasLock,
    // Sin permiso implícito de instalación/escritura o actualización. Una
    // vista puede exportar estos bytes como propuesta para revisión explícita.
    propuesta};
}

// Frontera compartida de sólo lectura. El proveedor entrega una captura
// propia de la identidad registrada. Una revisión versionada requiere
// revalidación antes y después de interpretar sus bytes; legacy captura
// bajo su candado, sin atribuirle un contador que no tiene.
export async function leerInventarioDependenciasProyecto({id,capturar,signal}={}){
  if(typeof id!=="string"||!(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/).test(id)||typeof capturar!=="function")
    throw Error("UUID o lector de dependencias inválido.");
  signal?.throwIfAborted();
  const c=await capturar(id,signal),identidad=validarIdentidadProyecto(c?.identidad);
  if(identidad.id!==id||identidad.root!=="/proyectos/"+id)throw Error("Captura de dependencias de otro UUID.");
  const revision=c.revision??null;
  if(revision!==null&&(!Number.isSafeInteger(revision)||revision<0||typeof c.sigueVigente!=="function"))
    throw Error("Revisión de dependencias inválida.");
  async function vigente(){
    signal?.throwIfAborted();
    if(revision!==null&&(c.revision!==revision||await c.sigueVigente()!==true))throw Error("La revisión de dependencias cambió.");
    signal?.throwIfAborted();
  }
  await vigente();
  const inventario=await inventariarDependencias(c.entradas,{signal});
  await vigente();
  return Object.freeze({identidad,revision,inventario});
}
export function mismaPropuestaDependencias(a,b){
  if(!a||!b||a.identidad.id!==b.identidad.id||a.revision!==b.revision||
     a.inventario.lockSha256!==b.inventario.lockSha256)return false;
  const x=a.inventario.propuesta,y=b.inventario.propuesta;
  return x.length===y.length&&x.every((v,i)=>v===y[i]);
}

// Validación neutral de una escritura explícita del lock, sin realizarla.
// Un null expresa creación; en actualización el hash anterior es obligatorio.
export async function planificarEscrituraLock(entradas,propuesta,hashAnterior=null,{signal}={}){
  if(!(propuesta instanceof Uint8Array)||!propuesta.length||propuesta.length>MAX_DESCRIPTOR||
    (hashAnterior!==null&&!DIGEST.test(hashAnterior??"")))throw Error("Propuesta de lock inválida.");
  const esperada=propuesta.slice(),inventario=await inventariarDependencias(entradas,{signal});
  if(hashAnterior===null){
    if(inventario.lockPresente)throw Error("Ya hay un lock guardado. No se reemplazó.");
  }else{
    if(!inventario.lockPresente||!inventario.lockValido)throw Error("El lock guardado falta o no es válido; no se reemplazó.");
    if(inventario.lockSha256!==hashAnterior)throw Error("El lock guardado cambió. Vuelve a revisar la actualización.");
  }
  if(esperada.length!==inventario.propuesta.length||!esperada.every((x,i)=>x===inventario.propuesta[i]))
    throw Error("Las dependencias cambiaron. "+(hashAnterior===null?"Actualiza y revisa la propuesta.":"Vuelve a revisar la actualización."));
  if(hashAnterior!==null&&!inventario.diferenciasLock.length)throw Error("El lock ya coincide; no se escribió.");
  signal?.throwIfAborted();
  const anterior=entradas.find(([r])=>r===RUTA_LOCK_DEPS)?.[1]??null;
  return Object.freeze({ruta:RUTA_LOCK_DEPS,anterior:anterior?.slice()??null,datos:esperada});
}
