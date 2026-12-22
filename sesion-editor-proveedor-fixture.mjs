// Frontera de sesión opt-in v2, no UI de producto. La sesión sólo opera un
// fixture de escritor v2 nuevo. No abre el registro de proyectos/OPFS real.
import {abrirDocumentosSnapshotFixture} from "./documentos-snapshot-fixture.mjs";
import {crearInventarioCopia} from "./inventario-copia.mjs";
import {validarIdentidadProyecto} from "./almacen-proyectos.mjs";
import {capturarLecturaMapaFixture} from "./lectura-mapa-fixture.mjs";
import {abrirFuenteSnapshotBuild} from "./fuente-snapshot-build.mjs";
import {zipDelArbol} from "./proyecto.js";
export async function abrirSesionEditorProveedorFixture({version,host,identidad:entrada,locks=globalThis.navigator?.locks,certificarAlcance=()=>false}={}){
  if(version!==2||!locks?.request||typeof host?.catalogo!=="function"||typeof host.renombrar!=="function")
    throw Error("Contrato sesión fixture inválido.");
  const identidad=validarIdentidadProyecto(entrada),pid=identidad.id,raiz="/proyectos/"+pid;
  if(identidad.root!==raiz)throw Error("Raíz fixture inválida.");
  async function certificar(){
    if(await certificarAlcance({version,proyecto:pid,espacio:"sesion-editor-fixture-v2"})!==true)throw Error("Sesión fixture no certificada.");
  }
  await certificar();
  // Esta fase admite una única sesión de interfaz por UUID; no resuelve
  // negociación de editores múltiples ni lectores no cooperativos.
  let entregar,fallar,soltar;
  const adquirido=new Promise((res,rej)=>{entregar=res;fallar=rej;});
  const retener=new Promise(res=>{soltar=res;});
  let viva=false;
  const solicitud=locks.request("fixture-v2:sesion:"+pid,{mode:"exclusive",ifAvailable:true},lock=>{
    if(!lock){fallar(Error("Otra sesión fixture abierta."));return;}
    viva=true;entregar();return retener;
  });
  Promise.resolve(solicitud).catch(fallar).finally(()=>{viva=false;});
  await adquirido;
  let documentos,cat,inventario,ocupado=false,componiendo=false,fallo=false;
  function ruta(rel){return raiz+"/"+rel;}
  function indice(c){
    const inv=crearInventarioCopia(ruta);
    for(const f of c.filas)inv.agregar(f.ruta);
    return inv;
  }
  try{
    cat=await host.catalogo();
    if(cat.proyecto!==pid||cat.instalacion!==null)throw Error("Sesión requiere fixture nuevo, no copia migrada.");
    inventario=indice(cat);
    documentos=abrirDocumentosSnapshotFixture({version:2,identidad,host,locks,
      programar:()=>Symbol("guardado-manual"),cancelar:()=>{}});
  }catch(e){soltar();throw e;}
  function exigir(){
    if(!viva||fallo||ocupado)throw Error("Sesión fixture no disponible; termina o reabre.");
  }
  async function accion(fn){
    exigir();ocupado=true;
    try{await certificar();return await fn();}
    finally{ocupado=false;}
  }
  function refRuta(r){return cat.filas.find(f=>ruta(f.ruta)===r);}
  function estado(){
    return {ocupado,componiendo,fallo,revision:cat.revision,archivos:inventario.listar().map(e=>({...e,documento:refRuta(e.ruta).documento})),
      pestanas:documentos.pestanas().map(r=>({ruta:r,documento:refRuta(r)?.documento??null,estado:documentos.estado(r)})),
      activa:documentos.activa()};
  }
  return Object.freeze({
    identidad,estado,
    abrir(r){return accion(()=>{if(!refRuta(r))throw Error("Ruta fuera del inventario.");return documentos.abrirRuta(r);});},
    editar(r,texto,opciones){exigir();return documentos.cambiarTexto(r,texto,opciones);},
    mover(r,opciones){exigir();return documentos.moverCursor(r,opciones);},
    componer(activo){exigir();componiendo=!!activo;},
    guardar(r){return accion(async()=>{if(componiendo)throw Error("Composición activa.");const saved=await documentos.guardar(r);cat=await host.catalogo();inventario=indice(cat);return saved;});},
    async renombrar(documento,destino){
      return accion(async()=>{
        if(componiendo)throw Error("Composición activa.");
        if(documentos.foto().documentos.some(d=>d.sucio||["guardando","conflicto","pendiente","error"].includes(d.autoguardado.estado)))
          throw Error("Hay borradores o documentos ocupados; guarda o resuelve antes.");
        const anterior=cat.filas.find(f=>f.documento===documento);
        if(!anterior)throw Error("Documento fuera de catálogo.");
        let commit=false;
        try{
          const nuevo=await host.renombrar(cat.revision,anterior.ruta,destino);commit=true;
          const ref=nuevo.filas.find(f=>f.documento===documento);
          if(!ref||ref.ruta!==destino||ref.blob!==anterior.blob||ref.sha256!==anterior.sha256)
            throw Error("Identidad o bytes no coinciden después del CAS.");
          if(documentos.estado(ruta(anterior.ruta))){
            const remap=await documentos.remapearRutaLimpia(ruta(anterior.ruta),ruta(destino));
            if(!remap.ok)throw Error(remap.motivo);
          }
          cat=nuevo;inventario=indice(cat);
          return estado();
        }catch(e){if(commit)fallo=true;throw e;}
      });
    },
    capturar(huella){return accion(async()=>{
      if(componiendo||documentos.foto().documentos.some(d=>d.sucio||["guardando","conflicto","pendiente","error"].includes(d.autoguardado.estado)))
        throw Error("Documentos pendientes.");
      const cap=await capturarLecturaMapaFixture(host,identidad);
      if(cap.revision!==cat.revision)throw Error("Catálogo cambió; reabre sesión.");
      const fuentes=await cap.fuentesVerificadas(huella),build=await abrirFuenteSnapshotBuild({version:1,captura:cap,huella,proyecto:pid});
      return {revision:cap.revision,zip:zipDelArbol(fuentes),revisionBuild:await build.procesar()};
    });},
    cerrar(){exigir();if(componiendo||documentos.foto().documentos.some(d=>d.sucio||["guardando","conflicto","pendiente","error"].includes(d.autoguardado.estado)))
      throw Error("No cerrar con documentos pendientes.");
      documentos.desconectar();viva=false;soltar();
    },
  });
}
