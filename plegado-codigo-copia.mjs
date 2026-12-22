import {indexarEsquemaCodigo} from "./esquema-codigo-copia.mjs";

const MAX_PLIEGUES=64;
const entero=n=>Number.isSafeInteger(n);
function finEtiqueta(s,inicio,cierre) {
  let comilla="";
  for(let i=inicio;i<cierre;i++) {
    const c=s[i];
    if(comilla) {if(c===comilla)comilla="";}
    else if(c==="'" || c==='"')comilla=c;
    else if(c===">")return i;
  }
  return -1;
}
export function bloquesPlegables(texto,ruta) {
  const indice=indexarEsquemaCodigo(texto,ruta);
  if(indice.truncado)return [];
  const bloques=[], vistos=new Set();
  for(const [a,b] of indice.parejas) {
    if(a>=b)continue;
    let inicio=a;
    if(indice.lenguaje==="Java" && texto[a]!=="{")continue;
    if(indice.lenguaje==="XML") {
      inicio=finEtiqueta(texto,a,b);
      if(inicio<0)continue;
    }
    const salto=texto.indexOf("\n",inicio);
    const ultima=texto.lastIndexOf("\n",b);
    if(salto<inicio || salto>=ultima || ultima>=b)continue;
    const desde=salto+1,hasta=ultima+1;
    // Los delimitadores permanecen visibles. No ocultamos código en su línea.
    if(desde>=hasta || vistos.has(desde+":"+hasta))continue;
    vistos.add(desde+":"+hasta);
    bloques.push({inicio:a,fin:b,desde,hasta});
  }
  return bloques.sort((a,b)=>a.inicio-b.inicio||b.fin-a.fin);
}
export function bloquearCercano(bloques,cursor,activos) {
  return bloques.filter(b=>b.inicio<=cursor && cursor<=b.fin &&
    !activos.some(x=>x.desde<=b.desde && x.hasta>=b.hasta))
    .sort((a,b)=>(a.fin-a.inicio)-(b.fin-b.inicio))[0]??null;
}
export function agregarPliegue(activos,nuevo) {
  if(!nuevo)return activos;
  const siguientes=activos.filter(x=>!(nuevo.desde<=x.desde && nuevo.hasta>=x.hasta));
  if(siguientes.some(x=>x.desde<nuevo.hasta && x.hasta>nuevo.desde) || siguientes.length>=MAX_PLIEGUES)
    return activos;
  return [...siguientes,nuevo].sort((a,b)=>a.desde-b.desde);
}
const marcador=n=>"⋯ "+n+(n===1?" línea plegada":" líneas plegadas")+" ⋯\n";
export function proyectarCodigo(fuente,activos) {
  if(typeof fuente!=="string" || activos.length>MAX_PLIEGUES)throw new Error("Proyección inválida.");
  let i=0,p=0;const trozos=[],segmentos=[],pliegues=[];
  function visible(hasta) {
    const t=fuente.slice(i,hasta);
    segmentos.push({desde:i,hasta,ini:p,fin:p+t.length,plegado:false});trozos.push(t);p+=t.length;i=hasta;
  }
  for(const x of activos) {
    const {desde,hasta}=x;
    if(!entero(desde)||!entero(hasta)||desde<i||hasta<=desde||hasta>fuente.length||
       fuente[desde-1]!=="\n"||fuente[hasta-1]!=="\n")throw new Error("Rango de pliegue inválido.");
    visible(desde);
    const t=marcador(fuente.slice(desde,hasta).split("\n").length-1);
    const s={desde,hasta,ini:p,fin:p+t.length,plegado:true};
    trozos.push(t);segmentos.push(s);pliegues.push(s);
    p+=t.length;i=hasta;
  }
  visible(fuente.length);
  const texto=trozos.join("");
  function aFuente(n,lado="inicio") {
    if(!entero(n)||n<0||n>texto.length)throw new Error("Posición fuera de vista.");
    for(const s of segmentos)if(s.ini<=n&&n<=s.fin) {
      if(!s.plegado)return s.desde+n-s.ini;
      if(n===s.fin)return s.hasta;
      return lado==="fin"?s.hasta:s.desde;
    }
    return fuente.length;
  }
  function aVista(n,lado="inicio") {
    if(!entero(n)||n<0||n>fuente.length)throw new Error("Posición fuera de fuente.");
    for(const s of segmentos)if(s.desde<=n&&n<=s.hasta) {
      if(!s.plegado)return s.ini+n-s.desde;
      if(n===s.hasta)return s.fin;
      return lado==="fin"?s.fin:s.ini;
    }
    return texto.length;
  }
  function editar(nuevo,seleccion,tipo="") {
    if(typeof nuevo!=="string")return null;
    if(nuevo===texto)return {fuente,activos,proyeccion:api};
    // Una operación nativa sólo se acepta si puede demostrarse como un único
    // reemplazo dentro de un tramo visible. La selección previa evita adivinar
    // entre letras repetidas. Marcadores parciales o cruces siempre se rechazan.
    const ini=seleccion?.inicio,fin=seleccion?.fin;
    if(!entero(ini)||!entero(fin)||ini<0||fin<ini||fin>texto.length)return null;
    let a=ini,z=fin;
    const cambio=nuevo.length-texto.length;
    if(ini===fin && cambio<0) {
      if(tipo.endsWith("Backward"))a=Math.max(0,ini+cambio);
      else if(tipo.endsWith("Forward"))z=Math.min(texto.length,fin-cambio);
    }
    let k=nuevo.length-(texto.length-z);
    const encaja=()=>a<=k && nuevo.startsWith(texto.slice(0,a)) &&
      nuevo.slice(k)===texto.slice(z);
    if(!encaja()) {
      // IME u operaciones de autocorrección pueden reemplazar más que la
      // selección. Una sola diferencia verificable, que incluye el cursor.
      a=0;z=texto.length;k=nuevo.length;
      while(a<Math.min(ini,z,k)&&texto[a]===nuevo[a])a++;
      while(z>Math.max(a,fin)&&k>a&&texto[z-1]===nuevo[k-1]){z--;k--;}
      if(!encaja())return null;
    }
    const tramo=segmentos.find(s=>!s.plegado && s.ini<=a && z<=s.fin);
    if(!tramo || pliegues.some(s=>a<s.fin&&z>s.ini))return null;
    const desde=tramo.desde+a-tramo.ini,hasta=tramo.desde+z-tramo.ini;
    const agregado=nuevo.slice(a,k),delta=agregado.length-(hasta-desde);
    // La marca que crea Studio no se puede introducir pegando la propia vista plegada.
    if(/⋯ \d+ líneas? plegadas? ⋯/u.test(agregado))return null;
    const actualizada=fuente.slice(0,desde)+agregado+fuente.slice(hasta);
    const nexos=activos.map(x=>x.desde>=hasta?{...x,desde:x.desde+delta,hasta:x.hasta+delta}:x);
    let resultado;
    try{resultado=proyectarCodigo(actualizada,nexos);}catch{return null;}
    if(resultado.texto!==nuevo)return null;
    return {fuente:actualizada,activos:nexos,proyeccion:resultado};
  }
  const api=Object.freeze({texto,pliegues,aFuente,aVista,editar});
  return api;
}
export function revalidarPliegues(fuente,ruta,activos) {
  if(!activos.length)return [];
  const nuevos=bloquesPlegables(fuente,ruta), porRango=new Map(nuevos.map(x=>[x.desde+":"+x.hasta,x]));
  return activos.map(x=>porRango.get(x.desde+":"+x.hasta)).filter(Boolean);
}
