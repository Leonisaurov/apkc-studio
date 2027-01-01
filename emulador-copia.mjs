import { abrirHospedadorCopia } from "./hospedador-copia.mjs";
import { leerApkCompiladoDeCopia } from "./build-copia-opfs.mjs";
import { crearTransporteAndroidStudio } from "./android-transporte-studio.mjs";
import { montarSuperficieAndroid } from "./android-superficie.mjs";
import { crearDisenoAndroid } from "./android-diseno/index.mjs";
import { leerZip } from "./proyecto.js";
import { listarMetodosDex } from "./metodos-dex.mjs";
import * as render from "./vista-previa.js";

const {oyenteEnPunto} = crearDisenoAndroid(render,{pantalla:{x:0,y:0,ancho:360,alto:640}});

// Cada apertura tiene su propio Worker y montaje. Nunca se le entrega el
// directorio del proyecto, el registro de APK, los SDK ni las claves.
function transporteDeCopia(id,paquete,obtenerReferencia) {
  let abierto=null;
  async function datosDelUltimoApk() {
    const referencia=await obtenerReferencia();
    if(!referencia)throw Error("No hay un APK verificado para esta copia.");
    const blob=await leerApkCompiladoDeCopia(id,referencia);
    const apk=new Uint8Array(await blob.arrayBuffer());
    const entradas=await leerZip(apk);
    const dexes=entradas.filter(e=>!e.dir&&/^classes(?:[2-9]|[1-9][0-9]+)?\.dex$/.test(e.ruta));
    if(!dexes.length||dexes.length>32)throw Error("No se pudo identificar el DEX de la APK verificada.");
    const porFirma=new Map();
    for(const entrada of dexes) {
      const dex=Uint8Array.from(entrada.datos);
      for(const firma of listarMetodosDex(dex,paquete)) {
        if(porFirma.has(firma))throw Error("La APK declara dos veces un método para HotSwap.");
        porFirma.set(firma,dex);
      }
    }
    return {revision:String(referencia.publicacion||""),apk,porFirma};
  }
  const limpiar=async m=>{
    m?.worker?.cerrar();
    if(m?.base && m.nombre) await m.base.removeEntry(m.nombre,{recursive:true}).catch(()=>{});
    if(abierto===m) abierto=null;
  };
  return {
    async abrir({sesion,referencia,signal}) {
      if(abierto) throw Error("Ya hay una sesión de esta copia.");
      const m={sesion,signal}; abierto=m;
      m.apertura=(async()=>{
        try {
          const apk=await leerApkCompiladoDeCopia(id,referencia);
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
          const modelo=await m.transporte.abrir({sesion,referencia:{ruta:"/app.apk"},signal});
          if(modelo.paquete!==paquete) throw Error("La APK no coincide con el proyecto.");
          return modelo;
        } catch(e) { await limpiar(m); throw e; }
      })();
      return m.apertura;
    },
    async obtenerMetodosIntercambio({sesion}) {
      const m=abierto;
      if(!m||m.sesion!==sesion||m.signal.aborted)throw Error("La sesión Android ya no está activa.");
      const datos=await datosDelUltimoApk();
      if(!datos.revision)throw Error("El APK no tiene una revisión persistida.");
      m.hotSwap=datos;
      return {revision:datos.revision,metodos:[...datos.porFirma.keys()]};
    },
    async orden(o) {
      if(abierto?.sesion!==o.sesion || !abierto.transporte) throw Error("La sesión de la copia no está activa.");
      if(o.accion==="intercambiar") {
        const referencia=await obtenerReferencia();
        const revision=String(referencia?.publicacion||"");
        let datos=abierto.hotSwap;
        if(!datos||datos.revision!==revision)datos=await datosDelUltimoApk();
        if(!revision||datos.revision!==revision||!datos.porFirma.has(o.datos?.firma))
          throw Error("El build cambió o el método ya no pertenece al APK verificado.");
        const respuesta=await abierto.transporte.orden({
          ...o,
          datos:{firma:o.datos.firma,dex:datos.porFirma.get(o.datos.firma),apk:datos.apk},
        });
        abierto.hotSwap=null;
        return respuesta;
      }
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

export function montarEmuladorCopia(root,id,paquete,obtenerReferencia,compilarIntercambio) {
  const transporte=transporteDeCopia(id,paquete,obtenerReferencia);
  return montarSuperficieAndroid(root,{
    clave:"copia-"+id,
    transporte,
    obtenerReferencia,
    obtenerMetodosIntercambio:datos=>transporte.obtenerMetodosIntercambio(datos),
    compilarIntercambio,
    pintar:(c,m,t)=>render.pintarModelo(c,render.modeloConMinimos(m),t),
    vistaEnPunto:(d,x,y)=>{
      if(!d?.valida || d.modelo?.dialogoVista || d.modelo?.ejecucion?.menu?.abierto)return null;
      const arriba=d.decor?.arriba||0, abajo=d.decor?.abajo||0;
      if(y<arriba || y>=d.alto-abajo)return null;
      return oyenteEnPunto(d.modelo,d.ancho,d.alto,x,y-arriba)?.idRef??null;
    },
  });
}
