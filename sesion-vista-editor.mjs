// Solo metadatos de vista. sessionStorage conserva la vuelta en esta pestaña,
// sin publicar el estado a otros editores ni guardar contenido de documentos.
const MAX_ARCHIVOS=24, MAX_RUTA=768, MAX_JSON=32768, MAX_POSICION=524288, MAX_SCROLL=10000000;
const PREFIJO="apkc-studio:vista-editor:v1:";
const POSICION_CERO=Object.freeze({inicio:0,fin:0,direccion:"none",arriba:0,izquierda:0});
const entero=(n,max)=>Number.isSafeInteger(n) && n>=0 && n<=max;

function validarPosicion(entrada) {
  if(!entrada || !entero(entrada.inicio,MAX_POSICION) || !entero(entrada.fin,MAX_POSICION) ||
     entrada.inicio>entrada.fin || !["none","forward","backward"].includes(entrada.direccion) ||
     !entero(entrada.arriba,MAX_SCROLL) || !entero(entrada.izquierda,MAX_SCROLL))return null;
  const {inicio,fin,direccion,arriba,izquierda}=entrada;
  return {inicio,fin,direccion,arriba,izquierda};
}

export function crearSesionVistaEditor(id,rutas,almacen) {
  const candidatas=new Set(rutas.filter(r=>typeof r==="string" && r.length>0 && r.length<=MAX_RUTA));
  const clave=PREFIJO+id;
  let ultima=null;
  const posiciones=new Map();
  try {
    if(almacen===undefined)almacen=globalThis.sessionStorage;
    const raw=almacen?.getItem(clave);
    if(typeof raw==="string" && raw.length<=MAX_JSON) {
      const x=JSON.parse(raw);
      if(x?.version===1 && Array.isArray(x.archivos) && x.archivos.length<=MAX_ARCHIVOS) {
        for(const par of x.archivos) {
          if(!Array.isArray(par) || par.length!==2 || !candidatas.has(par[0]))continue;
          const posicion=validarPosicion(par[1]);
          if(posicion)posiciones.set(par[0],posicion);
        }
        if(candidatas.has(x.ultima) && posiciones.has(x.ultima))ultima=x.ultima;
      }
    }
  } catch { /* Si el almacenamiento está restringido, la sesión sigue en memoria. */ }
  return Object.freeze({
    get ultima(){return ultima;},
    posicion(ruta){return posiciones.get(ruta)??POSICION_CERO;},
    recordar(ruta,posicion) {
      const limpia=validarPosicion(posicion);
      if(!candidatas.has(ruta) || !limpia)return;
      ultima=ruta;
      posiciones.delete(ruta);
      posiciones.set(ruta,limpia);
      while(posiciones.size>MAX_ARCHIVOS)posiciones.delete(posiciones.keys().next().value);
    },
    persistir() {
      try {
        if(!ultima)return;
        const archivos=[...posiciones];
        let raw=JSON.stringify({version:1,ultima,archivos});
        while(raw.length>MAX_JSON && archivos.length>1) {
          archivos.shift();raw=JSON.stringify({version:1,ultima,archivos});
        }
        if(raw.length<=MAX_JSON)almacen?.setItem(clave,raw);
      } catch { /* Un problema de cuota no bloquea la edición. */ }
    },
  });
}

export function posicionCampoEditor(campo) {
  const limitar=(valor,max)=>Math.max(0,Math.min(max,Math.round(Number(valor)||0)));
  return {inicio:limitar(campo.selectionStart,MAX_POSICION),fin:limitar(campo.selectionEnd,MAX_POSICION),
    direccion:campo.selectionDirection??"none",arriba:limitar(campo.scrollTop,MAX_SCROLL),
    izquierda:limitar(campo.scrollLeft,MAX_SCROLL)};
}

export function restaurarCampoEditor(campo,posicion) {
  const n=campo.value.length;
  campo.setSelectionRange(Math.min(n,posicion.inicio),Math.min(n,posicion.fin),posicion.direccion);
  campo.scrollTop=posicion.arriba;campo.scrollLeft=posicion.izquierda;
}
