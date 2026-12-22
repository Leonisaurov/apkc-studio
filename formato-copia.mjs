// Formato XML conservador: modifica exclusivamente el espacio sintáctico de
// las etiquetas, nunca la sangría del contenido, texto mixto, valor de un
// atributo, comentarios o instrucciones. No es un formateador semántico,
// ni un sustituto de AAPT. El parser de la vista previa no es un validador
// completo de atributos/namespaces; aquí se rechaza lo que no se puede probar.
const MAX_TEXTO=512*1024, MAX_CAMBIOS=16384, MAX_ETIQUETAS=8192, MAX_PROFUNDIDAD=128;
const nombre=/^[A-Za-z_][A-Za-z0-9_.-]*(?::[A-Za-z_][A-Za-z0-9_.-]*)?/;
const NS_XML="http://www.w3.org/XML/1998/namespace",NS_XMLNS="http://www.w3.org/2000/xmlns/";
const espacio=c=>c===" "||c==="\t"||c==="\r"||c==="\n";
function caracterValido(n){return n===9||n===10||n===13||(n>=32&&n<=0xd7ff)||(n>=0xe000&&n<=0xfffd)||(n>=0x10000&&n<=0x10ffff);}
function validarCaracteres(s) {
  for(const ch of s)if(!caracterValido(ch.codePointAt(0)))throw Error("Carácter no válido en XML 1.0.");
}
function validarEntidades(s) {
  for(let i=s.indexOf("&");i>=0;) {
    const m=/^&(?:amp|lt|gt|apos|quot|#([0-9]{1,8})|#x([0-9a-fA-F]{1,8}));/.exec(s.slice(i,i+16));
    if(!m || ((m[1]||m[2])&&!caracterValido(m[1]?Number(m[1]):parseInt(m[2],16))))
      throw Error("Entidad XML no reconocida o fuera de XML 1.0.");
    i=s.indexOf("&",i+m[0].length);
  }
}
function escanear(fuente, observar) {
  validarCaracteres(fuente);
  const sinCRLF=fuente.replace(/\r\n/g,"");
  if(sinCRLF.includes("\r")||(fuente.includes("\r\n")&&sinCRLF.includes("\n")))
    throw Error("Los finales de línea son mixtos o no compatibles.");
  const salto=fuente.includes("\r\n")?"\r\n":"\n";
  const bom=fuente.startsWith("\uFEFF")?1:0;
  // Un solo recorrido, incluso si miles de etiquetas comparten una línea.
  const inicios=[0];
  for(let j=fuente.indexOf("\n");j>=0;j=fuente.indexOf("\n",j+1))inicios.push(j+1);
  function inicioLinea(offset) {
    let a=0,b=inicios.length;
    while(a+1<b){const m=(a+b)>>1;if(inicios[m]<=offset)a=m;else b=m;}
    return inicios[a];
  }
  let i=bom, raiz=false, etiquetas=0;
  const pila=[], cambios=[];
  function fallo(mensaje){throw Error(mensaje+" (posición UTF-16 "+i+").");}
  function cambiar(desde,hasta,despues) {
    const antes=fuente.slice(desde,hasta);
    if(antes===despues)return;
    if(![...antes,...despues].every(espacio))fallo("Cambio fuera del espacio sintáctico");
    if(cambios.length>=MAX_CAMBIOS)fallo("Demasiados cambios");
    cambios.push(Object.freeze({inicio:desde,fin:hasta,antes,despues}));
  }
  function saltar(){while(i<fuente.length&&espacio(fuente[i]))i++;}
  function leerNombre() {
    const m=nombre.exec(fuente.slice(i,i+257));
    if(!m || m[0].length>256)fallo("Nombre XML fuera del subconjunto");
    i+=m[0].length;
    return m[0];
  }
  function normalizarHueco(desde,hasta,sangria,plano) {
    const viejo=fuente.slice(desde,hasta);
    // Mantiene el número de saltos ya existentes. El espacio alrededor
    // de '=' se compacta solo cuando no contiene saltos.
    const n=viejo.split(salto).length-1;
    cambiar(desde,hasta,n?salto.repeat(n)+sangria:plano);
  }
  const prefijo=q=>q.includes(":")?q.split(":")[0]:"";
  function finBloque(marca,desde) {
    const fin=fuente.indexOf(marca,desde);
    if(fin<0)fallo("Bloque XML sin cerrar");
    return fin;
  }
  while(i<fuente.length) {
    if(fuente[i]!=="<") {
      const j=fuente.indexOf("<",i),fin=j<0?fuente.length:j;
      const t=fuente.slice(i,fin);
      if(!pila.length&&[...t].some(c=>!espacio(c)))fallo("Texto fuera del elemento raíz");
      if(t.includes("]]>"))fallo("Cierre CDATA en texto ordinario");
      validarEntidades(t);
      observar?.({tipo:"texto",inicio:i,fin,valor:t,padre:pila.at(-1)?.inicio});
      i=fin;continue;
    }
    if(fuente.startsWith("<!--",i)) {
      const fin=finBloque("-->",i+4),t=fuente.slice(i+4,fin);
      if(t.includes("--")||t.endsWith("-"))fallo("Comentario XML inválido");
      i=fin+3;continue;
    }
    if(fuente.startsWith("<![CDATA[",i)) {
      if(!pila.length)fallo("CDATA fuera del elemento raíz");
      const fin=finBloque("]]>",i+9);
      observar?.({tipo:"cdata",inicio:i+9,fin,valor:fuente.slice(i+9,fin),padre:pila.at(-1)?.inicio});
      i=fin+3;continue;
    }
    if(fuente.startsWith("<?",i)) {
      const inicio=i;
      i+=2;
      const objetivo=leerNombre(),fin=finBloque("?>",i);
      if(i!==fin&&!espacio(fuente[i]))fallo("Instrucción de procesamiento inválida");
      if(objetivo.toLowerCase()==="xml") {
        const cabecera=fuente.slice(inicio,fin+2);
        if(inicio!==bom||!/^<\?xml[ \r\n\t]+version[ \r\n\t]*=[ \r\n\t]*(?:"1\.0"|'1\.0')(?:[ \r\n\t]+encoding[ \r\n\t]*=[ \r\n\t]*(?:"[Uu][Tt][Ff]-8"|'[Uu][Tt][Ff]-8'))?(?:[ \r\n\t]+standalone[ \r\n\t]*=[ \r\n\t]*(?:"(?:yes|no)"|'(?:yes|no)'))?[ \r\n\t]*\?>$/.test(cabecera))
          fallo("Cabecera XML no compatible (solo XML 1.0 UTF-8)");
      }
      i=fin+2;continue;
    }
    // No se interpreta DTD ni se resuelven entidades externas.
    if(fuente.startsWith("<!",i))fallo("Declaración XML no compatible");
    if(++etiquetas>MAX_ETIQUETAS)fallo("Demasiadas etiquetas");
    const inicio=i;
    const linea=Math.max(bom,inicioLinea(inicio));
    let limite=linea;
    while(limite<inicio&&(fuente[limite]===" "||fuente[limite]==="\t"))limite++;
    // Una etiqueta inline puede estar precedida por una sangría que es
    // parte de otra etiqueta (y que esta pasada modifica). En ese caso
    // usamos la profundidad, no una columna inestable.
    const profundidad=pila.length-(fuente.startsWith("</",inicio)?1:0);
    const sangria=limite===inicio?fuente.slice(linea,limite):"    ".repeat(Math.max(0,profundidad));
    if(sangria.length>512)fallo("Sangría fuera de la cota de formato");
    i++;
    if(fuente[i]==="/") {
      i++;const q=leerNombre(),desde=i;
      saltar();if(fuente[i]!==">"||pila.at(-1)?.q!==q)fallo("Cierre de elemento incorrecto");
      normalizarHueco(desde,i,sangria,"");
      pila.pop();i++;continue;
    }
    if(!pila.length) {
      if(raiz)fallo("Más de un elemento raíz");
      raiz=true;
    }
    const q=leerNombre(),attrs=new Map(),posiciones=observar?[]:null;
    let autocierre=false;
    for(;;) {
      const desde=i;
      saltar();
      if(fuente[i]===">"||fuente.startsWith("/>",i)) {
        autocierre=fuente[i]==="/";
        normalizarHueco(desde,i,sangria,autocierre?" ":"");
        i+=autocierre?2:1;break;
      }
      if(i===desde)fallo("Falta espacio entre atributos");
      normalizarHueco(desde,i,sangria+"    "," ");
      const atributo=leerNombre(),desdeIgual=i;
      if(attrs.has(atributo))fallo("Atributo duplicado");
      saltar();if(fuente[i]!=="=")fallo("Atributo sin igual");
      if(!fuente.slice(desdeIgual,i).includes(salto))cambiar(desdeIgual,i,"");
      i++;const desdeValor=i;
      saltar();if(!fuente.slice(desdeValor,i).includes(salto))cambiar(desdeValor,i,"");
      const comilla=fuente[i];
      if(comilla!=='"'&&comilla!=="'")fallo("Valor de atributo sin comillas");
      const fin=finBloque(comilla,i+1),valor=fuente.slice(i+1,fin);
      if(valor.includes("<"))fallo("Apertura de etiqueta en atributo");
      validarEntidades(valor);
      attrs.set(atributo,valor);posiciones?.push({nombre:atributo,valor,inicio:i+1,fin});i=fin+1;
      if(attrs.size>512)fallo("Demasiados atributos");
    }
    const ns=new Map(pila.at(-1)?.ns??[["xml",NS_XML]]);
    for(const [a,v] of attrs) {
      if(a!=="xmlns"&&!a.startsWith("xmlns:"))continue;
      const p=a==="xmlns"?"":a.slice(6);
      // URI con referencias/espacios no se compara a ciegas; se rechaza.
      if(/[&\s]/u.test(v)||p==="xmlns"||v===NS_XMLNS||
         (p==="xml")!==(v===NS_XML)||p!==""&&v==="")fallo("Namespace XML no compatible");
      ns.set(p,v);
      if(ns.size>256)fallo("Demasiados namespaces heredados");
    }
    const resolver=p=>{
      if(p==="xmlns"||(p!==""&&!ns.has(p)))fallo("Prefijo XML no declarado");
      return ns.get(p)??"";
    };
    resolver(prefijo(q));
    const expandidos=new Set();
    for(const a of attrs.keys()) {
      if(a==="xmlns"||a.startsWith("xmlns:"))continue;
      const p=prefijo(a),clave=JSON.stringify([p?resolver(p):"",a.split(":").at(-1)]);
      if(expandidos.has(clave))fallo("Atributo duplicado por namespace");
      expandidos.add(clave);
    }
    observar?.({tipo:"elemento",nombre:q,inicio,fin:i,padre:pila.at(-1)?.inicio,atributos:posiciones});
    if(!autocierre) {
      if(pila.length===MAX_PROFUNDIDAD)fallo("Demasiados niveles XML");
      pila.push({q,ns,inicio});
    }
  }
  if(!raiz||pila.length)fallo("Elemento raíz ausente o sin cerrar");
  let salida="",cursor=0;
  for(const c of cambios) {
    if(c.inicio<cursor)fallo("Cambios superpuestos");
    salida+=fuente.slice(cursor,c.inicio)+c.despues;cursor=c.fin;
  }
  salida+=fuente.slice(cursor);
  if(salida.length>MAX_TEXTO)fallo("Salida supera la cota del editor");
  return {salida,cambios};
}

// Posiciones exactas del mismo subconjunto XML estricto que utiliza el
// formato. Nunca devuelve eventos parciales de una fuente inválida.
export function examinarFuenteXml(texto) {
  if(typeof texto!=="string" || texto.length>MAX_TEXTO)throw Error("Fuente XML fuera de la cota.");
  const eventos=[];
  escanear(texto,e=>{
    if(eventos.length>=32768)throw Error("Demasiados fragmentos XML para examinar.");
    eventos.push(Object.freeze({...e,
      ...(e.atributos?{atributos:Object.freeze(e.atributos.map(Object.freeze))}:{})}));
  });
  return Object.freeze(eventos);
}

// Contrato de previsualización: no escribe, no aplica automáticamente y
// conserva offsets exactos en la fuente (incluye BOM y CRLF).
export function previsualizarFormatoCopia(entrada={}) {
  const {ruta,texto,revision}=entrada??{};
  const foto={ruta,texto,revision},alcance="espacio-sintactico-xml";
  const rechazo=motivo=>Object.freeze({...foto,alcance,estado:"rechazado",propuesto:texto,cambios:Object.freeze([]),motivo});
  if(typeof ruta!=="string"||!/\.xml$/i.test(ruta)||typeof texto!=="string"||
     typeof revision!=="string"&&!Number.isSafeInteger(revision))return rechazo("No hay una fuente XML y revisión verificables.");
  if(texto.length>MAX_TEXTO)return rechazo("La fuente supera la cota de formato.");
  try {
    const {salida,cambios}=escanear(texto);
    return Object.freeze({...foto,alcance,estado:cambios.length?"listo":"sin-cambios",propuesto:salida,
      cambios:Object.freeze(cambios),motivo:"Solo normaliza espacio sintáctico de etiquetas; el contenido XML queda intacto."});
  } catch(e) {return rechazo(e?.message??"Formato no disponible.");}
}

// El consumidor debe comparar la instantánea contra su documento activo
// antes de aplicar, y usar el DocumentStore (una operación de deshacer).
export function aplicarFormatoCopia(plan,actual) {
  if(!plan||!actual||plan.estado!=="listo"||plan.ruta!==actual.ruta||
     plan.revision!==actual.revision||plan.texto!==actual.texto)return null;
  // No confiar en resultados construidos externamente ni en una lista de
  // cambios manipulada: regenerar el resultado contra la fuente vigente.
  const previsto=previsualizarFormatoCopia(actual);
  return previsto.estado==="listo"&&previsto.propuesto===plan.propuesto?previsto.propuesto:null;
}
