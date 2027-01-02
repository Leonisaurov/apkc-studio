import {crearRadioBluetoothVirtual} from "./bluetooth-radio-virtual.mjs";
import {abrirHospedadorCopia} from "./hospedador-copia.mjs";
import {crearTransporteAndroidStudio} from "./android-transporte-studio.mjs";
import {montarSuperficieAndroid} from "./android-superficie.mjs";
import {crearDisenoAndroid} from "./android-diseno/index.mjs";
import * as render from "./vista-previa.js";
const el=id=>document.getElementById(id);
const formulario=el("configuracion"), estado=el("estado-lab"), panel=el("laboratorio");
const claves=["a","b"], limite=64*1024*1024, espacio="laboratorio-bluetooth-temporal-v1";
const {oyenteEnPunto,esEditableTexto}=crearDisenoAndroid(render,{pantalla:{x:0,y:0,ancho:360,alto:640}});
let actual=null, preparacion=false,cancelada=false;
const bloquearConfiguracion=valor=>{for(const k of claves)for(const n of ["radio","visible","scan","connect","advertise"])control(k,n).disabled=valor;};
const mensaje=t=>{estado.textContent=t;};
const reloj=el("reloj-gatt");
function controlesReloj(l){
  if(actual!==l)return;
  const incapaz=l.cerrado||l.slots.some(s=>s.retirado);
  el("paso-gatt").disabled=incapaz||l.relojActivo||l.relojOcupado;
  el("activar-gatt").disabled=incapaz||l.relojActivo||l.relojOcupado;
  el("pausar-gatt").disabled=!l.relojActivo;
}
function estadoReloj(l,texto){
  if(actual!==l)return;
  if(el("estado-reloj").textContent!==texto)el("estado-reloj").textContent=texto;
  controlesReloj(l);
}
function pausarReloj(l,texto="Reloj pausado."){
  l.relojActivo=false;clearTimeout(l.relojTimer);l.relojTimer=null;
  if(l.gatt)estadoReloj(l,texto);
}
async function pasoReloj(l){
  if(!l.gatt||l.cerrado||l.relojOcupado||document.hidden||l.slots.some(s=>s.retirado))return false;
  if(l.slots.length!==2||l.slots.some(s=>s.superficie?.estado().fase!=="lista")){
    pausarReloj(l,"Abre las dos APK antes de avanzar el reloj.");return false;
  }
  if(l.slots.some(s=>s.superficie.estado().ocupada))return false;
  l.relojOcupado=true;
  try{
    const pasos=await Promise.all(l.slots.map(s=>s.superficie.avanzarGatt(100)));
    return pasos.every(Boolean);
  }catch{
    if(!l.cerrado){
      // The intentional closure of a guest aborts its pending tick.
      if(l.slots.some(s=>s.retirado||s.superficie?.estado().fase!=="lista"))pausarReloj(l);
      else pausarReloj(l,"No se pudo avanzar el reloj. Comprueba las sesiones.");
    }
    return false;
  }finally{l.relojOcupado=false;controlesReloj(l);}
}
async function bombear(l){
  if(!l.relojActivo||l.cerrado||actual!==l)return;
  if(document.hidden){pausarReloj(l,"Reloj pausado: pestaña oculta.");return;}
  await pasoReloj(l);
  if(l.relojActivo&&!l.cerrado&&actual===l)l.relojTimer=setTimeout(()=>void bombear(l),100);
}
el("paso-gatt").addEventListener("click",async e=>{
  const l=actual;if(!e.isTrusted||!l||!l.gatt||l.relojActivo||l.relojOcupado||l.cerrado)return;
  const p=pasoReloj(l);el("paso-gatt").disabled=true;el("activar-gatt").disabled=true;
  if(await p)estadoReloj(l,"Avanzados 100 ms en ambos dispositivos.");
  else controlesReloj(l);
});
el("activar-gatt").addEventListener("click",e=>{
  const l=actual;if(!e.isTrusted||!l||!l.gatt||l.relojActivo||l.relojOcupado||l.cerrado)return;
  l.relojActivo=true;estadoReloj(l,"Reloj automático en ejecución.");void bombear(l);
});
el("pausar-gatt").addEventListener("click",e=>{if(e.isTrusted&&actual)pausarReloj(actual);});
document.addEventListener("visibilitychange",()=>{if(document.hidden&&actual?.relojActivo)pausarReloj(actual,"Reloj pausado: pestaña oculta.");});
const controlesRadio=el("control-radio-cooperativa");
function estadoRadio(l,texto){
  if(actual!==l)return;
  el("estado-radio").textContent=texto;
  el("paso-radio").disabled=l.cerrado||l.radioActiva||l.radioOcupada;
  el("activar-radio").disabled=l.cerrado||l.radioActiva||l.radioOcupada;
  el("pausar-radio").disabled=!l.radioActiva;
}
function pausarRadio(l,texto="Lectura pausada."){
  l.radioActiva=false;clearTimeout(l.radioTimer);l.radioTimer=null;
  if(l.cooperativa)estadoRadio(l,texto);
}
function radioLista(l){
  return l.slots.length===2&&!l.slots.some(s=>s.retirado||s.superficie?.estado().fase!=="lista");
}
function programarRadio(l){
  if(actual!==l||!l.radioActiva||l.cerrado||l.radioOcupada||l.radioTimer!==null||document.hidden)return;
  if(!radioLista(l)||!l.slots.some(s=>s.radioAvisada&&s.superficie?.puedePasoRadio()))return;
  // One queued turn, not a repeating clock. User input may run ahead of it.
  l.radioTimer=setTimeout(()=>{
    l.radioTimer=null;
    if(actual===l&&l.radioActiva&&!l.cerrado&&!document.hidden)void pasoRadio(l,true);
  },0);
}
function avisarLectura(l,s){
  if(actual!==l||l.cerrado||s.retirado)return;
  s.radioAvisada=true;programarRadio(l);
}
async function pasoRadio(l,automatico=false){
  if(!l.cooperativa||l.cerrado||l.radioOcupada||document.hidden)return false;
  if(!radioLista(l)){
    pausarRadio(l,"Abre las dos APK antes de avanzar los lectores.");return false;
  }
  const listos=l.slots.filter(s=>(!automatico||s.radioAvisada)&&s.superficie.puedePasoRadio());
  if(!listos.length)return false;
  l.radioOcupada=true;
  try{
    const pasos=await Promise.all(listos.map(async s=>{
      const avisada=s.radioAvisada;
      s.radioAvisada=false;
      const hecho=await s.superficie.pasoRadio();
      if(!hecho&&avisada)s.radioAvisada=true;
      return hecho;
    }));
    return pasos.some(Boolean);
  }catch(e){
    if(!l.cerrado)pausarRadio(l,"La lectura se detuvo por un error de la sesión.");
    return false;
  }finally{
    l.radioOcupada=false;
    if(l.cooperativa&&actual===l){
      el("paso-radio").disabled=l.cerrado||l.radioActiva;
      el("activar-radio").disabled=l.cerrado||l.radioActiva;
      programarRadio(l);
    }
  }
}
el("paso-radio").addEventListener("click",async e=>{
 const l=actual;if(!e.isTrusted||!l?.cooperativa||l.radioActiva||l.radioOcupada||l.cerrado)return;
 const avanzados=await pasoRadio(l);
 if(avanzados)estadoRadio(l,"Lectores avanzados.");
});
el("activar-radio").addEventListener("click",e=>{
 const l=actual;if(!e.isTrusted||!l?.cooperativa||l.radioActiva||l.radioOcupada||l.cerrado)return;
 l.radioActiva=true;estadoRadio(l,"Lectura automática activa.");
 // Recheck parked slots once on explicit activation; queued callbacks survive pause.
 for(const s of l.slots)if(s.superficie?.estado().modelo?.ejecucion?.radioTurnosPendientes>0)s.radioAvisada=true;
 if(!radioLista(l)){pausarRadio(l,"Abre las dos APK antes de avanzar los lectores.");return;}
 programarRadio(l);
});
el("pausar-radio").addEventListener("click",e=>{if(e.isTrusted&&actual)pausarRadio(actual);});
document.addEventListener("visibilitychange",()=>{if(document.hidden&&actual?.radioActiva)pausarRadio(actual,"Lectura pausada: pestaña oculta.");});
const soportado=()=>isSecureContext && crossOriginIsolated && typeof navigator.storage?.getDirectory==="function" &&
  typeof navigator.locks?.request==="function" && typeof MessageChannel==="function";
const control=(k,n)=>el("equipo-"+k).querySelector('input[name="'+n+'"]');
function configuracion(k){
  return {radio:control(k,"radio").checked,visible:control(k,"visible").checked,permisos:{
    scan:control(k,"scan").checked,connect:control(k,"connect").checked,advertise:control(k,"advertise").checked}};
}
function actualizar(l){
  const disponibles=!!l&&!l.cerrado&&l.slots.length===2&&l.slots.every(s=>!s.retirado);
  const puede=disponibles&&claves.every(k=>{const c=configuracion(k);return c.radio&&c.permisos.connect;});
  el("vincular").disabled=!puede||l?.vinculado===true;
  el("desvincular").disabled=!disponibles||!l?.vinculado;
  el("estado-vinculo").textContent=l?.vinculado?"A y B vinculados por consentimiento del anfitrión.":"Sin vincular.";
}
function desvincular(l){
  if(!l.vinculado)return;
  try{l.radio.desvincular(l.slots[0].titular,l.slots[1].titular);}finally{l.vinculado=false;}
}
function retirar(l,s){
  if(s.retirado)return;
  s.retirado=true;pausarReloj(l);pausarRadio(l);
  try{desvincular(l);}catch{}
  s.titular?.cerrar();s.worker?.cerrar();
  el("direccion-"+s.k).textContent="Dispositivo retirado. Prepara un laboratorio nuevo para volver a abrirlo.";
  el("lectura-"+s.k).textContent="";
  // El cierre de una superficie no reutiliza el puerto ni la APK.
  if(!l.cerrado){queueMicrotask(()=>{void s.superficie?.dispose().catch(()=>{});});actualizar(l);}
}
function detener(l){
  if(l.cerrado)return;
  l.cerrado=true;pausarReloj(l);pausarRadio(l);l.aborto.abort();
  for(const s of l.slots)retirar(l,s);
  l.radio.cerrar();
}
async function limpiar(l){
  if(l.limpieza)return l.limpieza;
  let cierreConfirmado=true;
  const cooperativo=l.cooperativa&&!l.cerrado&&!panel.hidden;
  if(cooperativo){l.cerrado=true;pausarRadio(l);pausarReloj(l);l.aborto.abort();}
  else detener(l);
  l.limpieza=(async()=>{
    const cierres=await Promise.allSettled(l.slots.map(s=>s.superficie?.dispose()));
    if(cooperativo){
      cierreConfirmado=cierres.every(c=>c.status==="fulfilled")&&l.slots.every(s=>s.cierreConfirmado!==false);
      for(const s of l.slots)retirar(l,s);
      l.radio.cerrar();
    }
    let borrado=true;
    if(l.base&&l.nombre)try{await l.base.removeEntry(l.nombre,{recursive:true});}catch{borrado=false;}
    l.soltar?.();
    if(actual===l){
      actual=null;panel.hidden=true;reloj.hidden=true;controlesRadio.hidden=true;el("modo-radio").disabled=false;
      for(const k of claves){el("superficie-"+k).replaceChildren();el("apk-"+k).disabled=false;el("apk-"+k).value="";}
      formulario.reset();bloquearConfiguracion(false);el("preparar").disabled=!soportado();el("cancelar-preparacion").disabled=true;preparacion=false;
      mensaje(!cierreConfirmado?"Laboratorio terminado por fuerza; no se confirmó la salida de todos los lectores.":borrado?"Laboratorio cerrado. Archivos temporales eliminados.":"Laboratorio cerrado. No se pudo confirmar el borrado; se volverá a intentar al preparar otro.");
      el("apk-a").focus();
    }
  })();
  return l.limpieza;
}
async function prepararSlot(l,k,dir,archivo){
  const s={k,retirado:false,worker:null,titular:null,superficie:null,radioAvisada:false};l.slots.push(s);
  const signal=l.aborto.signal;
  const f=await dir.getFileHandle("app.apk",{create:true});signal.throwIfAborted();
  const w=await f.createWritable();
  try{await w.write(archivo);signal.throwIfAborted();await w.close();}
  catch(e){await w.abort().catch(()=>{});throw e;}
  signal.throwIfAborted();
  s.worker=abrirHospedadorCopia({android:true});
  const {port1,port2}=new MessageChannel();
  try{s.titular=l.radio.registrar({port:port1,nombre:"Dispositivo "+k.toUpperCase(),...(l.cooperativa?{avisoLectura:()=>avisarLectura(l,s)}:{}),...configuracion(k)});}
  catch(e){port1.close();port2.close();throw e;}
  await s.worker.montarRadio(port2,()=>{if(s.cerrando){s.titular?.cerrar();return;}retirar(l,s);},{cooperativa:l.cooperativa});signal.throwIfAborted();
  if((await s.worker.enviar({tipo:"raiz",raiz:dir})).tipo!=="raiz-recibida")throw Error("No se pudo montar el almacenamiento aislado.");
  signal.throwIfAborted();
  const interior=crearTransporteAndroidStudio({enviar:s.worker.enviar,modeloDeSalida:render.modeloDeSalida,relojGatt:l.gatt,radioCooperativa:l.cooperativa});
  let enCurso=Promise.resolve();
  function serial(fn){
    if(!l.cooperativa)return fn();
    const p=enCurso.catch(()=>{}).then(fn);enCurso=p;return p;
  }
  const transporte={
    abrir(o){return serial(async()=>{if(s.retirado||l.cerrado)throw Error("Dispositivo retirado.");try{return await interior.abrir(o);}catch(e){retirar(l,s);throw e;}});},
    orden(o){return serial(async()=>{if(s.retirado||l.cerrado)throw Error("Dispositivo retirado.");
       const resultado=await interior.orden(o);
       if(globalThis.__APKC_LAB_TEST_TRACE__===true&&k==="b"){
         if(o.accion==="pulsar")globalThis.__APKC_ACTUAL_PULSAR=(globalThis.__APKC_ACTUAL_PULSAR||0)+1;
         if(o.accion==="avanzar-gatt"&&globalThis.__APKC_DELAY_NEXT_GATT===true){
           globalThis.__APKC_DELAY_NEXT_GATT=false;
           await new Promise((resolve,reject)=>{
             const t=setTimeout(()=>reject(Error("controlled timing probe release timed out")),10000);
             globalThis.__APKC_RELEASE_GATT=()=>{clearTimeout(t);globalThis.__APKC_RELEASE_GATT=null;resolve();};
           });
         }
       }
       return resultado;});},
    async cerrar(o){
      if(!l.cooperativa||s.retirado){retirar(l,s);return;}
      s.cerrando=true;
      try {
        // Wait only for the current private worker order, then ask the guest
        // to unwind. A bounded host deadline terminates the port if it hangs.
        const signal=AbortSignal.timeout(5000);
        await Promise.race([serial(()=>interior.cerrar(o)),new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(signal.reason),{once:true}))]);
        s.cierreConfirmado=true;
      }catch(e){s.cierreConfirmado=false;throw new Error("No se confirmó el cierre RFCOMM.",{cause:e});}
      finally{retirar(l,s);}
    },
  };
  s.superficie=montarSuperficieAndroid(el("superficie-"+k),{
    clave:"bluetooth-"+k,transporte,relojGatt:l.gatt,radioCooperativa:l.cooperativa,avisoRadioDisponible:()=>programarRadio(l),obtenerReferencia:()=>({ruta:"/app.apk"}),
    pintar:(c,m,t)=>{
      const modelo=render.modeloConMinimos(m);
      // Instrumentación opt-in para pruebas de interacción. No se activa en
      // navegación normal; permite que el test compare el modelo que realmente
      // se pintó con el hit-test del canvas, sin inventar estado de huésped.
      if(globalThis.__APKC_LAB_TEST_TRACE__===true){
        c.__apkcLeerEstado=()=>s.superficie?.estado?.()||null;
        const estado=c.__apkcLeerEstado();
        c.__apkcTrazaPintado={modelo,fuente:m,sesion:estado?.sesion||null,fase:estado?.fase||null,ocupada:estado?.ocupada===true,
          instante:performance.now()};
      }
      // Lectura accesible de textos del modelo real, no datos simulados por la UI.
      const texto=render.nodosAplanados(modelo).map(({nodo})=>render.textoDeNodo(nodo)).filter(Boolean).slice(0,32).join("\n").slice(0,4096);
      if(el("lectura-"+k).textContent!==texto)el("lectura-"+k).textContent=texto;
      return render.pintarModelo(c,modelo,t);
    },
    camposTexto:d=>{
      if(!d?.valida||d.modelo?.dialogoVista||d.modelo?.ejecucion?.menu?.abierto)return [];
      const arriba=d.decor?.arriba||0,abajo=d.decor?.abajo||0;
      const escala=render.escalaPara(d.modelo,d.ancho,d.alto).escala||1;
      const nodos=render.nodosAplanados(d.modelo);
      return render.rectsEscalados(d.modelo,d.ancho,d.alto).filter(r=>r.idRef&&esEditableTexto(r.tipo)&&r.y>=0&&r.y+arriba+r.alto<=d.alto-abajo).flatMap(r=>{
        const n=nodos.find(({nodo})=>nodo.idRef===r.idRef&&nodo.tipo===r.tipo&&nodo.id===r.id)?.nodo;
        if(!n)return [];
        const texto=typeof n.textoDinamico==="string"?n.textoDinamico:typeof n.texto==="string"?n.texto:"";
        return [{...r,y:r.y+arriba,escala,texto}];
      });
    },
    identidadPulsable:(d,idRef)=>{
      if(!d?.valida||d.modelo?.dialogoVista||d.modelo?.ejecucion?.menu?.abierto||
         !/^(?:0x[0-9a-fA-F]{8}|id\/[A-Za-z0-9_]{1,128})$/.test(idRef))return null;
      const rects=render.rectsEscalados(d.modelo,d.ancho,d.alto).filter(r=>r.idRef===idRef);
      if(rects.length!==1)return null;
      const r=rects[0],arriba=d.decor?.arriba||0,abajo=d.decor?.abajo||0;
      if(!r.oyente||r.ancho<=0||r.alto<=0||r.y+arriba<0||r.y+arriba+r.alto>d.alto-abajo||
         oyenteEnPunto(d.modelo,d.ancho,d.alto,r.x+r.ancho/2,r.y+r.alto/2)?.idRef!==idRef)return null;
      const nodos=render.nodosAplanados(d.modelo).filter(({nodo})=>nodo.idRef===idRef);
      if(nodos.length!==1)return null;
      const {nodo,profundidad}=nodos[0];
      return JSON.stringify([d.modelo.paquete,d.modelo.actividad,nodo.id,nodo.tipo,profundidad,render.textoDeNodo(nodo)]);
    },
    vistaEnPunto:(d,x,y)=>{
      if(!d?.valida||d.modelo?.dialogoVista||d.modelo?.ejecucion?.menu?.abierto)return null;
      const arriba=d.decor?.arriba||0,abajo=d.decor?.abajo||0;
      if(y<arriba||y>=d.alto-abajo)return null;
      return oyenteEnPunto(d.modelo,d.ancho,d.alto,x,y-arriba)?.idRef??null;
    },
  });
  for(const b of el("superficie-"+k).querySelectorAll("button"))b.setAttribute("aria-label",b.textContent+" "+k.toUpperCase());
  el("direccion-"+k).textContent="Dirección virtual: "+s.titular.direccion;
}
formulario.addEventListener("submit",e=>{
  e.preventDefault();if(!e.isTrusted||actual||preparacion||!soportado())return;
  const archivos=claves.map(k=>el("apk-"+k).files[0]);
  if(archivos.some(f=>!f||f.size<1||f.size>limite||!/\.apk$/i.test(f.name))){
    mensaje("Selecciona dos APK válidas de hasta 64 MiB.");return;
  }
  const gatt=el("modo-gatt").checked,cooperativa=el("modo-cooperativo").checked;el("modo-radio").disabled=true;
  preparacion=true;cancelada=false;el("preparar").disabled=true;el("cancelar-preparacion").disabled=false;bloquearConfiguracion(true);
  for(const k of claves)el("apk-"+k).disabled=true;
  mensaje("Preparando almacenamiento y dos puertos privados…");
  void navigator.locks.request(espacio,{ifAvailable:true},async lock=>{
    if(!lock||cancelada){el("modo-radio").disabled=false;preparacion=false;bloquearConfiguracion(false);el("cancelar-preparacion").disabled=true;for(const k of claves)el("apk-"+k).disabled=false;el("preparar").disabled=false;mensaje(cancelada?"Preparación cancelada.":"Hay otro laboratorio abierto en este navegador. Ciérralo primero.");return;}
    const l={radio:crearRadioBluetoothVirtual({maxDispositivos:2,gatt}),gatt,cooperativa,relojActivo:false,relojOcupado:false,relojTimer:null,radioActiva:false,radioOcupada:false,radioTimer:null,slots:[],vinculado:false,cerrado:false,aborto:new AbortController()};
    actual=l;
    const espera=new Promise(r=>{l.soltar=r;});
    try{
      const raiz=await navigator.storage.getDirectory();l.aborto.signal.throwIfAborted();
      l.base=await raiz.getDirectoryHandle(espacio,{create:true});l.aborto.signal.throwIfAborted();
      // El bloqueo exclusivo cubre creación y borrado del namespace dedicado.
      // Solo recoge directorios temporales propios de ejecuciones abandonadas.
      for await(const [nombre,h] of l.base.entries()){
        if(h.kind==="directory"&&/^lab-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(nombre))await l.base.removeEntry(nombre,{recursive:true});
        l.aborto.signal.throwIfAborted();
      }
      l.nombre="lab-"+crypto.randomUUID();
      const carpeta=await l.base.getDirectoryHandle(l.nombre,{create:true});l.aborto.signal.throwIfAborted();
      for(let i=0;i<2;i++){
        const k=claves[i],dir=await carpeta.getDirectoryHandle(k,{create:true});l.aborto.signal.throwIfAborted();
        await prepararSlot(l,k,dir,archivos[i]);
      }
      l.aborto.signal.throwIfAborted();
      panel.hidden=false;reloj.hidden=!l.gatt;controlesRadio.hidden=!l.cooperativa;if(l.cooperativa)estadoRadio(l,"Lectura pausada.");if(l.gatt)estadoReloj(l,"Reloj pausado.");el("cancelar-preparacion").disabled=true;bloquearConfiguracion(false);actualizar(l);mensaje("Dos dispositivos preparados. Consulta el estado de vinculación antes de abrir las APK.");
      (el("vincular").disabled?el("superficie-a").querySelector("button"):el("vincular"))?.focus();
      await espera;
    }catch(e){
      await limpiar(l);if(e.name!=="AbortError")mensaje("No se pudo preparar el laboratorio: "+e.message);
    }
  }).catch(e=>{el("modo-radio").disabled=false;preparacion=false;bloquearConfiguracion(false);el("cancelar-preparacion").disabled=true;for(const k of claves)el("apk-"+k).disabled=false;el("preparar").disabled=!soportado();mensaje("No se pudo reservar el laboratorio: "+e.message);});
});
for(const k of claves)for(const n of ["radio","visible","scan","connect","advertise"]){
  control(k,n).addEventListener("change",e=>{
    const l=actual;if(!l||l.cerrado||!e.isTrusted)return;
    const s=l.slots.find(s=>s.k===k);if(!s||s.retirado)return;
    try{const c=configuracion(k);if(!c.radio||!c.permisos.connect)desvincular(l);s.titular.configurar(c);actualizar(l);}
    catch{mensaje("El puerto ya no está activo; cierra y prepara otra vez.");retirar(l,s);}
  });
}
el("vincular").addEventListener("click",e=>{
  const l=actual;if(!e.isTrusted||!l||l.cerrado||el("vincular").disabled)return;
  try{l.radio.vincular(l.slots[0].titular,l.slots[1].titular);l.vinculado=true;actualizar(l);}
  catch{mensaje("Activa la radio y concede CONNECT a ambos dispositivos antes de vincular.");}
});
el("desvincular").addEventListener("click",e=>{if(e.isTrusted&&actual&&!actual.cerrado){desvincular(actual);actualizar(actual);}});
el("cancelar-preparacion").addEventListener("click",e=>{if(e.isTrusted&&preparacion&&panel.hidden){cancelada=true;if(actual)detener(actual);mensaje("Cancelando preparación…");}});
el("finalizar").addEventListener("click",e=>{if(e.isTrusted&&actual)void limpiar(actual);});
addEventListener("pagehide",()=>{cancelada=true;if(actual){detener(actual);void limpiar(actual);}});
if(soportado()){el("preparar").disabled=false;mensaje("Listo para seleccionar dos APK locales.");}
else mensaje("Este navegador no ofrece aislamiento, OPFS o bloqueos web. Abre APKC desde Inicio con su service worker activo.");
