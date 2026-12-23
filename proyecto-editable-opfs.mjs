// Materialización de un proyecto independiente, sin arrancar ni reconfigurar el editor actual.
// La copia fuente y /proyecto nunca son destinos, ni siquiera ante un reintento.
import { abrirRegistroCopias, obtenerCopiaLista } from "./copia-proyecto-legacy.mjs";
import { crearIdentidadProyecto, rutasProyecto, RAIZ_PROYECTOS, validarIdentidadProyecto, actualizarIdentidadProyecto } from "./almacen-proyectos.mjs";
import { leerCopiaVerificada } from "./migracion-proyectos.mjs";
import { abrirLecturaDeProyecto } from "./lectura-proyecto-opfs.mjs";

import { buildProject } from "./app.js";
import { PLATAFORMAS_SDK, CATALOGO_SDK } from "./catalogo-sdk.mjs";
import { crearLectorSdkProyecto } from "./gestor-sdk.mjs";
import { nivelesSdkManifiesto, validarCompileSdkManifiesto, mismoAjusteCompileSdk } from "./compile-sdk-proyecto.mjs";
import { leerProyectoZip, validarManifiestoFuentes, excluirFuenteZip, rutaDeFuentesZip, MAX_BYTES, MAX_NODOS } from "./zip-fuentes.mjs";

import {RUTA_LOCK_DEPS,planificarEscrituraLock} from "./inventario-dependencias-copia.mjs";
import {revalidarActivacionDependencias} from "./plan-activacion-dependencias.mjs";
import {nombreCanalProyecto} from "./documentos-proyecto.mjs";
import {sha256Hex} from "./planes-dependencias.js";
import {conPresenciaOperacion,conPresenciaExclusivaAdquirida} from "./presencia-editor-renombre.mjs";

const DB = "apkc-studio-proyectos-editables", TABLA = "proyectos";
export const CANAL_PROYECTOS_EDITABLES = "apkc-studio:proyectos-editables-v1";
const ordenValido = n => Number.isSafeInteger(n) && n > 0 ? n : 0;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function error(codigo, texto) { return Object.assign(new Error(texto), {codigo}); }
const errorPapelera=()=>error("EDITABLE_PAPELERA","El proyecto está en la papelera. Restáuralo desde Inicio.");
function valida(registro) {
  const identidad = validarIdentidadProyecto(registro?.identidad);
  if (registro?.version !== 1 || typeof registro.origen !== "string" || !UUID.test(registro.origen) || identidad.id === registro.origen ||
      identidad.root !== RAIZ_PROYECTOS + "/" + identidad.id ||
      typeof registro.huella !== "string" || !/^[a-f0-9]{64}$/.test(registro.huella) || !["pendiente", "listo"].includes(registro.estado) ||
      (registro.revisionPapelera!==undefined &&
        (!Number.isSafeInteger(registro.revisionPapelera) || registro.revisionPapelera<0)) ||
      (registro.revisionSdk!==undefined &&
        (!Number.isSafeInteger(registro.revisionSdk) || registro.revisionSdk<0))) {
    throw error("EDITABLE_INVALIDO", "Registro de proyecto editable inválido.");
  }
  return Object.freeze({version:1, origen:registro.origen, huella:registro.huella, estado:registro.estado, revisionPapelera:registro.revisionPapelera??0, revisionSdk:registro.revisionSdk??0, ordenApertura:ordenValido(registro.ordenApertura), identidad});
}

async function abrirRegistro(idb) {
  return new Promise((resolve, reject) => {
    const r = idb.open(DB, 1);
    let bloqueado = false;
    r.onblocked = () => { bloqueado = true; reject(error("EDITABLE_OCUPADO", "Otra pestaña está actualizando proyectos.")); };
    r.onerror = () => reject(r.error);
    r.onupgradeneeded = () => {
      if (bloqueado) { r.transaction.abort(); return; }
      const tabla = r.result.createObjectStore(TABLA,{keyPath:"origen"});
      tabla.createIndex("proyecto","identidad.id",{unique:true});
    };
    r.onsuccess = () => {
      if (bloqueado) r.result.close();
      else {
        r.result.onversionchange = () => r.result.close();
        resolve(r.result);
      }
    };
  });
}

// Confirmar estrictamente la transacción, no el evento success de la petición.
function peticion(db, modo, ejecutar, signal) {
  return new Promise((resolve,reject)=>{
    signal?.throwIfAborted();
    const tx = modo === "readwrite" ? db.transaction(TABLA,modo,{durability:"strict"}) : db.transaction(TABLA,modo);
    let p;
    const abortar=()=>{try { tx.abort(); } catch { /* la transacción ya se confirmó */ }};
    signal?.addEventListener("abort",abortar,{once:true});
    const soltar=()=>signal?.removeEventListener("abort",abortar);
    tx.oncomplete = () => { soltar(); resolve(p.result ?? null); };
    tx.onabort = () => { soltar(); reject(signal?.reason || tx.error ||
      new DOMException("No se confirmó el proyecto editable.", "AbortError")); };
    try { p = ejecutar(tx.objectStore(TABLA)); } catch (e) { reject(e); tx.abort(); }
  });
}

function contexto(identidad,revisionSdk=0) {
  const rutas = rutasProyecto(identidad);
  const id = identidad.id, raiz = rutas.raiz, estado = "/estado-proyectos/" + id;
  return Object.freeze({
    identidad, rutas, revisionSdk,
    candado: "apkc-studio:" + raiz,
    generacion: "apkc-studio:generacion-proyecto-v1:" + id,
    documento: raiz,
    ajustesSdk: "apkc-studio:sdk:" + id,
    ultimaApk: estado + "/ultimo.apk",
    ultimaApkMeta: estado + "/ultimo.json",
  });
}

async function subdirectorio(padre, nombre, opciones) {
  try { return await padre.getDirectoryHandle(nombre, opciones); }
  catch (e) {
    if (e.name === "TypeMismatchError") throw error("EDITABLE_CONFLICTO", "La ruta del proyecto está ocupada por un archivo.");
    throw e;
  }
}

function iguales(a,b) {
  return a.length === b.length && a.every((v,i)=>v===b[i]);
}

// Se verifica el subárbol completo por entrada, no solo el manifiesto. En una reserva retomada
// se conservan archivos completos previos. Ningún archivo distinto se trunca o se sobreescribe.
async function materializar(dir, raiz, entradas, signal) {
  signal?.throwIfAborted();
  const esperado = new Map(entradas.map(([k,v])=>[k.endsWith("/")? k.slice(0,-1):k,{dir:k.endsWith("/"),bytes:v}]));
  const leer = abrirLecturaDeProyecto(raiz,dir);
  async function verificar(completa) {
    await leer.refrescar(raiz);
    const actuales = leer.arbol().nodos.slice(1);
    if (completa && actuales.length !== esperado.size) throw error("EDITABLE_CAMBIO","La copia editable no quedó completa.");
    const presentes = new Set();
    for (const n of actuales) {
      signal?.throwIfAborted();
      const rel = n.ruta.slice(raiz.length+1), e = esperado.get(rel);
      if (!e || e.dir !== n.dir || (!n.dir && !iguales(new Uint8Array((await leer.leer(n.ruta)).bytes),e.bytes))) {
        throw error("EDITABLE_CONFLICTO","El destino contiene datos distintos. No se sobrescribieron.");
      }
      presentes.add(rel);
    }
    return presentes;
  }
  const presentes = await verificar(false);
  for (const [ruta,e] of esperado) {
    signal?.throwIfAborted();
    if (presentes.has(ruta)) continue;
    const segmentos = ruta.split("/");
    let padre = dir;
    for (const s of segmentos.slice(0,-1)) padre = await subdirectorio(padre,s,{create:true});
    const nombre = segmentos.at(-1);
    if (e.dir) { await subdirectorio(padre,nombre,{create:true}); continue; }
    // No abrir escritura si apareció otro archivo desde la última comprobación.
    try {
      await padre.getFileHandle(nombre);
      throw error("EDITABLE_CONFLICTO","Apareció un archivo en el destino. No se sobrescribió.");
    } catch (e) { if (e.name !== "NotFoundError") throw e; }
    const f = await padre.getFileHandle(nombre,{create:true});
    const w = await f.createWritable();
    try { await w.write(e.bytes); await w.close(); }
    catch (e) { try { await w.abort(); } catch { /* cierre o aborto ya procesado */ } throw e; }
  }
  await verificar(true);
}

export async function prepararProyectoEditable(idCopia, {
  nombre, reemplazarReserva, indexedDB = globalThis.indexedDB, storage = globalThis.navigator?.storage,
  locks = globalThis.navigator?.locks, generarId,
} = {}) {
  if (typeof idCopia !== "string" || !UUID.test(idCopia)) throw error("EDITABLE_ID", "Identificador de copia inválido.");
  if (!locks?.request || !storage?.getDirectory || !indexedDB) throw error("EDITABLE_NAVEGADOR", "Este navegador no puede preparar un proyecto separado.");
  // Dos pestañas que abren la misma instantánea reutilizan el mismo destino. Copias distintas
  // no comparten candado. Esta operación no usa el candado (ni el árbol) del proyecto legacy.
  return locks.request("apkc-studio:crear-editable:" + idCopia, async()=>{
    const copias = await abrirRegistroCopias({indexedDB});
    let db;
    try {
      const fuente = await obtenerCopiaLista(copias,idCopia);
      db = await abrirRegistro(indexedDB);
      let fila = await peticion(db,"readonly",t=>t.get(idCopia));
      if (fila) {
        fila = valida(fila);
        if (fila.revisionPapelera%2) throw errorPapelera();
        if (fila.huella !== fuente.huella) throw error("EDITABLE_ORIGEN", "La copia de origen ya no coincide.");
      }
      // Una elección expresa puede apartar una reserva incompleta. El UUID exacto
      // evita que una decisión vieja reemplace un reintento o un proyecto ya listo.
      const reintento = reemplazarReserva !== undefined;
      if (reintento && (fila?.estado !== "pendiente" || fila.identidad.id !== reemplazarReserva)) {
        throw error("EDITABLE_RESERVA_CAMBIO","La reserva ya cambió. No se sustituyó.");
      }
      const opfs = await storage.getDirectory();
      const proyectos = await subdirectorio(opfs, RAIZ_PROYECTOS.slice(1));
      if (fila?.estado === "listo") {
        // Un proyecto listo puede haber sido editado; nunca se compara ni se reescribe.
        await subdirectorio(proyectos,fila.identidad.id);
        return contexto(fila.identidad,fila.revisionSdk);
      }
      const origen = await subdirectorio(proyectos,idCopia);
      const entradas = (await leerCopiaVerificada({
        fs:abrirLecturaDeProyecto(fuente.identidad.root,origen),
        identidad:fuente.identidad, huella:fuente.huella,
      })).filter(([ruta])=>ruta !== "build" && !ruta.startsWith("build/"));

      const nueva = !fila || reintento;
      if (nueva) {
        const src = fuente.identidad;
        const identidad = crearIdentidadProyecto({
          nombre:nombre ?? fila?.identidad.nombre ?? src.nombre.slice(0,110) + " (edición)",
          package:src.package, build:src.build,
        },{generarId});
        if (reintento && identidad.id === reemplazarReserva) throw error("EDITABLE_OCUPADO","Se necesita otro identificador.");
        fila = valida({version:1, origen:idCopia, huella:fuente.huella, estado:"pendiente", identidad});
      }
      const id = fila.identidad.id;
      return await locks.request("apkc-studio:" + fila.identidad.root, async()=>{
        if (nueva) {
          try {
            await subdirectorio(proyectos,id);
            throw error("EDITABLE_OCUPADO", "El identificador del proyecto ya tiene un directorio.");
          } catch (e) { if (e.name !== "NotFoundError") throw e; }
          await peticion(db,"readwrite",t=>reintento ? t.put(fila) : t.add(fila));
        }
        try {
          const destino = await subdirectorio(proyectos,id,{create:true});
          await materializar(destino,fila.identidad.root,entradas);
          await peticion(db,"readwrite",t=>t.put({...fila,estado:"listo"}));
          return contexto(fila.identidad,fila.revisionSdk);
        } catch (causa) {
          // La UI futura puede pedir otra confirmación contra este UUID exacto. No se
          // debe adivinar a qué reserva se refiere un botón de reintento.
          throw Object.assign(error(causa.codigo || causa.name, causa.message), {reserva:id});
        }
      });
    } finally {
      copias.cerrar(); db?.close();
    }
  });
}

// Reclamo de identidad, no apertura: una reserva pendiente o en papelera
// sigue ocupando el UUID. No confundir la ausencia de carpeta OPFS con
// ausencia de registro, ni abrir un proveedor alternativo por ese motivo.
export async function leerReclamoProveedorLegacy(id,{indexedDB=globalThis.indexedDB}={}){
  if(typeof id!=="string"||!UUID.test(id)||!indexedDB?.open)
    throw error("EDITABLE_ID","No se puede verificar el UUID del proveedor legacy.");
  const db=await abrirRegistro(indexedDB);
  try{
    const fila=await peticion(db,"readonly",t=>t.index("proyecto").get(id));
    if(fila===null)return null;
    const r=valida(fila);
    if(r.identidad.id!==id)throw error("EDITABLE_INVALIDO","UUID de registro distinto.");
    return Object.freeze({identidad:r.identidad,proveedor:"opfs",versionLector:1,
      estado:r.revisionPapelera%2?"bloqueado":r.estado});
  }finally{db.close();}
}

export async function leerContextoProyectoEditable(id,{
  errorSiPapelera=false,
  indexedDB=globalThis.indexedDB, storage=globalThis.navigator?.storage,
}={}) {
  if (typeof id!=="string" || !UUID.test(id) || !indexedDB || !storage?.getDirectory) return null;
  const db = await abrirRegistro(indexedDB);
  try {
    const fila = await peticion(db,"readonly",t=>t.index("proyecto").get(id));
    if (!fila) return null;
    const r = valida(fila);
    if (r.estado!=="listo" || r.identidad.id!==id) return null;
    if (r.revisionPapelera%2) {if(errorSiPapelera)throw errorPapelera();return null;}
    const opfs = await storage.getDirectory();
    try {
      const proyectos = await subdirectorio(opfs,RAIZ_PROYECTOS.slice(1));
      await subdirectorio(proyectos,id);
    } catch (e) { if (e.name==="NotFoundError") return null; throw e; }
    return contexto(r.identidad,r.revisionSdk);
  } finally { db.close(); }
}

// Inicio solo publica nombres y enlaces. No vuelve a copiar ni activa raíces.
export async function listarProyectosEditables({
  papelera=false,
  indexedDB=globalThis.indexedDB, storage=globalThis.navigator?.storage,
}={}) {
  if (!indexedDB || !storage?.getDirectory)
    throw error("EDITABLE_NAVEGADOR","Este navegador no permite consultar proyectos guardados.");
  const db=await abrirRegistro(indexedDB);
  let filas;
  try { filas=await peticion(db,"readonly",t=>t.getAll()); }
  finally { db.close(); }
  if (!filas.length) return [];
  const opfs=await storage.getDirectory();
  let raiz;
  try { raiz=await subdirectorio(opfs,RAIZ_PROYECTOS.slice(1)); }
  catch(e) { if(e.name==="NotFoundError") return []; throw e; }
  const listos=[];
  for(const fila of filas) {
    let r;
    try { r=valida(fila); } catch { continue; } // Una fila inválida no oculta otras copias.
    if(r.estado!=="listo" || Boolean(r.revisionPapelera%2)!==papelera) continue;
    const {id,nombre,package:paquete}=r.identidad;
    try { await subdirectorio(raiz,id); }
    catch(e) { if(e.name==="NotFoundError" || e.codigo==="EDITABLE_CONFLICTO") continue; throw e; }
    listos.push({id,nombre,paquete,ordenApertura:r.ordenApertura,revisionPapelera:r.revisionPapelera});
  }
  const ordenar=new Intl.Collator("es",{numeric:true,sensitivity:"base"});
  return listos.sort((a,b)=>b.ordenApertura-a.ordenApertura || ordenar.compare(a.nombre,b.nombre) ||
    ordenar.compare(a.paquete,b.paquete) || a.id.localeCompare(b.id))
    .map(({ordenApertura,...proyecto})=>proyecto);
}

// Solo comparte solicitudes encoladas en el mismo turno, no lecturas ya
// iniciadas ni resultados previos. Las dos categorías son independientes:
// un error al verificar una carpeta de papelera no oculta proyectos activos.
export function crearLecturaProyectosPorTurno(leer=listarProyectosEditables) {
  const pendientes=new Map();
  return (papelera=false)=>{
    if(typeof papelera!=="boolean")throw new TypeError("Categoría de proyectos inválida.");
    if(pendientes.has(papelera))return pendientes.get(papelera);
    const promesa=Promise.resolve().then(()=>{
      pendientes.delete(papelera);
      return leer({papelera});
    });
    pendientes.set(papelera,promesa);
    return promesa;
  };
}

// Después de abrir el primer archivo correctamente, damos a esta raíz el
// siguiente ordinal. IDB serializa los escritores incluso entre raíces y
// pestañas; los empates de reloj y los cambios de hora no alteran el orden.
export async function registrarAperturaProyectoEditable(id) {
  const visto=await leerContextoProyectoEditable(id);
  if(!visto || !navigator.locks?.request) return false;
  const publicado=await navigator.locks.request(visto.candado,async()=>{
    const actual=await leerContextoProyectoEditable(id);
    if(!actual || actual.rutas.raiz!==visto.rutas.raiz) return false;
    const db=await abrirRegistro(indexedDB);
    try {
      return await new Promise((ok,no)=>{
        const tx=db.transaction(TABLA,"readwrite",{durability:"strict"});
        const tabla=tx.objectStore(TABLA), leer=tabla.getAll();
        let cambio=false;
        tx.oncomplete=()=>ok(cambio);
        tx.onabort=()=>no(tx.error || error("EDITABLE_ABORTADO","No se registró la apertura."));
        leer.onsuccess=()=>{
          let origen, maximo=0;
          for(const fila of leer.result) {
            let r;
            try { r=valida(fila); } catch { continue; }
            if(r.estado!=="listo")continue;
            maximo=Math.max(maximo,r.ordenApertura);
            if(!(r.revisionPapelera%2) && r.identidad.id===id && r.identidad.root===actual.rutas.raiz) origen=fila;
          }
          if(origen && maximo<Number.MAX_SAFE_INTEGER) {
            tabla.put({...origen,ordenApertura:maximo+1});
            cambio=true;
          }
        };
      });
    } finally { db.close(); }
  });
  if(publicado) notificarProyectosEditables();
  return publicado;
}

function notificarProyectosEditables() {
  if(typeof BroadcastChannel==="function") {
    // La notificación es solo una mejora de sincronización; no revierte IDB.
    try {
      const canal=new BroadcastChannel(CANAL_PROYECTOS_EDITABLES);
      try { canal.postMessage("actualizar"); } finally { canal.close(); }
    } catch { /* la próxima visita a Inicio relee el índice */ }
  }
}

// La revisión par indica un proyecto activo; una impar, papelera. El
// contador evita que un diálogo abierto antes de mover/restaurar actúe tarde.
export async function cambiarPapeleraProyectoEditable(id,{mover,revision,nombre}={}) {
  if(typeof id!=="string" || !UUID.test(id) || typeof mover!=="boolean" ||
     !Number.isSafeInteger(revision) || revision<0 || revision>=Number.MAX_SAFE_INTEGER ||
     typeof nombre!=="string" || !navigator.locks?.request ||
     Boolean(revision%2)===mover) throw error("EDITABLE_PAPELERA_CAMBIO","La selección ya no es válida.");
  await navigator.locks.request("apkc-studio:"+RAIZ_PROYECTOS+"/"+id,async()=>{
    const raiz=await subdirectorio(await navigator.storage.getDirectory(),RAIZ_PROYECTOS.slice(1));
    await subdirectorio(raiz,id);
    const db=await abrirRegistro(indexedDB);
    try {
      await new Promise((ok,no)=>{
        const tx=db.transaction(TABLA,"readwrite",{durability:"strict"});
        const tabla=tx.objectStore(TABLA), leer=tabla.index("proyecto").get(id);
        let fallo;
        tx.oncomplete=()=>ok();
        tx.onabort=()=>no(fallo || tx.error || error("EDITABLE_ABORTADO","No se guardó la papelera."));
        leer.onsuccess=()=>{
          try {
            const r=leer.result && valida(leer.result);
            if(r?.estado!=="listo" || r.identidad.id!==id ||
               r.revisionPapelera!==revision || r.identidad.nombre!==nombre)
              throw error("EDITABLE_PAPELERA_CAMBIO","El proyecto ya cambió en otra pestaña.");
            tabla.put({...leer.result,revisionPapelera:revision+1});
          } catch(e) { fallo=e;tx.abort(); }
        };
      });
    } finally { db.close(); }
  });
  notificarProyectosEditables();
}

// Compara y actualiza el nombre dentro de la misma transacción.
export async function renombrarProyectoEditable(id,nombre,nombreEsperado) {
  if (!navigator.locks?.request) throw error("EDITABLE_NAVEGADOR","Falta el candado entre pestañas.");
  const inicial=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
  const ausente=()=>error("EDITABLE_AUSENTE","El proyecto editable ya no está disponible.");
  if (!inicial) throw ausente();
  return navigator.locks.request(inicial.candado,async()=>{
    if (!await leerContextoProyectoEditable(id)) throw ausente();
    const db=await abrirRegistro(indexedDB);
    try {
      return await new Promise((ok,no)=>{
        const tx=db.transaction(TABLA,"readwrite",{durability:"strict"});
        const tabla=tx.objectStore(TABLA);
        const leer=tabla.index("proyecto").get(id);
        let identidad, fallo;
        tx.oncomplete=()=>ok(identidad);
        tx.onabort=()=>no(fallo || tx.error || error("EDITABLE_ABORTADO","No se guardó el nombre."));
        leer.onsuccess=()=>{
          try {
            if (!leer.result) throw ausente();
            const r=valida(leer.result);
            if (r.estado!=="listo" || r.revisionPapelera%2 || r.identidad.root!==inicial.rutas.raiz) throw ausente();
            if (r.identidad.nombre!==nombreEsperado)
              throw error("EDITABLE_NOMBRE_CAMBIO","Otra pestaña cambió el nombre.");
            if (typeof nombre!=="string") throw new TypeError("Se necesita un nombre.");
            identidad=actualizarIdentidadProyecto(r.identidad,{nombre});
            if (identidad.nombre===r.identidad.nombre) { identidad=r.identidad; return; }
            tabla.put({...leer.result,identidad});
          } catch(e) { fallo=e;tx.abort(); }
        };
      });
    } finally { db.close(); }
  });
}

// Ajuste independiente de compileSdk. Se comparte el candado de fuentes/build,
// y se compara la revision SDK (incluido ABA), la época de papelera y los bytes
// del manifiesto guardado. No se toca el árbol OPFS salvo para inspeccionarlo.
async function estadoCompileSdk(id,db) {
  const bruto=await peticion(db,"readonly",t=>t.index("proyecto").get(id));
  const r=bruto&&valida(bruto);
  if(!r||r.estado!=="listo"||r.identidad.id!==id)throw error("EDITABLE_AUSENTE","Proyecto editable no disponible.");
  if(r.revisionPapelera%2)throw errorPapelera();
  const raiz=await subdirectorio(await navigator.storage.getDirectory(),RAIZ_PROYECTOS.slice(1));
  const dir=await subdirectorio(raiz,id);
  const f=await (await dir.getFileHandle("AndroidManifest.xml")).getFile();
  if(f.size>MAX_BYTES)throw Error("El manifiesto supera el límite de fuentes.");
  const bytes=await f.arrayBuffer(), manifiestoSha256=await sha256Hex(bytes);
  const niveles=nivelesSdkManifiesto(new TextDecoder("utf-8",{fatal:true}).decode(bytes),r.identidad.package);
  return {r,estado:Object.freeze({id,revisionSdk:r.revisionSdk,revisionPapelera:r.revisionPapelera,
    compileSdk:r.identidad.build.compileSdk,manifiestoSha256,...niveles})};
}

export async function leerAjustesCompileSdkProyecto(id,{signal}={}) {
  signal?.throwIfAborted();
  const inicial=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
  if(!inicial||!navigator.locks?.request)throw error("EDITABLE_AUSENTE","Proyecto editable no disponible.");
  return navigator.locks.request(inicial.candado,{mode:"shared",...(signal&&{signal})},async()=>{
    const db=await abrirRegistro(indexedDB);
    try {const {estado}=await estadoCompileSdk(id,db);signal?.throwIfAborted();return estado;}
    finally{db.close();}
  });
}

// Inventario para un diálogo de compileSdk: sólo descriptores del catálogo y
// bytes canónicos verificables. No migra alias ni instala/descarga nada.
export async function listarOpcionesCompileSdkProyecto(id,{signal}={}) {
  signal?.throwIfAborted();
  const inicial=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
  if(!inicial||!navigator.locks?.request)throw error("EDITABLE_AUSENTE","Proyecto editable no disponible.");
  return navigator.locks.request(inicial.candado,{mode:"shared",...(signal&&{signal})},async()=>{
    const db=await abrirRegistro(indexedDB);
    try{
      const {estado:ajuste}=await estadoCompileSdk(id,db),opfs=await navigator.storage.getDirectory();
      const opciones=[];
      for(const ficha of CATALOGO_SDK.descriptores()){
        signal?.throwIfAborted();
        const base={descriptorId:ficha.id,api:ficha.api,proveedor:ficha.proveedor,revision:ficha.revision,
          cobertura:ficha.cobertura};
        const incluir=(estado,motivo)=>opciones.push(Object.freeze({...base,estado,motivo,seleccionable:estado==="verificado"}));
        try{validarCompileSdkManifiesto(ajuste,ficha.api);}
        catch(e){incluir("incompatible",e.message);continue;}
        let f;
        try{
          const p=CATALOGO_SDK.rutaCanonica(ficha).slice(1).split("/");
          let d=opfs;
          for(const nombre of p.slice(0,-1))d=await d.getDirectoryHandle(nombre);
          f=await (await d.getFileHandle(p.at(-1))).getFile();
          if(f.size!==ficha.bytes){incluir("invalido","El tamaño del JAR canónico no coincide.");continue;}
          const bytes=await f.arrayBuffer();
          const sha=await sha256Hex(bytes);
          signal?.throwIfAborted();
          if(bytes.byteLength!==ficha.bytes||sha!==ficha.sha256){
            incluir("invalido","La huella del JAR canónico no coincide.");continue;
          }
        }catch(e){
          signal?.throwIfAborted();
          if(e.name==="NotFoundError")incluir("faltante","SDK no instalado en su ruta canónica.");
          else if(e.name==="TypeMismatchError")incluir("invalido","La ruta canónica no contiene un archivo SDK válido.");
          else incluir("error","No se pudo consultar el JAR canónico.");
          continue;
        }
        incluir("verificado","SDK instalado y verificado por SHA-256.");
      }
      signal?.throwIfAborted();
      const actual=await estadoCompileSdk(id,db);
      if(!mismoAjusteCompileSdk(actual.estado,ajuste))throw error("EDITABLE_SDK_CAMBIO","El SDK, proyecto o manifiesto ya cambió; vuelve a consultarlo.");
      signal?.throwIfAborted();
      return Object.freeze({ajuste,opciones:Object.freeze(opciones)});
    }finally{db.close();}
  });
}

export async function cambiarCompileSdkProyecto(id,{esperado,descriptorId,signal}={}) {
  signal?.throwIfAborted();
  // Copia sin aceptar referencias mutables de quien llama mientras espera el lock.
  const token=Object.freeze({...esperado});
  if(token.id!==id)throw error("EDITABLE_SDK_CAMBIO","El ajuste no corresponde a este UUID.");
  const inicial=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
  if(!inicial||!navigator.locks?.request)throw error("EDITABLE_AUSENTE","Proyecto editable no disponible.");
  const ficha=CATALOGO_SDK.porId(descriptorId);
  if(!ficha||!PLATAFORMAS_SDK[ficha.api])throw error("EDITABLE_API","Selecciona un SDK del catálogo.");
  const resultado=await navigator.locks.request(inicial.candado,signal?{signal}:{},async()=>{
    const db=await abrirRegistro(indexedDB);
    const obsoleto=()=>error("EDITABLE_SDK_CAMBIO","El SDK, proyecto o manifiesto ya cambió; vuelve a consultarlo.");
    try {
      const {r,estado}=await estadoCompileSdk(id,db);
      if(!mismoAjusteCompileSdk(estado,token))throw obsoleto();
      validarCompileSdkManifiesto(estado,ficha.api);
      const build={compileSdk:ficha.api,minSdk:estado.minSdk,targetSdk:estado.targetSdk};
      const identidad=actualizarIdentidadProyecto(r.identidad,{build});
      // El SDK instalado se comprueba de nuevo por tamaño + SHA canónicos; ni
      // se descarga, ni se consiente, ni se utiliza un alias legacy.
      const lector=crearLectorSdkProyecto({identidad});
      await lector.leer(id,descriptorId);
      signal?.throwIfAborted();
      // Una comprobación final antes de IDB evita aceptar un manifiesto
      // sustituido por un escritor no cooperativo durante la lectura del JAR.
      const verificado=await estadoCompileSdk(id,db);
      if(!mismoAjusteCompileSdk(verificado.estado,estado))throw obsoleto();
      signal?.throwIfAborted();
      return await new Promise((ok,no)=>{
        const tx=db.transaction(TABLA,"readwrite",{durability:"strict"});
        const tabla=tx.objectStore(TABLA), leer=tabla.index("proyecto").get(id);
        let respuesta,fallo;
        const abortar=()=>{try{tx.abort();}catch{/* confirmado */}};
        signal?.addEventListener("abort",abortar,{once:true});
        const soltar=()=>signal?.removeEventListener("abort",abortar);
        tx.oncomplete=()=>{soltar();ok(respuesta);};
        tx.onabort=()=>{soltar();no(fallo||signal?.reason||tx.error||error("EDITABLE_ABORTADO","No se guardó el SDK."));};
        leer.onsuccess=()=>{
          try {
            signal?.throwIfAborted();
            const actual=leer.result&&valida(leer.result);
            if(!actual||actual.estado!=="listo"||actual.identidad.id!==id||
              actual.identidad.root!==r.identidad.root||actual.identidad.package!==r.identidad.package||
              actual.revisionPapelera!==estado.revisionPapelera||actual.revisionSdk!==estado.revisionSdk||
              actual.identidad.build.compileSdk!==estado.compileSdk)throw obsoleto();
            const cambio=Object.keys(build).some(k=>actual.identidad.build[k]!==build[k]);
            if(cambio&&actual.revisionSdk>=Number.MAX_SAFE_INTEGER)throw Error("Se agotó la revisión del SDK.");
            const revisionSdk=actual.revisionSdk+(cambio?1:0);
            const siguiente=cambio?actualizarIdentidadProyecto(actual.identidad,{build}):actual.identidad;
            if(cambio)tabla.put({...leer.result,identidad:siguiente,revisionSdk});
            respuesta=Object.freeze({cambio,identidad:siguiente,ajuste:Object.freeze({...estado,
              revisionSdk,compileSdk:ficha.api})});
          }catch(e){fallo=e;tx.abort();}
        };
      });
    }finally{db.close();}
  });
  if(resultado.cambio)notificarProyectosEditables();
  return resultado;
}

// Cada importación reserva dos UUID independientes: la procedencia de esta
// importación (clave del registro) y el proyecto. Ni ZIP ni package eligen rutas.
export async function importarProyectoEditableZip(archivo,{nombre,api,signal}={}) {
  const {fuente,entradas, ...datos}=await leerProyectoZip(archivo,api,signal);
  const identidad=crearIdentidadProyecto({...datos,nombre});
  return registrarProyectoNuevo(identidad,entradas,fuente,signal);
}

// Estas plantillas salen del mismo generador que el formulario clásico.
export const PLANTILLAS_EDITABLES=Object.freeze(["hola","contador"]);

export async function crearProyectoEditablePlantilla({nombre,paquete,plantilla,api,signal}={}) {
  signal?.throwIfAborted();
  if(!PLANTILLAS_EDITABLES.includes(plantilla))
    throw error("EDITABLE_PLANTILLA","Selecciona una plantilla disponible.");
  if (!Number.isSafeInteger(api) || !PLATAFORMAS_SDK[api] || !CATALOGO_SDK.porApi(api).length)
    throw error("EDITABLE_API","Selecciona una API disponible en el catálogo de Studio.");
  // Este flujo declara de forma visible un mínimo de API 21 y usa la API
  // seleccionada también como objetivo. No elige archivo SDK ni compila.
  const build={minSdk:21,targetSdk:api,compileSdk:api};
  const identidad=crearIdentidadProyecto({nombre,package:paquete,build});
  const {dirs,files}=buildProject({name:identidad.nombre,package:identidad.package,
    minsdk:build.minSdk,targetsdk:build.targetSdk,template:plantilla});
  const meta=validarManifiestoFuentes(files["AndroidManifest.xml"],api);
  if(meta.package!==identidad.package || meta.build.minSdk!==build.minSdk || meta.build.targetSdk!==build.targetSdk)
    throw error("EDITABLE_MANIFIESTO","La plantilla generó un manifiesto distinto de la solicitud.");
  const fuentes=new Map();
  function anotarDirs(ruta) {
    const partes=ruta.split("/");
    for(let i=1;i<=partes.length;i++) {
      const prefijo=partes.slice(0,i).join("/")+"/";
      if(!fuentes.has(prefijo)) fuentes.set(prefijo,"");
    }
  }
  for(const dir of dirs) anotarDirs(dir);
  for(const [ruta,texto] of Object.entries(files)) {
    const corte=ruta.lastIndexOf("/");
    if(corte>=0) anotarDirs(ruta.slice(0,corte));
    fuentes.set(ruta,texto);
  }
  const codificador=new TextEncoder(), registros=[...fuentes];
  return registrarProyectoNuevo(identidad,registros.map(([ruta,texto])=>[ruta,codificador.encode(texto)]),
    codificador.encode(JSON.stringify(registros)),signal);
}

// Captura el árbol guardado con el mismo candado que usa el editor. Solo
// sale del candado con bytes propios y metadatos de una única revisión.
export async function conCapturaGuardada(id,signal,usar,{presenciaExclusiva}={}) {
  const locks=navigator.locks;
  if(!locks?.request) throw error("EDITABLE_NAVEGADOR","Falta el candado entre pestañas.");
  signal?.throwIfAborted();
  const capturar=async()=>{
    const inicial=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
    const ausente=()=>error("EDITABLE_AUSENTE","El proyecto editable ya no está disponible.");
    if(!inicial) throw ausente();
    return locks.request(inicial.candado,{mode:"exclusive",...(signal ? {signal} : {})},async()=>{
      signal?.throwIfAborted();
      const actual=await leerContextoProyectoEditable(id,{errorSiPapelera:true});
      if(!actual || actual.rutas.raiz!==inicial.rutas.raiz) throw ausente();
      const opfs = await navigator.storage.getDirectory();
      const dir = await (await opfs.getDirectoryHandle(RAIZ_PROYECTOS.slice(1))).getDirectoryHandle(id);
      const pendientes = [[dir,""]], archivos = [];
      let suma = 0, nodos = 0;
      while (pendientes.length) {
        const [padre,prefijo] = pendientes.pop();
        for await (const entrada of padre.values()) {
          signal?.throwIfAborted();
          if (++nodos > MAX_NODOS) throw new Error("El proyecto supera el límite de 9 999 entradas para el ZIP.");
          if (excluirFuenteZip(entrada.name,!prefijo)) continue;
          const ruta = prefijo + entrada.name + (entrada.kind === "directory" ? "/" : "");
          if (!rutaDeFuentesZip(ruta))
            throw new Error("El proyecto contiene una ruta que no se puede exportar.");
          if (entrada.kind === "directory") {
            archivos.push([ruta,new Uint8Array()]);
            pendientes.push([entrada,ruta]);
          } else {
            const f = await entrada.getFile();
            suma += f.size;
            if (suma > MAX_BYTES) throw new Error("El proyecto supera 32 MiB de fuentes y recursos para el ZIP.");
            archivos.push([ruta,new Uint8Array(await f.arrayBuffer())]);
          }
        }
      }
      if (!archivos.some(([ruta])=>ruta === "AndroidManifest.xml"))
        throw new Error("Falta AndroidManifest.xml; el proyecto no se puede importar desde un ZIP.");
      signal?.throwIfAborted();
      archivos.sort(([a],[b])=>a<b ? -1 : a>b ? 1 : 0);
      return usar({identidad:actual.identidad,entradas:archivos},dir,actual);
    });
  };
  return presenciaExclusiva===undefined
    ? conPresenciaOperacion(id,capturar,{locks,signal})
    : conPresenciaExclusivaAdquirida(id,presenciaExclusiva,capturar);
}

export function capturarFuentesGuardadas(id,signal) {
  return conCapturaGuardada(id,signal,captura=>captura);
}

// External writes under the same project lock deliver an invalidation
// hint to the DocumentStore. Receivers re-read bytes/revision under their
// own lock and decide merge/conflict; never push text or overwrite drafts.
function avisarCambioDependencia(contexto,ruta,revision) {
  try{
    const canal=new BroadcastChannel(nombreCanalProyecto(contexto.documento));
    canal.postMessage({tipo:"guardado",proyectoId:contexto.documento,origen:"dependencias-"+crypto.randomUUID(),
      ruta:contexto.rutas.raiz+"/"+ruta,revision});
    canal.close();
  }catch{}
}
function avisarInventario(canal) {
  try{const c=new BroadcastChannel(canal);c.postMessage("inventario actualizado");c.close();}catch{}
}
// Primera materialización explícita del descriptor. No pisa un lock existente
// (válido o no) ni modifica dependencias. Revalida la propuesta y la ausencia
// bajo el candado del proyecto, compartido por guardado, ZIP y build.
export async function crearLockDependenciasCopia(id,propuesta,{signal}={}) {
  if(!(propuesta instanceof Uint8Array)||!propuesta.length||propuesta.length>2*1024*1024)
    throw new Error("Propuesta de lock inválida.");
  const esperada=propuesta.slice();
  const resultado=await conCapturaGuardada(id,signal,async(captura,dir,contexto)=>{
    await planificarEscrituraLock(captura.entradas,esperada,null,{signal});
    signal?.throwIfAborted();
    const revision=await sha256Hex(esperada);signal?.throwIfAborted();
    // Verificar también una carpeta homónima. Un fallo distinto de ausencia
    // no autoriza crear ni reemplazar.
    try {
      await dir.getFileHandle(RUTA_LOCK_DEPS);
      throw new Error("Ya hay un lock guardado. No se reemplazó.");
    } catch(e) { if(e.name!=="NotFoundError")throw e; }
    const h=await dir.getFileHandle(RUTA_LOCK_DEPS,{create:true});
    let w;
    try { w=await h.createWritable();await w.write(esperada);await w.close(); }
    catch(e) {
      try{await w?.abort();}catch{}
      try{await dir.removeEntry(RUTA_LOCK_DEPS);}catch{}
      throw e;
    }
    const real=new Uint8Array(await (await h.getFile()).arrayBuffer());
    if(!iguales(real,esperada))throw new Error("La escritura no coincide con la propuesta; revisa el lock guardado.");
    return {canal:contexto.generacion+"/inventario",contexto,revision};
  });
  avisarInventario(resultado.canal);avisarCambioDependencia(resultado.contexto,RUTA_LOCK_DEPS,"dependencias-"+resultado.revision);
  return true;
}

// Explicit replacement of a valid existing lock. The caller approved both
// the old byte identity and the exact proposal. No implicit repair of a
// corrupt/missing lock, no dependence on mtime or size, no second lock.
export async function actualizarLockDependenciasCopia(id,propuesta,hashAnterior,{signal}={}) {
  if(!(propuesta instanceof Uint8Array)||!propuesta.length||propuesta.length>2*1024*1024||
     typeof hashAnterior!=="string"||!/^[0-9a-f]{64}$/.test(hashAnterior))
    throw new Error("Revisión de lock inválida.");
  const esperada=propuesta.slice(),revisar=()=>signal?.throwIfAborted();
  const resultado=await conCapturaGuardada(id,signal,async(captura,dir,contexto)=>{
    const {anterior}=await planificarEscrituraLock(captura.entradas,esperada,hashAnterior,{signal});
    const h=await dir.getFileHandle(RUTA_LOCK_DEPS);revisar();
    const realAnterior=new Uint8Array(await (await h.getFile()).arrayBuffer());revisar();
    if(!anterior||!iguales(anterior,realAnterior))throw new Error("El lock guardado cambió. Vuelve a revisar.");
    const revision=await sha256Hex(esperada);revisar();
    let w,fallo;
    try{revisar();w=await h.createWritable();revisar();await w.write(esperada);revisar();await w.close();}
    catch(e){fallo=e;try{await w?.abort();}catch{}}
    let real;
    try{real=new Uint8Array(await (await h.getFile()).arrayBuffer());}
    catch(e){throw new AggregateError([fallo??e,e],"No se pudo verificar el lock; actualiza el inventario antes de reintentar.");}
    if(!iguales(real,esperada)){
      if(iguales(real,anterior))throw fallo??new Error("No se modificó el lock.");
      throw new Error("El lock quedó en un estado no verificable. No se volvió a sobrescribir; revisa los bytes guardados.");
    }
    // A close rejection after actual commit is success; do not report
    // abort once the expected bytes have been positively verified.
    return {canal:contexto.generacion+"/inventario",contexto,revision};
  });
  avisarInventario(resultado.canal);avisarCambioDependencia(resultado.contexto,RUTA_LOCK_DEPS,"dependencias-"+resultado.revision);
  return true;
}

// Activación local ya previsualizada. El plan es opaco; se comprueba contra
// el árbol guardado dentro del mismo candado, sin adquirirlo dos veces.
export async function activarDependenciasCopia(id,plan,{signal}={}) {
  if(plan?.proyectoId!==id) throw error("EDITABLE_DEPENDENCIAS","La selección pertenece a otro proyecto.");
  const ambiguo=(texto,causa)=>Object.assign(error("EDITABLE_DEPENDENCIAS_AMBIGUO",texto),{cause:causa});
  const resultado=await conCapturaGuardada(id,signal,async(captura,dir,contexto)=>{
    const operacion=await revalidarActivacionDependencias(plan,captura,{signal});
    const propias=[];
    const leer=async h=>new Uint8Array(await (await h.getFile()).arrayBuffer());
    async function obtener(padre,nombre,tipo) {
      try{return await padre[tipo==="directory"?"getDirectoryHandle":"getFileHandle"](nombre);}
      catch(e){if(e.name==="NotFoundError")return null;throw e;}
    }
    async function adquirirNueva(padre,nombre,tipo) {
      if(await obtener(padre,nombre,tipo))
        throw error("EDITABLE_DEPENDENCIAS","Una ruta prevista ya existe: "+nombre);
      const metodo=tipo==="directory"?"getDirectoryHandle":"getFileHandle";
      let h;
      try{h=await padre[metodo](nombre,{create:true});}
      catch(causa){
        // Si un create rechazado dejó una entrada, no podemos acreditar un
        // handle propio. La conservamos y comunicamos la ambigüedad.
        let presente;
        try{presente=await obtener(padre,nombre,tipo);}catch(e){
          throw ambiguo("Creación no verificable; revisa el inventario guardado.",e);
        }
        if(presente)throw ambiguo("Creación no verificable; se conservó una ruta dudosa.",causa);
        throw causa;
      }
      propias.push({padre,nombre,tipo,h});
      return h;
    }
    async function padreDe(ruta) {
      const partes=ruta.split("/");let padre=dir;
      for(const nombre of partes.slice(0,-1)) {
        signal?.throwIfAborted();
        padre=await obtener(padre,nombre,"directory")??await adquirirNueva(padre,nombre,"directory");
      }
      return {padre,nombre:partes.at(-1)};
    }
    async function escribirVerificado(h,bytes,anterior=null) {
      let w,fallo;
      try{w=await h.createWritable();await w.write(bytes);await w.close();}
      catch(e){fallo=e;try{await w?.abort();}catch{}}
      let real;
      try{real=await leer(h);}catch(e){
        throw ambiguo("No se pudo verificar la escritura; revisa el inventario.",fallo??e);
      }
      // close puede rechazar después de haber confirmado el contenido. La
      // lectura sirve como prueba positiva; no se repite la escritura a ojo.
      if(iguales(real,bytes))return;
      if(anterior!==null&&!iguales(real,anterior))
        throw ambiguo("El registro legado quedó en un estado no verificable; no se sobrescribió de nuevo.",fallo);
      throw fallo??error("EDITABLE_DEPENDENCIAS","Los bytes escritos no coinciden.");
    }
    const revisionLegado=operacion.legado?await sha256Hex(operacion.legado.bytes):null;
    let registroConfirmado=false,finalizandoRegistro=false;
    try {
      for(const f of operacion.crear) {
        signal?.throwIfAborted();
        const {padre,nombre}=await padreDe(f.ruta);
        const h=await adquirirNueva(padre,nombre,"file");
        await escribirVerificado(h,f.bytes);
      }
      signal?.throwIfAborted();
      if(operacion.legado) {
        const r=operacion.legado,anterior=r.anterior;
        let h=await obtener(dir,r.ruta,"file");
        if(anterior===null) {
          if(h)throw error("EDITABLE_DEPENDENCIAS","Apareció un registro legado; vuelve a revisar.");
          h=await adquirirNueva(dir,r.ruta,"file");
        } else if(!h||!iguales(await leer(h),anterior)){
          throw error("EDITABLE_DEPENDENCIAS","El registro legado cambió; vuelve a revisar.");
        }
        finalizandoRegistro=true;
        await escribirVerificado(h,r.bytes,anterior);
        registroConfirmado=true;
      }
      // Después de confirmar el último contenido no se rechaza por abort
      // tardío: una operación aplicada se informa como aplicada.
      return {canal:contexto.generacion+"/inventario",contexto,creadas:operacion.crear.map(f=>f.ruta),
        existentes:plan.existentes,registroActualizado:registroConfirmado,
        revisionLegado:registroConfirmado?revisionLegado:null};
    }catch(causa) {
      // El registro es el último punto de commit. Si se pudo confirmar su
      // escritura pero no leerla, quitar los artefactos rompería un posible
      // commit válido. Conserva el conjunto dudoso y obliga a revisar.
      if(finalizandoRegistro&&causa?.codigo==="EDITABLE_DEPENDENCIAS_AMBIGUO")
        throw ambiguo("Activación ambigua: no se pudo verificar el registro final. Se conservaron los archivos; actualiza el inventario antes de reintentar.",causa);
      const fallos=[];
      // Solo handles obtenidos por creación confirmada de esta operación,
      // en orden inverso; removeEntry jamás es recursivo.
      for(const {padre,nombre,tipo,h} of propias.reverse()) {
        try {
          const actual=await obtener(padre,nombre,tipo);
          if(!actual)continue;
          if(!await h.isSameEntry(actual))throw new Error("La entrada cambió de identidad: "+nombre);
          await padre.removeEntry(nombre,{recursive:false});
        }catch(e){fallos.push(e);}
      }
      if(fallos.length||causa?.codigo==="EDITABLE_DEPENDENCIAS_AMBIGUO")
        throw ambiguo("Activación no confirmada; la restauración no pudo verificarse por completo. Actualiza el inventario antes de reintentar.",
          new AggregateError([causa,...fallos]));
      throw error("EDITABLE_DEPENDENCIAS","Activación revertida: "+(causa?.message??"error de escritura"));
    }
  });
  if(resultado.creadas.length||resultado.registroActualizado)avisarInventario(resultado.canal);
  if(resultado.registroActualizado)avisarCambioDependencia(resultado.contexto,"deps.importado.json","dependencias-"+resultado.revisionLegado);
  return {creadas:resultado.creadas,existentes:resultado.existentes,registroActualizado:resultado.registroActualizado};
}

export async function duplicarProyectoEditable(id,{nombre,signal}={}) {
  if(typeof nombre!=="string") throw new TypeError("Se necesita un nombre.");
  const {identidad:origen,entradas}=await capturarFuentesGuardadas(id,signal);
  const identidad=crearIdentidadProyecto({nombre,package:origen.package,build:origen.build});
  // Huella de rutas y bytes sin serializar los binarios completos.
  // El candado del origen ya se soltó antes de reservar el destino.
  const huellas=[];
  for(const [ruta,bytes] of entradas) {
    signal?.throwIfAborted();
    huellas.push([ruta,await sha256(bytes)]);
  }
  return registrarProyectoNuevo(identidad,entradas,new TextEncoder().encode(JSON.stringify(huellas)),signal);
}

async function sha256(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),
    b=>b.toString(16).padStart(2,"0")).join("");
}

// Cada nuevo proyecto reserva su procedencia y su UUID. La raíz legacy nunca
// se abre, ni siquiera ante un error de escritura o cancelación.
async function registrarProyectoNuevo(identidad,entradas,fuente,signal) {
  if (!navigator.locks?.request) throw error("EDITABLE_NAVEGADOR","Falta el candado entre pestañas.");
  const origen=crypto.randomUUID();
  const huella=await sha256(fuente);
  const listo=contexto(identidad), id=identidad.id;
  signal?.throwIfAborted();
  return navigator.locks.request(listo.candado,async()=>{
    signal?.throwIfAborted();
    const opfs=await navigator.storage.getDirectory();
    const proyectos=await subdirectorio(opfs,RAIZ_PROYECTOS.slice(1),{create:true});
    // Comprobar hasta colisiones con un archivo, no solo con un directorio.
    try {
      await subdirectorio(proyectos,id);
      throw error("EDITABLE_OCUPADO","El identificador ya tiene un directorio.");
    } catch(e) { if(e.name!=="NotFoundError")throw e; }

    const db=await abrirRegistro(indexedDB);
    const fila=valida({version:1,origen,huella,estado:"pendiente",identidad});
    let reserva=false, directorio=false;
    try {
      signal?.throwIfAborted();
      await peticion(db,"readwrite",t=>t.add(fila));
      reserva=true;
      signal?.throwIfAborted();
      const destino=await subdirectorio(proyectos,id,{create:true});
      directorio=true;
      await materializar(destino,identidad.root,entradas,signal);
      signal?.throwIfAborted();
      await peticion(db,"readwrite",t=>t.put({...fila,estado:"listo"}),signal);
      return listo;
    } catch(causa) {
      // Solo se limpia el directorio recién reservado aquí. Ante cierre abrupto
      // o una limpieza fallida, el registro pendiente no se ofrece en Inicio.
      if(reserva) {
        try {
          if(directorio) await proyectos.removeEntry(id,{recursive:true});
          await peticion(db,"readwrite",t=>t.delete(origen));
        } catch { /* conserva la reserva no publicada */ }
      }
      throw causa;
    } finally { db.close(); }
  });
}
