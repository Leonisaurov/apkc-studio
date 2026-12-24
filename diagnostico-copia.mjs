// Diagnóstico local para el editor UUID. No escribe archivos, no inicia
// trabajadores ni consulta SDK/red. Java es léxico aproximado; XML usa el
// mismo linter canónico de la vista anterior, no un segundo parser.
import {diagnosticarDelimitadoresJava} from "./esquema-codigo-copia.mjs";
import {diagnosticarXml,TIPOS_VERIFICABLES} from "./xml-editor.js";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const COTAS_DIAGNOSTICO=Object.freeze({java:128*1024,xml:32*1024,marcasXml:512,avisos:80,recursos:4096});
const clave=v=>typeof v==="string"&&v.length<=512 || Number.isSafeInteger(v);
function instantanea(s) {
  if(!s||typeof s!=="object"||typeof s.proyectoId!=="string"||!UUID.test(s.proyectoId)||typeof s.ruta!=="string"||
     !s.ruta.startsWith("/proyectos/"+s.proyectoId+"/")||s.ruta.length>2048||
     typeof s.texto!=="string"||!clave(s.revision)||!clave(s.contexto))
    throw new TypeError("Instantánea de diagnóstico fuera del editor UUID.");
  const partes=s.ruta.slice(12+s.proyectoId.length).split("/");
  if(partes.some(p=>!p||p==="."||p===".."||/[\\\x00-\x1f\x7f]/.test(p))||partes[0]==="build")
    throw new TypeError("Ruta de diagnóstico fuera de las fuentes editables.");
  return Object.freeze({proyectoId:s.proyectoId,ruta:s.ruta,revision:s.revision,contexto:s.contexto,texto:s.texto});
}
const misma=(a,b)=>!!a&&!!b&&a.proyectoId===b.proyectoId&&a.ruta===b.ruta&&
  a.revision===b.revision&&a.contexto===b.contexto&&a.texto===b.texto;
function leng(s) {return /\.java$/i.test(s.ruta)?"Java":/\.xml$/i.test(s.ruta)?"XML":null;}
function acotada(s,l) {
  return s.texto.length<=COTAS_DIAGNOSTICO[l.toLowerCase()] &&
    (l!=="XML"||(s.texto.match(/[<=]/g)||[]).length<=COTAS_DIAGNOSTICO.marcasXml);
}

// Posiciones de la vista del textarea (UTF-16 y LF, sin BOM) e índices
// correspondientes en el texto entregado. No corta un punto astral.
// No confundir la columna por rune que devuelve apkc/XML con un offset UTF-16.
function coordenadas(raw) {
  const cuerpo=[],origen=[],lineas=[0];
  for(let i=raw.startsWith("\uFEFF")?1:0;i<raw.length;i++){
    origen.push(i);
    const c=raw[i];
    if(c==="\r"){cuerpo.push("\n");if(raw[i+1]==="\n")i++;}
    else cuerpo.push(c);
    if(cuerpo.at(-1)==="\n")lineas.push(cuerpo.length);
  }
  origen.push(raw.length);
  const visible=cuerpo.join("");
  function indice(linea,columna) {
    if(!Number.isSafeInteger(linea)||linea<1||linea>lineas.length||
      !Number.isSafeInteger(columna)||columna<1)return null;
    const ultimo=lineas[linea]===undefined?visible.length:lineas[linea]-1;
    let i=lineas[linea-1],c=1;
    while(i<ultimo&&c<columna){i+=visible.codePointAt(i)>0xffff?2:1;c++;}
    return c===columna?i:null;
  }
  function posicion(i) {
    let a=0,b=lineas.length;
    while(a+1<b){const m=(a+b)>>1;if(lineas[m]<=i)a=m;else b=m;}
    return {linea:a+1,columna:Array.from(visible.slice(lineas[a],i)).length+1};
  }
  function rango(inicio,fin) {
    if(inicio<0||fin<inicio||fin>visible.length)return null;
    return {inicio,fin,inicioFuente:origen[inicio],finFuente:origen[fin]};
  }
  function punto(i) {return rango(i,i<visible.length?i+(visible.codePointAt(i)>0xffff?2:1):i);}
  return {visible,indice,posicion,rango,punto};
}
function recursosAcotados(s,r) {
  const vacio={mapa:Object.create(null),estado:"sin-inventario"};
  // La fuente del inventario declara su UUID y la misma generación del
  // contexto. No trasladar referencias de otro proyecto ni de una lectura vieja.
  if(!r||r.proyectoId!==s.proyectoId||r.contexto!==s.contexto||
     r.completo!==true||!r.recursos||typeof r.recursos!=="object")return vacio;
  const mapa=Object.create(null);let total=0;
  for(const tipo of TIPOS_VERIFICABLES) {
    if(!Object.hasOwn(r.recursos,tipo))continue;
    const nombres=r.recursos[tipo];
    if(!(nombres instanceof Set))return vacio;
    total+=nombres.size;
    if(total>COTAS_DIAGNOSTICO.recursos)return vacio;
    const lista=new Set();
    for(const n of nombres) {
      if(typeof n!=="string"||n.length>256||!n)return vacio;
      lista.add(n);
    }
    mapa[tipo]=lista;
  }
  return {mapa,estado:Object.keys(mapa).length?"inventario-local":"sin-inventario"};
}
function resultado(s,l,estado,avisos=[],nota="",recursos="no-aplica") {
  const {texto,...referencia}=s;
  return Object.freeze({...referencia,lenguaje:l,estado,alcance:l==="Java"?"lexico-aproximado":
    l==="XML"?"linter-local-parcial":"no-aplica",recursos,nota,avisos:Object.freeze(avisos.map(Object.freeze))});
}
export function diagnosticarCopia(entrada, inventario) {
  const s=instantanea(entrada),l=leng(s);
  if(!l)return resultado(s,l,"omitido",[],"Abre Java o XML para analizarlo localmente.");
  if(!acotada(s,l))return resultado(s,l,"limitado",[],"Fuente por encima de la cota del diagnóstico local; no analizada.");
  const c=coordenadas(s.texto),lim=COTAS_DIAGNOSTICO.avisos;
  if(l==="Java") {
    const a=diagnosticarDelimitadoresJava(c.visible,lim),avisos=a.problemas.flatMap(d=>{
      const rango=c.rango(d.inicio,d.fin);
      return rango?[{...c.posicion(d.inicio),...rango,mensaje:d.mensaje,nivel:"aviso",categoria:"delimitadores-y-literales",origen:l}]:[];
    });
    return resultado(s,l,a.limitado?"limitado":"listo",avisos,"Comprobación léxica aproximada; no comprueba tipos, APIs, referencias ni compilación. No consulta android.jar.");
  }
  const recursos=recursosAcotados(s,inventario);
  const encontrados=diagnosticarXml(c.visible,{archivo:s.ruta,recursos:recursos.mapa,maximo:lim+1});
  let posicionesOmitidas=false;
  const avisos=encontrados.slice(0,lim).flatMap(d=>{
    const i=c.indice(d.linea,d.columna);
    if(i===null){posicionesOmitidas=true;return [];}
    const sugerencia=d.mensaje.startsWith("el atributo ")&&d.mensaje.includes(" no existe en Android;");
    const referencia=/^no existe @([^/]+)\//.exec(d.mensaje);
    if(referencia && !Object.hasOwn(recursos.mapa,referencia[1]))return [];
    const duplicado=d.mensaje.startsWith("el id ");
    // Un atributo parecido no demuestra inexistencia en el SDK. El texto
    // del linter legado que afirma ausencia se matiza en este contrato.
    const mensaje=sugerencia?d.mensaje.replace(" no existe en Android;"," parece una errata;"):
      referencia?d.mensaje.replace("no existe ","No encontrado ").replace(" en el proyecto"," en el inventario local"):d.mensaje;
    return [{...c.punto(i),linea:d.linea,columna:d.columna,mensaje,origen:l,nivel:"aviso",
      categoria:sugerencia?"atributo-aproximado":referencia?"recurso-local":duplicado?"id-repetido":"estructura-xml"}];
  });
  return resultado(s,l,encontrados.length>lim||posicionesOmitidas?"limitado":"listo",avisos,
    "Comprobación local parcial; no equivale a un parser XML completo ni a AAPT/SDK."+
      (recursos.estado==="sin-inventario"?" Sin inventario del proyecto para comprobar recursos externos.":""),recursos.estado);
}

// Una instancia por panel. Solicitudes nuevas invalidan la anterior desde el
// momento en que se reciben, incluso antes de vencer el debounce. Como máximo
// una carga de contexto en vuelo (y una petición pendiente que se reemplaza).
export function crearDiagnosticoVivoCopia({publicar,obtenerRecursos=undefined,demora=350,
  programar=setTimeout,cancelarTimer=clearTimeout}={}) {
  if(typeof publicar!=="function"||!Number.isInteger(demora)||demora<0||demora>5000)
    throw new TypeError("Configuración de diagnóstico inválida.");
  let vigente=null,serie=0,timer=null,enCurso=false,lista=false,cerrado=false,aborto=null;
  const comunicar=x=>{if(!cerrado)publicar(x);};
  function invalidar() {
    const cancelable=aborto;
    if(timer!==null)cancelarTimer(timer);
    timer=null;lista=false;aborto=null;
    vigente=null;serie++;
    cancelable?.abort();
  }
  async function ejecutar() {
    if(cerrado||enCurso||!lista||!vigente)return;
    lista=false;enCurso=true;
    const foto=vigente,numero=serie,l=leng(foto),control=new AbortController();
    aborto=control;
    try {
      let r;
      if(l==="XML"&&acotada(foto,l)&&typeof obtenerRecursos==="function") {
        try {
          // No hace falta exponer la fuente al proveedor del inventario.
          const {texto,...referencia}=foto;
          r=await obtenerRecursos(Object.freeze(referencia),{signal:control.signal});
        } catch (_) {/* contexto ausente; el linter local no lo confunde con vacío verificado */}
      }
      if(!cerrado&&numero===serie&&misma(vigente,foto)) {
        let informe;
        try {informe=diagnosticarCopia(foto,r);}
        catch (_) {informe=resultado(foto,l,"limitado",[],"No se pudo completar la comprobación local.");}
        comunicar(informe);
      }
    } finally {
      enCurso=false;
      if(aborto===control)aborto=null;
      if(lista)void ejecutar();
    }
  }
  function solicitar(entrada) {
    if(cerrado)return false;
    let s;
    try {s=instantanea(entrada);}
    catch(e) {invalidar();comunicar(null);throw e;}
    if(misma(vigente,s))return false;
    invalidar();vigente=s;
    const actual=serie;
    const l=leng(s);
    comunicar(resultado(s,l,"pendiente",[],"Comprobando localmente…"));
    if(actual!==serie||cerrado)return false;
    timer=programar(()=>{
      if(actual!==serie||cerrado)return;
      timer=null;lista=true;void ejecutar();
    },demora);
    return true;
  }
  return Object.freeze({solicitar,cancelar(){invalidar();comunicar(null);},cerrar(){invalidar();cerrado=true;}});
}
