// Palette for the UUID editor. State and effects remain in the shared command
// registry and the existing editor controls; no separate save/build path.
import { coincideAtajo, crearRegistroComandos } from "./workspace-comandos.mjs";

export function montarComandosCopia({boton,dialogo,entrada,lista,cerrar,estado,leerContexto,acciones,puerta}) {
  const registro=crearRegistroComandos(acciones,{leerContexto});
  const pistas=new Map(acciones.map(a=>[a.id,a.pista??""]));
  const atajo={tecla:"p",principal:true,mayus:true,enEditable:true};
  let sesion=null,visibles=[],activa=0;
  const inicialmente=()=>sesion && sesion.proyecto===leerContexto().proyecto;
  function pintar(){
    const q=entrada.value.trim().toLocaleLowerCase();
    visibles=registro.listar().filter(a=>(a.etiqueta+" "+pistas.get(a.id)).toLocaleLowerCase().includes(q));
    if(activa>=visibles.length)activa=0;
    lista.replaceChildren();entrada.removeAttribute("aria-activedescendant");
    if(!visibles.length){const li=document.createElement("li");li.textContent="Ningún comando coincide.";lista.append(li);return;}
    const prevista=sesion;
    for(const [i,a] of visibles.entries()){
      const li=document.createElement("li");li.setAttribute("role","presentation");
      const b=document.createElement("button");b.type="button";b.id="comando-copia-"+a.id;b.tabIndex=-1;
      b.setAttribute("role","option");b.setAttribute("aria-selected",String(i===activa));b.setAttribute("aria-disabled",String(!a.habilitado));
      b.append(document.createTextNode(a.etiqueta));const small=document.createElement("small");small.textContent=a.razon||pistas.get(a.id);b.append(small);
      b.addEventListener("click",()=>{if(b.isConnected&&lista.contains(b))void elegir(a,prevista);});li.append(b);lista.append(li);
      if(i===activa)entrada.setAttribute("aria-activedescendant",b.id);
    }
  }
  function abrir(){
    if(dialogo.open||!puerta()||document.querySelector("dialog[open]"))return false;
    const c=leerContexto();sesion={proyecto:c.proyecto,documento:c.documento,foco:document.activeElement};
    estado.textContent="";entrada.value="";activa=0;dialogo.showModal();entrada.setAttribute("aria-expanded","true");pintar();entrada.focus();return true;
  }
  function ocultar(){
    const previa=sesion;sesion=null;
    if(dialogo.open)dialogo.close();
    lista.replaceChildren();entrada.removeAttribute("aria-activedescendant");entrada.setAttribute("aria-expanded","false");
    if(previa?.foco?.isConnected)previa.foco.focus({preventScroll:true});
  }
  async function elegir(a,prevista){
    if(!prevista||sesion!==prevista||!dialogo.open||!inicialmente()||!a.habilitado)return;
    // Close first: a command may open another native dialog. The live registry
    // rechecks context/availability; stale list entries cannot act twice.
    ocultar();
    if(!puerta()||prevista.proyecto!==leerContexto().proyecto){estado.textContent="El proyecto cambió o está ocupado.";return;}
    try{const r=await registro.ejecutar(a.id,{documento:prevista.documento});if(!r.ok)estado.textContent=r.razon;}
    catch(e){estado.textContent=e?.message||"No se pudo ejecutar el comando.";}
  }
  boton.addEventListener("click",abrir);cerrar.addEventListener("click",ocultar);
  dialogo.addEventListener("cancel",e=>{e.preventDefault();ocultar();});
  entrada.addEventListener("input",()=>{activa=0;pintar();});
  entrada.addEventListener("keydown",e=>{
    if(e.defaultPrevented||e.isComposing||e.keyCode===229)return;
    if(e.key==="ArrowUp"||e.key==="ArrowDown"){
      e.preventDefault();if(!visibles.length)return;
      activa=(activa+(e.key==="ArrowDown"?1:-1)+visibles.length)%visibles.length;pintar();
      lista.querySelector('[aria-selected="true"]')?.scrollIntoView({block:"nearest"});
    }else if(e.key==="Enter"){e.preventDefault();if(visibles[activa])void elegir(visibles[activa],sesion);}
  });
  document.addEventListener("keydown",e=>{
    if(!coincideAtajo(e,atajo)||!puerta()||document.querySelector("dialog[open]")&& !dialogo.open)return;
    e.preventDefault();e.stopPropagation();dialogo.open?ocultar():abrir();
  },true);
  return Object.freeze({registro});
}
