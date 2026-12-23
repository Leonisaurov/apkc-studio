// Sólo se carga por superposición del servidor de pruebas. Nunca queda
// seleccionado por URL ni se publica como módulo del shell de Studio.
import {montarCuotaFixture} from "./panel-cuota-fixture.mjs";
import {montarRecuperacionSeleccionFixture} from "./recuperacion-seleccion-fixture.mjs";
import {abrirRegistroNuevosV2Fixture} from "./registro-proyectos-v2-fixture.mjs";
import {abrirDocumentosSnapshotFixture} from "./documentos-snapshot-fixture.mjs";
import {crearServiciosEditorFixture} from "./servicios-editor-proveedor-fixture.mjs";
import {crearSelectorProveedorProyecto} from "./selector-proveedor-proyecto.mjs";
import {decodificarPng,crearLecturaPngGuardado} from "./visor-png-copia.mjs";
import {capturarLecturaMapaFixture} from "./lectura-mapa-fixture.mjs";
import {inspeccionarCopiaGuardada} from "./migracion-proyectos.mjs";
import {abrirFuenteSnapshotBuild} from "./fuente-snapshot-build.mjs";
import {abrirLecturaEditorSnapshot} from "./lectura-editor-snapshot.mjs";
import {conLeaseCatalogoFixture} from "./escritor-snapshot-fixture.mjs";
import {bytesTexto,rutaNuevaPng} from "./editor-copia-opfs.mjs";
import {analizarXml} from "./android-diseno/vista-xml.mjs";
import {revisionConHuella} from "./documentos-adaptador.mjs";
export async function abrirProveedorEditorFixture(id){
  // La sustitución de módulo del servidor de test es la selección explícita
  // de este registro aislado. El hash de URL sólo identifica un registro
  // v2 listo; no crea ni activa un proveedor por sí mismo.
  const registro=abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:a=>a.version===1&&a.espacio==="apkc-registro-nuevos-v2-fixture-v1"});
  const seleccionar=crearSelectorProveedorProyecto({
    leerLegacy:async()=>null, // namespace de laboratorio aislado; no consulta datos reales
    abrirLegacy:async()=>{throw Error("Legacy no disponible en laboratorio.");},
    leerVersionado:id=>registro.consultar(id),abrirVersionado:r=>registro.seleccionar(r.identidad.id,r.versionLector),
    permitirVersionado:"laboratorio",
  });
  const {identidad,host,revisionMetadatos}=await seleccionar(id);
  const raiz=identidad.root,decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
  let fallido=false,documentos=null,notificarVista=null,recuperacion=null,cuota=null;
  let resolver,rechazar,soltar;
  const obtenida=new Promise((r,j)=>{resolver=r;rechazar=j;});
  const retenida=new Promise(r=>{soltar=r;});
  const p=navigator.locks.request("fixture-v2:pagina-editor:"+id,{mode:"exclusive",ifAvailable:true},lock=>{
    if(!lock){rechazar(Error("Otra página fixture abierta."));return;}
    resolver();return retenida;
  });
  Promise.resolve(p).catch(rechazar);
  await obtenida;
  addEventListener("pagehide",()=>{fallido=true;soltar();recuperacion?.dispose();cuota?.dispose();},{once:true});
  try{await host.catalogo();}catch(e){soltar();throw e;}
  const estado=document.getElementById("estado");
  if(estado){
    const montaje=document.createElement("div");estado.after(montaje);
    recuperacion=montarRecuperacionSeleccionFixture({montaje,registro,id,identidad,revision:revisionMetadatos,
      alInvalidar(){
        // El writer de esta generación ya está sellado por el registro.
        // Conservar DocumentStore/draft y permitir otra selección explícita.
        fallido=true;soltar();cuota?.dispose();notificarVista?.();
      }});
    cuota=montarCuotaFixture(montaje,{consultar:async()=>{exigir();const foto=await host.consultarCuota();exigir();await host.catalogo();exigir();return foto;}});
  }
  function rel(r){
    if(typeof r!=="string"||!r.startsWith(raiz+"/"))throw Error("Ruta fuera del fixture.");
    const p=r.slice(raiz.length+1);
    if(!p||p.split("/").some(x=>!x||x==="."||x===".."||/[\\\x00-\x1f\x7f]/.test(x)))throw Error("Ruta inválida.");
    return p;
  }
  const ruta=relativa=>{const r=raiz+"/"+relativa;rel(r);return r;};
  function exigir(){if(fallido)throw Error("La revisión guardada cambió; vuelve a abrir esta misma copia.");}
  const protegido={...host,
    leerDocumento(r){exigir();return host.leerDocumento(r);},
    prepararEdicion(x){exigir();return host.prepararEdicion(x);},
    confirmar(op){exigir();return host.confirmar(op);},
  };
  async function abrirCaptura(){
    exigir();
    const cap=await capturarLecturaMapaFixture(host,identidad);
    const {huella}=await inspeccionarCopiaGuardada({fs:cap.fs,identidad});
    const fuente=await abrirFuenteSnapshotBuild({version:1,captura:cap,huella,proyecto:id});
    return abrirLecturaEditorSnapshot({version:1,fuente,proyecto:id});
  }
  async function validarRevisionBusqueda(revision){
    exigir();
    const c=await host.catalogo();
    exigir();
    return c.revision===revision;
  }
  const capturasDiseno=new WeakSet();
  const archivos=Object.freeze({
    contexto:Object.freeze({identidad,rutas:{raiz},documento:id,generacion:"fixture-v2:"+id,candado:"fixture-v2:documentos:"+id,ajustesSdk:"fixture-v2:sdk:"+id}),
    ruta,
    async listarActual(){exigir();return (await host.catalogo()).filas.map(f=>f.ruta);},
    fs:Object.freeze({async leer(r){exigir();const x=await host.leerDocumento(rel(r));return {tipo:"contenido",bytes:x?.datos??null};}}),
    async leerTextoGuardado(r,esperado){const x=await host.leerDocumento(rel(r));if(!x||decoder.decode(x.datos)!==esperado)throw Error("El texto guardado cambió.");return x.datos;},
    async conLecturaBusqueda(usar,signal){
      if(typeof usar!=="function")throw Error("Consulta inválida.");
      signal?.throwIfAborted();
      const lector=await abrirCaptura();
      let activa=true;
      const comprobar=()=>{exigir();signal?.throwIfAborted();if(!activa)throw Error("Captura de búsqueda terminada.");};
      try{
        comprobar();
        const valor=await usar(await lector.listar(),async(r,s)=>{
          comprobar();s?.throwIfAborted();
          const leido=await lector.fs.leer(r,s);
          comprobar();return leido;
        },lector.revision);
        comprobar();
        if(!await lector.sigueVigente())throw Error("Revisión de búsqueda obsoleta.");
        comprobar();return valor;
      }finally{activa=false;}
    },
    validarRevisionBusqueda,
    async conLoteBusqueda(rutas,revision,usar){
      if(!Array.isArray(rutas)||!rutas.length||rutas.length>16||new Set(rutas).size!==rutas.length||typeof usar!=="function")
        throw Error("Lote de búsqueda inválido.");
      // Único orden documentos → catálogo, igual al lote de dependencias.
      // No se escribe: el callback síncrono solo prepara/aplica borradores.
      return navigator.locks.request("fixture-v2:documentos:"+id,{mode:"exclusive"},()=>conLeaseCatalogoFixture(id,async()=>{
        if(!await validarRevisionBusqueda(revision))throw Error("Revisión de búsqueda obsoleta.");
        const lecturas=new Map();
        for(const r of rutas){
          const relativa=rel(r);
          if(relativa==="AndroidManifest.xml")throw Error("Manifest de sólo lectura en el laboratorio.");
          const f=await host.leerDocumento(relativa);
          if(!f||f.revision!==revision)throw Error("Ruta o revisión obsoleta.");
          const {texto}=await bytesTexto({async getFile(){return new Blob([f.datos]);}});
          lecturas.set(r,Object.freeze({ruta:r,texto,revision:revisionConHuella(f.blob,texto)}));
        }
        if(!await validarRevisionBusqueda(revision))throw Error("Revisión de búsqueda obsoleta.");
        // Uso inmediato y síncrono bajo el lease.
        return usar(r=>lecturas.get(r));
      }));
    },
    async capturarDiseno(){
      exigir();
      const cap=await capturarLecturaMapaFixture(host,identidad);
      const {huella}=await inspeccionarCopiaGuardada({fs:cap.fs,identidad});
      const fuente=await abrirFuenteSnapshotBuild({version:1,captura:cap,huella,proyecto:id});
      const lector=abrirLecturaEditorSnapshot({version:1,fuente,proyecto:id});
      const sigueVigente=async()=>{exigir();return await lector.sigueVigente();};
      async function validarDocumento(doc){
        exigir();
        const f=await host.leerDocumento(rel(doc.ruta));
        return !!(f&&f.revision===cap.revision&&doc.guardado===decoder.decode(f.datos)&&
          doc.revision===revisionConHuella(f.blob,doc.guardado)&&await sigueVigente());
      }
      if(!await sigueVigente())throw Error("La revisión de diseño cambió.");
      const vista=Object.freeze({proyecto:id,revision:cap.revision,sigueVigente,validarDocumento,
        async conEdicion(doc,usar){
          if(typeof usar!=="function")throw Error("Edición de diseño inválida.");
          // Mismo orden que el lote de borradores. No se escribe al catálogo;
          // la revisión de la captura y el documento se verifican dentro del lease.
          return navigator.locks.request("fixture-v2:documentos:"+id,{mode:"exclusive"},()=>conLeaseCatalogoFixture(id,async()=>{
            if(!await validarDocumento(doc))throw Error("La revisión guardada cambió; vuelve a abrir el diseño.");
            exigir();
            return usar();
          }));
        },
        async leer(r){
          const v=await lector.leerTexto(r);
          return v&&v.bytes.length<=64*1024?v.texto:null;
        },
        leerImagen:lector.leerImagen,
      });
      capturasDiseno.add(vista);return vista;
    },
    async importarPng(layout,nombre,imagen,vigente,{vista,doc}={}){
      exigir();
      if(typeof vigente!=="function"||!capturasDiseno.has(vista)||vista.proyecto!==id||doc?.ruta!==ruta(layout))
        throw Error("Selección de diseño ajena u obsoleta.");
      rutaNuevaPng(layout,nombre,[]); // valida la solicitud antes de decodificar
      if(!(imagen instanceof Blob)||imagen.size>1024*1024)throw Error("El PNG supera la cota de 1 MiB del laboratorio.");
      // Materializa exactamente los bytes que pasarán al escritor; ni el
      // archivo ni su etiqueta MIME deciden si es un PNG.
      const datos=new Uint8Array(await imagen.arrayBuffer());
      if(datos.byteLength!==imagen.size)throw Error("El tamaño del PNG cambió.");
      const bitmap=await decodificarPng(new Blob([datos],{type:"image/png"}));bitmap.close();
      if(!vigente())return null;
      return navigator.locks.request("fixture-v2:documentos:"+id,{mode:"exclusive"},async()=>{
        if(!vigente())return null;
        if(!await vista.validarDocumento(doc))throw Error("La revisión guardada cambió; vuelve a abrir el diseño.");
        const cat=await host.catalogo();
        if(cat.revision!==vista.revision)throw Error("La revisión guardada cambió; vuelve a abrir el diseño.");
        const destino=rutaNuevaPng(layout,nombre,cat.filas.map(f=>f.ruta));
        if(cat.filas.length>=64||cat.filas.reduce((n,f)=>n+f.bytes,0)+datos.length>1024*1024)
          throw Error("La importación supera la cota de 64 archivos o 1 MiB del catálogo del laboratorio.");
        // Una declaración drawable en values (también variantes) reserva
        // el nombre sin que exista un fichero drawable homónimo.
        const base=(layout.startsWith("src/main/")?"src/main/":"")+"res/";
        for(const f of cat.filas){
          if(!f.ruta.startsWith(base)||!/^values(?:-[^/]+)?\/[^/]+\.xml$/i.test(f.ruta.slice(base.length)))continue;
          const xml=await vista.leer(ruta(f.ruta));
          if(xml===null)throw Error("No se pudo verificar el inventario XML de recursos.");
          const raiz=analizarXml(xml,{estricto:true});
          if(raiz.nombre!=="resources")throw Error("Inventario XML de recursos no verificable.");
          if(raiz.hijos.some(n=>n.atributos?.name===nombre&&(n.nombre==="drawable"||n.atributos?.type==="drawable")))
            throw Error("Ya existe un drawable con ese nombre. Elige otro.");
        }
        if(!vigente())return null;
        if(!await vista.sigueVigente())throw Error("La revisión guardada cambió; vuelve a abrir el diseño.");
        // El escritor toma lease de catálogo y verifica CAS/ausencia dentro
        // de su transacción. No tomar ese lease también aquí.
        await host.aplicarLote({revision:cat.revision,operacion:crypto.randomUUID(),
          cambios:[{ruta:destino,anterior:null,datos}],vigente:()=>{exigir();return vigente();}});
        return destino;
      });
    },
    leerImagen:crearLecturaPngGuardado({relativa:rel,async abrir(r){
      exigir();
      const x=await host.leerDocumento(rel(r));
      exigir();
      return x?.datos??null;
    }}),
  });
  const servicios=crearServiciosEditorFixture({identidad,host,documentos:()=>documentos,exigir,
    async confirmarIdentidad(){exigir();const r=await registro.consultarMetadatos(id);exigir();
      return r?.estado==="listo"&&!r.papelera&&r.proveedor==="v2"&&JSON.stringify(r.identidad)===JSON.stringify(identidad)&&
      r.revision===revisionMetadatos;}});
  return Object.freeze({
    modo:"fixture-v2",archivos,get fallido(){return fallido;},
    capacidades:Object.freeze({exportar:true,build:true,publicacion:true,leerPng:true,disenoLectura:true,disenoPropiedades:true,disenoEstructura:true,importarPng:true,busqueda:true,renombreXml:true}),
    crearDocumentos(opciones){
      documentos=abrirDocumentosSnapshotFixture({version:2,identidad,host:protegido,...opciones});
      notificarVista=()=>opciones?.alCambiar?.(documentos.foto(),{motivo:"seleccion-obsoleta"});
      return documentos;
    },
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
