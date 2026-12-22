import {indexarEsquemaCodigo} from "./esquema-codigo-copia.mjs";

export function montarEsquemaCopia({boton,dialogo,lista,estado,cerrar,pareja,obtener,ir}) {
  let foto=null, salto=null, navegando=false;
  function valido() {
    const actual=obtener();
    return foto && actual?.ruta===foto.ruta && actual.texto===foto.texto;
  }
  function activar(inicio,fin) {
    if(!valido()) {
      estado.textContent="El archivo cambió. Cierra la estructura y vuelve a abrirla.";
      lista.replaceChildren();pareja.hidden=true;
      return;
    }
    navegando=true;dialogo.close();ir(inicio,fin);
  }
  function pintar(s) {
    const indice=indexarEsquemaCodigo(s.texto,s.ruta);
    estado.textContent=indice.simbolos.length+" elementos"+
      (indice.truncado ? " · Análisis limitado por tamaño o sintaxis." : ".");
    const frag=document.createDocumentFragment();
    for(const x of indice.simbolos) {
      const item=document.createElement("li"), fila=document.createElement("button");
      fila.type="button";fila.style.marginInlineStart=Math.min(5,x.nivel)*.6+"rem";
      fila.textContent=x.nombre+" · "+x.tipo+" · línea "+x.linea;
      fila.addEventListener("click",()=>activar(x.inicio,x.inicio+x.nombre.length));
      item.append(fila);frag.append(item);
    }
    lista.replaceChildren(frag);
    const cerca=indice.parejas.has(s.cursor) ? s.cursor : s.cursor-1;
    salto=indice.parejas.get(cerca);
    pareja.hidden=salto===undefined;
    if(salto!==undefined)pareja.textContent="Ir al delimitador correspondiente · línea "+
      s.texto.slice(0,salto).split("\n").length;
  }
  boton.addEventListener("click",()=>{
    if (boton.disabled || document.querySelector("dialog[open]"))return;
    foto=obtener();
    if(!foto)return;
    navegando=false;
    pintar(foto);
    dialogo.showModal();
  });
  pareja.addEventListener("click",()=>{if(salto!==undefined)activar(salto,salto+1);});
  cerrar.addEventListener("click",()=>dialogo.close());
  dialogo.addEventListener("close",()=>{
    if(dialogo.open)return;
    foto=null; salto=null; lista.replaceChildren();
    if(!navegando && !boton.disabled)boton.focus({preventScroll:true});
  });
  return Object.freeze({actualizar(){
    boton.disabled=!obtener();
    if(dialogo.open && !valido()) {
      estado.textContent="El archivo cambió. Cierra la estructura y vuelve a abrirla.";
      lista.replaceChildren();pareja.hidden=true;
    }
  }});
}
