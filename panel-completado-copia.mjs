import {crearAutocompletadoCopia} from "./autocompletado-copia.mjs";
import {mismaCapturaSdkCompletado} from "./captura-sdk-completado.mjs";

const coincide=(a,b)=>!!a&&!!b&&a.ruta===b.ruta&&a.texto===b.texto&&a.revision===b.revision&&
  a.cursor===b.cursor&&a.fin===b.fin&&a.proyectoId===b.proyectoId&&a.descriptorId===b.descriptorId&&a.contexto===b.contexto;
const huella=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");

export function montarCompletadoCopia({boton,dialogo,estado,lista,cerrar,obtener,capturarSdk,leerJar,recursos,insertar,enfocar,catalogo}) {
  let lectura=null, token=0, foto=null, propuestas=null, capturaActiva=null, aplicado=false;
  const servicio=crearAutocompletadoCopia({
    leerJar:(ruta)=>lectura?.ruta===ruta?lectura.bytes:null,catalogo,
  });
  function limpiar() {
    propuestas=null;capturaActiva=null;lista.replaceChildren();estado.textContent="";
  }
  function vigente(n=token) {return dialogo.open && n===token && coincide(foto,obtener());}
  async function cargar(captura) {
    const seleccion=captura.seleccion;
    if(!seleccion)return {seleccion:null,epoca:"sin-sdk",ruta:null,bytes:null};
    const r=await leerJar(seleccion);
    if(!r)return {seleccion,epoca:"ausente-"+seleccion.descriptorId,ruta:null,bytes:null};
    const digest=await huella(r.bytes);
    return {seleccion,epoca:digest,ruta:r.ruta,bytes:r.bytes};
  }
  function obsoleta(n) {
    if(!dialogo.open||n!==token)return;
    ++token;lectura=null;servicio.invalidar();limpiar();
    estado.textContent="El SDK, la posición o la fuente cambió. Cierra y vuelve a pedir sugerencias.";
  }
  async function verificar(captura,n,comprobarJar=false) {
    // Read fresh adjustment *after* any potentially slow JAR digest, too.
    // Never render or insert a result from a previous durable SDK revision.
    if(!vigente(n))return false;
    if(comprobarJar&&captura.seleccion) {
      const jar=await cargar(captura);
      if(!vigente(n)||jar.epoca!==captura.seleccion.sha256)return false;
    }
    const nueva=await capturarSdk(foto);
    return vigente(n)&&mismaCapturaSdkCompletado(captura,nueva);
  }
  function mostrar(resultados,n,captura) {
    propuestas=resultados;capturaActiva=captura;
    const sdk=resultados.sdk;
    estado.textContent=(sdk?sdk.proveedor+" · API "+sdk.api+" · "+sdk.revision+". ":"")+
      resultados.nota+(resultados.alternativas.length?" Alternativas: "+resultados.alternativas.join(", "):"");
    for(const x of resultados.lista) {
      const li=document.createElement("li"),b=document.createElement("button"),p=document.createElement("small");
      b.type="button";b.textContent=x.texto;p.textContent=x.pista;b.append(p);li.append(b);lista.append(li);
      b.addEventListener("click",async()=>{
        if(!vigente(n)||propuestas!==resultados)return;
        b.disabled=true;
        try {
          if(captura && !await verificar(captura,n,!!sdk)) {obsoleta(n);return;}
          if(!vigente(n))return;
          const {desde,hasta}=resultados;
          if(!Number.isSafeInteger(desde)||!Number.isSafeInteger(hasta)||desde<0||hasta<desde||hasta>foto.texto.length)return;
          aplicado=true;
          dialogo.close();
          insertar(foto,desde,hasta,x.insertar);
        } catch {obsoleta(n);}
        finally{b.disabled=false;}
      });
    }
  }
  async function abrir() {
    if(boton.disabled||document.querySelector("dialog[open]"))return;
    foto=obtener();if(!foto)return;
    const n=++token;aplicado=false;limpiar();
    dialogo.showModal();estado.textContent="Consultando datos locales…";
    try {
      const java=/\.java$/i.test(foto.ruta),captura=java?await capturarSdk(foto):null;
      if(!vigente(n))return;
      const f=java?await cargar(captura):{seleccion:null,epoca:"xml"};
      if(!vigente(n))return;
      lectura=f;
      const inventario=java?undefined:await recursos?.(foto);
      if(!vigente(n))return;
      const epoca=java?JSON.stringify([captura.revisionSdk,captura.revisionPapelera,
        captura.manifiestoSha256,f.epoca]):f.epoca;
      const r=await servicio.consultar({...foto,seleccion:f.seleccion,epoca,inventario});
      if(!vigente(n)||!r||r.estado==="obsoleto")return;
      if(java&&!await verificar(captura,n,!!r.sdk&&r.lista.length>0)){obsoleta(n);return;}
      if(vigente(n))mostrar(r,n,captura);
    } catch {if(vigente(n))estado.textContent="No se pudo completar la comprobación local de este archivo.";}
    finally {if(n===token)lectura=null;}
  }
  boton.addEventListener("click",()=>void abrir());
  cerrar.addEventListener("click",()=>dialogo.close());
  dialogo.addEventListener("close",()=>{
    token++;foto=null;lectura=null;
    // A settled result may retain the verified index by exact digest and
    // revision. Abandon unfinished reads before opening another request.
    if(!propuestas)servicio.invalidar();
    limpiar();
    if(!aplicado)enfocar();
  });
  return Object.freeze({abrir,actualizar(){
    const s=obtener();
    boton.disabled=!s||!/\.(?:java|xml)$/i.test(s.ruta);
    if(dialogo.open&&!coincide(foto,s)) {
      obsoleta(token);
    }
  }, async revisarSdk(){
    if(!capturaActiva||!dialogo.open)return;
    const n=token,captura=capturaActiva;
    try {if(!await verificar(captura,n,!!propuestas?.lista.length&&!!propuestas.sdk))obsoleta(n);}
    catch {obsoleta(n);}
  }});
}
