// Explorador de navegación: consume rutas que el editor ya validó. No conoce OPFS,
// no muta archivos y no decide cómo abrir ni guardar un documento.
const LIMITE_CARPETAS=128, LIMITE_RUTA=768, LIMITE_JSON=32768;
const PREFIJO="apkc-studio:arbol-editor:v1:";

export function montarArbolArchivos(contenedor, archivos, abrir, {id,panel,almacen}={}) {
  const raiz={carpetas:new Map(),archivos:[]};
  const ancestros=new Map(), botones=new Map();
  const carpetas=new Map();
  function insertar({rel,ruta}) {
    const partes=rel.split("/"), nombre=partes.pop();
    let nodo=raiz;
    const rama=[];
    let rutaCarpeta="";
    for(const segmento of partes) {
      if(!nodo.carpetas.has(segmento))nodo.carpetas.set(segmento,{carpetas:new Map(),archivos:[],padre:nodo});
      nodo=nodo.carpetas.get(segmento);
      rutaCarpeta=rutaCarpeta ? rutaCarpeta+"/"+segmento : segmento;
      rama.push(nodo);
      if(!nodo.ruta) {
        nodo.ruta=rutaCarpeta;
        carpetas.set(rutaCarpeta,nodo);
      }
    }
    nodo.archivos.push({rel,ruta,nombre});
    ancestros.set(ruta,rama);
  }

  for(const archivo of archivos) insertar(archivo);

  const doc=contenedor.ownerDocument;
  let activa=null, ocupada=false, marcas=new Map(), anterior=null;
  const clave=id ? PREFIJO+id : null;
  let estadoGuardado=null;
  try {
    if(almacen===undefined)almacen=globalThis.sessionStorage;
    const raw=clave && almacen?.getItem(clave);
    if(typeof raw==="string" && raw.length<=LIMITE_JSON) {
      const estado=JSON.parse(raw);
      if(estado?.version===1 && typeof estado.panel==="boolean" &&
        Array.isArray(estado.abiertas) && estado.abiertas.length<=LIMITE_CARPETAS) {
        estadoGuardado={panel:estado.panel,abiertas:[...new Set(estado.abiertas.filter(
          r=>typeof r==="string" && r.length<=LIMITE_RUTA && carpetas.has(r)))]};
      }
    }
  } catch { /* Almacenamiento inaccesible: el árbol funciona sin restaurar. */ }
  const renderizadas=new Map();
  const ordenar=new Intl.Collator("es",{numeric:true,sensitivity:"base"}).compare;
  function actualizarBoton(b,ruta) {
    const marcar=(nombre,estado)=>{
      if(estado) {
        if(b.getAttribute(nombre)!=="true")b.setAttribute(nombre,"true");
      } else if(b.hasAttribute(nombre))b.removeAttribute(nombre);
    };
    marcar("aria-current",ruta===activa);
    marcar("aria-disabled",ocupada);
    const marca=marcas.get(ruta)??"";
    if(b.lastElementChild.textContent!==marca)b.lastElementChild.textContent=marca;
  }
  function persistir() {
    if(!clave || !panel)return;
    try {
      const abiertas=[];
      for(const [r,nodo] of renderizadas) {
        if(nodo.detalle.open && r.length<=LIMITE_RUTA)abiertas.push(r);
        if(abiertas.length===LIMITE_CARPETAS)break;
      }
      const serializar=()=>JSON.stringify({version:1,panel:panel.open,abiertas});
      let json=serializar();
      while(json.length>LIMITE_JSON && abiertas.length){abiertas.pop();json=serializar();}
      almacen?.setItem(clave,json);
    } catch { /* No bloquear la navegación por cuota o política. */ }
  }
  function listar(nodo, destino) {
    if(destino.childElementCount)return;
    const fragmento=doc.createDocumentFragment();
    for(const [nombre,hijo] of [...nodo.carpetas].sort(([a],[b])=>ordenar(a,b))) {
      const li=doc.createElement("li"), d=doc.createElement("details"), s=doc.createElement("summary"), ul=doc.createElement("ul");
      s.textContent=nombre;
      hijo.detalle=d;hijo.lista=ul;renderizadas.set(hijo.ruta,hijo);
      d.append(s,ul);li.append(d);fragmento.append(li);
      d.addEventListener("toggle",()=>{if(d.open)listar(hijo,ul);persistir();});
    }
    for(const {rel,ruta,nombre} of nodo.archivos.sort((a,b)=>ordenar(a.nombre,b.nombre))) {
      const li=doc.createElement("li"), b=doc.createElement("button"), marca=doc.createElement("span");
      b.type="button";b.title=rel;b.append(nombre,marca);
      b.addEventListener("click",()=>{if(!ocupada && ruta!==activa)void abrir(ruta);});
      actualizarBoton(b,ruta);botones.set(ruta,b);
      li.append(b);fragmento.append(li);
    }
    destino.append(fragmento);
  }
  listar(raiz,contenedor);
  if(panel && estadoGuardado) {
    panel.open=estadoGuardado.panel;
    for(const r of estadoGuardado.abiertas) {
      const carpeta=carpetas.get(r);
      // Una subcarpeta puede seguir abierta dentro de un ancestro cerrado.
      const rama=[];
      for(let n=carpeta;n!==raiz;n=n.padre)rama.push(n);
      for(const n of rama.reverse())listar(n,n.lista);
      carpeta.detalle.open=true;
    }
  }
  panel?.addEventListener("toggle",persistir);
  return {
    persistir,
    agregarTodos(archivos) {
      const nuevos=archivos.filter(archivo=>!ancestros.has(archivo.ruta));
      if (!nuevos.length) return;
      const foco=doc.activeElement;
      const rutaFoco=[...botones].find(([,b])=>b===foco)?.[0];
      const carpetaFoco=[...renderizadas].find(([,n])=>n.detalle.firstElementChild===foco)?.[0];
      const abiertas=[...renderizadas.values()].filter(n=>n.detalle.open).map(n=>n.ruta);
      for (const archivo of nuevos) insertar(archivo);
      botones.clear();renderizadas.clear();contenedor.replaceChildren();listar(raiz,contenedor);
      for (const r of abiertas) {
        const rama=[];
        for (let n=carpetas.get(r);n!==raiz;n=n.padre) rama.push(n);
        for (const n of rama.reverse()) listar(n,n.lista);
        carpetas.get(r).detalle.open=true;
      }
      (botones.get(rutaFoco)??renderizadas.get(carpetaFoco)?.detalle.firstElementChild)?.focus({preventScroll:true});
      persistir();
    },
    actualizar(ruta, pendientes, bloqueado, restaurando=false) {
      const previa=activa, ocupadaAntes=ocupada, marcasAntes=marcas;
      activa=ruta;ocupada=!!bloqueado;
      marcas=new Map(pendientes.map(p=>[p.ruta,p.conflicto?" · Conflicto":" · Sin guardar"]));
      // Al entrar por el selector, búsqueda o pestaña, revela la rama del archivo.
      // No reabre una carpeta que se cerró manualmente mientras se escribía.
      if(ruta && anterior!==ruta) {
        if(!restaurando || !estadoGuardado) {
          for(const nodo of ancestros.get(ruta)??[]) {
            nodo.detalle.open=true;
            listar(nodo,nodo.lista);
          }
        }
        anterior=ruta;
      }
      // Only changing the global disabled state needs to visit every rendered
      // button. Keystrokes with identical dirty state touch none; new rows
      // get the latest state in listar rather than relying on a diff.
      if(ocupadaAntes!==ocupada)for(const [r,b] of botones)actualizarBoton(b,r);
      else {
        const cambios=new Set();
        if(previa!==activa){cambios.add(previa);cambios.add(activa);}
        for(const [r,marca] of marcasAntes)if(marcas.get(r)!==marca)cambios.add(r);
        for(const [r,marca] of marcas)if(marcasAntes.get(r)!==marca)cambios.add(r);
        for(const r of cambios){const b=botones.get(r);if(b)actualizarBoton(b,r);}
      }
    },
  };
}
