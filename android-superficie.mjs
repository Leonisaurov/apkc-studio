import {crearSesionAndroid} from "./android-session.mjs";
import {mountEmulatorControls} from "./shared-emulator.mjs";

// Caret placement recovered from previa-panel.js (its grapheme-safe initial click).
function posicionCaretPorX(texto, x, medir) {
  const total = texto.length;
  if (!Number.isFinite(x) || total > 4096 || typeof medir !== 'function') return total;
  if (x <= 0) return 0;
  if (typeof Intl.Segmenter !== 'function') return total;
  // No hacer una resta de avances LTR en texto de dirección mixta. La
  // siguiente pulsación sobre el input nativo sí tiene su hit-test propio.
  if (/[\u0590-\u08ff\ufb1d-\ufeff]/u.test(texto)) return total;
  const limites = [0, ...Array.from(new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(texto),
    s => s.index + s.segment.length)];
  const ancho = medir(texto);
  if (!Number.isFinite(ancho) || ancho < 0 || x >= ancho) return total;
  let izq = 0, der = limites.length - 1;
  while (der - izq > 1) {
    const mitad = (izq + der) >>> 1, avance = medir(texto.slice(0,limites[mitad]));
    if (!Number.isFinite(avance)) return total;
    if (avance < x) izq = mitad;
    else der = mitad;
  }
  const a = medir(texto.slice(0,limites[izq])), b = medir(texto.slice(0,limites[der]));
  if (!Number.isFinite(a) || !Number.isFinite(b)) return total;
  return limites[x - a < b - x ? izq : der];
}

function caretInicial(input, origenX) {
  if (!Number.isFinite(origenX)) return input.value.length;
  const caja = input.getBoundingClientRect();
  if (!(caja.width > 0)) return input.value.length;
  const s = input.ownerDocument.defaultView?.getComputedStyle(input);
  if (!s || s.direction !== 'ltr') return input.value.length;
  const contexto = input.ownerDocument.createElement('canvas').getContext('2d');
  if (!contexto) return input.value.length;
  contexto.font = [s.fontStyle,s.fontWeight,s.fontSize,s.fontFamily].join(' ');
  const inicio = caja.left + (parseFloat(s.borderLeftWidth)||0) + (parseFloat(s.paddingLeft)||0);
  return posicionCaretPorX(input.value,origenX-inicio,t=>contexto.measureText(t).width);
}

// Surface only. The owner supplies the APK reference, rendering policy and
// transport; no cross-frame bridge, network, worker creation or OPFS here.
export function montarSuperficieAndroid(root, {clave, transporte, obtenerReferencia, pintar, vistaEnPunto, referenciaReinicio, adaptarMenu, elegirRecursos, obtenerMetodosIntercambio, compilarIntercambio, adaptarPermisos, pantallaCompleta=false, relojGatt=false, radioCooperativa=false, avisoRadioDisponible, camposTexto, identidadPulsable} = {}) {
  if (!root?.ownerDocument || ![obtenerReferencia,pintar,vistaEnPunto].every(fn=>typeof fn==="function"))
    throw new TypeError("Faltan los adaptadores de la superficie Android.");
  const controller=crearSesionAndroid({clave,transporte});
  const doc=root.ownerDocument, dom=doc.createElement("section");
  const botones=doc.createElement("div"), canvas=doc.createElement("canvas");
  const estado=doc.createElement("p");
  estado.setAttribute("role","status");
  canvas.setAttribute("aria-label","Pantalla Android compartida");
  const abrir=doc.createElement("button"), atras=doc.createElement("button"), cerrar=doc.createElement("button");
  for(const [node,label] of [[abrir,"Abrir APK"],[atras,"Atrás Android"],[cerrar,"Cerrar Android"]]) {
    node.type="button";node.textContent=label;botones.append(node);
  }
  const reiniciar=typeof referenciaReinicio==="function"?doc.createElement("button"):null;
  if(reiniciar) {
    reiniciar.type="button";
    reiniciar.textContent="Reiniciar Android";
    botones.insertBefore(reiniciar,cerrar);
  }
  const pantalla=pantallaCompleta===true?doc.createElement("button"):null;
  if(pantalla) {
    pantalla.type="button";
    botones.insertBefore(pantalla,cerrar);
  }
  const botonMenu=typeof adaptarMenu==="function"?doc.createElement("button"):null;
  const listaMenu=botonMenu?doc.createElement("div"):null;
  if(botonMenu) {
    botonMenu.type="button";botonMenu.textContent="Menú Android";
    listaMenu.id="menu-android-"+clave;listaMenu.className="apkc-menu-compartido";listaMenu.hidden=true;
    listaMenu.setAttribute("role","group");listaMenu.setAttribute("aria-label","Opciones de la aplicación");
    botonMenu.setAttribute("aria-controls",listaMenu.id);
    botones.insertBefore(botonMenu,atras);
  }
  const recargar=typeof elegirRecursos==="function"?doc.createElement("button"):null;
  if(recargar) {
    recargar.type="button";
    recargar.textContent="Actualizar recursos sin reiniciar";
    botones.insertBefore(recargar,cerrar);
  }
  const grupoIntercambio=typeof obtenerMetodosIntercambio==="function" ? doc.createElement("fieldset") : null;
  const compilarMetodo=grupoIntercambio&&typeof compilarIntercambio==="function"?doc.createElement("button"):null;
  const cargarMetodos=grupoIntercambio?doc.createElement("button"):null;
  const metodos=grupoIntercambio?doc.createElement("select"):null;
  const aplicarMetodo=grupoIntercambio?doc.createElement("button"):null;
  const estadoIntercambio=grupoIntercambio?doc.createElement("p"):null;
  let revisionMetodos="", sesionMetodos="";
  if(grupoIntercambio) {
    const leyenda=doc.createElement("legend");leyenda.textContent="HotSwap de un método";
    const etiqueta=doc.createElement("label");etiqueta.textContent="Firma del método";
    metodos.setAttribute("aria-label","Firma del método para HotSwap");
    if(compilarMetodo) {compilarMetodo.type="button";compilarMetodo.textContent="Compilar cambios guardados";}
    cargarMetodos.type="button";cargarMetodos.textContent="Cargar métodos del último APK";
    aplicarMetodo.type="button";aplicarMetodo.textContent="Intercambiar método en ejecución";
    estadoIntercambio.setAttribute("role","status");
    grupoIntercambio.append(leyenda);
    if(compilarMetodo)grupoIntercambio.append(compilarMetodo);
    grupoIntercambio.append(etiqueta,metodos,cargarMetodos,aplicarMetodo,estadoIntercambio);
  }
  dom.append(botones);
  if(listaMenu)dom.append(listaMenu);
  if(grupoIntercambio)dom.append(grupoIntercambio);
  const campo=typeof camposTexto==="function"?doc.createElement("input"):null;
  if(campo) {
    campo.type="text";campo.maxLength=4096;campo.autocomplete="off";campo.spellcheck=false;
    campo.className="apkc-campo-texto-compartido";campo.hidden=true;
  }
  dom.append(canvas,estado);
  if(campo)dom.append(campo);
  root.append(dom);
  const listeners=new AbortController();
  let dibujo=null, modeloDibujado=null, pending=false, ultimaMedida="", error="";
  let disposing=null, referenciaActiva=null, radioEnVuelo=null, gattEnVuelo=null;
  let focoTexto=null, escritura=null, timerTexto=0, componiendo=false, toqueTexto=false;
  function puedePasoRadio(s=controller.estado()){
    return radioCooperativa===true&&!disposing&&!pending&&!toqueTexto&&!radioEnVuelo&&
      !s.ocupada&&s.visible&&s.fase==="lista"&&s.modelo?.ejecucion?.radioTurnosPendientes>0&&
      !(focoTexto&&(componiendo||campo.value!==focoTexto.confirmado));
  }
  function avisarRadio(){
    if(typeof avisoRadioDisponible==="function"&&puedePasoRadio())avisoRadioDisponible();
  }
  function cerrarTexto() {
    clearTimeout(timerTexto);timerTexto=0;focoTexto=null;componiendo=false;
    if(campo)campo.hidden=true;avisarRadio();
  }
  function rectTexto(id) {
    const rects=dibujo&&camposTexto?.(dibujo).filter(r=>r.idRef===id);
    return rects?.length===1?rects[0]:null;
  }
  function colocarTexto() {
    if(!focoTexto||!campo||campo.hidden)return;
    const r=rectTexto(focoTexto.id),c=canvas.getBoundingClientRect();
    if(!r||!c.width||!c.height){cerrarTexto();return;}
    const sx=c.width/dibujo.ancho,sy=c.height/dibujo.alto;
    const raw={x:c.left+r.x*sx,y:c.top+r.y*sy,w:r.ancho*sx,h:r.alto*sy};
    const x=Math.max(c.left,raw.x),y=Math.max(c.top,raw.y);
    const w=Math.min(c.right,raw.x+raw.w)-x,h=Math.min(c.bottom,raw.y+raw.h)-y;
    if(w<=0||h<=0){cerrarTexto();return;}
    const px=(Number(r.medidaTexto?.px)||r.tamanoDp*r.escala||14*r.escala)*sy;
    const padding=(lado,factor,recorte)=>Math.max(0,(Number(r.relleno?.[lado])||0)*r.escala*factor-recorte);
    const izq=Math.min(w-1,padding("izq",sx,x-raw.x));
    const der=Math.min(w-1-izq,padding("der",sx,raw.x+raw.w-x-w));
    const arr=Math.min(h-1,padding("arr",sy,y-raw.y));
    const aba=Math.min(h-1-arr,padding("aba",sy,raw.y+raw.h-y-h));
    Object.assign(campo.style,{left:x+"px",top:y+"px",width:w+"px",height:h+"px",
      fontSize:px+"px",fontWeight:String(r.peso||400),paddingLeft:izq+"px",paddingRight:der+"px",
      paddingTop:arr+"px",paddingBottom:aba+"px",color:r.colorTexto,caretColor:r.colorTexto,
      backgroundColor:r.campoFondo,backgroundImage:!r.fondo?"linear-gradient("+r.colorTexto+","+r.colorTexto+")":"none",
      backgroundSize:"100% "+Math.max(1,r.escala*sy)+"px"});
    campo.style.setProperty("--android-pista",r.colorPista||r.colorTexto);
  }
  function programarTexto() {
    clearTimeout(timerTexto);
    if(!focoTexto||componiendo||!campo||toqueTexto)return;
    timerTexto=setTimeout(()=>{
      timerTexto=0;
      if(controller.estado().ocupada||pending){programarTexto();return;}
      void entregarTexto();
    },180);
  }
  async function entregarTexto() {
    clearTimeout(timerTexto);timerTexto=0;
    const f=focoTexto;
    if(!f||componiendo)return !componiendo;
    while(escritura){await escritura;if(f!==focoTexto||componiendo)return false;}
    if(f!==focoTexto||controller.estado().sesion!==f.sesion||!controller.estado().visible)return false;
    if(f.confirmado===campo.value)return true;
    if(controller.estado().ocupada||pending){programarTexto();return false;}
    const valor=campo.value;
    const turno=(async()=>{
      try{
        await controller.ordenar(f.sesion,"escribir",{vista:f.id,texto:valor});
        f.confirmado=valor;return true;
      }catch{error="Android no aceptó el texto.";actualizar();return false;}
    })();
    escritura=turno;
    let ok;
    try{ok=await turno;}finally{if(escritura===turno)escritura=null;avisarRadio();}
    if(!ok||f!==focoTexto||componiendo)return false;
    // Input can change while the guest processes the preceding value. A tap
    // must not close the editor until the newest draft has been delivered.
    if(f.confirmado!==campo.value) {
      if(toqueTexto||doc.activeElement!==campo)return entregarTexto();
      programarTexto();
    }
    return true;
  }
  if(campo) {
    campo.addEventListener("compositionstart",()=>{componiendo=true;clearTimeout(timerTexto);timerTexto=0;},{signal:listeners.signal});
    campo.addEventListener("compositionend",()=>{componiendo=false;programarTexto();avisarRadio();},{signal:listeners.signal});
    campo.addEventListener("input",e=>{if(!e.isComposing)programarTexto();avisarRadio();},{signal:listeners.signal});
    campo.addEventListener("keydown",e=>{
      if(e.key!=="Enter")return;
      if(e.isComposing||componiendo||e.keyCode===229)return;
      e.preventDefault();void entregarTexto();
    },{signal:listeners.signal});
    campo.addEventListener("blur",()=>{const f=focoTexto;void entregarTexto().then(ok=>{if(ok&&f===focoTexto&&doc.activeElement!==campo)cerrarTexto();});},{signal:listeners.signal});
    doc.addEventListener("scroll",colocarTexto,{capture:true,passive:true,signal:listeners.signal});
    doc.defaultView.addEventListener("resize",colocarTexto,{signal:listeners.signal});
    canvas.addEventListener("pointerdown",e=>{if(focoTexto&&e.isTrusted)e.preventDefault();},{signal:listeners.signal});
  }
  const menu=botonMenu?adaptarMenu(botonMenu,listaMenu,{
    abrir:()=>pedirMenu("menu"),
    cerrar:()=>pedirMenu("atras"),
    pulsar:vista=>pedirMenu("menu-item",vista),
  }):null;
  const permisos = typeof adaptarPermisos==="function" ? adaptarPermisos(botones,
    async (ficha,nombre,conceder)=>{
      const s=controller.estado();
      if(pending||s.ocupada||!s.visible||s.fase!=="lista"||s.sesion!==ficha.sesion||
        s.modelo?.paquete!==ficha.paquete)return;
      await operar(()=>controller.ordenar(s.sesion,"permiso-virtual",{nombre,conceder}),
        "No se pudo cambiar el permiso virtual de esta APK.");
    },{contenedor:dom,clave}):null;
  function pedirMenu(accion,vista) {
    const s=controller.estado();
    if(pending||s.ocupada||!s.visible||s.fase!=="lista"||!s.modelo||s.modelo.dialogoVista)return;
    void operar(async()=>{
      await controller.ordenar(s.sesion,accion,vista?{vista}:undefined);
      if(accion==="menu"&&!menu.visible())error="La app no publicó un menú de opciones.";
    },"Android no respondió al menú.");
  }
  if(menu)dom.addEventListener("keydown",event=>{
    if(event.key!=="Escape"||!menu.visible())return;
    event.preventDefault();event.stopPropagation();
    pedirMenu("atras");
  },{signal:listeners.signal});
  const claseExpandida="apkc-superficie-expandida";
  const ampliada=()=>doc.fullscreenElement===dom||dom.classList.contains(claseExpandida);
  function sincronizarPantalla() {
    if(!pantalla)return;
    const activa=ampliada();
    pantalla.textContent=activa?"Salir de pantalla completa":"Pantalla completa";
    pantalla.setAttribute("aria-pressed",String(activa));
  }
  async function reducirPantalla() {
    dom.classList.remove(claseExpandida);
    if(doc.fullscreenElement===dom)await doc.exitFullscreen();
    sincronizarPantalla();
  }
  async function alternarPantalla() {
    if(ampliada())return reducirPantalla();
    if(doc.fullscreenElement)throw Error("Otra vista está en pantalla completa.");
    try {
      if(typeof dom.requestFullscreen!=="function")throw Error("No hay pantalla completa nativa.");
      await dom.requestFullscreen();
      if(!dom.isConnected||!controller.estado().visible||controller.estado().fase!=="lista")
        await reducirPantalla();
    } catch {
      const s=controller.estado();
      if(dom.isConnected&&!disposing&&s.visible&&s.fase==="lista"&&!doc.fullscreenElement)
        dom.classList.add(claseExpandida);
    }
    sincronizarPantalla();
  }
  if(pantalla) {
    sincronizarPantalla();
    doc.addEventListener("fullscreenchange",sincronizarPantalla,{signal:listeners.signal});
    doc.addEventListener("keydown",event=>{
      if(event.key==="Escape"&&dom.classList.contains(claseExpandida))
        void reducirPantalla().catch(()=>{});
    },{signal:listeners.signal});
  }
  function pintarAhora(s=controller.estado()) {
    canvas.hidden=!s.visible||s.fase!=="lista"||!s.modelo;
    if(canvas.hidden) {dibujo=null;modeloDibujado=null;ultimaMedida="";return;}
    const rect=canvas.getBoundingClientRect();
    if(!rect.width||!rect.height) {dibujo=null;modeloDibujado=null;ultimaMedida="";return;}
    const medida=rect.width+":"+rect.height;
    if(modeloDibujado===s.modelo&&ultimaMedida===medida)return;
    dibujo=pintar(canvas,s.modelo,{ancho:rect.width,alto:rect.height});
    modeloDibujado=s.modelo;ultimaMedida=medida;
  }
  function actualizar(s=controller.estado()) {
    abrir.disabled=pending||s.fase==="lista";
    cerrar.disabled=pending||s.fase!=="lista";
    if(reiniciar)
      reiniciar.disabled=pending||s.ocupada||!s.visible||s.fase!=="lista"||!referenciaActiva;
    menu?.actualizar(s.modelo?.ejecucion?.menu,
      s.visible&&s.fase==="lista"&&!!s.modelo&&!s.modelo.dialogoVista,pending||s.ocupada);
    const modeloPermisos=s.visible&&s.fase==="lista"?s.modelo:null;
    permisos?.actualizar(s.sesion,modeloPermisos?.paquete,modeloPermisos?.ejecucion?.permisosSimulados,pending||s.ocupada);
    const textoEstado=error||(s.fase==="lista"?"Android en ejecución":s.fase==="abriendo"?"Abriendo Android…":"Android cerrado");
    if(estado.textContent!==textoEstado)estado.textContent=textoEstado;
    if(pantalla&&(!s.visible||s.fase!=="lista")&&ampliada())
      void reducirPantalla().catch(()=>{});
    if(grupoIntercambio) {
      if(sesionMetodos&&sesionMetodos!==s.sesion) {
        revisionMetodos="";sesionMetodos="";metodos.replaceChildren();
        estadoIntercambio.textContent="La sesión cambió; vuelve a cargar los métodos.";
      }
      const listo=s.visible&&s.fase==="lista"&&!!s.modelo&&!s.ocupada;
      if(compilarMetodo)compilarMetodo.disabled=pending||!listo;
      cargarMetodos.disabled=pending||!listo;
      aplicarMetodo.disabled=pending||!listo||sesionMetodos!==s.sesion||!revisionMetodos||!metodos.value;
    }
    if(focoTexto&&(s.sesion!==focoTexto.sesion||!s.visible||s.fase!=="lista"))cerrarTexto();
    pintarAhora(s);
    colocarTexto();avisarRadio();
  }
  const unsub=controller.suscribir(actualizar);
  metodos?.addEventListener("change",()=>actualizar(),{signal:listeners.signal});
  const toolbar=mountEmulatorControls(botones,{
    state:{
      read:()=>{
        const s=controller.estado(), listo=s.visible&&s.fase==="lista"&&!s.ocupada;
        return {enabled:{back:listo,fullscreen:listo,reload:listo&&!!s.modelo?.paquete}};
      },
      subscribe:fn=>controller.suscribir(fn),
    },
    actions:{back:()=>controller.ordenar(controller.estado().sesion,"atras"),
      fullscreen:pantalla?alternarPantalla:null, reload:recargar?pedirRecursos:null},
  },{existing:{back:atras,fullscreen:pantalla,reload:recargar},reportStatus:texto=>{error=texto;actualizar();}});
  async function operar(fn,fallo) {
    if(pending||disposing)return;
    pending=true;error="";actualizar();
    try {await fn();}
    catch {error=fallo;}
    finally {pending=false;if(!disposing)actualizar();}
  }
  compilarMetodo?.addEventListener("click",()=>{
    const s=controller.estado();
    if(pending||!s.visible||s.fase!=="lista"||!s.modelo)return;
    void operar(async()=>{
      await compilarIntercambio({sesion:s.sesion,paquete:s.modelo.paquete});
      const actual=controller.estado();
      if(!actual.visible||actual.fase!=="lista"||actual.sesion!==s.sesion||actual.modelo?.paquete!==s.modelo.paquete)
        throw Error("La sesión cambió mientras se compilaba.");
      revisionMetodos="";sesionMetodos="";metodos.replaceChildren();
      estadoIntercambio.textContent="Build verificado. Carga sus métodos para elegir el intercambio.";
    },"No se pudo compilar la copia; la sesión anterior sigue abierta.");
  },{signal:listeners.signal});
  cargarMetodos?.addEventListener("click",()=>{
    const s=controller.estado();
    if(pending||!s.visible||s.fase!=="lista"||!s.modelo)return;
    void operar(async()=>{
      const r=await obtenerMetodosIntercambio({sesion:s.sesion,paquete:s.modelo.paquete});
      const actual=controller.estado();
      if(!actual.visible||actual.fase!=="lista"||actual.sesion!==s.sesion||actual.modelo?.paquete!==s.modelo.paquete)
        throw Error("La sesión cambió mientras se cargaban los métodos.");
      if(!r||typeof r.revision!=="string"||!r.revision||!Array.isArray(r.metodos))
        throw Error("No se pudo verificar el último APK.");
      const opciones=[new Option("Elige un método declarado en este APK","")];
      for(const firma of r.metodos) {
        if(typeof firma!=="string"||!firma) continue;
        opciones.push(new Option(firma,firma));
      }
      metodos.replaceChildren(...opciones);revisionMetodos=r.revision;sesionMetodos=s.sesion;
      estadoIntercambio.textContent=r.metodos.length
        ? "Elige un método del último APK verificado; el intérprete volverá a validar compatibilidad."
        : "El APK no contiene métodos intercambiables de esta aplicación.";
    },"No se pudieron leer los métodos del último APK.");
  },{signal:listeners.signal});
  aplicarMetodo?.addEventListener("click",()=>{
    const s=controller.estado(),firma=metodos.value,revision=revisionMetodos;
    if(pending||!s.visible||s.fase!=="lista"||sesionMetodos!==s.sesion||!firma||!revision)return;
    void operar(async()=>{
      await controller.ordenar(s.sesion,"intercambiar",{firma,revision});
      const actual=controller.estado();
      if(!actual.visible||actual.fase!=="lista"||actual.sesion!==s.sesion||actual.modelo?.paquete!==s.modelo.paquete)
        throw Error("La sesión cambió mientras se aplicaba el HotSwap.");
      estadoIntercambio.textContent="HotSwap aplicado en la sesión abierta.";
    },"No se pudo aplicar el HotSwap; la sesión anterior sigue abierta.");
  },{signal:listeners.signal});
  async function pedirRecursos() {
    const s=controller.estado(), archivo=await elegirRecursos();
    if(!archivo)return;
    const actual=controller.estado();
    if(!actual.visible||actual.fase!=="lista"||s.sesion!==actual.sesion) {
      error="No se actualizaron los recursos: la sesión cambió.";
      actualizar();
      return;
    }
    await operar(async()=>{
      await controller.ordenar(s.sesion,"recursos",{archivo});
      error="Recursos actualizados sin reiniciar.";
    },"No se pudieron actualizar los recursos de esta APK.");
  }
  abrir.addEventListener("click",()=>void operar(async()=>{
    const ref=await obtenerReferencia();
    if(disposing)return;
    const copia=reiniciar?referenciaReinicio(ref):null;
    await controller.abrir(ref);
    if(!disposing)referenciaActiva=copia;
  },"No se pudo abrir Android."),{signal:listeners.signal});
  reiniciar?.addEventListener("click",event=>{
    if(!event.isTrusted||reiniciar.disabled)return;
    const ref=referenciaActiva;
    void operar(()=>controller.abrir(ref),"No se pudo reiniciar la misma APK.");
  },{signal:listeners.signal});
  cerrar.addEventListener("click",()=>void operar(async()=>{
    referenciaActiva=null;
    await controller.cerrar();
  },"No se confirmó el cierre."),{signal:listeners.signal});
  canvas.addEventListener("click",async event=>{
    // Opt-in test trace only: expose the production click guard without changing
    // dispatch. Ordinary app sessions do not create this diagnostic property.
    const trazaToque=(fase,detalle={})=>{
      if(globalThis.__APKC_LAB_TEST_TRACE__===true)
        canvas.__apkcTrazaDecision={fase,instante:performance.now(),...detalle};
    };
    let s=controller.estado();
    if(!event.isTrusted||!s.visible||canvas.hidden||!dibujo||modeloDibujado!==s.modelo||toqueTexto) {
      trazaToque("rechazado-inicial",{trusted:event.isTrusted,visible:s.visible,hidden:canvas.hidden,
        tieneDibujo:!!dibujo,modeloCoincide:modeloDibujado===s.modelo,toqueTexto});
      return;
    }
    const sesion=s.sesion, clientX=event.clientX, clientY=event.clientY;
    const bounds=canvas.getBoundingClientRect();
    if(!bounds.width||!bounds.height)return;
    const x=(clientX-bounds.left)*dibujo.ancho/bounds.width;
    const y=(clientY-bounds.top)*dibujo.alto/bounds.height;
    const antes=dibujo;
    let rect=campo&&camposTexto(antes).filter(r=>x>=r.x&&y>=r.y&&x<r.x+r.ancho&&y<r.y+r.alto).at(-1);
    const vista=rect?null:vistaEnPunto(antes,x,y);
    const identidad=vista&&identidadPulsable?.(antes,vista);
    trazaToque("objetivo",{idRef:rect?.idRef||null,vista:vista||null,identidad:identidad||null,
      x,y,sesion,ocupada:s.ocupada,pending});
    // A background reader or GATT tick must not acquire the user's click.
    // Preserve the painted target, await the in-flight order, then revalidate.
    const fondoEnVuelo=radioEnVuelo||gattEnVuelo;
    if(fondoEnVuelo) {
      toqueTexto=true;
      try {await fondoEnVuelo;s=controller.estado();}
      catch{return;}
      finally{toqueTexto=false;avisarRadio();}
      if(s.sesion!==sesion||!s.visible||s.fase!=="lista")return;
    }

    // Snapshot the actual painted target BEFORE flushing a text edit. A
    // reflow may move a button under a different coordinate. Never retarget
    // the gesture to a different widget or recycled list index.
    if(focoTexto) {
      if(componiendo)return;
      toqueTexto=true;
      try {
        if(!await entregarTexto())return;
        cerrarTexto();s=controller.estado();
      } finally {
        toqueTexto=false;avisarRadio();
        if(focoTexto&&(controller.estado().ocupada||pending))programarTexto();
      }
    }
    if(s.sesion!==sesion||!s.visible||s.ocupada||pending||!dibujo||modeloDibujado!==s.modelo) {
      trazaToque("rechazado-final",{mismaSesion:s.sesion===sesion,visible:s.visible,ocupada:s.ocupada,
        pending,tieneDibujo:!!dibujo,modeloCoincide:modeloDibujado===s.modelo});
      return;
    }
    if(antes!==dibujo) {
      if(antes.modelo?.paquete!==dibujo.modelo?.paquete||antes.modelo?.actividad!==dibujo.modelo?.actividad)return;
      if(rect) {
        const actuales=camposTexto(dibujo).filter(r=>r.idRef===rect.idRef&&r.id===rect.id&&r.tipo===rect.tipo);
        if(actuales.length!==1)return;
        rect=actuales[0];
      } else if(!identidad||identidad!==identidadPulsable?.(dibujo,vista))return;
    }
    if(rect) {
      if(!rectTexto(rect.idRef))return;
      focoTexto={sesion,id:rect.idRef,confirmado:rect.texto};
      campo.value=rect.texto;campo.placeholder=rect.pista||"";
      campo.setAttribute("aria-label",rect.pista||"Texto Android "+rect.idRef);
      campo.hidden=false;colocarTexto();
      const caret=caretInicial(campo,clientX);
      campo.focus({preventScroll:true});campo.setSelectionRange(caret,caret);
      return;
    }
    if(typeof vista==="string"&&vista) {
      trazaToque("despachado",{vista,sesion,paquete:s.modelo?.paquete||""});
      void operar(()=>controller.ordenar(s.sesion,"pulsar",{vista}),"Android no respondió al toque.");
    } else {
      trazaToque("sin-accion",{vista:vista||null,identidad:identidad||null,sesion,
        mismaSesion:controller.estado().sesion===sesion,visible:controller.estado().visible,
        ocupada:controller.estado().ocupada,pending,modeloCoincide:modeloDibujado===controller.estado().modelo});
    }
  },{signal:listeners.signal});
  const Resize=doc.defaultView.ResizeObserver;
  const observe=Resize?new Resize(()=>{if(!disposing){pintarAhora();colocarTexto();}}):null;
  observe?.observe(canvas);
  actualizar();
  return Object.freeze({
    estado:controller.estado,
    visible:controller.visible,
    ...(radioCooperativa===true?{puedePasoRadio,async pasoRadio(){
      const s=controller.estado();
      if(!puedePasoRadio(s))return false;
      const p=controller.ordenar(s.sesion,"paso-radio");
      radioEnVuelo=p;
      try{await p;return true;}finally{if(radioEnVuelo===p)radioEnVuelo=null;avisarRadio();}
    }}:{}),
    ...(relojGatt===true?{async avanzarGatt(ms){
      if(!Number.isSafeInteger(ms)||ms<1||ms>250)throw TypeError("Paso GATT inválido.");
      const s=controller.estado();
      if(disposing||pending||toqueTexto||radioEnVuelo||gattEnVuelo||s.ocupada||!s.visible||s.fase!=="lista")return false;
      const p=controller.ordenar(s.sesion,"avanzar-gatt",{ms});
      gattEnVuelo=p;
      try{await p;return true;}finally{if(gattEnVuelo===p)gattEnVuelo=null;}
    }}:{}),
    dispose(){
      if(disposing)return disposing;
      cerrarTexto();listeners.abort();observe?.disconnect();unsub();toolbar.dispose();permisos?.dispose();
      if(pantalla&&ampliada())void reducirPantalla().catch(()=>{});
      dom.remove();
      disposing=controller.destruir();
      return disposing;
    },
  });
}
