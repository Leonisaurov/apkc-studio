// Frontera explícita del snapshot lógico para el procesador canónico de
// BuildService. No selecciona un proyecto, ni abre OPFS, ni publica un APK.
// El flujo de compilación existente conserva su proveedor físico por defecto.
import {validarIdentidadProyecto,RAIZ_PROYECTOS} from "./almacen-proyectos.mjs";
import {procesarFuentes} from "./build-copia-opfs.mjs";
export const VERSION_FUENTE_SNAPSHOT_BUILD=1;
const MAX_NODOS=10000,MAX_FUENTES=32*1024*1024;
const SHA=/^[a-f0-9]{64}$/;
function fallo(m){return Error(m);}
function camino(r){
  if(typeof r!=="string"||!r||r.length>1024||r.startsWith("/")||/[\\\x00-\x1f\x7f]/.test(r))
    throw fallo("Ruta de fuente no válida.");
  const partes=r.replace(/\/$/,"").split("/");
  if(partes.some(p=>!p||p==="."||p===".."||p.length>255)||partes[0]==="build")
    throw fallo("Ruta de fuente fuera de ámbito.");
  return partes;
}
function arbolVerificado(entradas){
  if(!Array.isArray(entradas)||entradas.length>MAX_NODOS)throw fallo("Inventario de fuentes fuera de cota.");
  const root={hijos:new Map}, vistos=new Set, archivos=new Map;let total=0,nodos=0;
  for(const e of entradas){
    const [ruta,bytes]=Array.isArray(e)?e:[];
    const p=camino(ruta),dir=ruta.endsWith("/"),canonica=p.join("/");
    if(vistos.has(canonica)||!(bytes instanceof Uint8Array)||(dir&&bytes.byteLength!==0)||(total+=bytes.byteLength)>MAX_FUENTES)
      throw fallo("Entrada repetida, inválida o fuera de cota.");
    vistos.add(canonica);
    let actual=root;
    for(let i=0;i<p.length;i++){
      const nombre=p[i],esDir=i<p.length-1||dir;
      if(!actual.hijos?.has(nombre)){
        if(++nodos>MAX_NODOS)throw fallo("Cota del árbol superada.");
        actual.hijos.set(nombre,esDir?{hijos:new Map}:{datos:bytes.slice()});
      }
      const hijo=actual.hijos.get(nombre);
      if(!!hijo.hijos!==esDir)throw fallo("Colisión archivo/directorio.");
      actual=hijo;
    }
    if(!dir)archivos.set(canonica,actual.datos);
  }
  if(!root.hijos.get("AndroidManifest.xml")?.datos)throw fallo("Falta manifiesto.");
  function directorio(nodo){
    return Object.freeze({async *values(){
      for(const [name,h] of nodo.hijos){
        if(h.hijos)yield Object.freeze({name,kind:"directory",...directorio(h)});
        else yield Object.freeze({name,kind:"file",async getFile(){
          return {size:h.datos.length,arrayBuffer:async()=>h.datos.slice().buffer};
        }});
      }
    }});
  }
  return Object.freeze({
    arbol:directorio(root),
    listar:()=>[...archivos.keys()].sort(),
    archivo(ruta){
      camino(ruta);
      if(ruta.endsWith("/"))throw fallo("Ruta de archivo inválida.");
      const datos=archivos.get(ruta);
      return datos===undefined?null:Object.freeze({async getFile(){
        return {size:datos.length,arrayBuffer:async()=>datos.slice().buffer};
      }});
    },
  });
}
export async function abrirFuenteSnapshotBuild({version,captura,huella,proyecto}={}){
  if(version!==VERSION_FUENTE_SNAPSHOT_BUILD||typeof captura?.fuentesVerificadas!=="function"||
    typeof captura.sigueVigente!=="function"||!SHA.test(huella??""))
    throw fallo("Contrato de fuente snapshot inválido.");
  const identidad=validarIdentidadProyecto(captura.identidad);
  if(identidad.id!==proyecto||identidad.root!==RAIZ_PROYECTOS+"/"+proyecto||captura.raiz!==identidad.root||
    !Number.isSafeInteger(captura.revision)||captura.revision<0)
    throw fallo("Identidad o revisión de fuente incorrecta.");
  const revision=captura.revision;
  const arbol=arbolVerificado(await captura.fuentesVerificadas(huella));
  if(captura.revision!==revision)throw fallo("La captura cambió durante la lectura.");
  return Object.freeze({
    version,identidad,revision,
    // La función canónica calcula exactamente la revisión BuildService y, si
    // se da un staging, materializa los nombres lógicos. El llamador debe
    // suministrar una carpeta de staging vacía propia (no raíz de proyecto).
    procesar(destino=null,mapaFuentes=null){return procesarFuentes(arbol.arbol,destino,mapaFuentes);},
    listarRutas:arbol.listar,
    abrirArchivo:arbol.archivo,
    async sigueVigente(){try{return captura.revision===revision&&await captura.sigueVigente()===true;}catch{return false;}},
  });
}
