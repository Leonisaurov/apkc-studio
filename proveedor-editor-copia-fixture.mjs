// Sólo se carga por superposición del servidor de pruebas. Nunca queda
// seleccionado por URL ni se publica como módulo del shell de Studio.
import {abrirEscritorSnapshotFixture} from "./escritor-snapshot-fixture.mjs";
import {abrirDocumentosSnapshotFixture} from "./documentos-snapshot-fixture.mjs";
import {crearIdentidadProyecto} from "./almacen-proyectos.mjs";
import {crearServiciosEditorFixture} from "./servicios-editor-proveedor-fixture.mjs";
import {revisionConHuella} from "./documentos-adaptador.mjs";
export const ID_EDITOR_FIXTURE="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export async function abrirProveedorEditorFixture(id){
  if(id!==ID_EDITOR_FIXTURE)throw Error("UUID no autorizado por fixture.");
  const identidad=crearIdentidadProyecto({id,package:"com.ejemplo.fixture",nombre:"Editor fixture"});
  const host=abrirEscritorSnapshotFixture(id,{version:2,certificarAlcance:a=>a.proyecto===id&&a.version===2&&a.espacio==="apkc-escritor-snapshot-fixture-v2"});
  const raiz=identidad.root,decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
  let fallido=false,documentos=null;
  let resolver,rechazar,soltar;
  const obtenida=new Promise((r,j)=>{resolver=r;rechazar=j;});
  const retenida=new Promise(r=>{soltar=r;});
  const p=navigator.locks.request("fixture-v2:pagina-editor:"+id,{mode:"exclusive",ifAvailable:true},lock=>{
    if(!lock){rechazar(Error("Otra página fixture abierta."));return;}
    resolver();return retenida;
  });
  Promise.resolve(p).catch(rechazar);
  await obtenida;
  addEventListener("pagehide",()=>soltar(),{once:true});
  const c=await host.catalogo();
  if(c.instalacion!==null)throw Error("Fixture migrado no habilitado.");
  function rel(r){
    if(typeof r!=="string"||!r.startsWith(raiz+"/"))throw Error("Ruta fuera del fixture.");
    const p=r.slice(raiz.length+1);
    if(!p||p.split("/").some(x=>!x||x==="."||x===".."||/[\\\x00-\x1f\x7f]/.test(x)))throw Error("Ruta inválida.");
    return p;
  }
  const ruta=relativa=>{const r=raiz+"/"+relativa;rel(r);return r;};
  function exigir(){if(fallido)throw Error("Sesión incoherente; reabre el fixture.");}
  const protegido={...host,
    leerDocumento(r){exigir();return host.leerDocumento(r);},
    prepararEdicion(x){exigir();return host.prepararEdicion(x);},
    confirmar(op){exigir();return host.confirmar(op);},
  };
  const archivos=Object.freeze({
    contexto:Object.freeze({identidad,rutas:{raiz},documento:id,generacion:"fixture-v2:"+id,candado:"fixture-v2:documentos:"+id,ajustesSdk:"fixture-v2:sdk:"+id}),
    ruta,
    async listarActual(){exigir();return (await host.catalogo()).filas.map(f=>f.ruta);},
    fs:Object.freeze({async leer(r){exigir();const x=await host.leerDocumento(rel(r));return {tipo:"contenido",bytes:x?.datos??null};}}),
    async leerTextoGuardado(r,esperado){const x=await host.leerDocumento(rel(r));if(!x||decoder.decode(x.datos)!==esperado)throw Error("El texto guardado cambió.");return x.datos;},
    async leerImagen(){throw Error("Imágenes no conectadas al proveedor fixture.");},
  });
  const servicios=crearServiciosEditorFixture({identidad,host,documentos:()=>documentos,exigir});
  return Object.freeze({
    modo:"fixture-v2",archivos,get fallido(){return fallido;},
    capacidades:Object.freeze({exportar:true,build:true,publicacion:false}),
    crearDocumentos(opciones){documentos=abrirDocumentosSnapshotFixture({version:2,identidad,host:protegido,...opciones});return documentos;},
    ...servicios,
    registrarApertura:async()=>{}, // No registro real en este fixture.
    async renombrarLimpio(documentos,de,a){
      exigir();const cat=await host.catalogo(),anterior=cat.filas.find(f=>f.ruta===rel(de)),doc=documentos.estado(de);
      if(!anterior||!doc||doc.sucio||documentos.foto().documentos.some(d=>d.sucio||["guardando","conflicto","pendiente","error"].includes(d.autoguardado.estado)))
        throw Error("Documentos pendientes o ruta obsoleta.");
      const leido=await host.leerDocumento(rel(de));
      if(!leido||leido.revision!==cat.revision||revisionConHuella(leido.blob,decoder.decode(leido.datos))!==doc.revision||doc.guardado!==decoder.decode(leido.datos))
        throw Error("Revisión obsoleta; reabre la ruta.");
      let commit=false;
      try{
        const nuevo=await host.renombrar(cat.revision,rel(de),rel(a));commit=true;
        const f=nuevo.filas.find(x=>x.documento===anterior.documento);
        if(!f||f.ruta!==rel(a)||f.blob!==anterior.blob||f.sha256!==anterior.sha256)throw Error("Identidad no coincide.");
        const r=await documentos.remapearRutaLimpia(de,a);
        if(!r.ok)throw Error(r.motivo);
      }catch(e){if(commit)fallido=true;throw e;}
    },
  });
}
