// Proyección del almacenamiento real. No crea otro registro, ni cambia el
// paquete activo del emulador ni la política de reinstalación de Android.
import { listarProyectosEditables, leerContextoProyectoEditable } from "./proyecto-editable-opfs.mjs";
import { recuperarApkVerificado } from "./apk-copia-registro.mjs";
import { listar as listarInstaladas, rutaDentroDe } from "./instaladas.js";
import { SESION_INSTALADAS, conBloqueoInstaladas } from "./instaladas-sesion.js";
import { hashSha256 } from "./ultima-apk.js";

const sha=/^[0-9a-f]{64}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const tipo="application/vnd.android.package-archive";
const texto=s=>typeof s==="string"?s.slice(0,256):"";
const bytesValidos=n=>Number.isSafeInteger(n)&&n>0;
const valido=f=>sha.test(f?.sha256??"")&&bytesValidos(f?.bytes);
const abortar=signal=>signal?.throwIfAborted();
const errorCambio=()=>Error("El APK seleccionado ya no coincide. Actualiza el inventario.");
const orden=(a,b)=>a.localeCompare(b,"es");
function fuenteCopia(contexto, referencia){
  if(!contexto||!valido(referencia)||!UUID.test(contexto.identidad?.id??"")||
     referencia.proyecto!==contexto.identidad.id||!UUID.test(referencia.publicacion??"")||
     referencia.ruta!==contexto.ultimaApk)throw errorCambio();
  return Object.freeze({
    tipo:"compilacion", id:contexto.identidad.id, publicacion:referencia.publicacion,
    nombre:texto(contexto.identidad.nombre), paquete:texto(contexto.identidad.package),
    sha256:referencia.sha256,bytes:referencia.bytes,sdk:texto(referencia.sdk),
    revisionProyecto:texto(referencia.revisionProyecto),
  });
}
function fuenteInstalada(ficha){
  if(!valido(ficha)||typeof ficha.ruta!=="string"||!ficha.ruta||!texto(ficha.paquete))
    throw errorCambio();
  return Object.freeze({
    tipo:"instalada", id:ficha.ruta, nombre:texto(ficha.nombre),
    paquete:texto(ficha.paquete), actividad:texto(ficha.actividad),
    origen:texto(ficha.origen), sha256:ficha.sha256, bytes:ficha.bytes,
  });
}
// La identidad es SHA completo, no paquete o file name. El mismo artefacto
// puede tener varias procedencias. Metadatos no verificados o discrepantes no
// se escogen arbitrariamente como nombre oficial de la APK.
export function agruparApks(fuentes){
  const mapa=new Map();
  for(const f of fuentes){
    if(!valido(f)||!["compilacion","instalada","importada"].includes(f.tipo))throw errorCambio();
    let fila=mapa.get(f.sha256);
    if(!fila){fila={sha256:f.sha256,bytes:f.bytes,fuentes:[]};mapa.set(f.sha256,fila);}
    if(fila.bytes!==f.bytes)throw Error("El mismo SHA tiene tamaños discrepantes.");
    if(!fila.fuentes.some(v=>v.tipo===f.tipo&&v.id===f.id&&v.publicacion===f.publicacion))
      fila.fuentes.push(Object.freeze({...f}));
  }
  return Object.freeze([...mapa.values()].map(f=>{
    const paquetes=[...new Set(f.fuentes.filter(s=>s.origen!=="nombre-de-fichero").map(s=>s.paquete).filter(Boolean))];
    return Object.freeze({...f,paquete:paquetes.length===1?paquetes[0]:null,
      conflictoMetadatos:paquetes.length>1,fuentes:Object.freeze(f.fuentes.slice())});
  }).sort((a,b)=>orden(a.paquete??"",b.paquete??"")||orden(a.sha256,b.sha256)));
}

export function crearInventarioApksCopia({
  proyectos=listarProyectosEditables, contexto=leerContextoProyectoEditable,
  recuperar=recuperarApkVerificado, locks=globalThis.navigator?.locks,
  instaladas=null, biblioteca=null, listarRegistro=listarInstaladas, hash=hashSha256,
}={}){
  // El anfitrión antiguo comparte su hospedador de OPFS. El nuevo editor
  // puede omitirlo en vez de confundir el registro ausente con una lista vacía.
  const sesion=()=>typeof instaladas?.sesion==="function"?instaladas.sesion():instaladas?.sesion??SESION_INSTALADAS();
  const bloquear=instaladas?.conBloqueo??conBloqueoInstaladas;
  async function conProyecto(id,tarea){
    if(!UUID.test(id??"")||!locks?.request)throw Error("No se puede coordinar la lectura del proyecto.");
    const c=await contexto(id,{errorSiPapelera:true});
    if(!c||c.identidad.id!==id)throw errorCambio();
    return locks.request(c.candado,{mode:"shared"},async()=>{
      const vigente=await contexto(id,{errorSiPapelera:true});
      if(!vigente||vigente.candado!==c.candado||vigente.identidad.id!==id)throw errorCambio();
      return tarea(vigente);
    });
  }
  async function copiarInstalada(id,vigente,signal){
    abortar(signal);
    const respuesta=await instaladas.hospedador.leer(rutaDentroDe(id,vigente.ruta));
    if(respuesta?.tipo==="error")throw errorCambio();
    const b=respuesta?.bytes??respuesta;
    if(!(b instanceof ArrayBuffer)&&!ArrayBuffer.isView(b))throw errorCambio();
    const data=b instanceof Uint8Array?b.slice():new Uint8Array(b instanceof ArrayBuffer?b.slice(0):b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));
    if(data.byteLength!==vigente.bytes||await hash(data)!==vigente.sha256)throw errorCambio();
    abortar(signal);
    return new Blob([data],{type:tipo});
  }
  async function listar({signal}={}){
    abortar(signal);
    const fuentes=[],noDisponibles=[];
    const activos=await proyectos();
    for(const p of activos){
      abortar(signal);
      try{
        const f=await conProyecto(p.id,async c=>{
          abortar(signal);
          const r=await recuperar(c);
          return r?fuenteCopia(c,r.referencia):null;
        });
        if(f)fuentes.push(f);
      }catch{
        abortar(signal);
        noDisponibles.push(Object.freeze({tipo:"compilacion",nombre:texto(p.nombre),paquete:texto(p.paquete),motivo:"No se pudo verificar la última compilación."}));
      }
    }
    if(biblioteca){
      try{
        const dato=await biblioteca.listar({signal});
        fuentes.push(...dato.fuentes);
        for(const f of dato.noDisponibles)noDisponibles.push(Object.freeze({...f}));
      }catch{abortar(signal);noDisponibles.push(Object.freeze({tipo:"importada",motivo:"No se pudo consultar la biblioteca."}));}
    }
    let registro=instaladas?"consultado":"no conectado";
    if(instaladas){
      try{
        await bloquear(async()=>{
          const id=sesion();
          const dato=await listarRegistro({hospedador:instaladas.hospedador,sesion:id});
          abortar(signal);
          for(const f of dato.apps){
            try{
              const fuente=fuenteInstalada(f);
              await copiarInstalada(id,f,signal);
              fuentes.push(fuente);
            }catch{
              abortar(signal);
              noDisponibles.push(Object.freeze({tipo:"instalada",nombre:texto(f?.nombre),motivo:"Ficha o bytes inválidos."}));
            }
          }
          for(const f of dato.noDisponibles??[])noDisponibles.push(Object.freeze({tipo:"instalada",paquete:texto(f.paquete),motivo:texto(f.motivo)}));
        });
      }catch{
        abortar(signal);registro="no disponible";
        noDisponibles.push(Object.freeze({tipo:"instalada",motivo:"No se pudo consultar el registro compartido."}));
      }
    }
    abortar(signal);
    return Object.freeze({apks:agruparApks(fuentes),noDisponibles:Object.freeze(noDisponibles),registro});
  }
  async function leerFuente(f,{signal}={}){
    abortar(signal);
    if(!valido(f))throw errorCambio();
    let resultado;
    if(f.tipo==="compilacion"){
      resultado=await conProyecto(f.id,async c=>{
        abortar(signal);
        const r=await recuperar(c,{proyecto:f.id,publicacion:f.publicacion,sha256:f.sha256});
        if(!r||fuenteCopia(c,r.referencia).bytes!==f.bytes)throw errorCambio();
        return r.blob;
      });
    }else if(f.tipo==="importada"&&biblioteca){
      resultado=await biblioteca.leer(f,{signal});
    }else if(f.tipo==="instalada"&&instaladas){
      resultado=await bloquear(async()=>{
        const id=sesion();
        const dato=await listarRegistro({hospedador:instaladas.hospedador,sesion:id});
        const vigente=dato.apps.find(v=>v.ruta===f.id&&v.sha256===f.sha256&&v.bytes===f.bytes&&v.paquete===f.paquete);
        if(!vigente)throw errorCambio();
        return copiarInstalada(id,vigente,signal);
      });
    }else throw errorCambio();
    abortar(signal);
    if(!(resultado instanceof Blob)||resultado.size!==f.bytes||resultado.type!==tipo)throw errorCambio();
    // Nombre portátil, no ruta de almacenamiento ni nombre arbitrario de una APK.
    const prefijo=(texto(f.paquete||f.nombre?.replace(/\.apk$/i,"")).replace(/[^a-z0-9._-]/gi,"-").replace(/^[.\-]+|[.\-]+$/g,"").slice(0,80)||"app");
    return Object.freeze({blob:resultado,nombre:prefijo+"-"+f.sha256.slice(0,12)+".apk",sha256:f.sha256});
  }
  return Object.freeze({listar,leerFuente});
}
