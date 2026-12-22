import {perfilInvitadoValido,modeloConfirmaPerfil} from "./perfil-invitado.mjs";
import {preflightPerfilStudio} from "./preflight-perfil-studio.mjs";
import { abrirHospedadorCopia } from "./hospedador-copia.mjs";
import { leerApkCompiladoDeCopia } from "./build-copia-opfs.mjs";
import { crearTransporteAndroidStudio } from "./android-transporte-studio.mjs";
import { montarSuperficieAndroid } from "./android-superficie.mjs";
import {crearControlPermisosSimulados} from "./permisos-simulados.mjs";
import {crearMenuApp} from "./menu-app.js";
import { crearDisenoAndroid } from "./android-diseno/index.mjs";
import * as render from "./vista-previa.js";

const {oyenteEnPunto} = crearDisenoAndroid(render,{pantalla:{x:0,y:0,ancho:360,alto:640}});

// Cada apertura tiene su propio Worker y montaje. Nunca se le entrega el
// directorio del proyecto, el registro de APK, los SDK ni las claves.
function transporteDeCopia(leerApk,paqueteEsperado) {
  let abierto=null;
  const preparados=new WeakMap();
  const sha=async blob=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer())),b=>b.toString(16).padStart(2,"0")).join("");
  async function prepararPerfil({referencia,perfil,sesion,modelo,signal}){
    const m=abierto;
    if(!perfilInvitadoValido(perfil)||!m||m.sesion!==sesion||m.modelo!==modelo||
        modelo?.configuracion?.locale!=="default"||m.referencia!==referencia &&
        m.huella!==(referencia?.sha256??referencia?.referencia?.sha256))throw Error("La sesión activa cambió.");
    const blob=m.apk,huella=await sha(blob);
    signal.throwIfAborted();
    if(abierto!==m||m.modelo!==modelo||huella!==m.huella)throw Error("Los bytes activos cambiaron.");
    await preflightPerfilStudio(blob,perfil,modelo.paquete,signal);
    signal.throwIfAborted();
    if(abierto!==m||m.modelo!==modelo)throw Error("La sesión activa cambió.");
    const prueba=Object.freeze({});
    preparados.set(prueba,{blob,huella,perfil,paquete:modelo.paquete});
    return Object.freeze({...referencia,blob,sha256:huella,perfil,prueba});
  }
  const limpiar=async m=>{
    m?.worker?.cerrar();
    if(m?.base && m.nombre) await m.base.removeEntry(m.nombre,{recursive:true}).catch(()=>{});
    if(abierto===m) abierto=null;
  };
  const transporte={
    async abrir({sesion,referencia,signal}) {
      if(abierto) throw Error("Ya hay una sesión de esta copia.");
      const m={sesion}; abierto=m;
      m.apertura=(async()=>{
        try {
          const perfil=referencia?.perfil??"",prueba=referencia?.prueba?preparados.get(referencia.prueba):null;
          if(!perfilInvitadoValido(perfil)||perfil&&referencia?.locale||
             (perfil||referencia?.prueba)&&(!prueba||prueba.perfil!==perfil))
            throw Error("Perfil sin comprobación de los mismos bytes.");
          const apk=prueba?.blob??await leerApk(referencia);
          if(!(apk instanceof Blob)||!apk.size)throw Error("APK sin bytes.");
          m.apk=apk;m.huella=await sha(apk);m.referencia=referencia;
          const esperado=referencia?.sha256??referencia?.referencia?.sha256;
          if(esperado&&esperado!==m.huella||prueba&&prueba.huella!==m.huella)throw Error("SHA-256 de APK distinto.");
          signal.throwIfAborted();
          const root=await navigator.storage.getDirectory();
          m.base=await root.getDirectoryHandle("emuladores-temporales",{create:true});
          const nombre=crypto.randomUUID();
          const carpeta=await m.base.getDirectoryHandle(nombre,{create:true});
          m.nombre=nombre;
          const f=await carpeta.getFileHandle("app.apk",{create:true});
          const w=await f.createWritable();
          try { await w.write(apk); await w.close(); }
          catch(e) { await w.abort().catch(()=>{}); throw e; }
          signal.throwIfAborted();
          m.worker=abrirHospedadorCopia({android:true});
          const {enviar}=m.worker;
          if((await enviar({tipo:"raiz",raiz:carpeta})).tipo!=="raiz-recibida")
            throw Error("No se pudo montar la APK.");
          signal.throwIfAborted();
          m.transporte=crearTransporteAndroidStudio({enviar,modeloDeSalida:render.modeloDeSalida});
          const modelo=await m.transporte.abrir({sesion,referencia:{ruta:"/app.apk",locale:referencia?.locale,perfil},signal});
          const paquete=paqueteEsperado?.(referencia);
          if((paquete&&modelo.paquete!==paquete)||(prueba&&modelo.paquete!==prueba.paquete)) throw Error("La APK no coincide con la identidad esperada.");
          if(prueba&&!referencia?.locale&&!modeloConfirmaPerfil(modelo,perfil))throw Error("El invitado no confirmó el perfil.");
          m.modelo=modelo;return modelo;
        } catch(e) { await limpiar(m); throw e; }
      })();
      return m.apertura;
    },
    async orden(o) {
      if(abierto?.sesion!==o.sesion || !abierto.transporte) throw Error("La sesión de la copia no está activa.");
      const m=abierto,modelo=await m.transporte.orden(o);
      if(abierto===m)m.modelo=modelo;
      return modelo;
    },
    // Worker y montaje exclusivos: al cerrar se puede terminar directamente,
    // incluso si la app no llegó a responder. No se reutiliza su concesión.
    async cerrar({sesion}) {
      if(abierto?.sesion===sesion) {
        const m=abierto;
        m.worker?.cerrar();
        // Una apertura cancelada puede estar todavía creando el montaje.
        // El AbortSignal hace que esa apertura se limpie al terminar su E/S.
        await m.apertura.catch(()=>{});
        if(abierto===m) await limpiar(m);
      }
    },
  };
  return {transporte,prepararPerfil};
}

export function montarEmuladorApk(root,{clave,leerApk,paqueteEsperado,obtenerReferencia}) {
  const {transporte,prepararPerfil}=transporteDeCopia(leerApk,paqueteEsperado);
  return montarSuperficieAndroid(root,{
    clave,locale:true,
    transporte,prepararPerfil,
    obtenerReferencia,
    referenciaReinicio:r=>r&&typeof r==="object"?Object.freeze({...r}):r,
    pantallaCompleta:true,
    edicionTexto:true,
    dialogos:true,
    adaptarMenu:crearMenuApp,
    adaptarPermisos:crearControlPermisosSimulados,
    pintar:(c,m,t)=>render.pintarModelo(c,render.modeloConMinimos(m),t),
    vistaEnPunto:(d,x,y)=>{
      if(!d?.valida || d.modelo?.dialogoVista || d.modelo?.ejecucion?.menu?.abierto)return null;
      const arriba=d.decor?.arriba||0, abajo=d.decor?.abajo||0;
      if(y<arriba || y>=d.alto-abajo)return null;
      return oyenteEnPunto(d.modelo,d.ancho,d.alto,x,y-arriba,d.desplazamiento||0,0,d.rects)?.idRef??null;
    },
  });
}

export function montarEmuladorCopia(root,id,paquete,obtenerReferencia) {
  return montarEmuladorApk(root,{clave:"copia-"+id,obtenerReferencia,
    leerApk:referencia=>leerApkCompiladoDeCopia(id,referencia),paqueteEsperado:()=>paquete});
}
