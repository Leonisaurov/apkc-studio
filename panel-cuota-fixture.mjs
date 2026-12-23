// Exclusivamente laboratorio. No abre ni modifica bases de datos: recibe
// la lectura certificada de una selección concreta del editor fixture.
export function montarCuotaFixture(montaje,{consultar}={}){
  if(!montaje||typeof consultar!=="function")throw TypeError("Inventario fixture sin lector certificado.");
  const el=(tag,texto)=>{const n=document.createElement(tag);if(texto!==undefined)n.textContent=texto;return n;};
  const panel=el("details"),titulo=el("summary","Almacenamiento del proyecto (laboratorio)"),
    nota=el("p","Sólo archivos guardados y objetos inmutables de esta copia; no incluye borradores, APK ni claves. La papelera y los objetos sin referencia actual no liberan espacio automáticamente."),
    estado=el("p"),lista=el("dl"),actualizar=el("button","Actualizar inventario");
  panel.className="cuota-fixture";actualizar.type="button";estado.setAttribute("role","status");
  panel.append(titulo,nota,estado,lista,actualizar);montaje.append(panel);
  const listener=new AbortController(),{signal}=listener;let turno=0,desmontado=false;
  const numero=n=>{if(!Number.isSafeInteger(n)||n<0)throw Error("Inventario no verificable.");return n.toLocaleString("es");};
  const cuenta=x=>numero(x.objetos)+" objetos · "+numero(x.bytes)+" B";
  function filas(foto){
    if(!foto||foto.permiteEliminar!==false)throw Error("Inventario no verificable.");
    const p=foto.proyecto,g=foto.global;
    return [["Revisión guardada",numero(foto.revision)],["Archivos activos",cuenta(p.activos)],
      ["Retenidos por el historial",cuenta(p.journal)],["Sin referencia actual",cuenta(p.sinReferenciaActual)],
      ["Total de la copia",cuenta(p.total)],["Recibos del historial",numero(p.journals)],
      ["Límite compartido del laboratorio",numero(g.bytes)+" / "+numero(g.limiteBytes)+" B · "+numero(g.objetos)+" / "+numero(g.limiteObjetos)+" objetos"],
      ["Recibos compartidos",numero(g.journals)+" / "+numero(g.limiteJournals)]];
  }
  async function cargar(){
    if(!panel.open||desmontado)return;
    const n=++turno;actualizar.disabled=true;lista.replaceChildren();estado.textContent="Verificando inventario…";
    try{
      const datos=filas(await consultar());
      if(desmontado||n!==turno||!panel.open)return;
      lista.replaceChildren(...datos.flatMap(([k,v])=>[el("dt",k),el("dd",v)]));
      estado.textContent="Inventario verificado. Ningún dato se ha eliminado.";
    }catch{if(!desmontado&&n===turno&&panel.open)estado.textContent="No se pudo verificar el inventario. Vuelve a intentar o reabre esta copia.";}
    finally{if(!desmontado&&n===turno)actualizar.disabled=false;}
  }
  actualizar.addEventListener("click",()=>void cargar(),{signal});
  panel.addEventListener("toggle",()=>{if(!panel.open){++turno;lista.replaceChildren();estado.textContent="";actualizar.disabled=false;}else void cargar();},{signal});
  return Object.freeze({dispose(){desmontado=true;++turno;listener.abort();panel.remove();}});
}
