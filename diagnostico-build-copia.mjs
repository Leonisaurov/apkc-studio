// Sólo observaciones del resultado de nuestro comando build. No interpreta
// consola de invitado, ni ejecuta nada sobre las rutas encontradas.
const MAX_TEXTO=128*1024, MAX_AVISOS=60;
const sha=/^[a-f0-9]{64}$/;
const raizValida=/^\/proyectos\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const relativa=x=>typeof x==="string"&&x.length<=1024&&!/[\\\x00-\x1f\x7f]/.test(x)&&
  x.split("/").every(p=>p&&p!=="."&&p!=="..")&&!x.startsWith("build/")&&/\.(java|xml)$/i.test(x);
function limpio(s) {
  return String(s??"").slice(-MAX_TEXTO)
    .replace(/\u001b\][^\u0007\u001b\n]*(?:\u0007|\u001b\\|$)/g,"")
    .replace(/\u001b\[[0-9;:?]*[A-Za-z]/g,"")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,"")
    .replace(/\r\n?/g,"\n");
}
function resolver(ruta,raiz,archivos) {
  if(ruta.startsWith(raiz+"/"))ruta=ruta.slice(raiz.length+1);
  if(!relativa(ruta))return null;
  if(archivos.has(ruta))return ruta;
  if(ruta.includes("/"))return null;
  let coincidencia=null;
  for(const k of archivos.keys())if(k.endsWith("/"+ruta)||k===ruta) {
    if(coincidencia!==null)return null;
    coincidencia=k;
  }
  return coincidencia;
}
export function diagnosticarFalloBuildCopia({raiz,revision,archivos,consola,codigo}) {
  if(!raizValida.test(raiz)||!sha.test(revision)||!(archivos instanceof Map)||!Number.isInteger(codigo)||codigo===0)
    throw new TypeError("No es un fallo de compilación identificado.");
  const seguros=new Map();
  for(const [rel,digest] of archivos)if(relativa(rel)&&sha.test(digest))seguros.set(rel,digest);
  const avisos=[],vistos=new Set();
  for(const cruda of String(consola??"").slice(-MAX_TEXTO).replace(/\r\n?/g,"\n").split("\n")) {
    const lineaBruta=limpio(cruda);
    const errorExplicito=/\u001b\[(?:[0-9;]*;)?31m/.test(cruda) || /\b(?:error|falló|no pudo|failed)\b/i.test(lineaBruta);
    // El compilador Web antepone [compile]/[link] etc. No convertimos
    // mensajes sin etiqueta en posiciones inventadas.
    const fase=/^\s*\[(compile|link|dex|build|resources|javac|aapt2)\]\s*(.*)$/i.exec(lineaBruta);
    if(!fase)continue;
    const cuerpo=fase[2].trim();
    // APKC Java: 'Main.java: linea 3: linea 4, columna 5: ...'.
    // javac/aapt: 'src/Main.java:4:5: error: ...'.
    const sitio=/^([^:]+\.(?:java|xml)):\s*((?:linea\s+\d+(?:,\s*columna\s+\d+)?\s*:\s*)+|\d+(?::\d+)?:\s*)(.*)$/i.exec(cuerpo);
    if(!sitio && !errorExplicito)continue;
    let ruta=null,numero=null,columna=null,mensaje=cuerpo,digest=null;
    if(sitio) {
      ruta=resolver(sitio[1].trim(),raiz,seguros);
      if(ruta) {
        const p=sitio[2];
        const posiciones=[...p.matchAll(/linea\s+(\d+)(?:,\s*columna\s+(\d+))?/ig)];
        const ultima=posiciones.at(-1)??/^(\d+)(?::(\d+))?/.exec(p);
        numero=Number(ultima?.[1]);columna=ultima?.[2]?Number(ultima[2]):null;
        if(!Number.isSafeInteger(numero)||numero<1||numero>1e6)numero=null;
        if(!Number.isSafeInteger(columna)||columna<1||columna>1e6)columna=null;
        if(numero===null)ruta=null;
        else digest=seguros.get(ruta);
        mensaje=sitio[3].trim();
      }
    }
    // No mostrar órdenes de firma ni argumentos; los únicos textos aceptados
    // son salidas de fase del build propio, y quedan en memoria local.
    if(!mensaje || /(?:--(?:old-)?storepass|--keypass)/i.test(mensaje))continue;
    mensaje=mensaje.slice(0,1200);
    const clave=[fase[1],ruta,numero,columna,mensaje].join("\0");
    if(vistos.has(clave))continue;
    vistos.add(clave);
    avisos.push(Object.freeze({fase:fase[1].toLowerCase(),ruta,numero,columna,digest,mensaje}));
    if(avisos.length===MAX_AVISOS)break;
  }
  return Object.freeze({proyecto:raiz,revision,codigo,avisos:Object.freeze(avisos)});
}
