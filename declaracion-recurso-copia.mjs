// Navegación sintáctica local, no un resolvedor Android/Java.
import {examinarFuenteXml} from "./formato-copia.mjs";
import {decodificarEntidades} from "./android-diseno/vista-xml.mjs";
const recurso=/^(?:src\/main\/)?res\/(?!__deps\/)[^/]+\/[^/]+\.xml$/;
const valores=/^(src\/main\/)?res\/(values(?:-[^/]+)?)\/[^/]+\.xml$/;
const manifest=/^(?:src\/main\/)?AndroidManifest\.xml$/;
const literal=/^@(string|color|dimen|array|plurals)\/([a-z][a-z0-9_]{0,47})$/;
const raizValida=/^\/proyectos\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const enc=new TextEncoder();
export const esFuenteDeclaracionXml=rel=>typeof rel==="string"&&(recurso.test(rel)||manifest.test(rel));
function eventos(texto) {
  if(typeof texto!=="string"||enc.encode(texto).length>512*1024)throw Error("XML fuera de cota (512 KiB).");
  return examinarFuenteXml(texto);
}
export function referenciaXmlEn({rel,texto,inicio,fin=inicio}) {
  if(!esFuenteDeclaracionXml(rel))return null;
  const ev=eventos(texto), elementos=new Map(), hojas=new Map();
  for(const e of ev) {
    if(e.tipo==="elemento"){elementos.set(e.inicio,e);if(e.padre!==undefined)hojas.set(e.padre,false);}
    else if(e.padre!==undefined&&hojas.get(e.padre)!==false){const h=hojas.get(e.padre);if(h)h.push(e);else hojas.set(e.padre,[e]);}
  }
  function candidato(a) {
    const valor=a.valor.trim(),m=valor.match(literal);
    if(!m)return null;
    const i=a.inicio+a.valor.indexOf(valor),f=i+valor.length;
    return i<=inicio&&fin<=f&&inicio<=fin?{tipo:m[1],nombre:m[2],literal:valor,inicio:i,fin:f}:null;
  }
  for(const e of ev){
    if(e.tipo==="elemento"){
      for(const a of e.atributos)if(a.nombre!=="xmlns"&&!a.nombre.startsWith("xmlns:")){const r=candidato(a);if(r)return r;}
    } else if(e.tipo==="texto"&&["item","string","color","dimen"].includes(elementos.get(e.padre)?.nombre)){
      const h=hojas.get(e.padre);
      if(Array.isArray(h)&&h.filter(x=>x.valor.trim()).length===1){const r=candidato(e);if(r)return r;}
    }
  }
  return null;
}
export function rutasDeclaracionXml(lista,ref) {
  if(!Array.isArray(lista)||lista.some(x=>typeof x!=="string"||x.split("/").some(p=>!p||p==="."||p===".."||/[\\\x00-\x1f\x7f]/.test(p))))throw Error("Inventario inválido.");
  const roots=new Set(lista.filter(x=>recurso.test(x)).map(x=>x.startsWith("src/main/")?"src/main/":""));
  if(roots.size>1)throw Error("Dos árboles locales de recursos: alcance ambiguo.");
  // A file-backed color selector is a competing definition, not a values symbol.
  if(ref?.tipo==="color"&&lista.some(x=>x.match(/^(?:src\/main\/)?res\/color(?:-[^/]+)?\/([^/]+)\.xml$/)?.[1]===ref.nombre))
    throw Error("Existe una declaración de color por archivo: no se elige una variante automáticamente.");
  const rutas=lista.filter(x=>valores.test(x)).sort();
  if(rutas.length>128||new Set(rutas).size!==rutas.length)throw Error("Inventario de declaraciones fuera de cota (128 archivos).");
  return rutas;
}
export function buscarDeclaracionesXml({raiz,ref,documentos}) {
  if(!raizValida.test(raiz)||!literal.test(ref?.literal)||ref.literal!=="@"+ref.tipo+"/"+ref.nombre)throw Error("Referencia inválida.");
  let total=0;
  const coincidencias=[],configuraciones=new Set();
  for(const d of documentos){
    const m=d.rel.match(valores);
    if(!m||typeof d.texto!=="string"||(total+=enc.encode(d.texto).length)>4*1024*1024)throw Error("Inventario XML fuera de cota (4 MiB).");
    const ev=eventos(d.texto),raices=ev.filter(x=>x.tipo==="elemento"&&x.padre===undefined);
    if(raices.length!==1||raices[0].nombre!=="resources")throw Error("XML de valores sin raíz resources: "+d.rel);
    for(const e of ev){
      if(e.tipo!=="elemento"||e.padre!==raices[0].inicio)continue;
      const n=e.atributos.find(a=>a.nombre==="name"),t=e.atributos.find(a=>a.nombre==="type");
      if(!n||decodificarEntidades(n.valor)!==ref.nombre)continue;
      if(n.valor!==ref.nombre||t&&decodificarEntidades(t.valor)===ref.tipo&&t.valor!==ref.tipo)
        throw Error("Declaración no literal en "+d.rel+".");
      if(!(e.nombre===ref.tipo||ref.tipo==="array"&&["string-array","integer-array"].includes(e.nombre)||e.nombre==="item"&&t?.valor===ref.tipo))continue;
      const config=m[2];
      if(configuraciones.has(config))throw Error("Declaración duplicada en "+config+".");
      configuraciones.add(config);
      coincidencias.push(Object.freeze({rel:d.rel,config,inicio:e.inicio,fin:e.fin,texto:d.texto}));
    }
  }
  return Object.freeze(coincidencias);
}
