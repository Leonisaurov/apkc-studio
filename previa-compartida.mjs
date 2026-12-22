import {montarSuperficieAndroid} from "./android-superficie.mjs";
import {hospedador} from "./pestana.js";
import {modeloConMinimos,pintarModelo} from "./vista-previa.js";
import {oyenteEnPunto} from "./previa-panel.js";
import {EVENTO_VISTA} from "./vistas.js";
import {RUTA_ULTIMA_APK} from "./ultima-apk.js";

const details=document.getElementById("previa-compartida-experimental");
const root=document.getElementById("previa-compartida-montaje");
const panel=document.getElementById("vista-emulador");
const mount=montarSuperficieAndroid(root,{
  clave:"studio-compartida",
  pantallaCompleta:true,
    edicionTexto:true,
  transporte:hospedador.transporteAndroidGuardado(),
  obtenerReferencia:()=>({ruta:RUTA_ULTIMA_APK}),
  pintar:(canvas,modelo,tam)=>pintarModelo(canvas,modeloConMinimos(modelo),tam),
  vistaEnPunto:(d,x,y)=>{
    if(!d?.valida||d.modelo?.dialogoVista||d.modelo?.ejecucion?.menu?.abierto) return null;
    const arriba=d.decor?.arriba||0, abajo=d.decor?.abajo||0;
    if(y<arriba||y>=d.alto-abajo) return null;
    return oyenteEnPunto(d.modelo,d.ancho,d.alto,x,y-arriba,d.desplazamiento||0,0,d.rects)?.idRef??null;
  },
});
const visible=()=>mount.visible(details.open&&!panel.hidden&&!document.hidden&&document.body.dataset.vista==="vista");
details.addEventListener("toggle",visible);
document.addEventListener(EVENTO_VISTA,visible);
document.addEventListener("visibilitychange",visible);
new MutationObserver(visible).observe(panel,{attributes:true,attributeFilter:["hidden"]});
visible();
