// Read-only, syntactic lookup of known local Java top-level type declarations.
// Not a Java name resolver: no overloads, locals, static imports, nested
// types, unqualified names or SDK/dependency lookup. Source text is authority;
// a matching file name alone is never a declaration.
import {tokensJavaDeclaracion} from "./esquema-codigo-copia.mjs";
const raizValida=/^\/proyectos\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const src=/^src\/(?:main\/java\/)?[^/]+(?:\/[^/]+)*\.java$/;
const enc=new TextEncoder();
const MAX_ARCHIVOS=128,MAX_BYTES=4*1024*1024,MAX_FUENTE=512*1024;
const id=/^[A-Za-z_$][A-Za-z0-9_$]*$/;
const reservadas=new Set("abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null _ record sealed permits var yield".split(" "));
const declaradores=new Set(["class","interface","enum","record"]);
const modificadores=new Set(["public","abstract","final","strictfp","sealed"]);
const esRuta=rel=>typeof rel==="string"&&rel.length<=768&&!rel.split("/").some(x=>!x||x==="."||x===".."||/[\\\x00-\x1f\x7f]/.test(x));
export const esFuenteDeclaracionJava=rel=>esRuta(rel)&&src.test(rel)&&!/^src\/(?:main\/java\/)?__deps\//.test(rel);
const esId=t=>!!t?.id&&id.test(t.v)&&!reservadas.has(t.v);
const nombreValido=n=>typeof n==="string"&&n.split(".").length>=1&&n.split(".").every(x=>id.test(x)&&!reservadas.has(x));

function analizar(texto) {
  if(typeof texto!=="string"||texto.length>MAX_FUENTE||enc.encode(texto).length>MAX_FUENTE)throw Error("Java fuera de cota (512 KiB).");
  const {tokens:ts,parejas}=tokensJavaDeclaracion(texto);
  const v=i=>ts[i]?.v;
  function nombre(i) {
    if(!esId(ts[i]))return null;
    const primero=i,partes=[v(i++)];
    while(v(i)==="."&&esId(ts[i+1])){partes.push(v(i+1));i+=2;}
    return {nombre:partes.join("."),partes,primero,ultimo:i-1,siguiente:i};
  }
  let paquete="",tienePaquete=false,puedePaquete=true;
  const imports=[],declaraciones=[],referencias=[],nombresImportados=new Map();
  function ref(n,contexto) {
    if(!n||n.partes.length<2)return;
    referencias.push({literal:n.nombre,contexto,inicio:ts[n.primero].inicio,fin:ts[n.ultimo].fin,primero:n.primero,ultimo:n.ultimo});
  }
  function anotacion(i) {
    const n=nombre(i+1);if(!n)throw Error("Anotación Java no medida.");
    const j=n.siguiente;
    return v(j)==="("?parejas.get(j)+1:j;
  }
  for(let i=0;i<ts.length;) {
    if(v(i)===";"){i++;puedePaquete=false;continue;}
    // package annotations are accepted only before a syntactically valid package.
    let j=i;
    while(v(j)==="@"&&v(j+1)!=="interface")j=anotacion(j);
    if(v(j)==="package"){
      if(!puedePaquete||tienePaquete)throw Error("Declaración package duplicada o fuera de lugar.");
      const n=nombre(j+1);if(!n||v(n.siguiente)!==";")throw Error("Package Java no literal.");
      paquete=n.nombre;tienePaquete=true;puedePaquete=false;i=n.siguiente+1;continue;
    }
    puedePaquete=false;
    if(v(i)==="import") {
      if(declaraciones.length)throw Error("Import después de una declaración Java.");
      const estatico=v(i+1)==="static",n=nombre(i+(estatico?2:1));
      if(!n)throw Error("Import Java no literal.");
      let k=n.siguiente,estrella=v(k)==="."&&v(k+1)==="*";
      if(estrella)k+=2;
      if(v(k)!==";")throw Error("Import Java incompleto.");
      if(!estatico&&!estrella){
        if(n.partes.length<2)throw Error("Import Java sin paquete.");
        const simple=n.partes.at(-1),anterior=nombresImportados.get(simple);
        if(anterior&&anterior!==n.nombre)throw Error("Imports con nombre simple ambiguo.");
        nombresImportados.set(simple,n.nombre);imports.push(n.nombre);ref(n,"import");
      }
      i=k+1;continue;
    }
    // A complete, top-level named declaration. Skip bodies using the lexical
    // pair map; classes in methods/anonymous bodies can never be indexed.
    j=i;
    for(;;){
      if(v(j)==="@"&&v(j+1)!=="interface"){j=anotacion(j);continue;}
      if(modificadores.has(v(j))){j++;continue;}
      if(v(j)==="non"&&v(j+1)==="-"&&v(j+2)==="sealed"){j+=3;continue;}
      break;
    }
    let tipo=v(j);
    if(tipo==="@"&&v(j+1)==="interface"){tipo="@interface";j++;}
    else if(!declaradores.has(tipo))throw Error("Declaración Java de nivel superior fuera del subconjunto.");
    const n=ts[j+1];
    if(!esId(n))throw Error("Nombre de declaración Java no literal.");
    const nombreCompleto=paquete?paquete+"."+n.v:n.v;
    let cuerpo=j+2;
    for(;cuerpo<ts.length&&cuerpo<=j+512;cuerpo++){
      const t=v(cuerpo);
      if(t==="{")break;
      if([";","}","="].includes(t))throw Error("Cabecera Java incompleta.");
      if(t==="("||t==="["){cuerpo=parejas.get(cuerpo);continue;}
      if(t==="extends"||t==="implements"){
        const q=nombre(cuerpo+1);
        // Exact qualified name, no attempt to resolve the following generic arguments.
        if(q&&q.partes.length>=2&&["<","{",",",">","implements","permits"].includes(v(q.siguiente)))ref(q,t);
      }
    }
    if(v(cuerpo)!=="{"||!parejas.has(cuerpo))throw Error("Cuerpo Java incompleto o cabecera fuera de cota.");
    declaraciones.push({tipo,nombre:n.v,nombreCompleto,inicio:n.inicio,fin:n.fin});
    i=parejas.get(cuerpo)+1;
  }
  // The body scan does not index declarations: it only offers literal
  // qualified creation/type references. No attempt at lexical shadowing or
  // package-vs-class resolution, hence the UI must call these syntactic.
  for(let i=0;i<ts.length;i++)if(v(i)==="new"&&v(i-1)!=="."){
    const q=nombre(i+1);
    if(q&&q.partes.length>=2&&["(","<","["].includes(v(q.siguiente)))ref(q,"new");
  }
  return {paquete,imports,declaraciones,referencias,tokens:ts};
}

export function referenciaJavaEn({rel,texto,inicio,fin=inicio}={}) {
  if(!esFuenteDeclaracionJava(rel)||!Number.isSafeInteger(inicio)||!Number.isSafeInteger(fin)||
     inicio<0||inicio>fin||fin>texto?.length)return null;
  const a=analizar(texto);
  for(const r of a.referencias){
    if(inicio<r.inicio||fin>r.fin)continue;
    const t=a.tokens.slice(r.primero,r.ultimo+1);
    // A caret in whitespace/comments is not a known type token.
    if(!t.some(x=>x.inicio<=inicio&&inicio<x.fin)||
       fin!==inicio&&!t.some(x=>x.inicio<fin&&fin<=x.fin))continue;
    return Object.freeze({literal:r.literal,nombreCompleto:r.literal,contexto:r.contexto,inicio:r.inicio,fin:r.fin});
  }
  return null;
}

export function rutasDeclaracionJava(lista) {
  if(!Array.isArray(lista)||lista.some(x=>!esRuta(x))||new Set(lista).size!==lista.length)
    throw Error("Inventario Java inválido o duplicado.");
  const rutas=lista.filter(esFuenteDeclaracionJava).sort();
  const raices=new Set(rutas.map(x=>x.startsWith("src/main/java/")?"src/main/java/":"src/"));
  if(raices.size>1)throw Error("Dos árboles locales Java: alcance ambiguo.");
  if(rutas.length>MAX_ARCHIVOS)throw Error("Inventario Java fuera de cota (128 archivos).");
  return rutas;
}

export function buscarDeclaracionesJava({raiz,ref,documentos}={}) {
  if(!raizValida.test(raiz)||!nombreValido(ref?.nombreCompleto)||ref.literal!==ref.nombreCompleto||
     !ref.nombreCompleto.includes(".")||!Array.isArray(documentos))throw Error("Referencia Java inválida.");
  const rutas=rutasDeclaracionJava(documentos.map(d=>d?.rel));
  if(rutas.length!==documentos.length)throw Error("Documentos Java fuera del inventario.");
  let total=0;
  const coincidencias=[];
  for(const d of documentos){
    if(typeof d.texto!=="string"||d.texto.length>MAX_FUENTE||(total+=enc.encode(d.texto).length)>MAX_BYTES)
      throw Error("Inventario Java ilegible o fuera de cota (4 MiB).");
    const a=analizar(d.texto);
    for(const s of a.declaraciones)if(s.nombreCompleto===ref.nombreCompleto)
      coincidencias.push(Object.freeze({...s,rel:d.rel,texto:d.texto}));
  }
  if(coincidencias.length>1)throw Error("Declaración Java duplicada: "+ref.nombreCompleto+".");
  return Object.freeze(coincidencias);
}

// Snapshot contract: the provider resolves relative paths and performs its
// existing single locked, read-only inventory. Do not read outside that scope.
export async function capturarDeclaracionJava({origen,lista,leer,signal,vigente}={}) {
  if(!raizValida.test(origen?.raiz)||typeof origen.revision!=="string"||!origen.revision.trim()||origen.revision.length>256||/[\x00-\x1f\x7f]/.test(origen.revision)||
     typeof leer!=="function"||typeof vigente!=="function"||!vigente(origen))
    throw Error("El documento Java original cambió.");
  const ref=referenciaJavaEn(origen);
  if(!ref)throw Error("Sitúa el cursor en un import concreto o nombre de tipo Java cualificado. Navegación sintáctica.");
  const rutas=rutasDeclaracionJava(lista);
  if(!rutas.includes(origen.rel))throw Error("El documento Java original ya no existe.");
  const documentosGuardados=[],decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
  let total=0;
  for(const rel of rutas){
    signal?.throwIfAborted();
    const leido=await leer(rel,signal);
    if(!(leido?.bytes instanceof Uint8Array)||(total+=leido.bytes.byteLength)>MAX_BYTES||
       leido.bytes.byteLength>MAX_FUENTE)throw Error("Inventario Java ilegible o fuera de cota.");
    const texto=decoder.decode(leido.bytes);
    documentosGuardados.push(Object.freeze({rel,texto}));
  }
  signal?.throwIfAborted();
  if(!vigente(origen)||documentosGuardados.find(x=>x.rel===origen.rel)?.texto!==origen.texto)
    throw Error("El documento Java original cambió.");
  return Object.freeze({raiz:origen.raiz,rel:origen.rel,revision:origen.revision,ref,
    documentosGuardados:Object.freeze(documentosGuardados),
    coincidencias:buscarDeclaracionesJava({raiz:origen.raiz,ref,documentos:documentosGuardados})});
}
export function mismaCapturaDeclaracionJava(a,b){
  return !!a&&!!b&&a.raiz===b.raiz&&a.rel===b.rel&&a.revision===b.revision&&
    a.ref?.literal===b.ref?.literal&&a.ref?.inicio===b.ref?.inicio&&a.ref?.fin===b.ref?.fin&&
    a.documentosGuardados?.length===b.documentosGuardados?.length&&
    a.documentosGuardados?.every((d,i)=>d.rel===b.documentosGuardados[i].rel&&d.texto===b.documentosGuardados[i].texto);
}
