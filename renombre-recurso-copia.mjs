// Refactor sintáctico deliberadamente acotado. No resuelve símbolos Java,
// variantes de compilación ni recursos en dependencias binarias.
import {examinarFuenteXml} from "./formato-copia.mjs";
import {decodificarEntidades} from "./android-diseno/vista-xml.mjs";

const TIPOS=new Set(["string","color","dimen","array","plurals"]), nombreValido=/^[a-z][a-z0-9_]{0,47}$/;
const uuid=/^\/proyectos\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_ARCHIVOS=128, MAX_ARCHIVO=512*1024, MAX_TOTAL=4*1024*1024, MAX_CAMBIOS=100, MAX_EDITADOS=16;
const encoder=new TextEncoder(), planes=new WeakSet();
const rutaRecursos=/^(?:src\/main\/)?res\/(?:[^/]+\/)+[^/]+\.xml$/i;
const rutaValores=/^(?:src\/main\/)?res\/(values(?:-[^/]+)?)\/[^/]+\.xml$/i;
const rutaManifest=/^(?:src\/main\/)?AndroidManifest\.xml$/;
const dependencia=/^(?:src\/main\/)?res\/__deps\//i;
const codigo=/\.(?:java|kt|kts)$/i;
function rutaValida(rel) {
  return typeof rel==="string" && rel.split("/").every(p=>p&&p!=="."&&p!==".."&&!/[\\\u0000-\u001f\u007f]/.test(p));
}
export function rutasParaRenombreXml(rutas) {
  if(!Array.isArray(rutas)||rutas.some(r=>!rutaValida(r)))throw Error("Inventario de rutas inválido.");
  const elegidas=rutas.filter(r=>!r.startsWith("build/")&&(rutaRecursos.test(r)||rutaManifest.test(r)||codigo.test(r))).sort();
  if(new Set(elegidas).size!==elegidas.length||elegidas.length>MAX_ARCHIVOS)throw Error("Inventario de refactor duplicado o demasiado grande (128 archivos).");
  return elegidas;
}
function textoExactoDocumentos(documentos) {
  if(!Array.isArray(documentos)||documentos.length>MAX_ARCHIVOS)throw Error("Inventario de refactor fuera de cota.");
  const nombres=rutasParaRenombreXml(documentos.map(d=>d?.rel));
  if(nombres.length!==documentos.length)throw Error("Archivo fuera del alcance XML/Java local.");
  let total=0;
  const fichas=documentos.map(d=>{
    if(typeof d.texto!=="string"||d.sucio||d.conflicto)throw Error("Hay archivo ilegible, con borrador o conflicto.");
    const n=encoder.encode(d.texto).byteLength;
    if(n>MAX_ARCHIVO||(total+=n)>MAX_TOTAL)throw Error("El inventario supera 512 KiB por archivo o 4 MiB totales.");
    return Object.freeze({rel:d.rel,texto:d.texto});
  }).sort((a,b)=>a.rel<b.rel?-1:a.rel>b.rel?1:0);
  return Object.freeze(fichas);
}
const atributo=(e,n)=>e.atributos.find(a=>a.nombre===n);
// Android puts string-array, integer-array and generic array in the same
// resource type. No implicit style inheritance or file-backed symbols.
const declaracionTipo=(tag,tipo,tipoItem)=>tag===tipo ||
  tipo==="array"&&["string-array","integer-array"].includes(tag) ||
  tag==="item"&&tipoItem===tipo;
function agregar(fragmentos, inicio, antes, despues, clase) {
  fragmentos.push(Object.freeze({inicio,fin:inicio+antes.length,antes,despues,clase}));
}
function reemplazarExacto(texto,cambios) {
  let cursor=0,salida="";
  for(const f of cambios.sort((a,b)=>a.inicio-b.inicio)) {
    if(f.inicio<cursor || texto.slice(f.inicio,f.fin)!==f.antes)throw Error("Ediciones superpuestas u obsoletas.");
    salida+=texto.slice(cursor,f.inicio)+f.despues;cursor=f.fin;
  }
  return salida+texto.slice(cursor);
}
export function previsualizarRenombreXml({raiz,tipo,anterior,nuevo,documentos}={}) {
  if(["layout","drawable"].includes(tipo))throw Error("Renombrar un recurso de archivo exige una operación atómica de ruta y referencias; no está disponible.");
  if(tipo==="style")throw Error("Renombrar estilos requiere resolver su herencia y padres implícitos; no está disponible.");
  if(typeof raiz!=="string"||!uuid.test(raiz)||!TIPOS.has(tipo)||typeof anterior!=="string"||typeof nuevo!=="string"||!nombreValido.test(anterior)||
     !nombreValido.test(nuevo)||anterior===nuevo)throw Error("Elige string, color, dimen, array o plurals y nombres distintos válidos (1–48 caracteres).");
  const originales=textoExactoDocumentos(documentos);
  const ref="@"+tipo+"/"+anterior, destino="@"+tipo+"/"+nuevo;
  const token=new RegExp("(^|[^A-Za-z0-9_$])("+anterior+"|"+nuevo+")($|[^A-Za-z0-9_$])");
  // Reject an obvious mention of the old OR new symbol if syntax is not an
  // exact unqualified literal. Do not resolve data binding or qualified names.
  const candidatoRef=new RegExp("@(?:\\*?[A-Za-z0-9_.]+:)?\\+?"+tipo+"/("+anterior+"|"+nuevo+")(?=$|[^A-Za-z0-9_])");
  const candidatoCodigo=new RegExp("(^|[^A-Za-z0-9_$])R\\s*\\.\\s*"+tipo+"\\s*\\.\\s*("+anterior+"|"+nuevo+")(?=$|[^A-Za-z0-9_$])");
  const definiciones=new Set(), arboles=new Set(), cambios=[];
  const arbolesRaiz=new Set(originales.filter(d=>rutaRecursos.test(d.rel)&&!dependencia.test(d.rel)).map(d=>d.rel.startsWith("src/main/")?"src/main/":""));
  if(arbolesRaiz.size>1)throw Error("Dos árboles de recursos locales: alcance ambiguo del renombre.");
  let coincidencias=0;
  for(const d of originales) {
    if(codigo.test(d.rel)) {
      // Una mención textual basta para detenerse. Es una barrera conservadora,
      // no una afirmación de que la ausencia sea resolución semántica Java.
      if(token.test(d.texto)||/\\u[\da-f]{4}/i.test(d.texto))throw Error("Posible referencia de código: "+d.rel+". No se renombra Java/Kotlin.");
      continue;
    }
    // Colors may also be file-backed selectors, including qualifiers.
    // This operation never renames paths or treats those as values declarations.
    if(tipo==="color"&&new RegExp("^(?:src/main/)?res/color(?:-[^/]+)?/("+anterior+"|"+nuevo+")\\.xml$","i").test(d.rel))
      throw Error("Recurso color definido por archivo: "+d.rel+". No se renombra una ruta.");
    const elementos=new Map(), hojas=new Map(), fragmentos=[];
    const eventos=examinarFuenteXml(d.texto);
    for(const e of eventos) {
      if(e.tipo==="elemento") {
        elementos.set(e.inicio,e);if(e.padre!==undefined)hojas.set(e.padre,false);
      } else if(e.padre!==undefined) {
        const lista=hojas.get(e.padre);if(lista!==false){if(lista)lista.push(e);else hojas.set(e.padre,[e]);}
      }
    }
    function referencia(e, exacta) {
      const t=e.valor.trim(), dec=decodificarEntidades(t);
      if(dec===destino)throw Error("El nombre nuevo ya aparece como referencia en "+d.rel+".");
      if(dec!==ref) {
        // Mixed strings, explicitly packaged names, interpolations,
        // escaped references and R accesses can bind the old or new symbol.
        // The absence of such a lexical mention is not semantic resolution.
        if(candidatoRef.test(dec)||candidatoCodigo.test(dec))
          throw Error("Referencia no literal o con paquete explícito en "+d.rel+".");
        return;
      }
      if(!exacta||t!==dec||dependencia.test(d.rel))throw Error("Referencia ambigua o de dependencia en "+d.rel+".");
      agregar(fragmentos,e.inicio+e.valor.indexOf(t)+ref.length-anterior.length,anterior,nuevo,"referencia XML literal");
    }
    for(const e of eventos) {
      if(e.tipo==="elemento") {
        const p=elementos.get(e.padre), n=atributo(e,"name"), t=atributo(e,"type");
        const dir=d.rel.match(rutaValores)?.[1], tipoItem=t?decodificarEntidades(t.valor):null,
          recurso=declaracionTipo(e.nombre,tipo,tipoItem);
        if(dependencia.test(d.rel)&&n&&[anterior,nuevo].includes(decodificarEntidades(n.valor))&&
            (recurso||tipoItem===tipo))throw Error("Posible declaración de dependencia en "+d.rel+".");
        if(dir&&p?.nombre==="resources"&&n && (decodificarEntidades(n.valor)===anterior||decodificarEntidades(n.valor)===nuevo)) {
          const coincide=decodificarEntidades(n.valor);
          if(recurso) {
            if(coincide===nuevo)throw Error("El nuevo nombre ya está declarado en "+d.rel+".");
            if(n.valor!==anterior||e.nombre==="item"&&t.valor!==tipo||dependencia.test(d.rel))throw Error("Declaración no literal o de dependencia en "+d.rel+".");
            const arbol=d.rel.startsWith("src/main/")?"src/main/":"";
            if(definiciones.has(arbol+dir))throw Error("Declaración duplicada en una configuración de recursos.");
            definiciones.add(arbol+dir);arboles.add(arbol);
            agregar(fragmentos,n.inicio,anterior,nuevo,"declaración "+tipo);
          } else if(tipoItem===tipo || e.nombre==="public" || e.nombre==="java-symbol") {
            throw Error("Declaración especial no admitida en "+d.rel+".");
          }
        }
        for(const a of e.atributos)if(a.nombre!=="xmlns"&&!a.nombre.startsWith("xmlns:"))referencia(a,true);
      } else if(e.tipo==="texto"||e.tipo==="cdata") {
        if(!e.valor.trim())continue;
        const p=elementos.get(e.padre), lista=hojas.get(e.padre);
        referencia(e,e.tipo==="texto"&&Array.isArray(lista)&&lista.filter(x=>x.valor.trim()).length===1&&
          !!p&&["item","string","color","dimen"].includes(p.nombre));
      }
    }
    if(fragmentos.length) {
      if(dependencia.test(d.rel))throw Error("No se modifican dependencias.");
      coincidencias+=fragmentos.length;
      if(coincidencias>MAX_CAMBIOS||cambios.length>=MAX_EDITADOS)throw Error("Renombre supera 100 cambios o 16 archivos.");
      const despues=reemplazarExacto(d.texto,fragmentos);
      examinarFuenteXml(despues); // Verifica también la salida del refactor.
      cambios.push(Object.freeze({ruta:raiz+"/"+d.rel,rel:d.rel,antes:d.texto,despues,fragmentos:Object.freeze(fragmentos)}));
    }
  }
  if(!definiciones.size||arboles.size!==1)throw Error("No hay una declaración única por configuración en un solo árbol local de recursos.");
  const plan=Object.freeze({raiz,tipo,anterior,nuevo,originales,cambios:Object.freeze(cambios),coincidencias,
    alcance:"Declaraciones y referencias XML literales de recursos locales; no resuelve Java/Kotlin, dependencias binarias ni referencias dinámicas."});
  planes.add(plan);return plan;
}
export function verificarRenombreXml(plan,raiz,documentos) {
  if(!planes.has(plan)||plan.raiz!==raiz)return false;
  try {
    const actual=textoExactoDocumentos(documentos);
    return actual.length===plan.originales.length&&actual.every((d,i)=>d.rel===plan.originales[i].rel&&d.texto===plan.originales[i].texto);
  } catch {return false;}
}
