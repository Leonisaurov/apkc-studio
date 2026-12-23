// Registro de nuevos proyectos exclusivamente para laboratorio. El proveedor
// real de Studio nunca importa este archivo. No consulta ni migra OPFS.
import {crearIdentidadProyecto,validarIdentidadProyecto,actualizarIdentidadProyecto} from "./almacen-proyectos.mjs";
import {leerProyectoZip} from "./zip-fuentes.mjs";
import {zipDelArbol} from "./proyecto.js";
import {abrirEscritorSnapshotFixture,conLeaseCatalogoFixture} from "./escritor-snapshot-fixture.mjs";
import {entradasZipMapaFixture} from "./mapa-rutas-fixture.mjs";
import {abrirRegistroProveedor} from "./registro-proveedor-proyecto.mjs";
const DB="apkc-registro-nuevos-v2-fixture-v1";
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const SHA=/^[a-f0-9]{64}$/;
const error=m=>Error(m);
const sha=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),v=>v.toString(16).padStart(2,"0")).join("");
const iguales=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
function validarEntradas(entradas){
  if(!Array.isArray(entradas)||!entradas.length||entradas.length>10000)throw error("Inventario de proyecto fixture inválido.");
  const dirs=new Set,derivadas=new Set,vistos=new Set,files=[];let total=0;
  for(const e of entradas){
    const [r,b]=Array.isArray(e)?e:[];
    if(typeof r!=="string"||vistos.has(r)||!(b instanceof Uint8Array)||r.length>240)throw error("Entrada de proyecto fixture inválida.");
    vistos.add(r);
    if(r.endsWith("/")){if(b.length)throw error("Directorio no vacío de datos.");dirs.add(r);continue;}
    if(!r.split("/").every(p=>/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(p))||files.length>=64||(total+=b.length)>1024*1024)
      throw error("Nombre o cota de v2 fixture no admitida.");
    const p=r.split("/");for(let i=1;i<p.length;i++)derivadas.add(p.slice(0,i).join("/")+"/");
    files.push([r,b.slice()]);
  }
  if(!vistos.has("AndroidManifest.xml")||dirs.size!==derivadas.size||[...dirs].some(d=>!derivadas.has(d)))
    throw error("Directorio vacío o inventario no representable en v2.");
  if(files.some(([r])=>derivadas.has(r+"/")))throw error("Colisión archivo/directorio.");
  return {files,entradas:entradas.map(([r,b])=>[r,b.slice()]).sort(([a],[b])=>a<b?-1:a>b?1:0)};
}
async function huellaEntradas(entradas){
  const filas=[];
  for(const [r,b] of entradas)filas.push([r,b.length,await sha(b)]);
  return sha(new TextEncoder().encode(JSON.stringify(filas)));
}
function normalizar(r,id){
  if(!r||r.version!==1||r.proveedor!=="v2"||r.origen!=="nuevo-zip-fixture"||!UUID.test(r.operacion??"")||
    !SHA.test(r.huella??"")||!["pendiente","listo"].includes(r.estado))
    throw error("Registro de nuevo proyecto fixture inválido.");
  const identidad=validarIdentidadProyecto(r.identidad);
  if(identidad.id!==id||identidad.root!=="/proyectos/"+id)throw error("Identidad de nuevo proyecto incorrecta.");
  let entradas=null;
  if(r.estado==="pendiente"){entradas=validarEntradas(r.entradas).entradas;if(r.catalogo!==null)throw error("Catálogo pendiente inválido.");}
  else if(r.entradas!==null||typeof r.catalogo!=="string")throw error("Registro listo inválido.");
  // Viejas filas v1 sin metadatos: estado activo, revisión cero. Si sólo
  // falta un campo o hay corrupción, no interpretar como proyecto activo.
  const antigua=r.revisionMetadatos===undefined&&r.papelera===undefined;
  const revisionMetadatos=antigua?0:r.revisionMetadatos,papelera=antigua?false:r.papelera;
  if(!Number.isSafeInteger(revisionMetadatos)||revisionMetadatos<0||typeof papelera!=="boolean"||
      r.estado==="pendiente"&&(revisionMetadatos!==0||papelera))
    throw error("Metadatos de proyecto fixture inválidos.");
  return {version:1,proveedor:"v2",origen:"nuevo-zip-fixture",identidad,operacion:r.operacion,estado:r.estado,huella:r.huella,entradas,catalogo:r.catalogo,revisionMetadatos,papelera};
}
export function abrirRegistroNuevosV2Fixture({version,certificarAlcance=()=>false,indexedDB=globalThis.indexedDB,locks=globalThis.navigator?.locks,alFase=()=>{}}={}){
  if(version!==1||typeof certificarAlcance!=="function"||!indexedDB?.open||!locks?.request)throw error("Registro fixture no disponible para versión.");
  async function certificar(id){if(await certificarAlcance({version,espacio:DB,proyecto:id})!==true)throw error("Registro fixture no certificado.");}
  const persistencia=abrirRegistroProveedor({espacio:DB,indexedDB,certificar:async id=>{await certificar(id);return true;},normalizar});
  function idValido(id){if(typeof id!=="string"||!UUID.test(id))throw error("UUID fixture inválido.");}
  const leer=id=>{idValido(id);return persistencia.leer(id);};
  function hostDe(id,revision=null){
    async function vigente(){
      if(revision===null)return true; // sólo verificación/instalación interna
      const actual=await leer(id);
      return actual?.estado==="listo"&&!actual.papelera&&actual.revisionMetadatos===revision;
    }
    // El escritor acepta un proveedor de locks. Para handles seleccionados
    // revalida la generación *dentro* del lease, no únicamente antes de
    // esperar el lease; así un write queued no revive una copia en papelera.
    const locksVigentes=revision===null?locks:Object.freeze({
      request(nombre,opciones,accion){
        if(nombre!=="fixture-v2:catalogo:"+id)throw error("Lease de catálogo ajeno.");
        return locks.request(nombre,opciones,async lock=>{
          if(!await vigente())throw error("Fixture no certificado: selección obsoleta.");
          return accion(lock);
        });
      },
    });
    return abrirEscritorSnapshotFixture(id,{version:2,indexedDB,locks:locksVigentes,certificarAlcance:async a=>{
      await certificar(a.proyecto);
      return a.proyecto===id&&await vigente();
    }});
  }
  const metadatos=r=>Object.freeze({identidad:r.identidad,estado:r.estado,proveedor:r.proveedor,
    revision:r.revisionMetadatos,papelera:r.papelera});
  async function verificarCatalogo(r){
    const c=await hostDe(r.identidad.id).consultarInstalacion();
    if(!c||c.proyecto!==r.identidad.id||c.instalacion!==r.operacion||(c.revision===0&&JSON.stringify(c)!==r.catalogo))
      throw error("Proveedor registrado no verificable; no hay fallback.");
  }
  async function modificar(id,esperado,accion){
    idValido(id);await certificar(id);
    if(!Number.isSafeInteger(esperado?.revision)||esperado.revision<0||
      esperado.revision>=Number.MAX_SAFE_INTEGER||typeof esperado.nombre!=="string")
      throw error("Selección de metadatos inválida.");
    return conLeaseCatalogoFixture(id,async()=>{
      const r=await leer(id);
      if(r?.estado!=="listo"||r.revisionMetadatos!==esperado.revision||r.identidad.nombre!==esperado.nombre)
        throw error("El proyecto cambió o ya no está listo.");
      await verificarCatalogo(r);
      const cambios=accion(r);
      if(cambios===null)return metadatos(r);
      const siguiente=metadatos(await persistencia.cambiar(r,{...r,...cambios,revisionMetadatos:r.revisionMetadatos+1}));
      // Aviso cooperativo tras el commit. Cualquier consumidor debe releer
      // registro; el mensaje jamás autoriza abrir un proveedor.
      if(typeof BroadcastChannel==="function")try{
        const canal=new BroadcastChannel("fixture-v2:metadatos-ui");try{canal.postMessage("actualizar");}finally{canal.close();}
      }catch{}
      return siguiente;
    },locks);
  }
  async function confirmar(id){
    idValido(id);await certificar(id);
    return locks.request("fixture-v2:nuevo-registro:"+id,{mode:"exclusive"},async lock=>{
      if(!lock)throw error("Candado de creación no confirmado.");
      const r=await leer(id);
      if(!r)throw error("Nuevo proyecto fixture no registrado.");
      if(r.estado==="listo"){
        if(r.papelera)throw error("Proyecto en papelera; restáuralo antes de abrir.");
        await verificarCatalogo(r);
        return r.identidad;
      }
      if(await huellaEntradas(r.entradas)!==r.huella)throw error("Fuentes pendientes no verificables.");
      const host=hostDe(id);
      let cat=await host.consultarInstalacion();
      if(cat===null){
        await host.instalar(validarEntradas(r.entradas).files,{operacion:r.operacion});
        cat=await host.consultarInstalacion();
      }
      await alFase("candidato",r.identidad);
      if(!cat||cat.proyecto!==id||cat.instalacion!==r.operacion||cat.revision!==0)
        throw error("Candidato ajeno o editado; no publicar.");
      const actual=entradasZipMapaFixture(await host.leer());
      if(actual.length!==r.entradas.length||!actual.every(([ruta,b],i)=>ruta===r.entradas[i][0]&&iguales(b,r.entradas[i][1])))
        throw error("Candidato no reproduce fuentes pendientes.");
      const listo=normalizar({...r,estado:"listo",entradas:null,catalogo:JSON.stringify(cat)},id);
      // CAS sólo del registro de fixture, candidato completo antes de
      // seleccionarlo. Dos DB cooperativas, no garantía cross-DB global.
      await persistencia.cambiar(r,listo);
      await alFase("listo",listo.identidad);
      return listo.identidad;
    });
  }
  // La creación desde ZIP y la duplicación comparten el mismo registro
  // pendiente, huella e instalador recuperable. No se copian IDs del catálogo.
  async function prepararCreacion(datos,nombre){
    const entradas=validarEntradas(datos.entradas).entradas;
    const identidad=crearIdentidadProyecto({nombre,package:datos.package,build:datos.build});
    await certificar(identidad.id);
    const r=normalizar({version:1,proveedor:"v2",origen:"nuevo-zip-fixture",identidad,
      operacion:crypto.randomUUID(),estado:"pendiente",huella:await huellaEntradas(entradas),entradas,catalogo:null},identidad.id);
    await persistencia.agregar(r,8);
    return identidad;
  }
  async function completarCreacion(identidad){
    await alFase("pendiente",identidad);
    return confirmar(identidad.id);
  }
  return Object.freeze({
    async crearDesdeZip(zip,{nombre,api}={}){
      // La identidad se genera aquí; ni ZIP ni URL eligen UUID/proveedor.
      const datos=await leerProyectoZip(zip,api);
      return completarCreacion(await prepararCreacion(datos,nombre));
    },
    async duplicar(id,{nombre,revision,nombreEsperado,revisionSnapshot}={}){
      idValido(id);
      if(typeof nombre!=="string"||!nombre.trim()||!Number.isSafeInteger(revision)||revision<0||
        typeof nombreEsperado!=="string"||!Number.isSafeInteger(revisionSnapshot)||revisionSnapshot<0)
        throw error("Selección de duplicación inválida.");
      await certificar(id);
      // Validar selección y fijar bytes comprometidos bajo el mismo lease
      // que las transiciones de metadatos y el CAS del catálogo. El punto
      // durable es el registro pendiente, no la instalación del candidato.
      const identidad=await conLeaseCatalogoFixture(id,async()=>{
        const r=await leer(id);
        if(r?.estado!=="listo"||r.papelera||r.revisionMetadatos!==revision||r.identidad.nombre!==nombreEsperado)
          throw error("El proyecto cambió o ya no está activo.");
        await verificarCatalogo(r);
        const foto=await hostDe(id).leer();
        if(foto.revision!==revisionSnapshot)throw error("La revisión de fuentes cambió.");
        const entradas=entradasZipMapaFixture(foto);
        // El validador ZIP existente decide qué es fuente exportable.
        // Si excluye algo, no ocultar esa diferencia como una copia exacta:
        // rechazar antes de crear el registro o escribir otro catálogo.
        const datos=await leerProyectoZip(new Blob([zipDelArbol(entradas)]),r.identidad.build.compileSdk);
        const validadas=validarEntradas(datos.entradas).entradas;
        if(entradas.length!==validadas.length||!entradas.every(([ruta,b],i)=>ruta===validadas[i][0]&&iguales(b,validadas[i][1])))
          throw error("La captura contiene entradas no exportables; no es una copia exacta.");
        return prepararCreacion(datos,nombre);
      },locks);
      // Fuera del lease del origen, usar la recuperación normal por UUID
      // destino. La captura pendiente ya es independiente del origen.
      return completarCreacion(identidad);
    },
    reanudar:confirmar,
    async listar(){
      return (await persistencia.listar()).filter(v=>!v.papelera).map(v=>({identidad:v.identidad,estado:v.estado,proveedor:v.proveedor}));
    },
    async consultar(id){
      const r=await leer(id);return r&&{identidad:r.identidad,estado:r.papelera?"bloqueado":r.estado,proveedor:r.proveedor,versionLector:2};
    },
    async consultarMetadatos(id){const r=await leer(id);return r&&metadatos(r);},
    async listarMetadatos({papelera=false}={}){
      if(typeof papelera!=="boolean")throw error("Categoría de proyecto inválida.");
      return (await persistencia.listar()).filter(r=>r.estado==="listo"&&r.papelera===papelera).map(metadatos);
    },
    async renombrar(id,{nombre,revision,nombreEsperado}={}){
      if(typeof nombre!=="string")throw error("Se necesita un nombre.");
      return modificar(id,{revision,nombre:nombreEsperado},r=>{
        if(r.papelera)throw error("Proyecto en papelera; restáuralo antes de renombrar.");
        const identidad=actualizarIdentidadProyecto(r.identidad,{nombre});
        return identidad.nombre===r.identidad.nombre?null:{identidad};
      });
    },
    async cambiarPapelera(id,{mover,revision,nombre}={}){
      if(typeof mover!=="boolean")throw error("Acción de papelera inválida.");
      return modificar(id,{revision,nombre},r=>{
        if(r.papelera===mover)throw error("La selección de papelera ya no es válida.");
        return {papelera:mover};
      });
    },
    async seleccionar(id,versionLector){
      idValido(id);if(versionLector!==2)throw error("Versión de lector v2 desconocida.");
      const r=await leer(id);
      if(!r||r.estado!=="listo")throw error("Proyecto fixture no registrado o pendiente.");
      if(r.papelera)throw error("Proyecto en papelera; restáuralo antes de abrir.");
      await verificarCatalogo(r);
      const host=hostDe(id,r.revisionMetadatos);
      // Evita devolver una selección ya vencida entre la lectura del
      // registro y la validación del catálogo.
      await host.catalogo();
      return Object.freeze({identidad:r.identidad,proveedor:"v2",host,revisionMetadatos:r.revisionMetadatos});
    },
  });
}
