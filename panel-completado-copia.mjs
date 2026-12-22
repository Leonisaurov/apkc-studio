import {crearAutocompletadoCopia} from "./autocompletado-copia.mjs";

const coincide=(a,b)=>!!a&&!!b&&a.ruta===b.ruta&&a.texto===b.texto&&a.revision===b.revision&&
  a.cursor===b.cursor&&a.fin===b.fin&&a.seleccion?.descriptorId===b.seleccion?.descriptorId&&a.contexto===b.contexto;
const huella=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");

export function montarCompletadoCopia({boton,dialogo,estado,lista,cerrar,obtener,leerJar,recursos,insertar,enfocar}) {
  let lectura=null, token=0, foto=null, propuestas=null, sdkHuella=null, aplicado=false;
  const servicio=crearAutocompletadoCopia({
    leerJar:(ruta)=>lectura?.ruta===ruta?lectura.bytes:null,
  });
  function limpiar() {
    propuestas=null;lista.replaceChildren();estado.textContent="";
  }
  function vigente(n=token) {return dialogo.open && n===token && coincide(foto,obtener());}
  async function cargar(s) {
    if(!s.seleccion)return {seleccion:null,epoca:"sin-sdk",ruta:null,bytes:null};
    const r=await leerJar(s.seleccion);
    if(!r)return {seleccion:s.seleccion,epoca:"ausente-"+s.seleccion.descriptorId,ruta:null,bytes:null};
    const digest=await huella(r.bytes);
    return {seleccion:s.seleccion,epoca:digest,ruta:r.ruta,bytes:r.bytes};
  }
  function mostrar(resultados,n) {
    propuestas=resultados;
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
          if(sdk) {
            const actual=await cargar(foto);
            if(!vigente(n)||actual.epoca!==sdkHuella||actual.epoca!==sdk.sha256) {
              limpiar();estado.textContent="El SDK o el texto cambió. Cierra y vuelve a pedir sugerencias.";return;
            }
          }
          if(!vigente(n))return;
          const {desde,hasta}=resultados;
          if(!Number.isSafeInteger(desde)||!Number.isSafeInteger(hasta)||desde<0||hasta<desde||hasta>foto.texto.length)return;
          aplicado=true;
          dialogo.close();
          insertar(foto,desde,hasta,x.insertar);
        } catch {if(vigente(n))estado.textContent="No se pudo verificar el SDK actual.";}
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
      const java=/\.java$/i.test(foto.ruta),f=java?await cargar(foto):{seleccion:null,epoca:"xml"};
      if(!vigente(n))return;
      lectura=f; sdkHuella=java?f.epoca:null;
      const inventario=java?undefined:await recursos?.(foto);
      if(!vigente(n))return;
      const r=await servicio.consultar({...foto,seleccion:f.seleccion,epoca:f.epoca,inventario});
      if(vigente(n)&&r&&r.estado!=="obsoleto")mostrar(r,n);
    } catch {if(vigente(n))estado.textContent="No se pudo completar la comprobación local de este archivo.";}
    finally {if(n===token)lectura=null;}
  }
  boton.addEventListener("click",()=>void abrir());
  cerrar.addEventListener("click",()=>dialogo.close());
  dialogo.addEventListener("close",()=>{
    token++;foto=null;lectura=null;limpiar();
    if(!aplicado)enfocar();
  });
  return Object.freeze({abrir,actualizar(){
    const s=obtener();
    boton.disabled=!s||!/\.(?:java|xml)$/i.test(s.ruta);
    if(dialogo.open&&!coincide(foto,s)) {
      ++token;lectura=null;limpiar();
      estado.textContent="La posición, fuente o SDK cambió. Cierra y vuelve a abrir.";
    }
  }});
}
