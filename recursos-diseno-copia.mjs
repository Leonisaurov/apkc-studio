import { analizarXml, decodificarEntidades } from "./android-diseno/vista-xml.mjs";

const MAX_ARCHIVOS=64;
const MAX_BYTES=64*1024;
const MAX_VALORES=4096;
export const rutaValoresBase=/^(?:src\/main\/)?res\/values\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*\.xml$/;
const prefijoDeLayout=rel=>rel.startsWith("src/main/") ? "src/main/" : "";
const categorias=new Map([["string","strings"],["color","colores"],["dimen","dimenes"]]);
const nombreValido=/^[A-Za-z_][A-Za-z0-9_]*$/;

// Solo candidatos base del mismo árbol que usa el pintor. Las variantes,
// recursos de framework y .9.png no se ofrecen como PNG normales.
export function referenciasPngBase(relLayout, inventario) {
  const directorio=prefijoDeLayout(relLayout)+"res/drawable/";
  const presentes=new Map();
  for (const {rel} of inventario) {
    if (!rel.startsWith(directorio)) continue;
    const archivo=rel.slice(directorio.length);
    const nombre=/^([a-z][a-z0-9_]{0,47})\.[^/]+$/.exec(archivo)?.[1];
    if (!nombre) continue;
    presentes.set(nombre,!presentes.has(nombre) && archivo===nombre+".png");
  }
  return [...presentes].filter(([,png])=>png).map(([nombre])=>"@drawable/"+nombre).sort();
}

export function mapasValoresBase(archivos) {
  const mapas={strings:Object.create(null),colores:Object.create(null),dimenes:Object.create(null)};
  const vistos={strings:new Set(),colores:new Set(),dimenes:new Set()};
  const utf8=new TextEncoder();
  let omitidos=0, valores=0;
  for (const xml of archivos) {
    if (typeof xml!=="string" || utf8.encode(xml).byteLength>MAX_BYTES || /<!DOCTYPE\b/i.test(xml)) { omitidos++;continue; }
    try {
      const raiz=analizarXml(xml);
      if (raiz.nombre!=="resources" || !raiz.hijos) { omitidos++;continue; }
      // Se lee primero el fichero completo. Un valor inválido no deja una
      // mezcla de datos parciales del principio de ese mismo fichero.
      const leidos=[];
      for (const n of raiz.hijos) {
        const categoria=categorias.get(n.nombre);
        if (!categoria || !nombreValido.test(n.atributos?.name??"") || n.hijos.some(x=>x.nombre!=="#texto")) continue;
        const valor=decodificarEntidades(n.hijos.map(x=>x.texto).join("")).trim();
        if (categoria==="strings" && (valor.startsWith("@") || valor.startsWith("?"))) continue;
        if (categoria==="colores" && !/^(?:#[\da-f]{3,4}|#[\da-f]{6}|#[\da-f]{8}|@color\/[a-z_]\w*)$/i.test(valor)) continue;
        if (categoria==="dimenes" && (!/^-?\d+(?:\.\d+)?\s*(?:dip|dp|sp|px|pt|in|mm)$/.test(valor) ||
          Math.abs(Number.parseFloat(valor))>100000)) continue;
        leidos.push([categoria,n.atributos.name,valor]);
      }
      if (valores+leidos.length>MAX_VALORES) { omitidos++;continue; }
      valores+=leidos.length;
      for (const [categoria,nombre,valor] of leidos) {
        if (vistos[categoria].has(nombre)) delete mapas[categoria][nombre];
        else { vistos[categoria].add(nombre);mapas[categoria][nombre]=valor; }
      }
    } catch (_) { omitidos++; }
  }
  return { ...mapas, omitidos };
}

// Scope: paths accepted from the copy's editable inventory, never assembled
// from untrusted references in a layout. One shared read per snapshot.
export function crearLectorValoresDiseno({ entradas, leer, borrador, capturar=null, documento=()=>null }) {
  const rutas=new Map([["",[]],["src/main/",[]]]);
  const manifiestos=[];
  for (const {rel,ruta} of entradas) {
    // Es el manifiesto que exige el formato del proyecto editable. Nunca
    // se deriva su ruta de referencias, ni se usa el de otro módulo.
    if(rel==="AndroidManifest.xml")manifiestos.push(ruta);
    if (rutaValoresBase.test(rel)) rutas.get(prefijoDeLayout(rel)).push(ruta);
  }
  const rutaManifiesto=manifiestos.length===1?manifiestos[0]:null;
  const caches=new Map();
  return {
    invalidar() { caches.clear(); },
    obtener(rel) {
      const prefijo=prefijoDeLayout(rel), todas=rutas.get(prefijo);
      if (!todas.length && !rutaManifiesto) return null;
      const archivos=todas.slice(0,MAX_ARCHIVOS), activos=archivos.map(borrador);
      const manifiestoActivo=rutaManifiesto?borrador(rutaManifiesto):null;
      const anterior=caches.get(prefijo);
      if (anterior && manifiestoActivo===anterior.manifiestoActivo && activos.every((v,i)=>v===anterior.activos[i])) return anterior;
      const carga={activos,manifiestoActivo,promesa:null,resultado:null,vista:null,error:null};
      carga.promesa=(async()=>{
        const vista=capturar?await capturar():null;
        carga.vista=vista;
        const lector=vista?vista.leer:leer;
        if(vista&&(!Number.isSafeInteger(vista.revision)||typeof vista.validarDocumento!=="function"||typeof vista.sigueVigente!=="function"))
          throw Error("Captura de recursos de diseño inválida.");
        async function validarBorrador(r,activo){
          if(vista&&activo!==undefined&&activo!==null){
            const doc=documento(r);
            if(!doc||doc.texto!==activo||!await vista.validarDocumento(doc))
              throw Error("Un recurso del diseño está obsoleto; vuelve a abrirlo.");
          }
        }
        const xml=[];
        for (let i=0;i<archivos.length;i++) {
          const activo=activos[i];
          if (activo!==undefined) {await validarBorrador(archivos[i],activo);xml.push(activo);} // null: conflicto, no usar borrador ni disco
          else {
            try { xml.push(await lector(archivos[i])); }
            catch (_) { xml.push(null); }
          }
        }
        const resultado=mapasValoresBase(xml);
        resultado.omitidos+=todas.length-archivos.length;
        // Igual que values: el borrador manda; null indica conflicto y no
        // autoriza releer una versión de disco que lo contradiga.
        let manifiesto=manifiestoActivo;
        if(manifiesto===undefined){
          try{manifiesto=await lector(rutaManifiesto);}catch(_){manifiesto=null;}
        }else await validarBorrador(rutaManifiesto,manifiesto);
        if(vista&&!await vista.sigueVigente())throw Error("La revisión de recursos de diseño cambió.");
        resultado.manifiesto=typeof manifiesto==="string"?manifiesto:null;
        return carga.resultado=resultado;
      })().catch(e=>{carga.error=e;return null;});
      caches.set(prefijo,carga);
      return carga;
    },
  };
}
