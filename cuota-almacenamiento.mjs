// Lectura exclusivamente informativa: no elimina, crea ni migra datos.
const bytes = n => Number.isSafeInteger(n) && n >= 0 ? n : null;

export function normalizarEstimacionStorage(estimacion) {
  const usage = bytes(estimacion?.usage), quota = bytes(estimacion?.quota);
  const disponible = usage === null || quota === null ? null : Math.max(0,quota-usage);
  return Object.freeze({usage,quota,disponible});
}

export async function consultarAlmacenamiento({storage=globalThis.navigator?.storage,
  serviceWorker=globalThis.navigator?.serviceWorker, caches=globalThis.caches}={}) {
  const leer = async funcion => {try{return await funcion();}catch{return null;}};
  const [estimacion,persistente,versionesCache] = await Promise.all([
    leer(async()=>normalizarEstimacionStorage(await storage?.estimate?.())),
    leer(async()=>{const p=await storage?.persisted?.();return typeof p==="boolean"?p:null;}),
    leer(async()=>{
      const registro=await serviceWorker?.getRegistration?.();
      if(!registro || !caches?.keys)return null;
      const prefijo="apkc-studio-"+encodeURIComponent(new URL(registro.scope).pathname)+"-";
      return (await caches.keys()).filter(n=>typeof n==="string"&&n.startsWith(prefijo)).length;
    })
  ]);
  return Object.freeze({...(estimacion??normalizarEstimacionStorage()),persistente,versionesCache});
}

export function textoAlmacenamiento(info,locale="es") {
  const en=locale.toLowerCase().startsWith("en");
  const unknown=en?"Unknown":"Desconocido";
  const format=n=>{
    if(n===null)return unknown;
    const unidades=["B","KiB","MiB","GiB","TiB"];let i=0;
    while(n>=1024&&i<unidades.length-1){n/=1024;i++;}
    return new Intl.NumberFormat(en?"en":"es",{maximumFractionDigits:1}).format(n)+" "+unidades[i];
  };
  const estado=info.persistente===true ? (en?"Persistent":"Persistente") :
      info.persistente===false ? (en?"May be evicted by the browser":"El navegador puede liberar estos datos") : unknown;
  return [
    (en?"Origin usage":"Uso del origen")+": "+format(info.usage),
    (en?"Estimated limit":"Cuota estimada")+": "+format(info.quota),
    (en?"Estimated remaining":"Disponible estimado")+": "+format(info.disponible),
    (en?"Storage policy":"Política de almacenamiento")+": "+estado,
    (en?"Studio cache versions":"Versiones de caché de Studio")+": "+(info.versionesCache??unknown),
  ];
}

// Montaje independiente sin reemplazar nodos de proyectos, estado de la
// papelera ni eventos del editor. No se recorre el OPFS ni se leen APKs.
export function montarCuotaAlmacenamiento(seccion,{doc=globalThis.document,
  consultar=consultarAlmacenamiento}={}) {
  if(!seccion||!doc||seccion.querySelector("#cuota-almacenamiento"))return;
  const panel=doc.createElement("details"), summary=doc.createElement("summary");
  const nota=doc.createElement("p"), lista=doc.createElement("ul"), refresh=doc.createElement("button");
  panel.id="cuota-almacenamiento"; lista.setAttribute("aria-live","polite");
  refresh.type="button";panel.append(summary,nota,lista,refresh);
  seccion.append(panel);
  let revision=0, info=null;
  const locale=()=>doc.documentElement.lang||"es";
  const en=()=>locale().toLowerCase().startsWith("en");
  function pintar(){
    summary.textContent=en()?"Local storage":"Almacenamiento local";
    refresh.textContent=en()?"Refresh estimate":"Actualizar estimación";
    nota.textContent=en()?
      "Estimates cover the entire browser origin, not individual projects. Moving a project to Trash does not free space. Export a ZIP before managing site data in browser settings; clearing site data can erase projects.":
      "Las cifras son estimaciones del origen completo, no de cada proyecto. Mover un proyecto a la papelera no libera espacio. Exporta un ZIP antes de gestionar datos del sitio en el navegador; borrarlos puede eliminar proyectos.";
    if(!info)return;
    lista.replaceChildren(...textoAlmacenamiento(info,locale()).map(t=>{
      const li=doc.createElement("li");li.textContent=t;return li;
    }));
  }
  async function actualizar(){
    if(!panel.open)return;
    const turno=++revision;refresh.disabled=true;
    let siguiente;
    try{siguiente=await consultar();}catch{siguiente={...normalizarEstimacionStorage(),persistente:null,versionesCache:null};}
    if(turno!==revision)return;
    info=siguiente;refresh.disabled=false;pintar();
  }
  refresh.addEventListener("click",()=>void actualizar());
  panel.addEventListener("toggle",()=>{if(panel.open)void actualizar();else {++revision;refresh.disabled=false;}});
  doc.addEventListener("apkc:idioma",pintar);
  pintar();
  return panel;
}
