// State only: one coordinator per project UUID, one canonical DocumentStore.
// It never reads disk, saves, creates a buffer or caches document text. The
// host opens files with its normal store before selecting them here.
const PANELES = ["principal", "secundario"];
const MAX_RUTAS = 24, MAX_POS = 524288, MAX_SCROLL = 10000000;
const CERO = Object.freeze({inicio:0,fin:0,direccion:"none",arriba:0,izquierda:0});
const esPanel = p => PANELES.includes(p);
const esRuta = r => typeof r === "string" && r.startsWith("/") && r.length <= 768;
const resultado = (ok, motivo = "") => Object.freeze({ok,motivo});

function validarPosicion(p) {
  if (!p || !Number.isSafeInteger(p.inicio) || !Number.isSafeInteger(p.fin) ||
      p.inicio < 0 || p.fin < p.inicio || p.fin > MAX_POS ||
      !["none","forward","backward"].includes(p.direccion) ||
      ![p.arriba,p.izquierda].every(x=>Number.isSafeInteger(x)&&x>=0&&x<=MAX_SCROLL)) return null;
  return Object.freeze({inicio:p.inicio,fin:p.fin,direccion:p.direccion,
    arriba:p.arriba,izquierda:p.izquierda});
}

export function crearDivisionEditorCopia({proyectoId, documentos, inicial=null} = {}) {
  if(typeof proyectoId!=="string" || !proyectoId || proyectoId.length>256)
    throw new TypeError("Proyecto inválido.");
  for(const metodo of ["estado","activar","cerrar","pestanas","activa"])
    if(typeof documentos?.[metodo]!=="function")throw new TypeError("Falta documentos."+metodo);
  if(inicial!==null && (!esRuta(inicial)||!documentos.estado(inicial)))
    throw new TypeError("Documento inicial no abierto.");
  if(documentos.proyectoId!==undefined && documentos.proyectoId!==proyectoId)throw new TypeError("Almacén de otro proyecto.");
  const propietario=Symbol("division");
  let principal=inicial, secundario=null, activo="principal", generacion=0, composicion=null, cerrado=false;
  const posiciones=new Map();
  const rutaPanel=p=>p==="principal"?principal:p==="secundario"?secundario:null;
  const otra=p=>p==="principal"?"secundario":"principal";
  const foto=()=>Object.freeze({proyectoId,principal,secundario,activo,generacion,
    componiendo:composicion?.panel??null,cerrado});
  const impedimento=()=>cerrado?"cerrado":composicion?"composición pendiente":"";
  function mover(p,r) { if(p==="principal")principal=r;else secundario=r; }
  function activar(p) {
    const r=rutaPanel(p);
    activo=p;
    if(r&&documentos.activa()!==r)documentos.activar(r);
  }
  function seleccionar(panel,ruta) {
    const veto=impedimento(); if(veto)return resultado(false,veto);
    if(!esPanel(panel)||!esRuta(ruta)||!documentos.estado(ruta))return resultado(false,"documento no abierto");
    if(panel==="secundario"&&!principal)return resultado(false,"sin documento principal");
    // Selecting the other visible document swaps the two slots; no duplicate
    // editor and no implicit closing. Selection/scroll follow the route.
    if(rutaPanel(otra(panel))===ruta) {
      if(!rutaPanel(panel))return resultado(false,"ya visible");
      mover(otra(panel),rutaPanel(panel));
    }
    mover(panel,ruta); generacion++; activar(panel);
    return resultado(true);
  }
  function enfocar(panel) {
    if(cerrado || !esPanel(panel)||!rutaPanel(panel))return resultado(false,"panel no visible");
    if(composicion && composicion.panel!==panel)return resultado(false,"composición pendiente");
    activar(panel); return resultado(true);
  }
  function unir() {
    const veto=impedimento(); if(veto)return resultado(false,veto);
    if(!secundario)return resultado(true);
    if(activo==="secundario")principal=secundario;
    secundario=null; generacion++; activar("principal");
    // Removing the split is not closing a tab, nor discarding its draft.
    return resultado(true);
  }
  function cerrarDocumento(ruta) {
    const veto=impedimento(); if(veto)return resultado(false,veto);
    if(!esRuta(ruta)||!documentos.estado(ruta))return resultado(false,"documento no abierto");
    // Authoritative dirty/conflict/in-progress veto; never pass forzar.
    const r=documentos.cerrar(ruta);
    if(!r?.ok)return resultado(false,r?.motivo??"cierre denegado");
    sincronizar();
    return resultado(true);
  }
  function sincronizar() {
    const veto=impedimento(); if(veto)return resultado(false,veto);
    const antes=principal+"\0"+secundario;
    if(principal&&!documentos.estado(principal))principal=null;
    if(secundario&&!documentos.estado(secundario))secundario=null;
    if(!principal&&secundario){principal=secundario;secundario=null;activo="principal";}
    if(!principal){
      const actual=documentos.activa();
      principal=esRuta(actual)&&documentos.estado(actual)?actual:
        documentos.pestanas().find(r=>esRuta(r)&&documentos.estado(r))??null;
    }
    if(!secundario)activo="principal";
    if(antes!==principal+"\0"+secundario)generacion++;
    if(rutaPanel(activo))activar(activo);
    return resultado(true);
  }
  function recordar(panel,posicion) {
    const ruta=rutaPanel(panel), limpia=validarPosicion(posicion);
    if(cerrado||!ruta||!limpia)return false;
    posiciones.delete(ruta); posiciones.set(ruta,limpia);
    while(posiciones.size>MAX_RUTAS) {
      const vieja=[...posiciones.keys()].find(r=>r!==principal&&r!==secundario);
      posiciones.delete(vieja);
    }
    return true;
  }
  // A ticket is a short-lived host-owned store snapshot, not another buffer.
  // The disk revision alone is insufficient for unsaved changes.
  function capturar(panel) {
    const ruta=rutaPanel(panel), doc=ruta&&!cerrado&&documentos.estado(ruta);
    if(!doc)return null;
    return Object.freeze({propietario,proyectoId,generacion,panel,ruta,revision:doc.revision,texto:doc.texto});
  }
  function vigente(t) {
    if(!t||cerrado||t.propietario!==propietario||!esPanel(t.panel)||t.proyectoId!==proyectoId||t.generacion!==generacion||
      rutaPanel(t.panel)!==t.ruta)return false;
    const d=documentos.estado(t.ruta);
    return !!d&&d.revision===t.revision&&d.texto===t.texto;
  }
  function iniciarComposicion(panel) {
    if(impedimento()||!esPanel(panel)||!rutaPanel(panel))return null;
    // Composition must begin only on focused panel. A fresh identity cannot
    // accidentally end the next composition after a delayed DOM event.
    enfocar(panel); composicion=Object.freeze({panel,ruta:rutaPanel(panel),generacion});
    return composicion;
  }
  function terminarComposicion(ticket) {
    if(cerrado||!ticket||ticket!==composicion)return false;
    composicion=null;return true;
  }
  function cerrar() {
    const veto=impedimento(); if(veto)return resultado(false,veto);
    cerrado=true;principal=secundario=null;posiciones.clear();generacion++;
    return resultado(true);
  }
  return Object.freeze({foto,seleccionar,enfocar,unir,cerrarDocumento,sincronizar,
    recordar,posicion:panel=>posiciones.get(rutaPanel(panel))??CERO,
    capturar,vigente,iniciarComposicion,terminarComposicion,cerrar});
}
