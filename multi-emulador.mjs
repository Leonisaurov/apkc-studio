import { crearRadioBluetoothVirtual } from "./bluetooth-radio-virtual.mjs";
import { crearEntornosMultidispositivo } from "./laboratorio-entornos.mjs";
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
  const add=el("multi-emulador-anadir"), a=el("multi-emulador-par-a"), b=el("multi-emulador-par-b");
  const pair=el("multi-emulador-vincular"), unpair=el("multi-emulador-desvincular");
  if(!lista||!status||!add)return;
  const devices=new Map(); let envs=null, basePromise=null, seq=0;
  const say=t=>{status.textContent=t;};
  async function base(){
    if(!basePromise)basePromise=navigator.storage.getDirectory().then(root=>root.getDirectoryHandle(espacio,{create:true}));
    return basePromise;
  }
  function rebuildPairs(){
    const keepA=a.value,keepB=b.value;
    for(const select of [a,b]){select.replaceChildren();for(const d of devices.values()){
      const o=document.createElement("option");o.value=d.id;o.textContent=d.name;select.append(o);
    }}
    if(devices.has(keepA))a.value=keepA;if(devices.has(keepB))b.value=keepB;
    const available=devices.size>1&&shared.checked;
    pair.disabled=!available||a.value===b.value;unpair.disabled=!available||a.value===b.value;
    shared.disabled=devices.size>0;
    add.disabled=devices.size>=MAX;
  }
  function configurar(s){
    try{s.owner?.configurar({radio:s.radio.checked,visible:s.visible.checked,permisos:{scan:s.scan.checked,connect:s.connect.checked,advertise:s.advertise.checked}});}
    catch(e){say("No se pudo aplicar la configuración Bluetooth: "+e.message);}
  }
  async function retirar(s){
    if(s.removing)return; s.removing=true;
    s.remove.disabled=true;
    try{await s.surface?.dispose();}catch{}
    s.owner?.cerrar();s.worker?.cerrar();
    try{envs?.retirar(s.id);}catch{}
    if(s.dir)try{await (await base()).removeEntry(s.dir,{recursive:true});}catch{}
    devices.delete(s.id);s.card.remove();rebuildPairs();
    if(!devices.size){envs?.cerrar();envs=null;}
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
    const remove=document.createElement("button");remove.type="button";remove.textContent="Quitar dispositivo";remove.addEventListener("click",()=>void retirar(s));s.remove=remove;
    section.append(h,controls,remove,logLabel,log);const mount=document.createElement("div");mount.className="multi-emulador-superficie";section.append(mount);lista.append(section);s.card=section;
    s.surface=montarSuperficieAndroid(mount,{clave:s.id,transporte:s.transport,obtenerReferencia:()=>({ruta:"/app.apk"}),
      pintar:(canvas,model,t)=>{const lines=Array.isArray(model?.ejecucion?.consola)?model.ejecucion.consola:[];const output=lines.map(l=>`${String(l.origen||"app")}: ${String(l.texto||"")}`).join("\n");log.textContent=output.slice(-12000)||"La aplicación no publicó texto de consola.";return render.pintarModelo(canvas,render.modeloConMinimos(model),t);},
      vistaEnPunto:(d,x,y)=>{if(!d?.valida||d.modelo?.dialogoVista||d.modelo?.ejecucion?.menu?.abierto)return null;const top=d.decor?.arriba||0,bottom=d.decor?.abajo||0;if(y<top||y>=d.alto-bottom)return null;return oyenteEnPunto(d.modelo,d.ancho,d.alto,x,y-top)?.idRef??null;}});
  }
  async function addDevice(){
    const file=apk.files?.[0],label=name.value.trim();
    if(!file||!label){say("Indica un nombre y selecciona una APK local.");return;}
    if(file.size<1||file.size>LIMITE_APK){say("La APK debe medir entre 1 byte y 64 MiB.");return;}
    if(devices.size>=MAX)return;
    add.disabled=true;
    const id=`instancia-${++seq}`,dir=crypto.randomUUID(),s={id,name:label.slice(0,40),dir,worker:null,owner:null,surface:null};
    try{
      if(!envs)envs=crearEntornosMultidispositivo([id],{compartido:shared.checked,crearEntorno:()=>crearRadioBluetoothVirtual({maxDispositivos:MAX})});
      else envs.agregar(id);
      const root=await base(),folder=await root.getDirectoryHandle(dir,{create:true}),handle=await folder.getFileHandle("app.apk",{create:true}),w=await handle.createWritable();
      try{await w.write(file);await w.close();}catch(e){await w.abort().catch(()=>{});throw e;}
      s.worker=abrirHospedadorCopia({android:true});
      const {port1,port2}=new MessageChannel();
      s.owner=envs.obtener(id).registrar({port:port1,nombre:s.name,radio:false,visible:false,permisos:{scan:false,connect:false,advertise:false}});
      await s.worker.montarRadio(port2,()=>{void retirar(s);});
      if((await s.worker.enviar({tipo:"raiz",raiz:folder})).tipo!=="raiz-recibida")throw Error("El runtime no confirmó el almacenamiento privado de la instancia.");
      const interior=crearTransporteAndroidStudio({enviar:s.worker.enviar,modeloDeSalida:render.modeloDeSalida});
      s.transport={abrir:async o=>{const model=await interior.abrir(o);say(`${s.name}: APK abierta en una sesión Android independiente.`);return model;},orden:o=>interior.orden(o),cerrar:o=>interior.cerrar(o)};
      devices.set(id,s);card(s);rebuildPairs();say(`Instancia ${s.name} añadida. Radio y permisos empiezan apagados.`);
      name.value=`Dispositivo ${devices.size+1}`;apk.value="";
    }catch(e){s.owner?.cerrar();s.worker?.cerrar();try{envs?.retirar(id);}catch{};try{await (await base()).removeEntry(dir,{recursive:true});}catch{};if(!devices.size){envs?.cerrar();envs=null;}say(`No se pudo crear ${label}: ${e.message}`);}
    finally{rebuildPairs();}
  }
  add.addEventListener("click",()=>void addDevice());
  shared.addEventListener("change",()=>{if(devices.size){shared.checked=false;say("Elige el entorno compartido antes de añadir la primera instancia.");}rebuildPairs();});
  pair.addEventListener("click",()=>{const x=devices.get(a.value),y=devices.get(b.value);if(!x||!y||x===y)return;try{envs.obtener(x.id).vincular(x.owner,y.owner);say(`${x.name} y ${y.name} vinculados con consentimiento explícito del anfitrión.`);}catch(e){say(`No se pudo vincular: ${e.message}`);}});
  unpair.addEventListener("click",()=>{const x=devices.get(a.value),y=devices.get(b.value);if(!x||!y||x===y)return;try{envs.obtener(x.id).desvincular(x.owner,y.owner);say(`${x.name} y ${y.name} desvinculados.`);}catch(e){say(`No se pudo desvincular: ${e.message}`);}});
  rebuildPairs();
  return Object.freeze({cantidad:()=>devices.size, cerrar:async()=>{await Promise.all([...devices.values()].map(retirar));}});
}

if(typeof document!=="undefined"&&document.getElementById("multi-emulador"))iniciarMultiEmulador();
