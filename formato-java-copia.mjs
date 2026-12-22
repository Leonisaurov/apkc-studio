// Java: limpieza léxica de horizontal whitespace y sangría de bloques.
// Conserva los saltos, separadores entre tokens, comentarios y literales.
// No es un parser ni un formateador semántico. Rechaza escapes Unicode
// (se traducen antes de lexear), text blocks y estructuras léxicamente dudosas.
const MAX_TEXTO=512*1024, MAX_CAMBIOS=16384, MAX_NIVELES=256;
const horiz=c=>c===" "||c==="\t";
const pares={"(":")","[":"]","{":"}"};
const permitido=/^[A-Za-z0-9_$@;,.=<>!~?:+\-*/&|^%()[\]{}]$/u;
function scan(s){
  const sinCRLF=s.replace(/\r\n/g,"");
  if(sinCRLF.includes("\r")||s.includes("\r\n")&&sinCRLF.includes("\n"))
    throw Error("Finales de línea mixtos o no compatibles.");
  // Incluso una falsa alarma (p.ej. una ruta escapada) es preferible a
  // interpretar una fase Unicode de Java incorrectamente.
  if(/\\u/.test(s))throw Error("Escape Unicode Java fuera del subconjunto.");
  const bom=s.startsWith("\uFEFF")?1:0;
  const salto=s.includes("\r\n")?"\r\n":"\n";
  let i=bom, llaves=0, expr=0, inicioLinea=bom, previo="";
  const pila=[], cambios=[], huella=[];
  const fallo=m=>{throw Error(m+" (posición UTF-16 "+i+").");};
  for(const c of s.slice(bom)){
    const n=c.codePointAt(0);
    if(n<32&&!["\t","\r","\n"].includes(c)||n===127||n===0xfeff||n>=0xd800&&n<=0xdfff)
      fallo("Carácter de control o Unicode no compatible");
  }
  function editar(a,b,despues){
    const antes=s.slice(a,b);
    if(antes===despues)return;
    if(cambios.length>=MAX_CAMBIOS||![...antes,...despues].every(horiz))fallo("Cambio fuera de la cota");
    cambios.push(Object.freeze({inicio:a,fin:b,antes,despues}));
  }
  function literal(comilla){
    i++;
    let unidades=0;
    while(i<s.length){
      const c=s[i++];
      if(c===comilla){
        if(comilla==="'"&&unidades!==1)fallo("Literal de carácter no válido");
        return;
      }
      if(c==="\n"||c==="\r")fallo("Literal Java sin cerrar");
      unidades++;
      if(c!=="\\")continue;
      const e=s[i++];
      if(/[btnfrs'"\\]/.test(e??"")&&e!==undefined)continue;
      if(/[0-7]/.test(e??"")&&e!==undefined){
        const max=e<="3"?2:1;
        for(let k=0;k<max&&/[0-7]/.test(s[i]??"");k++)i++;
        continue;
      }
      fallo("Escape Java no válido");
    }
    fallo("Literal Java sin cerrar");
  }
  while(i<s.length){
    const a=i;
    if(s.startsWith(salto,i)){
      i+=salto.length;inicioLinea=i;huella.push(salto);continue;
    }
    if(horiz(s[i])){
      while(horiz(s[i]))i++;
      const fin=s[i]===undefined||s.startsWith(salto,i);
      // No quitar el único separador entre dos piezas léxicas. Los extremos
      // de línea están ya separados por salto, BOM/inicio o EOF.
      const inicio=a===inicioLinea;
      const siguiente=s[i];
      if(fin)editar(a,i,"");
      else if(inicio){
        if(expr===0&&(previo===""||/[;{}]/.test(previo)||siguiente==="}"))
          editar(a,i,"    ".repeat(Math.max(0,llaves-(siguiente==="}"?1:0))));
      } else editar(a,i," ");
      if(!inicio&&!fin)huella.push(" ");
      continue;
    }
    // Añade sangría también cuando la línea empieza en columna 0.
    if(i===inicioLinea&&expr===0&&(previo===""||/[;{}]/.test(previo)||s[i]==="}")&&
       !s.startsWith("//",i)&&!s.startsWith("/*",i)){
      editar(i,i,"    ".repeat(Math.max(0,llaves-(s[i]==="}"?1:0))));
    }
    if(s.startsWith("//",i)){
      while(i<s.length&&!s.startsWith(salto,i))i++;
      huella.push(s.slice(a,i));continue;
    }
    if(s.startsWith("/*",i)){
      const cierre=s.indexOf("*/",i+2);
      if(cierre<0)fallo("Comentario Java sin cerrar");
      i=cierre+2;
      // No formatear ninguna parte de la línea final de comentario como su inicio.
      huella.push(s.slice(a,i));continue;
    }
    if(s.startsWith('"""',i))fallo("Bloque de texto Java fuera del subconjunto");
    if(s[i]==='"'||s[i]==="'"){
      literal(s[i]);huella.push(s.slice(a,i));previo="literal";continue;
    }
    const c=String.fromCodePoint(s.codePointAt(i));
    if(!permitido.test(c))fallo("Token Java fuera del subconjunto ASCII");
    if(Object.hasOwn(pares,c)){
      if(pila.length>=MAX_NIVELES)fallo("Demasiados niveles");
      pila.push(c);c==="{"?llaves++:expr++;
    }else if(")}]".includes(c)){
      if(pares[pila.pop()]!==c)fallo("Delimitador Java incorrecto");
      c==="}"?llaves--:expr--;
    }
    i++;huella.push(c);previo=c;
  }
  if(pila.length)fallo("Delimitador Java sin cerrar");
  let salida="",cursor=0;
  for(const c of cambios){
    if(c.inicio<cursor)fallo("Cambios solapados");
    salida+=s.slice(cursor,c.inicio)+c.despues;cursor=c.fin;
  }
  salida+=s.slice(cursor);
  if(salida.length>MAX_TEXTO)fallo("Salida fuera de la cota");
  return {salida,cambios,huella};
}
export function previsualizarFormatoJavaCopia(entrada={}){
  const {ruta,texto,revision}=entrada??{};
  const foto={ruta,texto,revision},alcance="espacio-lexico-java";
  const rechazo=motivo=>Object.freeze({...foto,alcance,estado:"rechazado",propuesto:texto,cambios:Object.freeze([]),motivo});
  if(typeof ruta!=="string"||!/\.java$/i.test(ruta)||typeof texto!=="string"||
     typeof revision!=="string"&&!Number.isSafeInteger(revision))return rechazo("No hay fuente Java y revisión verificables.");
  if(texto.length>MAX_TEXTO)return rechazo("La fuente supera la cota de formato.");
  try{
    const {salida,cambios,huella}=scan(texto);
    const prueba=scan(salida);
    if(prueba.salida!==salida||huella.length!==prueba.huella.length||
       huella.some((x,i)=>x!==prueba.huella[i]))return rechazo("No se puede demostrar conservación léxica e idempotencia.");
    return Object.freeze({...foto,alcance,estado:cambios.length?"listo":"sin-cambios",propuesto:salida,
      cambios:Object.freeze(cambios),motivo:"Normaliza sangría y espacio horizontal existente; conserva literales, comentarios y separadores. No valida la gramática Java."});
  }catch(e){return rechazo(e?.message??"Formato no disponible.");}
}
export function aplicarFormatoJavaCopia(plan,actual){
  if(!plan||!actual||plan.estado!=="listo"||plan.ruta!==actual.ruta||
     plan.revision!==actual.revision||plan.texto!==actual.texto)return null;
  const previsto=previsualizarFormatoJavaCopia(actual);
  return previsto.estado==="listo"&&previsto.propuesto===plan.propuesto?previsto.propuesto:null;
}
