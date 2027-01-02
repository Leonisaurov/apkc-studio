import { crearRadioBluetoothVirtual } from "./bluetooth-radio-virtual.mjs";
import { crearRedLocalVirtual } from "./red-local-virtual.mjs";
import { crearEntornosMultidispositivo, crearControlInstancias } from "./laboratorio-entornos.mjs";
import { abrirHospedadorCopia } from "./hospedador-copia.mjs";
import { crearTransporteAndroidStudio } from "./android-transporte-studio.mjs";
import { montarSuperficieAndroid } from "./android-superficie.mjs";
import { crearDisenoAndroid } from "./android-diseno/index.mjs";
import * as render from "./vista-previa.js";

const MAX=4, LIMITE_APK=64*1024*1024;
const espacio="apkc-multi-instance-v1";
const {oyenteEnPunto}=crearDisenoAndroid(render,{pantalla:{x:0,y:0,ancho:360,alto:640}});
const el=id=>document.getElementById(id);

export function iniciarMultiEmulador(){
  const lista=el("multi-emulador-lista"), status=el("multi-emulador-estado");
  const shared=el("multi-emulador-entorno"), name=el("multi-emulador-nombre"), apk=el("multi-emulador-apk");
  const lanSelect=el("multi-emulador-lan"),lanName=el("multi-emulador-lan-nombre");
  const lanCreate=el("multi-emulador-lan-crear"),lanRemove=el("multi-emulador-lan-quitar");
  const add=el("multi-emulador-anadir"), a=el("multi-emulador-par-a"), b=el("multi-emulador-par-b");
  const approach=el("multi-emulador-acercar"), away=el("multi-emulador-alejar"), topology=el("multi-emulador-topologia");
  const pair=el("multi-emulador-vincular"), unpair=el("multi-emulador-desvincular");
  const radioPanel=el("multi-emulador-radio-panel"), radioButton=el("multi-emulador-radio-pausa"), radioStatus=el("multi-emulador-radio-estado");
  if(!lista||!status||!add)return;
  const devices=new Map(), redes=new Map(), proximidades=new Set(), vinculos=new Set(), control=crearControlInstancias(MAX); let envs=null, basePromise=null, seq=0, lanSeq=0, listo=false;
  let radioAutomatico=false,radioOcupada=false,radioTimer=null,radioVuelo=Promise.resolve();
  const say=t=>{status.textContent=t;};
  async function base(){
    if(!basePromise)basePromise=navigator.storage.getDirectory().then(root=>root.getDirectoryHandle(espacio,{create:true}));
    return basePromise;
  }
  async function retenerLock(dir){
    if(!navigator.locks?.request)return null;
    let resolver,rechazar,liberar=null;
    const adquirido=new Promise((resolve,reject)=>{resolver=resolve;rechazar=reject;});
    const tarea=navigator.locks.request(`${espacio}/${dir}`,{ifAvailable:true},lock=>{
      if(!lock){resolver(null);return;}
      const retenido=new Promise(resolve=>{liberar=resolve;});
      resolver(true);return retenido;
    }).catch(error=>rechazar(error));
    if(!await adquirido)throw Error("Esta instancia ya pertenece a otra pestaña.");
    return {async cerrar(){liberar?.();await tarea.catch(()=>{});}};
  }
  async function limpiarTemporalesHuerfanos(){
    if(!navigator.locks?.request)return null;
    const root=await base();let borrados=0;
    for await(const [nombre,handle] of root.entries()){
      if(handle.kind!=="directory"||! /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(nombre))continue;
      await navigator.locks.request(`${espacio}/${nombre}`,{ifAvailable:true},async lock=>{
        if(!lock)return;
        try{await root.removeEntry(nombre,{recursive:true});borrados++;}catch(error){if(error?.name!=="NotFoundError")throw error;}
      });
    }
    return borrados;
  }
  function programarRadio(){
    if(!radioAutomatico||radioOcupada||radioTimer!==null||document.hidden||control.modo()!==true)return;
    if(![...devices.values()].some(s=>s.radioAvisada&&s.surface?.puedePasoRadio?.()))return;
    radioTimer=setTimeout(()=>{radioTimer=null;radioVuelo=pasoRadio();},0);
  }
  async function pasoRadio(){
    if(!radioAutomatico||radioOcupada||document.hidden)return false;
    const ready=[...devices.values()].filter(s=>s.radioAvisada&&s.surface?.puedePasoRadio?.());
    if(!ready.length)return false;
    radioOcupada=true;
    try{
      const results=await Promise.all(ready.map(async s=>{
        s.radioAvisada=false;
        try{const done=await s.surface.pasoRadio();if(!done&&!s.retirado)s.radioAvisada=true;return done;}
        catch{if(!s.retirado)s.radioAvisada=true;return false;}
      }));
      return results.some(Boolean);
    }finally{radioOcupada=false;programarRadio();}
  }
  function configurarRadioAutomatico(active){
    radioAutomatico=active===true&&control.modo()===true;
    if(radioTimer!==null){clearTimeout(radioTimer);radioTimer=null;}
    if(radioPanel)radioPanel.hidden=control.modo()!==true;
    if(radioButton)radioButton.textContent=radioAutomatico?"Pausar avance automático":"Reanudar avance automático";
    if(radioStatus)radioStatus.textContent=radioPanel?.hidden?"":radioAutomatico?"Avance automático por eventos activado.":"Avance pausado.";
    if(radioAutomatico){for(const s of devices.values())if(s.surface?.puedePasoRadio?.())s.radioAvisada=true;programarRadio();}
  }
  function clavePar(x,y){return [x.id,y.id].sort().join("|");}
  function resumenPares(relaciones){
    const pares=[];
    for(const clave of relaciones){
      const [x,y]=clave.split("|").map(id=>devices.get(id));
      if(x&&y)pares.push(`${x.name} ↔ ${y.name}`);
    }
    return pares.length?pares.join(", "):"ninguna";
  }
  function rebuildPairs(){
    const keepA=a.value,keepB=b.value;
    for(const select of [a,b]){select.replaceChildren();for(const d of devices.values()){
      const o=document.createElement("option");o.value=d.id;o.textContent=d.name;select.append(o);
    }}
    if(devices.has(keepA))a.value=keepA;if(devices.has(keepB))b.value=keepB;
    const available=devices.size>1&&control.modo()===true&&!control.ocupado();
    const x=devices.get(a.value),y=devices.get(b.value),seleccion=available&&x&&y&&x!==y,key=seleccion?clavePar(x,y):null;
    approach.disabled=!seleccion||proximidades.has(key);away.disabled=!seleccion||!proximidades.has(key);
    pair.disabled=!seleccion||vinculos.has(key);unpair.disabled=!seleccion||!vinculos.has(key);
    topology.textContent=`Proximidad: ${resumenPares(proximidades)}. Vínculos autorizados: ${resumenPares(vinculos)}.`;
    shared.disabled=control.cantidad()>0;
    add.disabled=!listo||control.ocupado()||control.cantidad()>=MAX;
    if(lanSelect){
      const actual=lanSelect.value,none=document.createElement("option");
      none.value="";none.textContent="Sin LAN (aislado)";lanSelect.replaceChildren(none);
      for(const [id,r] of redes){const o=document.createElement("option");o.value=id;o.textContent=`${r.nombre} (${r.red.cidr})`;lanSelect.append(o);}
      if(redes.has(actual))lanSelect.value=actual;
      const seleccion=redes.get(lanSelect.value);
      if(lanRemove)lanRemove.disabled=!seleccion||seleccion.miembros.size>0||control.ocupado();
    }
  }
  function configurar(s){
    try{s.owner?.configurar({radio:s.radio.checked,visible:s.visible.checked,permisos:{scan:s.scan.checked,connect:s.connect.checked,advertise:s.advertise.checked}});}
    catch(e){say("No se pudo aplicar la configuración Bluetooth: "+e.message);}
  }
  async function retirar(s){
    if(s.removing)return; s.removing=true;
    s.retirado=true;s.radioAvisada=false;
    s.remove.disabled=true;
    await radioVuelo.catch(()=>{});
    try{await s.surface?.dispose();}catch{}
    s.owner?.cerrar();
    if(s.lanOwner){try{s.lanOwner.cerrar();}catch{}s.redLAN?.miembros.delete(s.id);s.lanOwner=null;}
    s.worker?.cerrar();
    try{envs?.retirar(s.id);}catch{}
    if(s.dir)try{await (await base()).removeEntry(s.dir,{recursive:true});}catch{}
    await s.lock?.cerrar();
    for(const relaciones of [proximidades,vinculos])for(const clave of [...relaciones])if(clave.split("|").includes(s.id))relaciones.delete(clave);
    devices.delete(s.id);control.retirar(s.id);s.card.remove();rebuildPairs();
    if(!devices.size&&!control.ocupado()){envs?.cerrar();envs=null;}
    if(!devices.size&&!control.ocupado())configurarRadioAutomatico(false);
    say(`Se quitó ${s.name}; su sesión y archivos temporales se cerraron.`);
  }
  function card(s){
    const section=document.createElement("article");section.className="multi-emulador-dispositivo";
    const h=document.createElement("h3");h.textContent=s.name;
    const controls=document.createElement("div");controls.className="multi-emulador-radio";
    const toggles=[];
    for(const [key,label] of [["radio","Radio Bluetooth"],["visible","Visible"],["scan","Permiso de búsqueda"],["connect","Permiso de conexión"],["advertise","Permiso de anuncio"]]){
      const l=document.createElement("label"),input=document.createElement("input");input.type="checkbox";input.checked=false;input.addEventListener("change",()=>configurar(s));l.append(input,document.createTextNode(label));controls.append(l);s[key]=input;toggles.push(input);
    }
    const logLabel=document.createElement("p");logLabel.textContent="Salida de la app (no es Android Logcat)";
    const log=document.createElement("pre");log.className="multi-emulador-salida";log.setAttribute("aria-label",`Salida de la app ${s.name}`);log.textContent="La salida aparece al iniciar la APK.";
    const screenLabel=document.createElement("p");screenLabel.textContent="Texto actual en pantalla";
    const screenText=document.createElement("pre");screenText.className="multi-emulador-texto-pantalla";screenText.setAttribute("aria-label",`Texto actual en pantalla de ${s.name}`);
    const remove=document.createElement("button");remove.type="button";remove.textContent="Quitar dispositivo";remove.addEventListener("click",()=>void retirar(s));s.remove=remove;
    const lanText=document.createElement("p");lanText.className="multi-emulador-lan-estado";lanText.textContent=s.redLAN?`LAN virtual: ${s.redLAN.nombre} · ${s.lanOwner.ip}`:"LAN virtual: sin adjuntar";s.lanText=lanText;
    section.append(h,controls,lanText,remove,screenLabel,screenText,logLabel,log);const mount=document.createElement("div");mount.className="multi-emulador-superficie";section.append(mount);lista.append(section);s.card=section;
    s.surface=montarSuperficieAndroid(mount,{clave:s.id,transporte:s.transport,radioCooperativa:control.modo()===true,
      avisoRadioDisponible:()=>{if(!s.retirado){s.radioAvisada=true;programarRadio();}},obtenerReferencia:()=>({ruta:"/app.apk"}),
      pintar:(canvas,model,t)=>{const lines=Array.isArray(model?.ejecucion?.consola)?model.ejecucion.consola:[];const output=lines.map(l=>`${String(l.origen||"app")}: ${String(l.texto||"")}`).join("\n");log.textContent=output.slice(-12000)||"La aplicación no publicó texto de consola.";screenText.textContent=render.nodosAplanados(model).map(({nodo})=>render.textoDeNodo(nodo)).filter(Boolean).slice(0,32).join("\n").slice(0,4096);return render.pintarModelo(canvas,render.modeloConMinimos(model),t);},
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
      vistaEnPunto:(d,x,y)=>{if(!d?.valida||d.modelo?.dialogoVista||d.modelo?.ejecucion?.menu?.abierto)return null;const top=d.decor?.arriba||0,bottom=d.decor?.abajo||0;if(y<top||y>=d.alto-bottom)return null;return oyenteEnPunto(d.modelo,d.ancho,d.alto,x,y-top)?.idRef??null;}});
  }
  async function addDevice(){
    const file=apk.files?.[0],label=name.value.trim();
    if(!file||!label){say("Indica un nombre y selecciona una APK local.");return;}
    if(file.size<1||file.size>LIMITE_APK){say("La APK debe medir entre 1 byte y 64 MiB.");return;}
    const redId=lanSelect?.value||"",redLAN=redId?redes.get(redId):null;
    if(redId&&!redLAN){say("Selecciona una LAN virtual que siga disponible.");return;}
    const id=`instancia-${++seq}`;
    let reserva;
    try{reserva=control.reservar(id,shared.checked);}catch(e){say(e.message);rebuildPairs();return;}
    rebuildPairs();
    say(`Preparando ${label}; la creación de instancias está bloqueada hasta terminar.`);
    const dir=crypto.randomUUID(),s={id,name:label.slice(0,40),dir,worker:null,owner:null,lanOwner:null,redLAN,surface:null,lock:null};
    try{
      s.lock=await retenerLock(dir);
      if(!envs)envs=crearEntornosMultidispositivo([id],{compartido:reserva.compartido,crearEntorno:()=>crearRadioBluetoothVirtual({maxDispositivos:MAX})});
      else envs.agregar(id);
      const root=await base(),folder=await root.getDirectoryHandle(dir,{create:true}),handle=await folder.getFileHandle("app.apk",{create:true}),w=await handle.createWritable();
      try{await w.write(file);await w.close();}catch(e){await w.abort().catch(()=>{});throw e;}
      s.worker=abrirHospedadorCopia({android:true});
      const {port1,port2}=new MessageChannel();
      try{s.owner=envs.obtener(id).registrar({port:port1,nombre:s.name,...(reserva.compartido?{avisoLectura:()=>{if(!s.retirado){s.radioAvisada=true;programarRadio();}}}:{}),radio:false,visible:false,permisos:{scan:false,connect:false,advertise:false}});}
      catch(error){port1.close();port2.close();throw error;}
      await s.worker.montarRadio(port2,()=>{void retirar(s);},{cooperativa:reserva.compartido});
      if(redLAN){
        const {port1:redPort1,port2:redPort2}=new MessageChannel();
        try{
          s.lanOwner=redLAN.red.registrar({port:redPort1,nombre:s.name});
          await s.worker.montarRedLocal(redPort2,()=>{void retirar(s);});
          redLAN.miembros.add(id);
        }catch(error){try{s.lanOwner?.cerrar();}catch{}redPort1.close();redPort2.close();throw error;}
      }
      if((await s.worker.enviar({tipo:"raiz",raiz:folder})).tipo!=="raiz-recibida")throw Error("El runtime no confirmó el almacenamiento privado de la instancia.");
      const interior=crearTransporteAndroidStudio({enviar:s.worker.enviar,modeloDeSalida:render.modeloDeSalida,radioCooperativa:reserva.compartido});
      s.transport={abrir:async o=>{const model=await interior.abrir(o);say(`${s.name}: APK abierta en una sesión Android independiente.`);return model;},orden:o=>interior.orden(o),cerrar:o=>interior.cerrar(o)};
      devices.set(id,s);reserva.confirmar();card(s);if(reserva.compartido)configurarRadioAutomatico(true);rebuildPairs();say(redLAN?`Instancia ${s.name} añadida en ${redLAN.nombre} (${s.lanOwner.ip}). Bluetooth sigue apagado; WISP/Internet no forma parte de la LAN.`:`Instancia ${s.name} añadida aislada, sin LAN. Radio y permisos empiezan apagados.`);
      name.value=`Dispositivo ${devices.size+1}`;apk.value="";
    }catch(e){reserva.cancelar();s.owner?.cerrar();if(s.lanOwner){try{s.lanOwner.cerrar();}catch{}redLAN?.miembros.delete(id);s.lanOwner=null;}s.worker?.cerrar();try{envs?.retirar(id);}catch{};try{await (await base()).removeEntry(dir,{recursive:true});}catch{};await s.lock?.cerrar();say(`No se pudo crear ${label}: ${e.message}`);}
    finally{rebuildPairs();if(!devices.size&&!control.ocupado()){envs?.cerrar();envs=null;}}
  }
  add.addEventListener("click",()=>void addDevice());
  lanCreate?.addEventListener("click",()=>{
    const nombre=lanName.value.trim();
    if(!nombre){say("Escribe un nombre para la LAN virtual.");lanName.focus();return;}
    if([...redes.values()].some(r=>r.nombre.toLocaleLowerCase()===nombre.toLocaleLowerCase())){say("Ya existe una LAN virtual con ese nombre.");lanName.focus();return;}
    try{
      const id=`lan-${++lanSeq}`,red=crearRedLocalVirtual({nombre});
      redes.set(id,{nombre,red,miembros:new Set()});
      rebuildPairs();lanSelect.value=id;rebuildPairs();lanName.value="";
      say(`LAN virtual ${nombre} creada (${red.cidr}). Selecciónala al añadir cada dispositivo.`);
    }catch(error){say(`No se pudo crear la LAN: ${error.message}`);}
  });
  lanRemove?.addEventListener("click",()=>{
    const id=lanSelect?.value,r=redes.get(id);
    if(!r||r.miembros.size||control.ocupado()){say("Quita primero los dispositivos de esta LAN o espera a que termine el alta.");rebuildPairs();return;}
    r.red.cerrar();redes.delete(id);rebuildPairs();say(`LAN virtual ${r.nombre} eliminada.`);
  });
  lanSelect?.addEventListener("change",()=>{
    rebuildPairs();
    const r=redes.get(lanSelect.value);
    say(r?`La próxima instancia se unirá a ${r.nombre} (${r.red.cidr}). WISP permanece independiente.`:"La próxima instancia quedará aislada de LAN.");
  });
  shared.addEventListener("change",()=>{if(control.modo()!==null){shared.checked=control.modo()===true;say("El entorno se eligió antes del primer alta y no se cambia mientras haya una instancia activa.");}rebuildPairs();});
  approach.addEventListener("click",()=>{const x=devices.get(a.value),y=devices.get(b.value);if(!x||!y||x===y)return;try{envs.obtener(x.id).establecerProximidad(x.owner,y.owner);proximidades.add(clavePar(x,y));rebuildPairs();say(`${x.name} y ${y.name} ahora son vecinos Bluetooth directos.`);}catch(e){say(`No se pudo añadir proximidad: ${e.message}`);}});
  away.addEventListener("click",()=>{const x=devices.get(a.value),y=devices.get(b.value);if(!x||!y||x===y)return;try{envs.obtener(x.id).retirarProximidad(x.owner,y.owner);proximidades.delete(clavePar(x,y));rebuildPairs();say(`${x.name} y ${y.name} ya no están al alcance; cualquier enlace entre ambos se cerró.`);}catch(e){say(`No se pudo quitar proximidad: ${e.message}`);}});
  pair.addEventListener("click",()=>{const x=devices.get(a.value),y=devices.get(b.value);if(!x||!y||x===y)return;try{envs.obtener(x.id).vincular(x.owner,y.owner);vinculos.add(clavePar(x,y));rebuildPairs();say(`${x.name} y ${y.name} vinculados con consentimiento explícito del anfitrión.`);}catch(e){say(`No se pudo vincular: ${e.message}`);}});
  a.addEventListener("change",rebuildPairs);b.addEventListener("change",rebuildPairs);
  unpair.addEventListener("click",()=>{const x=devices.get(a.value),y=devices.get(b.value);if(!x||!y||x===y)return;try{envs.obtener(x.id).desvincular(x.owner,y.owner);vinculos.delete(clavePar(x,y));rebuildPairs();say(`${x.name} y ${y.name} desvinculados.`);}catch(e){say(`No se pudo desvincular: ${e.message}`);}});
  radioButton?.addEventListener("click",()=>configurarRadioAutomatico(!radioAutomatico));
  document.addEventListener("visibilitychange",()=>{if(document.hidden){if(radioTimer!==null)clearTimeout(radioTimer);radioTimer=null;}else programarRadio();});
  rebuildPairs();
  say("Revisando almacenamiento temporal de sesiones anteriores…");
  void limpiarTemporalesHuerfanos().then(borrados=>{
    listo=true;rebuildPairs();
    say(borrados===null?"Limpieza entre recargas no disponible en este navegador.":borrados?`Se limpiaron ${borrados} carpeta(s) temporal(es) de sesiones terminadas.`:"No hay carpetas temporales huérfanas.");
  }).catch(error=>{listo=true;rebuildPairs();say(`No se pudo revisar el almacenamiento temporal: ${error.message}`);});
  return Object.freeze({cantidad:()=>devices.size, cerrar:async()=>{await Promise.all([...devices.values()].map(retirar));for(const r of redes.values())r.red.cerrar();redes.clear();rebuildPairs();}});
}

if(typeof document!=="undefined"&&document.getElementById("multi-emulador"))iniciarMultiEmulador();
