import {presenciaEditorVigente} from "./presencia-editor-renombre.mjs";
// Adaptador del DocumentStore: archivos existentes (y creación explícita separada) de una raíz editable registrada.
// No usa el trabajador ni las rutas de guardado del proyecto legacy.
import { prepararFuenteNueva, publicarFuenteNueva } from "./creacion-archivo-copia.mjs";
import { leerContextoProyectoEditable } from "./proyecto-editable-opfs.mjs";
import { analizarXml } from "./android-diseno/vista-xml.mjs";

import {esLayoutEditable} from "./diseno-copia.mjs";
import {decodificarPng,crearLecturaPngGuardado} from "./visor-png-copia.mjs";

const MAX_ARCHIVO = 512 * 1024;
const MAX_NODOS = 10000;
const CON_CONTROL = /[\u0000-\u001f\u007f\\]/;
const decoder = new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});

function partesDe(rel) {
  if (typeof rel !== "string") throw new TypeError("Ruta de archivo inválida.");
  const partes = rel.split("/");
  if (partes[0] === "build" || partes.some(p=>!p || p==="." || p===".." || CON_CONTROL.test(p))) {
    throw new TypeError("Ruta fuera de los archivos editables.");
  }
  return partes;
}

// Nueva ruta únicamente, con el mismo nombre de recurso reservado en todas
// las variantes drawable. No confunde create:true de OPFS con reemplazo.
export function rutaNuevaPng(layout,nombre,rutas) {
  if(!esLayoutEditable(layout)||!/^[a-z][a-z0-9_]{0,47}$/.test(nombre)||!Array.isArray(rutas))
    throw Error("Usa de 1 a 48 letras minúsculas, números o guiones bajos; empieza por letra.");
  const dirBase=(layout.startsWith("src/main/")?"src/main/":"")+"res/";
  for(const rel of rutas){
    if(!rel.startsWith(dirBase))continue;
    const [dir,archivo]=rel.slice(dirBase.length).split("/");
    if(/^drawable(?:-|$)/.test(dir)&&archivo?.split(".")[0]===nombre)
      throw Error("Ya existe un drawable con ese nombre. Elige otro.");
  }
  return dirBase+"drawable/"+nombre+".png";
}

export function formatoTexto(texto) {
  const bom = texto.startsWith("\uFEFF") ? "\uFEFF" : "";
  const cuerpo = texto.slice(bom.length);
  const sueltos = cuerpo.replace(/\r\n/g,"");
  const mixto = sueltos.includes("\r") || cuerpo.includes("\r\n") && sueltos.includes("\n");
  const fin = cuerpo.includes("\r\n") ? "\r\n" : "\n";
  return Object.freeze({visible:cuerpo.replace(/\r\n?/g,"\n"), editable:!mixto,
    textoExacto: visible => bom + visible.replace(/\n/g,fin)});
}

// Enumerate fresh under the caller's project lock. Abort between directory
// records as well as before/after asynchronous file reads.
async function listarDesde(raiz, signal, reserva=0) {
  const pendientes=[["",raiz]], rutas=[];
  let nodos=0;
  while (pendientes.length) {
    signal?.throwIfAborted();
    const [base,d]=pendientes.pop();
    for await (const h of d.values()) {
      signal?.throwIfAborted();
      if (++nodos>MAX_NODOS-reserva) throw new Error("El proyecto supera el límite de archivos del editor.");
      const r=base+h.name;
      try { partesDe(r); } catch { continue; }
      if (h.kind==="directory") pendientes.push([r+"/",h]);
      else rutas.push(r);
    }
  }
  signal?.throwIfAborted();
  return rutas.sort();
}

// Sólo se emite después de obtener los bytes del archivo correctamente.
// No clasifica como binario errores de OPFS, límites ni huellas inválidas.
export class ArchivoNoTextualError extends Error {
  constructor() {
    super("El archivo contiene datos binarios o UTF-8 no válido.");
    this.name="ArchivoNoTextualError";
  }
}
export async function bytesTexto(h, signal) {
  signal?.throwIfAborted();
  const f=await h.getFile();
  signal?.throwIfAborted();
  if (f.size>MAX_ARCHIVO) throw new Error("El archivo supera 512 KiB.");
  const bytes=new Uint8Array(await f.arrayBuffer());
  signal?.throwIfAborted();
  let texto;
  try {texto=decoder.decode(bytes);}
  catch {throw new ArchivoNoTextualError();}
  // Valid UTF8 alone does not establish that a file is editable text.
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(texto)) throw new ArchivoNoTextualError();
  return {bytes,texto};
}

// One bounded search operation, one shared project lock. Every sanctioned
// write/export/trash operation coordinates on the same project lock. Directory
// handles are cached only during the callback, and file handles/bytes are
// always freshly looked up by validated path. Never reuse a revision, size,
// timestamp, handle or byte snapshot across searches.
export function conLecturaTextoBusqueda({locks,candado,raiz,validarRaiz,abrirRaiz,signal,usar}) {
  if (!locks?.request || typeof usar!=="function" || typeof validarRaiz!=="function" ||
      typeof abrirRaiz!=="function" || typeof raiz!=="string" || !raiz.startsWith("/"))
    throw new TypeError("Lectura de búsqueda inválida.");
  signal?.throwIfAborted();
  const opciones=signal ? {mode:"shared",signal} : {mode:"shared"};
  return locks.request(candado,opciones,async()=>{
    signal?.throwIfAborted();
    await validarRaiz();
    signal?.throwIfAborted();
    const dirRaiz=await abrirRaiz();
    signal?.throwIfAborted();
    const rutas=await listarDesde(dirRaiz,signal);
    const permitidas=new Set(rutas), prefijo=raiz+"/";
    // Map of directory handles, scoped to this one acquired lock. No path
    // aliases; each descendant is reached by a validated segment of the root.
    const espacios=new Map([["",dirRaiz]]);
    let vigente=true;
    function comprobar() {
      signal?.throwIfAborted();
      if(!vigente)throw new Error("La lectura compartida ya terminó.");
    }
    async function leer(ruta,signalLector) {
      comprobar();signalLector?.throwIfAborted();
      if(typeof ruta!=="string"||!ruta.startsWith(prefijo))throw new TypeError("Ruta fuera del proyecto editable.");
      const rel=ruta.slice(prefijo.length), partes=partesDe(rel);
      if(!permitidas.has(rel))return {tipo:"contenido",bytes:null};
      try {
        let dir=dirRaiz, acumulado="";
        for(const parte of partes.slice(0,-1)) {
          acumulado+=parte+"/";
          if(espacios.has(acumulado))dir=espacios.get(acumulado);
          else {
            dir=await dir.getDirectoryHandle(parte);
            comprobar();
            espacios.set(acumulado,dir);
          }
        }
        // Never keep a FileSystemFileHandle or File across route reads.
        const h=await dir.getFileHandle(partes.at(-1));
        comprobar();signalLector?.throwIfAborted();
        const {bytes}=await bytesTexto(h,signal);
        comprobar();signalLector?.throwIfAborted();
        return {tipo:"contenido",bytes};
      } catch(e) {
        comprobar();signalLector?.throwIfAborted();
        if(e.name==="NotFoundError")return {tipo:"contenido",bytes:null};
        throw e;
      }
    }
    try {
      const resultado=await usar(Object.freeze([...rutas]),leer);
      comprobar();
      return resultado;
    } finally {
      vigente=false;espacios.clear();permitidas.clear();
    }
  });
}

export async function abrirArchivosEditables(id, {
  storage=globalThis.navigator?.storage, locks=globalThis.navigator?.locks,presencia,
}={}) {
  if (!locks?.request) throw new Error("Este navegador no puede coordinar guardados entre pestañas.");
  const exigirPresencia=()=>{if(presencia!==undefined&&!presenciaEditorVigente(id,presencia))
    throw Error("Presencia del proveedor vencida.");};
  exigirPresencia();
  let escriturasConCandado=0;
  const contexto = await leerContextoProyectoEditable(id, {storage,errorSiPapelera:true});
  if (!contexto) throw new Error("No hay un proyecto editable listo con ese identificador.");
  const raiz = contexto.rutas.raiz;
  const prefijo = raiz + "/";
  async function carpeta() {
    exigirPresencia();
    let dir = await storage.getDirectory();
    for (const p of raiz.slice(1).split("/")) dir = await dir.getDirectoryHandle(p);
    return dir;
  }
  function relativa(ruta) {
    if (typeof ruta!=="string" || !ruta.startsWith(prefijo)) throw new TypeError("Ruta fuera del proyecto editable.");
    const rel = ruta.slice(prefijo.length);
    partesDe(rel);
    return rel;
  }
  async function archivo(ruta) {
    const partes = partesDe(relativa(ruta));
    try {
      let dir = await carpeta();
      for (const p of partes.slice(0,-1)) dir = await dir.getDirectoryHandle(p);
      return await dir.getFileHandle(partes.at(-1));
    } catch (e) { if (e.name==="NotFoundError") return null; throw e; }
  }
  async function listar() {
    return listarDesde(await carpeta());
  }
  async function validarRaizActual() {
    const actual=await leerContextoProyectoEditable(id,{storage,errorSiPapelera:true});
    if (actual?.rutas.raiz!==raiz) throw new Error("El proyecto ya no está disponible.");
  }
  const fs = Object.freeze({
    refrescar(ruta) { relativa(ruta); return {tipo:"refrescado"}; },
    async leer(ruta) {
      const h=await archivo(ruta);
      if (!h) return {tipo:"contenido",bytes:null};
      return {tipo:"contenido",bytes:(await bytesTexto(h)).bytes};
    },
    async escribir(ruta, bytes) {
      exigirPresencia();
      // El proveedor de producto no entrega una vía de escritura fuera del
      // candado ordinario. El adaptador básico sin lease sólo es la primitiva
      // de pruebas explícitamente no cooperativas, no un permiso de renombre.
      if(presencia!==undefined && !escriturasConCandado)throw Error("Escritura fuera del candado del proveedor.");
      const h=await archivo(ruta);
      if (!h) throw new Error("El archivo ya no existe; no se recreó.");
      const antes=await bytesTexto(h);
      if (!formatoTexto(antes.texto).editable) throw new Error("El archivo mezcla finales de línea; no se modificó.");
      if (bytes.byteLength>MAX_ARCHIVO) throw new Error("El archivo supera 512 KiB.");
      const texto=decoder.decode(bytes);
      if (relativa(ruta)==="AndroidManifest.xml") {
        const xml=analizarXml(texto.replace(/^\uFEFF/,""));
        if (xml.nombre!=="manifest" || xml.atributos.package!==contexto.identidad.package) {
          throw new Error("Conserva el elemento manifest y el paquete de este proyecto.");
        }
      }
      const w=await h.createWritable();
      try { await w.write(bytes); await w.close(); }
      catch (e) { try { await w.abort(); } catch { /* cerrado */ } throw e; }
      return {ok:true};
    },
  });
  return Object.freeze({contexto, fs, listar,
    listarActual() {
      // No observar un archivo recién creado mientras se escriben sus bytes.
      return locks.request(contexto.candado,{mode:"shared"},async()=>{
        await validarRaizActual();
        return listar();
      });
    },
    conLecturaBusqueda(usar,signal) {
      return conLecturaTextoBusqueda({locks,candado:contexto.candado,raiz,
        validarRaiz:validarRaizActual,abrirRaiz:carpeta,usar,signal});
    },
    async crearFuenteNueva(tipo,nombre,rutaEsperada,{signal}={}) {
      // El usuario confirma una ruta concreta, no una raíz elegida de nuevo.
      let intento=false;
      try{
        return await locks.request(contexto.candado,{mode:"exclusive",...(signal?{signal}:{})},async()=>{
          signal?.throwIfAborted();
          await validarRaizActual();
          const base=await carpeta();
          // Reservar espacio en el límite para nuevas carpetas de paquete.
          const rutas=await listarDesde(base,signal,128);
          const plan=prepararFuenteNueva(contexto.identidad.package,tipo,nombre,rutas);
          if(plan.ruta!==rutaEsperada)throw Error("La raíz fuente cambió. Revisa la nueva ruta antes de crear.");
          let staging=await storage.getDirectory();
          for(const parte of ["estado-proyectos",id,"creacion-fuente-v1"])staging=await staging.getDirectoryHandle(parte,{create:true});
          intento=true;
          return publicarFuenteNueva({raiz:base,staging,plan,signal});
        });
      }finally{
        // Incluso en una publicación no verificable, los otros editores
        // deben releer; no se les atribuye una confirmación ni se envían rutas.
        if(intento)try{const c=new BroadcastChannel(contexto.generacion+"/inventario");c.postMessage("inventario actualizado");c.close();}catch{}
      }
    },
    async importarPng(layout, nombre, imagen, vigente) {
      if (!esLayoutEditable(layout) || !/^[a-z][a-z0-9_]{0,47}$/.test(nombre))
        throw new Error("Usa de 1 a 48 letras minúsculas, números o guiones bajos; empieza por letra.");
      const bitmap=await decodificarPng(imagen);
      bitmap.close();
      return locks.request(contexto.candado,async()=>{
        if (!vigente()) return null;
        const actual=await leerContextoProyectoEditable(id,{storage,errorSiPapelera:true});
        if (actual?.rutas.raiz!==raiz) throw new Error("El proyecto ya no está disponible.");
        const prefijo=layout.startsWith("src/main/") ? "src/main/" : "";
        const base=await carpeta();
        let res=base;
        for (const parte of (prefijo+"res").split("/")) res=await res.getDirectoryHandle(parte);
        const destino=rutaNuevaPng(layout,nombre,await listar());
        if (!vigente()) return null;
        const dir=await res.getDirectoryHandle("drawable",{create:true});
        const fichero=nombre+".png";
        // La elección y escritura comparten el candado de guardado/exportación.
        const h=await dir.getFileHandle(fichero,{create:true});
        let w;
        try { w=await h.createWritable();await w.write(imagen);await w.close(); }
        catch(e) {
          try { await w?.abort(); } catch { /* cerrado */ }
          try { await dir.removeEntry(fichero); } catch { /* conservar error de escritura */ }
          throw e;
        }
        return destino;
      });
    },
    async leerTextoGuardado(ruta, esperado) {
      return locks.request(contexto.candado,{mode:"shared"},async()=>{
        const h=await archivo(ruta);
        if(!h)throw new Error("El archivo guardado ya no existe.");
        const {bytes,texto}=await bytesTexto(h);
        if(texto!==esperado)throw new Error("El archivo guardado cambió en otra pestaña. Reabre el archivo antes de descargar.");
        return bytes;
      });
    },
    leerImagen:crearLecturaPngGuardado({relativa,async abrir(ruta){
      const h=await archivo(ruta);
      return h?h.getFile():null;
    }}),
    ruta(rel) { partesDe(rel); return prefijo+rel; },
    bloqueos:Object.freeze({pedir(nombre,tarea) {
      exigirPresencia();
      return locks.request(contexto.candado,()=>{exigirPresencia();return locks.request(nombre,async()=>{
        exigirPresencia();escriturasConCandado++;
        try{return await tarea();}finally{escriturasConCandado--;}
      });});
    }}),
    revisiones:Object.freeze({
      leer(ruta) { return localStorage.getItem(contexto.generacion+"/revision/"+encodeURIComponent(relativa(ruta))); },
      guardar(ruta,r) { localStorage.setItem(contexto.generacion+"/revision/"+encodeURIComponent(relativa(ruta)),r); },
    }),
  });
}
