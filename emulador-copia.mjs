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
  const limpiar=async m=>{
    m?.worker?.cerrar();
    if(m?.base && m.nombre) await m.base.removeEntry(m.nombre,{recursive:true}).catch(()=>{});
    if(abierto===m) abierto=null;
  };
  return {
    async abrir({sesion,referencia,signal}) {
      if(abierto) throw Error("Ya hay una sesión de esta copia.");
      const m={sesion}; abierto=m;
      m.apertura=(async()=>{
        try {
          const apk=await leerApk(referencia);
          if(!(apk instanceof Blob)||!apk.size)throw Error("APK sin bytes.");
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
          const modelo=await m.transporte.abrir({sesion,referencia:{ruta:"/app.apk",locale:referencia?.locale},signal});
          const paquete=paqueteEsperado?.(referencia);
          if(paquete&&modelo.paquete!==paquete) throw Error("La APK no coincide con la identidad esperada.");
          return modelo;
        } catch(e) { await limpiar(m); throw e; }
      })();
      return m.apertura;
    },
    orden(o) {
      if(abierto?.sesion!==o.sesion || !abierto.transporte) throw Error("La sesión de la copia no está activa.");
      return abierto.transporte.orden(o);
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
}

export function montarEmuladorApk(root,{clave,leerApk,paqueteEsperado,obtenerReferencia}) {
  return montarSuperficieAndroid(root,{
    clave,locale:true,
    transporte:transporteDeCopia(leerApk,paqueteEsperado),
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
