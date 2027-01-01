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
    if(!l.cerrado)pausarReloj(l,"No se pudo avanzar el reloj. Comprueba las sesiones.");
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
  s.retirado=true;pausarReloj(l);
  try{desvincular(l);}catch{}
  s.titular?.cerrar();s.worker?.cerrar();
  el("direccion-"+s.k).textContent="Dispositivo retirado. Prepara un laboratorio nuevo para volver a abrirlo.";
  el("lectura-"+s.k).textContent="";
  // El cierre de una superficie no reutiliza el puerto ni la APK.
  if(!l.cerrado){queueMicrotask(()=>{void s.superficie?.dispose().catch(()=>{});});actualizar(l);}
}
function detener(l){
  if(l.cerrado)return;
  l.cerrado=true;pausarReloj(l);l.aborto.abort();
  for(const s of l.slots)retirar(l,s);
  l.radio.cerrar();
}
async function limpiar(l){
  if(l.limpieza)return l.limpieza;
  detener(l);
  l.limpieza=(async()=>{
    await Promise.allSettled(l.slots.map(s=>s.superficie?.dispose()));
    let borrado=true;
    if(l.base&&l.nombre)try{await l.base.removeEntry(l.nombre,{recursive:true});}catch{borrado=false;}
    l.soltar?.();
    if(actual===l){
      actual=null;panel.hidden=true;reloj.hidden=true;el("modo-radio").disabled=false;
      for(const k of claves){el("superficie-"+k).replaceChildren();el("apk-"+k).disabled=false;el("apk-"+k).value="";}
      formulario.reset();bloquearConfiguracion(false);el("preparar").disabled=!soportado();el("cancelar-preparacion").disabled=true;preparacion=false;
      mensaje(borrado?"Laboratorio cerrado. Archivos temporales eliminados.":"Laboratorio cerrado. No se pudo confirmar el borrado; se volverá a intentar al preparar otro.");
      el("apk-a").focus();
    }
  })();
  return l.limpieza;
}
async function prepararSlot(l,k,dir,archivo){
  const s={k,retirado:false,worker:null,titular:null,superficie:null};l.slots.push(s);
  const signal=l.aborto.signal;
  const f=await dir.getFileHandle("app.apk",{create:true});signal.throwIfAborted();
  const w=await f.createWritable();
  try{await w.write(archivo);signal.throwIfAborted();await w.close();}
  catch(e){await w.abort().catch(()=>{});throw e;}
  signal.throwIfAborted();
  s.worker=abrirHospedadorCopia({android:true});
  const {port1,port2}=new MessageChannel();
  try{s.titular=l.radio.registrar({port:port1,nombre:"Dispositivo "+k.toUpperCase(),...configuracion(k)});}
  catch(e){port1.close();port2.close();throw e;}
  await s.worker.montarRadio(port2,()=>retirar(l,s));signal.throwIfAborted();
  if((await s.worker.enviar({tipo:"raiz",raiz:dir})).tipo!=="raiz-recibida")throw Error("No se pudo montar el almacenamiento aislado.");
  signal.throwIfAborted();
  const interior=crearTransporteAndroidStudio({enviar:s.worker.enviar,modeloDeSalida:render.modeloDeSalida,relojGatt:l.gatt});
  const transporte={
    async abrir(o){if(s.retirado||l.cerrado)throw Error("Dispositivo retirado.");try{return await interior.abrir(o);}catch(e){retirar(l,s);throw e;}},
    orden(o){if(s.retirado||l.cerrado)throw Error("Dispositivo retirado.");return interior.orden(o);},
    async cerrar(){retirar(l,s);},
  };
  s.superficie=montarSuperficieAndroid(el("superficie-"+k),{
    clave:"bluetooth-"+k,transporte,relojGatt:l.gatt,obtenerReferencia:()=>({ruta:"/app.apk"}),
    pintar:(c,m,t)=>{
      const modelo=render.modeloConMinimos(m);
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
  const gatt=el("modo-gatt").checked;el("modo-radio").disabled=true;
  preparacion=true;cancelada=false;el("preparar").disabled=true;el("cancelar-preparacion").disabled=false;bloquearConfiguracion(true);
  for(const k of claves)el("apk-"+k).disabled=true;
  mensaje("Preparando almacenamiento y dos puertos privados…");
  void navigator.locks.request(espacio,{ifAvailable:true},async lock=>{
    if(!lock||cancelada){el("modo-radio").disabled=false;preparacion=false;bloquearConfiguracion(false);el("cancelar-preparacion").disabled=true;for(const k of claves)el("apk-"+k).disabled=false;el("preparar").disabled=false;mensaje(cancelada?"Preparación cancelada.":"Hay otro laboratorio abierto en este navegador. Ciérralo primero.");return;}
    const l={radio:crearRadioBluetoothVirtual({maxDispositivos:2,gatt}),gatt,relojActivo:false,relojOcupado:false,relojTimer:null,slots:[],vinculado:false,cerrado:false,aborto:new AbortController()};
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
      panel.hidden=false;reloj.hidden=!l.gatt;if(l.gatt)estadoReloj(l,"Reloj pausado.");el("cancelar-preparacion").disabled=true;bloquearConfiguracion(false);actualizar(l);mensaje("Dos dispositivos preparados. Consulta el estado de vinculación antes de abrir las APK.");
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
