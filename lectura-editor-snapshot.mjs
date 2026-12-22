// Vista explícita del editor/explorador sobre la misma fuente verificada de
// BuildService. No crea DocumentStore ni admite guardado por Fs legado.
import {VERSION_FUENTE_SNAPSHOT_BUILD} from "./fuente-snapshot-build.mjs";
import {crearLecturaPngGuardado,MAX_BYTES_PNG} from "./visor-png-copia.mjs";
import {bytesTexto,formatoTexto} from "./editor-copia-opfs.mjs";
export const VERSION_EDITOR_SNAPSHOT=1;
export function abrirLecturaEditorSnapshot({version,fuente,proyecto}={}){
  if(version!==VERSION_EDITOR_SNAPSHOT||fuente?.version!==VERSION_FUENTE_SNAPSHOT_BUILD||
     fuente.identidad?.id!==proyecto||fuente.identidad.root!=="/proyectos/"+proyecto||
     !Number.isSafeInteger(fuente.revision)||fuente.revision<0||
     typeof fuente.listarRutas!=="function"||typeof fuente.abrirArchivo!=="function"||typeof fuente.sigueVigente!=="function")
    throw Error("Contrato versionado del editor snapshot inválido.");
  const raiz=fuente.identidad.root,revision=fuente.revision;
  const prefijo=raiz+"/",rutas=fuente.listarRutas(),permitidas=new Set(rutas);
  function relativa(ruta){
    if(typeof ruta!=="string"||!ruta.startsWith(prefijo))throw Error("Ruta fuera del snapshot.");
    const rel=ruta.slice(prefijo.length);
    if(!rel||rel.split("/").some(p=>!p||p==="."||p===".."||/[\\\x00-\x1f\x7f]/.test(p)))
      throw Error("Ruta no válida del snapshot.");
    return rel;
  }
  const fs=Object.freeze({
    refrescar(ruta){relativa(ruta);return {tipo:"refrescado"};},
    async leer(ruta,signal){
      signal?.throwIfAborted();
      const rel=relativa(ruta);
      if(!permitidas.has(rel))return {tipo:"contenido",bytes:null};
      const h=fuente.abrirArchivo(rel);
      if(!h)throw Error("Inventario y fuente no coinciden.");
      const {bytes}=await bytesTexto(h,signal);
      return {tipo:"contenido",bytes};
    },
  });
  return Object.freeze({
    version,raiz,revision,fs,
    listar:async()=>[...rutas],
    ruta(rel){const r=raiz+"/"+rel;relativa(r);return r;},
    leerImagen:crearLecturaPngGuardado({relativa,async abrir(ruta,signal){
      const rel=relativa(ruta);
      if(!permitidas.has(rel))return null;
      const h=fuente.abrirArchivo(rel);
      if(!h)throw Error("Inventario y fuente no coinciden.");
      const f=await h.getFile();
      if(!Number.isSafeInteger(f.size)||f.size<0)throw Error("Tamaño PNG no verificable.");
      if(f.size>MAX_BYTES_PNG)throw Error("La imagen PNG supera 8 MiB.");
      signal?.throwIfAborted();
      const bytes=new Uint8Array(await f.arrayBuffer());
      if(bytes.length!==f.size)throw Error("Tamaño PNG no coincide con la captura.");
      return bytes;
    }}),
    async leerTexto(ruta,signal){
      const {bytes}=await fs.leer(ruta,signal);
      if(bytes===null)return null;
      const texto=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes);
      return {bytes,texto,formato:formatoTexto(texto)};
    },
    async sigueVigente(){try{return fuente.revision===revision&&await fuente.sigueVigente()===true;}catch{return false;}},
  });
}
