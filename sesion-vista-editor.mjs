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
  let ultima=null, abiertas=null, division=null;
  function validarAbiertas(rutas,activa) {
    const unicas=[...new Set(rutas.filter(r=>candidatas.has(r)))];
    if(unicas.length<=MAX_ARCHIVOS)return unicas;
    const primeras=unicas.slice(0,MAX_ARCHIVOS);
    if(unicas.includes(activa) && !primeras.includes(activa))primeras[MAX_ARCHIVOS-1]=activa;
    return primeras;
  }
  function validarDivision(d, lista) {
    if(!d||!lista||d.principal===d.secundario||!lista.includes(d.principal)||
      !lista.includes(d.secundario)||!["principal","secundario"].includes(d.activo))return null;
    return Object.freeze({principal:d.principal,secundario:d.secundario,activo:d.activo});
  }
  const posiciones=new Map();
  try {
    if(almacen===undefined)almacen=globalThis.sessionStorage;
    const raw=almacen?.getItem(clave);
    if(typeof raw==="string" && raw.length<=MAX_JSON) {
      const x=JSON.parse(raw);
      if((x?.version===1 || x?.version===2 || x?.version===3) && Array.isArray(x.archivos) && x.archivos.length<=MAX_ARCHIVOS) {
        for(const par of x.archivos) {
          if(!Array.isArray(par) || par.length!==2 || !candidatas.has(par[0]))continue;
          const posicion=validarPosicion(par[1]);
          if(posicion)posiciones.set(par[0],posicion);
        }
        if(candidatas.has(x.ultima) && (x.version>=2 || posiciones.has(x.ultima)))ultima=x.ultima;
        if(x.version>=2 && Array.isArray(x.abiertas) && x.abiertas.length<=MAX_ARCHIVOS) {
          const validas=validarAbiertas(x.abiertas,ultima);
          // Una lista realmente vacía conserva el cierre de la última pestaña.
          // Una lista no vacía con todas las rutas inválidas usa el fallback.
          if(!x.abiertas.length || validas.length)abiertas=validas;
          if(abiertas && !abiertas.includes(ultima))ultima=abiertas[0]??null;
          if(x.version===3) {
            division=validarDivision(x.division,abiertas);
            if(division && division[division.activo]!==ultima)division=null;
          }
        }
      }
    }
  } catch { /* Si el almacenamiento está restringido, la sesión sigue en memoria. */ }
  return Object.freeze({
    get ultima(){return ultima;},
    get abiertas(){return abiertas===null ? null : [...abiertas];},
    get division(){return division;},
    incorporarRutas(rutas) {
      for(const r of rutas)if(typeof r==="string"&&r.length>0&&r.length<=MAX_RUTA)candidatas.add(r);
    },
    recordarDivision(d) {
      division=validarDivision(d,abiertas);
      if(division && division[division.activo]!==ultima)division=null;
    },
    recordarAbiertas(rutas,activa) {
      abiertas=validarAbiertas(rutas,activa);
      ultima=abiertas.includes(activa) ? activa : abiertas[0]??null;
      division=validarDivision(division,abiertas);
      if(division && division[division.activo]!==ultima)division=null;
    },
    posicion(ruta){return posiciones.get(ruta)??POSICION_CERO;},
    limpiar() {
      posiciones.clear();
      candidatas.clear();
      ultima=null; abiertas=null; division=null;
      try {almacen?.removeItem(clave);} catch { /* sigue limpio en memoria */ }
    },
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
        if(!ultima && abiertas===null)return;
        const archivos=[...posiciones];
        const guardar=abiertas?.slice()??null;
        const serializar=()=>JSON.stringify(guardar===null ? {version:1,ultima,archivos} :
          {version:division&&validarDivision(division,guardar)?3:2,ultima,archivos,abiertas:guardar,
            ...(division&&validarDivision(division,guardar)?{division}:{})});
        let raw=serializar();
        while(raw.length>MAX_JSON && archivos.length) {
          archivos.shift();raw=serializar();
        }
        while(raw.length>MAX_JSON && guardar?.length>1) {
          const i=guardar.length-1;
          guardar.splice(guardar[i]===ultima ? i-1 : i,1);
          raw=serializar();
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
