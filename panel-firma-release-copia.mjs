import {guardarReleaseCopia,listarReleaseCopia,leerReleaseCopia,borrarReleaseCopia} from "./archivo-release-copia.mjs";
import {opcionesFirmaReleaseGuardada,inspeccionarClaveReleaseGuardada,prepararFirmaReleaseGuardada,
  firmarReleaseGuardada,recuperarFirmasTemporalesRelease} from "./firma-release-opfs.mjs";
import {autorizarFirmaReleaseCopia,leerArtefactoReleaseCopia} from "./firma-release-copia.mjs";
const el=id=>document.getElementById(id),id=location.hash.slice(1);
const estado=el("estado-release"),clave=el("clave-release"),passI=el("pass-inspeccion"),
  passF=el("pass-firma"),selector=el("identidad-release"),sdk=el("sdk-release"),formato=el("formato-release"),
  aceptar=el("aceptar-release");
let datos=null,inspeccion=null,plan=null,artefacto=null,control=null,ocupado=false,descarga=null;
const texto=(tag,v)=>{const n=document.createElement(tag);n.textContent=v;return n;};
function filas(dl,pares){dl.replaceChildren(...pares.flatMap(([k,v])=>[texto("dt",k),texto("dd",String(v))]));}
function limpiarDescarga(){if(descarga){URL.revokeObjectURL(descarga);descarga=null;}}
function descartarResultado(){
  artefacto=null;limpiarDescarga();el("resultado-release").hidden=true;el("datos-artefacto").replaceChildren();
}
function descartarPlan(){
  plan=null;aceptar.checked=false;passF.value="";
  el("revision-release").hidden=true;el("revision-release").replaceChildren();
  el("confirmacion-release").hidden=true;
}
function olvidar(){
  inspeccion=null;clave.value="";passI.value="";passF.value="";
  selector.replaceChildren();el("huella-clave").textContent="";
  descartarPlan();descartarResultado();
}
function refrescar(){
  const habilitado=!!datos&&!ocupado;
  clave.disabled=passI.disabled=!habilitado;
  el("inspeccionar-clave").disabled=!habilitado||!clave.files.length||!passI.value;
  selector.disabled=!habilitado||!inspeccion;
  sdk.disabled=!habilitado||!datos?.sdks.length;formato.disabled=!habilitado;
  el("preparar-release").disabled=!habilitado||!inspeccion||!selector.value||!sdk.value;
  passF.disabled=aceptar.disabled=!habilitado||!plan;
  el("firmar-release").disabled=!habilitado||!plan||!aceptar.checked||!passF.value;
  el("cancelar-release").disabled=!ocupado&&!clave.files.length&&!inspeccion&&!plan&&!artefacto;
  el("descargar-release").disabled=ocupado||!artefacto;
  el("guardar-release-archivo").disabled=ocupado||!artefacto;
}
async function arrancar(){
  const aviso=el("estado-limpieza-release");
  try{
    const r=await recuperarFirmasTemporalesRelease();
    const partes=[];
    if(r.limpias)partes.push("Operaciones interrumpidas limpiadas: "+r.limpias+".");
    if(r.activas)partes.push("Operaciones activas de otras pestañas conservadas: "+r.activas+".");
    if(r.ajenas)partes.push("Entradas no reconocidas conservadas: "+r.ajenas+".");
    if(r.noVerificadas)partes.push("No se pudo verificar la limpieza de "+r.noVerificadas+" entradas. Revisa antes de firmar.");
    aviso.textContent=partes.join(" ");aviso.hidden=!partes.length;
  }catch{aviso.textContent="No se pudo verificar la recuperación de firmas temporales.";aviso.hidden=false;}
  try{
    datos=await opcionesFirmaReleaseGuardada(id);
    el("volver").href="./editor-copia.html#"+id;el("volver").textContent="Volver al editor";
    el("proyecto-firma").textContent=datos.identidad.nombre+" · "+datos.identidad.package+" · "+id;
    for(const f of datos.sdks){const o=texto("option",f.proveedor+" · API "+f.api);o.value=f.id;sdk.append(o);}
    estado.textContent=datos.sdks.length?"Selecciona un almacén de claves.":"No hay un SDK instalado compatible. Instálalo en el editor.";
  }catch(e){estado.textContent=e?.message??"No se pudo abrir el proyecto.";}
  refrescar();
  if(datos)await refrescarArchivo();
}
function mostrarHuella(){
  const i=inspeccion?.identidades[Number(selector.value)];
  el("huella-clave").textContent=i?"SHA-256 del certificado: "+i.sha256+(i.validezHasta?" · válido hasta "+i.validezHasta:""):"";
}
async function bytesClave(signal){
  const f=clave.files[0];
  if(!f||!f.size||f.size>8*1024*1024)throw Error("Selecciona un almacén local de hasta 8 MiB.");
  signal.throwIfAborted();
  const b=new Uint8Array(await f.arrayBuffer());if(signal.aborted){b.fill(0);signal.throwIfAborted();}
  return b;
}
function iniciar(mensaje){
  control=new AbortController();ocupado=true;estado.textContent=mensaje;refrescar();return control;
}
function terminar(c){if(control===c){control=null;ocupado=false;if(c.signal.aborted)olvidar();refrescar();}}
clave.addEventListener("change",()=>{inspeccion=null;selector.replaceChildren();el("huella-clave").textContent="";descartarPlan();descartarResultado();refrescar();});
passI.addEventListener("input",refrescar);passF.addEventListener("input",refrescar);aceptar.addEventListener("change",refrescar);
for(const control of [selector,sdk,formato])control.addEventListener("change",()=>{descartarPlan();descartarResultado();mostrarHuella();refrescar();});
el("inspeccionar-clave").addEventListener("click",async()=>{
  if(ocupado||!clave.files.length||!passI.value)return;
  descartarPlan();descartarResultado();inspeccion=null;selector.replaceChildren();el("huella-clave").textContent="";
  let secreto=passI.value,b;passI.value="";const actual=iniciar("Inspeccionando la clave local…");
  try{
    b=await bytesClave(actual.signal);
    inspeccion=await inspeccionarClaveReleaseGuardada({clave:b,storepass:secreto,signal:actual.signal});
    actual.signal.throwIfAborted();
    for(const [i,identidad] of inspeccion.identidades.entries()){const o=texto("option",identidad.alias);o.value=String(i);selector.append(o);}
    mostrarHuella();estado.textContent="Clave identificada. Revisa la compilación.";
  }catch(e){estado.textContent=actual.signal.aborted?"Inspección cancelada.":(e?.message??"No se pudo identificar la clave.");}
  finally{secreto="";b?.fill(0);terminar(actual);}
});
el("preparar-release").addEventListener("click",async()=>{
  if(ocupado||!inspeccion||!sdk.value)return;
  descartarPlan();descartarResultado();const actual=iniciar("Comprobando fuentes guardadas y SDK…");
  try{
    plan=await prepararFirmaReleaseGuardada(id,{descriptorId:sdk.value,formato:formato.value,
      identidadClave:inspeccion.identidades[Number(selector.value)],keystoreSha256:inspeccion.keystoreSha256,signal:actual.signal});
    actual.signal.throwIfAborted();
    filas(el("revision-release"),[["Proyecto UUID",plan.proyectoId],["Paquete",datos.identidad.package],
      ["Revisión de fuentes SHA-256",plan.revisionProyecto],["SDK",plan.solicitud.sdk.seleccionSdk.descriptorId],
      ["SDK SHA-256",plan.solicitud.sdk.seleccionSdk.sha256],["Formato",plan.formato.toUpperCase()],
      ["Alias",plan.alias],["Certificado SHA-256",plan.certificadoSha256],["Archivo de clave SHA-256",plan.keystoreSha256]]);
    el("revision-release").hidden=false;el("confirmacion-release").hidden=false;
    estado.textContent="Revisión lista. Confirma la firma para generar el archivo.";
  }catch(e){descartarPlan();estado.textContent=actual.signal.aborted?"Revisión cancelada.":(e?.message??"No se pudo preparar.");}
  finally{terminar(actual);}
});
el("firmar-release").addEventListener("click",async e=>{
  if(!e.isTrusted||ocupado||!plan||!aceptar.checked||!passF.value)return;
  const aprobado=plan,permiso=autorizarFirmaReleaseCopia(aprobado,{confirmado:true});
  let secreto=passF.value,b;passF.value="";aceptar.checked=false;descartarResultado();
  const actual=iniciar("Firmando y verificando el archivo local…");
  try{
    b=await bytesClave(actual.signal);
    artefacto=await firmarReleaseGuardada(id,aprobado,permiso,{clave:b,storepass:secreto,signal:actual.signal});
    actual.signal.throwIfAborted();
    filas(el("datos-artefacto"),[["Formato",artefacto.formato.toUpperCase()],
      ["Identidad de compilación",artefacto.idBuild],["Bytes",artefacto.referencia.bytes],
      ["Archivo SHA-256",artefacto.referencia.sha256],["Certificado SHA-256",artefacto.certificadoSha256]]);
    el("resultado-release").hidden=false;
    estado.textContent="Firma verificada. Puedes descargar el archivo.";
  }catch(e){descartarResultado();estado.textContent=actual.signal.aborted?"Firma cancelada. No se ofrece un archivo.":(e?.message??"No se confirmó la firma.");}
  finally{
    secreto="";b?.fill(0);
    // La clave y contraseña no se conservan tras un intento, tampoco en
    // los casos de error. Un nuevo intento exige una nueva inspección/plan.
    inspeccion=null;clave.value="";passI.value="";selector.replaceChildren();el("huella-clave").textContent="";
    descartarPlan();terminar(actual);
  }
});
el("cancelar-release").addEventListener("click",()=>{
  if(control){control.abort();estado.textContent="Cancelando y limpiando el staging…";return;}
  olvidar();estado.textContent="Selección descartada. No se cambió el proyecto.";refrescar();
});
el("descargar-release").addEventListener("click",async e=>{
  if(!e.isTrusted||!artefacto||ocupado)return;
  const actual=artefacto;
  try{
    const b=await leerArtefactoReleaseCopia(actual,id);
    if(artefacto!==actual)return;
    limpiarDescarga();descarga=URL.createObjectURL(new Blob([b],{type:actual.formato==="apk"?"application/vnd.android.package-archive":"application/octet-stream"}));
    const a=document.createElement("a");a.href=descarga;a.download=actual.nombre;a.click();
  }catch(e){estado.textContent=e?.message??"Archivo no verificable.";}
});
let versionArchivo=0;
async function refrescarArchivo(){
  const v=++versionArchivo,lista=el("lista-release-archivo"),estado=el("estado-archivo-release");
  try{
    const foto=await listarReleaseCopia(id);if(v!==versionArchivo)return;
    lista.replaceChildren();
    estado.textContent=foto.fichas.length+" compilaciones guardadas"+(foto.invalidas?" · "+foto.invalidas+" fichas inválidas omitidas":"");
    for(const f of foto.fichas){
      const fila=texto("li",f.formato.toUpperCase()+" · "+f.sha256.slice(0,12)+" · "+f.bytes.toLocaleString("es")+" B");
      fila.dataset.build=f.idBuild;
      const detalle=texto("details",""),res=texto("summary","Identidad de compilación y certificado");
      detalle.append(res,texto("p",f.idBuild),texto("p","SHA-256: "+f.sha256),texto("p","Certificado: "+f.certificadoSha256));
      const b=texto("button","Descargar "+f.formato.toUpperCase());b.type="button";
      b.addEventListener("click",async e=>{
        if(!e.isTrusted)return;
        b.disabled=true;
        try{
          const resultado=await leerReleaseCopia(f,id);
          limpiarDescarga();descarga=URL.createObjectURL(resultado.blob);
          const a=document.createElement("a");a.href=descarga;a.download=resultado.ficha.nombre;a.click();
          estado.textContent="Copia local verificada por huella.";
        }catch(e){estado.textContent=e?.message??"No se pudo verificar la copia.";}finally{b.disabled=false;}
      });
      const borrar=texto("button","Eliminar copia");borrar.type="button";
      borrar.addEventListener("click",async e=>{
        if(!e.isTrusted)return;
        const dialogo=el("confirmar-borrar-release");if(dialogo.open)return;
        el("detalle-borrar-release").textContent=f.formato.toUpperCase()+" · SHA-256 "+f.sha256;
        dialogo.returnValue="cancelar";
        const aprobado=new Promise(r=>dialogo.addEventListener("close",()=>r(dialogo.returnValue==="eliminar"),{once:true}));
        dialogo.showModal();if(!await aprobado)return;
        try{await borrarReleaseCopia(f,id,{confirmado:true});await refrescarArchivo();estado.textContent="Copia local eliminada.";}
        catch(e){estado.textContent=e?.message??"No se confirmó la eliminación.";}
      });
      fila.append(detalle,b,borrar);lista.append(fila);
    }
  }catch{if(v===versionArchivo)estado.textContent="No se pudo leer el archivo release local.";}
}
el("actualizar-archivo-release").addEventListener("click",refrescarArchivo);
el("guardar-release-archivo").addEventListener("click",async e=>{
  if(!e.isTrusted||ocupado||!artefacto)return;
  const a=artefacto;el("guardar-release-archivo").disabled=true;
  try{
    await guardarReleaseCopia(a,id);
    if(artefacto===a)estado.textContent="Copia release guardada. No se guardó la clave.";
    await refrescarArchivo();
  }catch(e){estado.textContent=e?.message??"No se confirmó el guardado de la copia.";}
  finally{refrescar();}
});
addEventListener("pagehide",()=>{++versionArchivo;control?.abort();olvidar();});
addEventListener("hashchange",()=>{control?.abort();olvidar();location.reload();});
arrancar();
