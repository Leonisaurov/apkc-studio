// Explorador de navegación: consume rutas que el editor ya validó. No conoce OPFS,
// no muta archivos y no decide cómo abrir ni guardar un documento.
export function montarArbolArchivos(contenedor, archivos, abrir) {
  const raiz={carpetas:new Map(),archivos:[]};
  const ancestros=new Map(), botones=new Map();
  for(const {rel,ruta} of archivos) {
    const partes=rel.split("/"), nombre=partes.pop();
    let nodo=raiz;
    const rama=[];
    for(const segmento of partes) {
      if(!nodo.carpetas.has(segmento))nodo.carpetas.set(segmento,{carpetas:new Map(),archivos:[]});
      nodo=nodo.carpetas.get(segmento);
      rama.push(nodo);
    }
    nodo.archivos.push({rel,ruta,nombre});
    ancestros.set(ruta,rama);
  }

  const doc=contenedor.ownerDocument;
  let activa=null, ocupada=false, marcas=new Map(), anterior=null;
  const ordenar=new Intl.Collator("es",{numeric:true,sensitivity:"base"}).compare;
  function actualizarBoton(b,ruta) {
    if(ruta===activa)b.setAttribute("aria-current","true");
    else b.removeAttribute("aria-current");
    if(ocupada)b.setAttribute("aria-disabled","true");
    else b.removeAttribute("aria-disabled");
    const marca=marcas.get(ruta)??"";
    if(b.lastElementChild.textContent!==marca)b.lastElementChild.textContent=marca;
  }
  function listar(nodo, destino) {
    if(destino.childElementCount)return;
    const fragmento=doc.createDocumentFragment();
    for(const [nombre,hijo] of [...nodo.carpetas].sort(([a],[b])=>ordenar(a,b))) {
      const li=doc.createElement("li"), d=doc.createElement("details"), s=doc.createElement("summary"), ul=doc.createElement("ul");
      s.textContent=nombre;
      hijo.detalle=d;hijo.lista=ul;
      d.append(s,ul);li.append(d);fragmento.append(li);
      d.addEventListener("toggle",()=>{if(d.open)listar(hijo,ul);});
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
  return {
    actualizar(ruta, pendientes, bloqueado) {
      activa=ruta;ocupada=bloqueado;
      marcas=new Map(pendientes.map(p=>[p.ruta,p.conflicto?" · Conflicto":" · Sin guardar"]));
      // Al entrar por el selector, búsqueda o pestaña, revela la rama del archivo.
      // No reabre una carpeta que se cerró manualmente mientras se escribía.
      if(ruta && anterior!==ruta) {
        for(const nodo of ancestros.get(ruta)??[]) {
          nodo.detalle.open=true;
          listar(nodo,nodo.lista);
        }
        anterior=ruta;
      }
      for(const [r,b] of botones)actualizarBoton(b,r);
    },
  };
}
