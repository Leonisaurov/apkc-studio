// A7.1. Inventario descriptivo de los archivos realmente presentes en una
// captura guardada. La coordenada y las transitivas no se deducen de nombres.
// Los bytes de proyecto son la fuente; una ficha legado solo aporta procedencia
// declarada cuando ruta, longitud y huella coinciden. Sin red ni escrituras.
import {parsearCoordenada} from "./deps-coordenada.js";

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
    r.set(a.ruta,{bytes:a.bytes,sha256:a.sha256,origen:a.origen||null});
  }
  return r;
}
// Valida toda la identidad del lock antes de aceptar cualquiera de sus fichas.
function leerLock(bytes) {
  if(!bytes)return null;
  const d=leerJson(bytes);
  if(!objeto(d)||d.version!==1||!Array.isArray(d.archivos)||d.archivos.length>MAX_ARCHIVOS)
    throw new Error("lock de dependencias inválido");
  const mapa=new Map();
  for(const a of d.archivos) {
    if(!objeto(a)||!tipoDependencia(a.ruta)||tipoDependencia(a.ruta)!==a.tipo||mapa.has(a.ruta)||
      !DIGEST.test(a.sha256??"")||!Number.isSafeInteger(a.bytes)||a.bytes<0||a.bytes>MAX_TOTAL||
      (a.coordenada!==null&&!exacta(a.coordenada))||
      (a.fuente!==null&&!texto(a.fuente,1024))||(a.licencia!==null&&!texto(a.licencia,256))||
      !(a.transitivas===null||Array.isArray(a.transitivas)&&a.transitivas.length<=MAX_ARCHIVOS&&
      a.transitivas.every(exacta)&&new Set(a.transitivas).size===a.transitivas.length))
      throw new Error("ficha lock inválida");
    mapa.set(a.ruta,{ruta:a.ruta,tipo:a.tipo,bytes:a.bytes,sha256:a.sha256,coordenada:a.coordenada,
      fuente:a.fuente,licencia:a.licencia,transitivas:a.transitivas===null?null:[...a.transitivas].sort(cmp)});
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
    if(!l && anterior) {
      if(anterior.bytes===b.length&&anterior.sha256===sha256) {
        ficha.fuente=anterior.origen; if(!lock)estado="coincide-legado";
      } else avisos.push("huella legado distinta: "+ruta);
    }
    archivos.push({...ficha,estado});
  }
  for(const ruta of lock?.keys()??[])if(!datos.has(ruta))inconsistencias.push({ruta,estado:"ausente"});
  for(const ruta of legacy.keys())if(!datos.has(ruta))avisos.push("archivo legado ausente: "+ruta);
  signal?.throwIfAborted();
  const descriptor={version:1,archivos:archivos.map(({estado,...a})=>a)};
  const propuesta=codificar(descriptor);
  if(propuesta.byteLength>MAX_DESCRIPTOR)throw new Error("El inventario supera la cota del descriptor.");
  return {archivos,avisos,inconsistencias:inconsistencias.sort((a,b)=>cmp(a.ruta,b.ruta)),
    lockPresente:datos.has(RUTA_LOCK_DEPS),lockValido:!lockInvalido,
    coincide:!!lock && inconsistencias.length===0,
    // Sin permiso implícito de instalación/escritura o actualización. Una
    // vista puede exportar estos bytes como propuesta para revisión explícita.
    propuesta};
}
