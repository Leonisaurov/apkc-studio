// Índice sintáctico acotado. Nunca resuelve tipos, referencias ni ámbitos semánticos.
const MAX_TEXTO=512*1024, MAX_TOKENS=60000, MAX_SIMBOLOS=300, MAX_LLAVES=4096;
const idIni=/^[\p{ID_Start}_$]$/u, idMitad=/^[\p{ID_Continue}_$]$/u;
const tiposJava=new Set(["class","interface","enum","record"]);
const invalidos=new Set(["new","return","throw","if","for","while","switch","catch","try","synchronized","this","super"]);
const pares={"(":")","{":"}","[":"]"};
const cierres=new Set(Object.values(pares));
const punto=(s,i)=>String.fromCodePoint(s.codePointAt(i));

function entre(s,i,delim,escapes,finLinea=false,cerrado) {
  while(i<s.length) {
    if(s.startsWith(delim,i)) {if(cerrado)cerrado.ok=true;return i+delim.length;}
    if(finLinea && (s[i]==="\n" || s[i]==="\r")) return i;
    if(escapes && s[i]==="\\") i+=2;
    else i++;
  }
  return s.length;
}
function paresJava(tokens) {
  const mapa=new Map(), pila=[];
  for(let i=0;i<tokens.length;i++) {
    const v=tokens[i].v;
    if(Object.hasOwn(pares,v)) {
      if(pila.length===MAX_LLAVES)return{mapa,truncado:true};
      pila.push(i);
    } else if(cierres.has(v)) {
      const j=pila.at(-1);
      if(pares[tokens[j]?.v]===v) {pila.pop();mapa.set(j,i);mapa.set(i,j);}
      else pila.length=0;
    }
  }
  return {mapa,truncado:false};
}
function lexerJava(s) {
  const tokens=[], problemas=[];
  const error=(inicio,mensaje)=>{if(problemas.length<80)problemas.push({inicio,fin:inicio+1,mensaje});};
  function recorrer(inicio,desde,delim,escapes,finLinea,mensaje) {
    const cerrado={ok:false};
    const fin=entre(s,desde,delim,escapes,finLinea,cerrado);
    if(!cerrado.ok)error(inicio,mensaje);
    return fin;
  }
  for(let i=0;i<s.length;) {
    if(tokens.length===MAX_TOKENS) return {tokens,truncado:true,problemas};
    if(/\s/u.test(s[i])) {i++;continue;}
    if(s.startsWith("//",i)) {const fin=s.indexOf("\n",i+2);i=fin<0?s.length:fin;continue;}
    if(s.startsWith("/*",i)) {i=recorrer(i,i+2,"*/",false,false,"Comentario Java sin cerrar.");continue;}
    const inicio=i, c=punto(s,i);
    if(s.startsWith('"""',i)) {i=recorrer(i,i+3,'"""',true,false,"Bloque de texto Java sin cerrar.");tokens.push({v:"literal",inicio,fin:i,literal:true});}
    else if(c==='"' || c==="'") {
      i=recorrer(i,i+1,c,true,true,"Literal Java sin cerrar.");tokens.push({v:"literal",inicio,fin:i,literal:true});
    } else if(idIni.test(c)) {
      i+=c.length;
      while(i<s.length && idMitad.test(punto(s,i))) i+=punto(s,i).length;
      tokens.push({v:s.slice(inicio,i),inicio,fin:i,id:true});
    } else {i+=c.length;tokens.push({v:c,inicio,fin:i});}
  }
  return {tokens,truncado:false,problemas};
}
function lineasDe(s) {
  const inicios=[0];
  for(let i=-1;(i=s.indexOf("\n",i+1))>=0;)inicios.push(i+1);
  return offset=>{
    let a=0,b=inicios.length;
    while(a+1<b) {const m=(a+b)>>1;if(inicios[m]<=offset)a=m;else b=m;}
    return a+1;
  };
}
function analizarJava(s,agregar,emparejar) {
  const {tokens,truncado}=lexerJava(s);
  const {mapa,truncado:exceso}=paresJava(tokens);
  const valores=i=>tokens[i]?.v;
  const tipos=[], abreTipo=new Map();
  let inicioSegmento=0, profundidad=0, declaracionAcotada=false;
  for(const [a,b] of mapa)if(a<b)emparejar(tokens[a].inicio,tokens[b].inicio);
  for(let i=0;i<tokens.length;i++) {
    const v=tokens[i].v;
    if(v==="(" && tipos.at(-1)?.cuerpo===profundidad && mapa.get(i)>i) {
      const nombre=tokens[i-1];
      const dentroDelLimite=i-inicioSegmento<=256;
      if(!dentroDelLimite)declaracionAcotada=true;
      const prefijo=dentroDelLimite ? tokens.slice(inicioSegmento,i-1) : [];
      const anterior=valores(i-2);
      if(dentroDelLimite && nombre?.id && anterior!=='.' && anterior!=="@" && !invalidos.has(nombre.v) &&
          !prefijo.some(k=>['=','-','new'].includes(k.v)) &&
          (prefijo.some(k=>k.id) || nombre.v===tipos.at(-1).nombre)) {
        let fin=mapa.get(i)+1;
        if(valores(fin)==="throws") {
          const max=fin+256;
          fin++;
          while(fin<max && (tokens[fin]?.id || [".",","].includes(valores(fin))))fin++;
          if(fin===max)declaracionAcotada=true;
        }
        if(valores(fin)==="{" || valores(fin)===";") {
          const cierre=mapa.get(fin);
          agregar("declaración",nombre.v,nombre.inicio,
            valores(fin)==="{" && cierre>fin ? tokens[cierre].fin : null, tipos.length);
        }
      }
      // Dentro de los parámetros no nacen miembros de este tipo.
      i=mapa.get(i);
      continue;
    }
    if(tiposJava.has(v) && valores(i-1)!=="." && tokens[i+1]?.id) {
      let j=i+2, pendiente=true;
      for(;j<tokens.length && j<i+512;j++) {
        const u=valores(j);
        if(u==="{" || u===";" || u==="}" || u==="=")break;
        if(u==="(" && mapa.get(j)>j)j=mapa.get(j);
      }
      if(j>=i+512)declaracionAcotada=true;
      if(j>=i+512 || valores(j)!=="{")pendiente=false;
      const n=tokens[i+1], c=mapa.get(j);
      if(pendiente) {
        agregar(v,n.v,n.inicio,c>j ? tokens[c].fin:null,tipos.length);
        abreTipo.set(j,n.v);
      }
    }
    if(v==="{") {
      profundidad++;
      if(abreTipo.has(i))tipos.push({cuerpo:profundidad,nombre:abreTipo.get(i)});
      inicioSegmento=i+1;
    } else if(v==="}") {
      if(tipos.at(-1)?.cuerpo===profundidad)tipos.pop();
      profundidad=Math.max(0,profundidad-1);
      inicioSegmento=i+1;
    } else if(v===";") inicioSegmento=i+1;
  }
  return truncado || exceso || declaracionAcotada;
}
const nombreXml=/^[A-Za-z_\p{L}][A-Za-z0-9_.:\-\p{L}\p{M}]*/u;
function analizarXml(s,agregar,emparejar) {
  const pila=[], nodos=[];
  let siguiente=0, truncado=false;
  for(let i;(i=s.indexOf("<",siguiente))!==-1;) {
    if(s.startsWith("<!--",i)) {siguiente=entre(s,i+4,"-->",false);continue;}
    if(s.startsWith("<![CDATA[",i)) {siguiente=entre(s,i+9,"]]>",false);continue;}
    if(s.startsWith("<?",i)) {siguiente=entre(s,i+2,"?>",false);continue;}
    // No interpretar declaraciones externas/internas ni entidades como nodos.
    if(s.startsWith("<!",i)) {truncado=true;break;}
    const cierre=s[i+1]==="/", inicio=i+(cierre?2:1), nombre=s.slice(inicio,inicio+256).match(nombreXml)?.[0];
    if(!nombre) {siguiente=i+1;continue;}
    let j=inicio+nombre.length;
    if (!/[\s/>]/u.test(s[j]??"")) {siguiente=j;continue;}
    while(j<s.length && s[j]!==">" && s[j]!=="<") {
      if(s[j]==='"' || s[j]==="'")j=entre(s,j+1,s[j],false);
      else j++;
    }
    siguiente=s[j]===">" ? j+1 : j;
    if(s[j]!==">")continue;
    if(cierre) {
      const n=pila.at(-1);
      if(n?.nombre===nombre) {
        pila.pop(); n.fin=j+1;
        emparejar(n.etiqueta,i);
      } else pila.length=0;
    } else {
      if(nodos.length===MAX_SIMBOLOS){truncado=true;break;}
      const n={nombre,inicio,etiqueta:i,fin:null,nivel:pila.length};
      nodos.push(n);
      if(s[j-1]!=="/")pila.push(n);
    }
  }
  for(const n of nodos)agregar("elemento",n.nombre,n.inicio,n.fin,n.nivel);
  return truncado;
}
export function indexarEsquemaCodigo(texto,ruta) {
  const simbolos=[], parejas=new Map();
  let truncado=false;
  if(typeof texto!=="string" || typeof ruta!=="string" || texto.length>MAX_TEXTO)
    return {simbolos,parejas,truncado:true,lenguaje:null};
  const lenguaje=/\.java$/i.test(ruta)?"Java":/\.xml$/i.test(ruta)?"XML":null;
  const linea=lineasDe(texto);
  const agregar=(tipo,nombre,inicio,fin,nivel)=>{
    if(simbolos.length===MAX_SIMBOLOS){truncado=true;return;}
    simbolos.push({tipo,nombre,inicio,fin,nivel,linea:linea(inicio)});
  };
  const emparejar=(a,b)=>{if(parejas.size>=MAX_LLAVES*2){truncado=true;return;}parejas.set(a,b);parejas.set(b,a);};
  if(lenguaje==="Java")truncado=analizarJava(texto,agregar,emparejar)||truncado;
  if(lenguaje==="XML")truncado=analizarXml(texto,agregar,emparejar)||truncado;
  return {simbolos,parejas,truncado,lenguaje};
}

// Comprobación léxica del subconjunto compartido con el esquema; no es el
// parser de Java ni el compilador APKC. Las secuencias Unicode se procesan antes
// del léxico en Java: sin esa traducción nos abstenemos de acusar delimitadores.
export function diagnosticarDelimitadoresJava(s,maximo=80) {
  if(typeof s!=="string" || s.length>MAX_TEXTO || /\\u+[0-9a-fA-F]{4}/.test(s))
    return {problemas:[],limitado:true};
  const {tokens,truncado,problemas}=lexerJava(s);
  if(truncado)return {problemas:[],limitado:true};
  const pila=[];
  const limite=Math.max(1,Math.min(80,Number.isSafeInteger(maximo)?maximo:80));
  if(problemas.length)return {problemas:problemas.slice(0,limite),limitado:true};
  let limitado=false;
  const registrar=(t,mensaje)=>{
    if(problemas.length>=limite) {limitado=true;return;}
    problemas.push({inicio:t.inicio,fin:t.fin,mensaje});
  };
  for(const t of tokens) {
    if(Object.hasOwn(pares,t.v)) {
      if(pila.length>=MAX_LLAVES)return {problemas:[],limitado:true};
      pila.push(t);
    } else if(cierres.has(t.v)) {
      const apertura=pila.at(-1);
      if(!apertura)registrar(t,"Delimitador "+t.v+" sin apertura reconocida.");
      else if(pares[apertura.v]!==t.v) {
        registrar(t,"Delimitador "+t.v+" distinto de "+pares[apertura.v]+" esperado.");
        // No multiplicar avisos de una sola discrepancia ni adivinar su recuperación.
        pila.length=0;
        limitado=true;
        break;
      } else pila.pop();
    }
  }
  if(!limitado)for(const t of pila)registrar(t,"Delimitador "+t.v+" sin cierre reconocido.");
  problemas.sort((a,b)=>a.inicio-b.inicio);
  return {problemas:problemas.slice(0,limite),limitado};
}

// The declaration navigator needs a stricter contract than the tolerant
// outline: reject unsupported Java unicode escapes and incomplete lexemes.
export function tokensJavaDeclaracion(texto) {
  if(typeof texto!=="string"||texto.length>MAX_TEXTO||/\\u+[0-9a-fA-F]{4}/.test(texto)||/\r(?!\n)/.test(texto))
    throw Error("Fuente Java fuera del subconjunto léxico de navegación.");
  const r=lexerJava(texto);
  if(r.truncado||r.problemas.length)throw Error("Fuente Java incompleta o fuera de cota.");
  const {mapa,truncado}=paresJava(r.tokens);
  if(truncado||r.tokens.some((t,i)=>(Object.hasOwn(pares,t.v)||cierres.has(t.v))&&!mapa.has(i)))
    throw Error("Delimitadores Java incompletos; no se elige una declaración.");
  return {tokens:r.tokens,parejas:mapa};
}
