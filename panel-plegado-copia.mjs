import {agregarPliegue,bloquearCercano,bloquesPlegables,proyectarCodigo,revalidarPliegues} from "./plegado-codigo-copia.mjs";
import {posicionCampoEditor,restaurarCampoEditor} from "./sesion-vista-editor.mjs";

export function montarPlegadoCopia({original,visor,plegar,expandir,expandirTodo,estado,obtener,aplicar,historial,irLinea,composicion,recordar}) {
  const memoria=new Map();
  let activo=null, anterior=null, enComposicion=false, ultima=null, ajustando=false, rutaMostrada=null;
  const pCampo=()=>posicionCampoEditor(visor);
  function almacenar(ficha) {
    memoria.delete(ficha.ruta);
    if(ficha.pliegues.length)memoria.set(ficha.ruta,ficha);
    while(memoria.size>8 || [...memoria.values()].reduce((n,x)=>n+x.fuente.length,0)>1024*1024)
      memoria.delete(memoria.keys().next().value);
  }
  function textoCanonicoVisible(si) {
    original.classList.toggle("fuente-plegada-copia",!si);
    if(si) {original.removeAttribute("aria-hidden");original.removeAttribute("tabindex");}
    else {original.setAttribute("aria-hidden","true");original.tabIndex=-1;}
    visor.hidden=si;
  }
  function fijarVista(p,scroll=null) {
    if(!activo)return;
    ajustando=true;
    textoCanonicoVisible(false);
    if(visor.value!==activo.proyeccion.texto)visor.value=activo.proyeccion.texto;
    const m=activo.proyeccion;
    const ini=m.aVista(p.inicio),fin=p.inicio===p.fin?ini:m.aVista(p.fin,"fin");
    restaurarCampoEditor(visor,{...p,inicio:ini,fin,arriba:scroll?.arriba??p.arriba,
      izquierda:scroll?.izquierda??p.izquierda});
    ultima=pCampo();
    ajustando=false;
  }
  function mapear(pos,proyeccion=activo.proyeccion) {
    const inicio=proyeccion.aFuente(pos.inicio),fin=pos.inicio===pos.fin?inicio:proyeccion.aFuente(pos.fin,"fin");
    return {...pos,inicio,fin};
  }
  function sincronizar() {
    if(!activo||ajustando||enComposicion||visor.value!==activo.proyeccion.texto)return;
    const p=pCampo();
    if(!ultima || ultima.inicio!==p.inicio || ultima.fin!==p.fin || ultima.direccion!==p.direccion) {
      const n=mapear(p),previa=posicionCampoEditor(original);
      restaurarCampoEditor(original,{...n,arriba:previa.arriba,izquierda:previa.izquierda});
    }
    // El scroll se conserva en ambos campos por separado; si el usuario
    // desplaza la vista compacta, mantiene una posición proporcionada.
    if(ultima && ultima.arriba!==p.arriba) {
      const maxVista=Math.max(1,visor.scrollHeight-visor.clientHeight);
      original.scrollTop=Math.round(p.arriba/maxVista*Math.max(0,original.scrollHeight-original.clientHeight));
    }
    if(ultima && ultima.izquierda!==p.izquierda)original.scrollLeft=p.izquierda;
    ultima=p;
    recordar?.();
  }
  function retirar({olvidar=false,foco=false}={}) {
    if(!activo)return;
    const anteriorActivo=activo;
    if(!enComposicion && visor.value===activo.proyeccion.texto)sincronizar();
    if(olvidar)memoria.delete(anteriorActivo.ruta);
    else almacenar(anteriorActivo);
    activo=null;anterior=null;ultima=null;
    if(enComposicion){enComposicion=false;composicion?.(false);}
    textoCanonicoVisible(true);
    if(foco&&!original.hidden)original.focus({preventScroll:true});
  }
  function mostrar(s,pliegues,p=posicionCampoEditor(original),foco=false,scroll=null) {
    activo={ruta:s.ruta,fuente:s.fuente,revision:s.revision,pliegues,
      proyeccion:proyectarCodigo(s.fuente,pliegues)};
    almacenar(activo);
    fijarVista(p,scroll);
    if(foco)visor.focus({preventScroll:true});
  }
  function actualizar() {
    const s=obtener();
    if(rutaMostrada!==(s?.ruta??null)) {rutaMostrada=s?.ruta??null;estado.textContent="";}
    if(activo && (!s || activo.ruta!==s.ruta)) {
      // El editor ya persistió el cursor lógico antes de abandonar el archivo.
      // No aplicar selección antigua al siguiente archivo.
      almacenar(activo);activo=null;anterior=null;ultima=null;
      if(enComposicion){enComposicion=false;composicion?.(false);}
      textoCanonicoVisible(true);
    }
    if(activo && s && (s.fuente!==activo.fuente || !s.editable)) {
      const foco=document.activeElement===visor;
      memoria.delete(activo.ruta);activo=null;anterior=null;ultima=null;
      if(enComposicion){enComposicion=false;composicion?.(false);}
      textoCanonicoVisible(true);
      if(foco&&!original.hidden)original.focus({preventScroll:true});
      estado.textContent="Se expandió el código porque cambió el archivo o dejó de ser editable.";
    } else if(!activo && s && s.editable && !s.ocupado) {
      const f=memoria.get(s.ruta);
      if(f?.fuente===s.fuente)mostrar(s,f.pliegues);
      else if(f)memoria.delete(s.ruta);
    }
    if(activo && s)activo.revision=s.revision;
    visor.readOnly=!s?.editable || !!s?.ocupado;
    const disponible=!!s && !s.ocupado && s.editable && /\.(?:java|xml)$/i.test(s.ruta) && !enComposicion;
    plegar.hidden=!s || !/\.(?:java|xml)$/i.test(s.ruta);
    plegar.disabled=!disponible;
    expandir.hidden=!activo;expandirTodo.hidden=!activo;
    expandir.disabled=!activo||!disponible;
    expandirTodo.disabled=!activo||!disponible;
    if(activo&&!enComposicion) {
      const textoEstado=activo.pliegues.length+" bloque(s) plegado(s). Ctrl+Z abre el historial de fuente.";
      if(estado.textContent!==textoEstado)estado.textContent=textoEstado;
    }
  }
  function plegarActual() {
    const s=obtener();
    if(plegar.disabled||!s)return;
    if(activo)sincronizar();
    const p=posicionCampoEditor(original),pliegues=activo?.pliegues??[];
    const nuevo=bloquearCercano(bloquesPlegables(s.fuente,s.ruta),p.inicio,pliegues);
    if(!nuevo){estado.textContent="Coloca el cursor dentro de un bloque Java/XML que tenga varias líneas.";return;}
    const siguientes=agregarPliegue(pliegues,nuevo);
    if(siguientes===pliegues)return;
    mostrar(s,siguientes,p,true,activo?pCampo():null);
    actualizar();
  }
  plegar.addEventListener("click",plegarActual);
  expandir.addEventListener("click",()=>{
    if(expandir.disabled)return;
    const s=obtener(),p=pCampo();
    const indice=activo.proyeccion.pliegues.findIndex(m=>m.ini<=p.inicio&&p.inicio<m.fin);
    if(indice<0){estado.textContent="Coloca el cursor sobre el marcador del bloque que quieres expandir.";return;}
    sincronizar();
    const fuente=posicionCampoEditor(original),siguientes=activo.pliegues.filter((_,i)=>i!==indice);
    if(!siguientes.length){retirar({olvidar:true,foco:true});}
    else mostrar(s,siguientes,fuente,true,p);
    estado.textContent="Bloque expandido.";actualizar();
  });
  expandirTodo.addEventListener("click",()=>{
    if(expandirTodo.disabled)return;
    retirar({olvidar:true,foco:true});estado.textContent="Código completo.";actualizar();
  });
  function resolverEntrada(tipo,base) {
    const s=obtener(),nueva=pCampo();
    if(!activo||!base||!s||s.ruta!==base.ruta||s.fuente!==base.fuente||!s.editable||s.ocupado)return;
    const r=base.proyeccion.editar(visor.value,base.posicion,tipo);
    if(!r) {
      // Rechazar y expandir antes de que una marca pueda terminar en el documento.
      // No se falsea un éxito de edición en una región invisible.
      const origen=mapear(base.posicion,base.proyeccion);
      retirar({olvidar:true,foco:true});
      restaurarCampoEditor(original,origen);
      estado.textContent="Se expandió el bloque. Repite el cambio en el texto íntegro.";
      actualizar();return;
    }
    const desplazamiento=base.posicionFuente;
    const posicion={...mapear(nueva,r.proyeccion),arriba:desplazamiento.arriba,
      izquierda:desplazamiento.izquierda};
    const antes={...mapear(base.posicion,base.proyeccion),arriba:desplazamiento.arriba,
      izquierda:desplazamiento.izquierda};
    const pliegues=revalidarPliegues(r.fuente,s.ruta,r.activos);
    const nuevaFicha={ruta:s.ruta,fuente:r.fuente,revision:s.revision,pliegues,
      proyeccion:proyectarCodigo(r.fuente,pliegues)};
    if(pliegues.length){activo=nuevaFicha;almacenar(activo);}
    else {memoria.delete(s.ruta);activo=null;textoCanonicoVisible(true);}
    aplicar(r.fuente,posicion,antes);
    if(activo) {
      // No reemplazar el valor nativo si sigue siendo la misma proyección.
      if(visor.value!==activo.proyeccion.texto)fijarVista(posicion,nueva);
      else ultima=pCampo();
    } else {original.focus({preventScroll:true});estado.textContent="El bloque cambió y quedó expandido.";}
    recordar?.();actualizar();
  }
  function instantanea(posicion=pCampo()) {
    if(!activo||!posicion)return null;
    return {ruta:activo.ruta,fuente:activo.fuente,proyeccion:activo.proyeccion,posicion,posicionFuente:posicionCampoEditor(original)};
  }
  visor.addEventListener("beforeinput",e=>{
    if(e.inputType==="historyUndo"||e.inputType==="historyRedo") {
      e.preventDefault();
      if(!enComposicion)historial?.(e.inputType==="historyUndo"?"deshacer":"rehacer");
      return;
    }
    if(!enComposicion)anterior=instantanea();
  });
  visor.addEventListener("input",e=>{
    if(enComposicion)return;
    const previo=anterior??instantanea(ultima);anterior=null;
    if(e.inputType==="historyUndo"||e.inputType==="historyRedo") {
      historial?.(e.inputType==="historyUndo"?"deshacer":"rehacer");return;
    }
    if(previo)resolverEntrada(e.inputType,previo);
    else if(activo) {
      retirar({olvidar:true,foco:true});
      estado.textContent="Se expandió el código. Repite el cambio en el texto íntegro.";actualizar();
    }
  });
  visor.addEventListener("compositionstart",()=>{
    if(!activo)return;
    anterior=instantanea();enComposicion=true;composicion?.(true);actualizar();
  });
  visor.addEventListener("compositionend",()=>{
    if(!enComposicion)return;
    const base=anterior;
    // Algunos navegadores entregan el último input justo después de compositionend.
    // Mantener la composición hasta el siguiente turno evita guardar dos estados.
    setTimeout(()=>{
      if(!enComposicion || anterior!==base)return;
      enComposicion=false;anterior=null;
      composicion?.(false);
      resolverEntrada("insertCompositionText",base);
    },0);
  });
  visor.addEventListener("keydown",e=>{
    if(enComposicion||e.isComposing||e.altKey||e.keyCode===229||e.ctrlKey===e.metaKey)return;
    const tecla=e.key.toLowerCase();
    if(tecla==="g"&&!e.shiftKey) {
      e.preventDefault();irLinea?.(visor);return;
    }
    if(tecla==="z"||tecla==="y"&&!e.shiftKey) {
      e.preventDefault();
      historial?.(tecla==="y"||e.shiftKey?"rehacer":"deshacer");
    }
  });
  visor.addEventListener("copy",e=>{
    if(!activo||enComposicion||!e.clipboardData)return;
    const p=pCampo(),m=mapear(p);
    if(p.inicio!==p.fin) {
      e.preventDefault();e.clipboardData.setData("text/plain",activo.fuente.slice(m.inicio,m.fin));
    }
  });
  visor.addEventListener("cut",e=>{
    if(!activo||enComposicion)return;
    const p=pCampo();
    if(activo.proyeccion.pliegues.some(x=>p.inicio<x.fin&&p.fin>x.ini)) {
      e.preventDefault();retirar({olvidar:true,foco:true});
      estado.textContent="Selección expandida. Repite Cortar para modificar la fuente.";actualizar();
    }
  });
  for(const evento of ["select","scroll","keyup","pointerup"])visor.addEventListener(evento,sincronizar);
  return Object.freeze({actualizar,sincronizar,expandirTodo:()=>retirar({olvidar:true}),
    enfocar:()=>{(activo?visor:original).focus({preventScroll:true});},
    get componiendo(){return enComposicion;}});
}
