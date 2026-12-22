// A7.1: planificación de dependencia local sobre una captura UUID guardada.
// Sin red, ejecución, DOM ni OPFS. El anfitrión autoriza explícitamente y
// obtiene el candado de la misma raíz antes de revalidar/aplicar.
import {planDeJar,planDeAar,planDePaquete,unirPlanes,tipoDeFichero,destinoDeRutaDePaquete,sha256Hex} from "./planes-dependencias.js";
import {leerZip} from "./proyecto.js";
import {tipoDependencia,normalizarProcedenciaCatalogo} from "./inventario-dependencias-copia.mjs";

const MAX_BYTES=32*1024*1024,MAX_NODOS=9999,MAX_LEGADO=2*1024*1024;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA=/^[0-9a-f]{64}$/;
const LEGADO="deps.importado.json";
const ABI=/^(armeabi|armeabi-v7a|arm64-v8a|x86|x86_64|mips|mips64|riscv64)$/;
const PARTE=/^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
const PRIVADOS=new WeakMap();
const utf8=new TextEncoder();
const comparar=(a,b)=>a<b?-1:a>b?1:0;
const obj=a=>a!==null&&typeof a==="object"&&!Array.isArray(a);
const revisar=signal=>signal?.throwIfAborted();
const codificar=a=>utf8.encode(JSON.stringify(a));
function rutaSegura(ruta) {
  return typeof ruta==="string"&&ruta.length>0&&utf8.encode(ruta).length<=1024&&
    !/[\\\x00-\x1f\x7f]/.test(ruta)&&!/^[A-Za-z]:/.test(ruta)&&
    ruta.replace(/\/$/,"").split("/").every(p=>p&&p!=="."&&p!=="..");
}
function identidad(captura) {
  const {id,root}=captura?.identidad??{};
  if(typeof id!=="string"||!UUID.test(id)||root!=="/proyectos/"+id)
    throw new Error("Identidad UUID de proyecto no válida.");
  return id;
}
// Conserva carpetas explícitas e implícitas. Un archivo no puede ser padre
// de otro archivo/carpeta. No devuelve mapas mutables al consumidor.
function agregarNodo(nodos,ruta,dir) {
  const partes=ruta.split("/");
  for(let i=1;i<=partes.length;i++) {
    const nombre=partes.slice(0,i).join("/"), carpeta=i<partes.length||dir;
    if(nodos.has(nombre)&&nodos.get(nombre)!==carpeta)
      throw new Error("Colisión archivo/carpeta: "+nombre);
    nodos.set(nombre,carpeta);
    if(nodos.size>MAX_NODOS)throw new Error("El proyecto supera 9,999 nodos.");
  }
}
async function foto(captura,signal) {
  const id=identidad(captura);
  if(!Array.isArray(captura.entradas)||captura.entradas.length>MAX_NODOS)
    throw new Error("Captura fuera de cota.");
  const datos=new Map(),nodos=new Map(),vistos=new Set();
  let total=0;
  for(const e of captura.entradas) {
    revisar(signal);
    if(!Array.isArray(e)||e.length!==2||!rutaSegura(e[0])||!(e[1] instanceof Uint8Array))
      throw new Error("Entrada de captura inválida.");
    const dir=e[0].endsWith("/"),ruta=e[0].replace(/\/$/,"");
    if(vistos.has(ruta)||(dir&&e[1].length))throw new Error("Entrada de captura repetida o inválida: "+ruta);
    vistos.add(ruta);
    agregarNodo(nodos,ruta,dir);
    total+=e[1].length;
    if(total>MAX_BYTES)throw new Error("El proyecto supera 32 MiB.");
    if(!dir)datos.set(ruta,{bytes:e[1].slice()});
  }
  const manifiesto=[];
  for(const [ruta,dir] of [...nodos].sort(([a],[b])=>comparar(a,b))) {
    revisar(signal);
    if(dir){manifiesto.push([ruta,true]);continue;}
    const d=datos.get(ruta);
    d.sha256=await sha256Hex(d.bytes);
    manifiesto.push([ruta,false,d.bytes.length,d.sha256]);
  }
  revisar(signal);
  return {id,datos,nodos,total,huella:await sha256Hex(codificar([id,manifiesto]))};
}
function nombreValido(nombre) {
  return rutaSegura(nombre)&&!nombre.includes("/")&&nombre.length<=240&&tipoDeFichero(nombre);
}
function carpetaPaquete(ruta) {
  if(!rutaSegura(ruta)||!ruta.endsWith("/"))return false;
  const p=ruta.slice(0,-1).split("/");
  if(p[0]==="jar")return p.length===1;
  if(p[0]==="lib")return p.length===1||p.length===2&&ABI.test(p[1]);
  if(p[0]!=="res"||p.length>4)return false;
  return p.length===1||p[1]==="__deps"&&(p.length===2||
    /^[0-9a-f]{8,40}$/.test(p[2])&&(p.length===3||PARTE.test(p[3])));
}
function leerLegado(bytes) {
  if(bytes===undefined)return {version:1,origen:"importación local, sin red",artefactos:[]};
  if(bytes.length>MAX_LEGADO)throw new Error("Registro legado fuera de cota.");
  let d;
  try {d=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));}
  catch {throw new Error("Registro legado inválido; no se reemplaza.");}
  if(!obj(d)||d.version!==1||!Array.isArray(d.artefactos)||d.artefactos.length>MAX_NODOS)
    throw new Error("Registro legado inválido; no se reemplaza.");
  const rutas=new Set();
  for(const a of d.artefactos) {
    if(!obj(a)||!tipoDependencia(a.ruta)||rutas.has(a.ruta)||!SHA.test(a.sha256??"")||
       !Number.isSafeInteger(a.bytes)||a.bytes<0||a.bytes>MAX_BYTES||
       a.origen!==undefined&&(typeof a.origen!=="string"||a.origen.length>1024||/[\x00-\x1f\x7f]/.test(a.origen)))
      throw new Error("Entrada legado inválida; no se reemplaza.");
    if(a.catalogo!==undefined)normalizarProcedenciaCatalogo(a.catalogo,a.bytes,a.sha256);
    rutas.add(a.ruta);
  }
  return d;
}
async function planesLocales(archivos,signal) {
  if(!Array.isArray(archivos)||!archivos.length||archivos.length>MAX_NODOS)
    throw new Error("Selecciona .jar, .aar o .zip dentro de la cota.");
  let total=0;
  const fuentes=archivos.map(a=>{
    revisar(signal);
    if(!nombreValido(a?.nombre)||!(a.bytes instanceof Uint8Array)||!a.bytes.length)
      throw new Error("Archivo local inválido (.jar/.aar/.zip).");
    total+=a.bytes.length;
    if(total>MAX_BYTES)throw new Error("La selección supera 32 MiB.");
    let catalogo=null;
    if(a.catalogo!==undefined){
      if(!obj(a.catalogo)||!obj(a.catalogo.artefacto))throw new Error("Ficha de catálogo inválida.");
      const c=a.catalogo,o=c.artefacto;
      catalogo={coordenada:c.coordenada,fuente:c.fuente,licencia:c.licencia,
        artefacto:{extension:o.extension,fichero:o.fichero,bytes:o.bytes,sha256:o.sha256}};
      // Validate bounded scalar fields before the first async wait; the
      // actual archive bytes are hashed below, independently of this copy.
      normalizarProcedenciaCatalogo({...catalogo,relacion:o.extension==="jar"?"identico":"componente"},o.bytes,o.sha256);
    }
    return {nombre:a.nombre,bytes:a.bytes.slice(),catalogo};
  });
  let expandido=0,nodos=0;
  const planes=[],avisos=[];
  for(const a of fuentes) {
    revisar(signal);
    const tipo=tipoDeFichero(a.nombre);
    let catalogo=null;
    if(a.catalogo){
      // Recheck the original immutable Blob bytes, not just a UI claim.
      const hash=await sha256Hex(a.bytes);revisar(signal);
      if(a.catalogo.artefacto?.bytes!==a.bytes.length||a.catalogo.artefacto?.sha256!==hash||
         a.catalogo.artefacto?.extension!==tipo||a.catalogo.artefacto?.fichero?.split("/").at(-1)!==a.nombre)
        throw new Error("El artefacto seleccionado ya no coincide con la ficha verificada.");
      catalogo=normalizarProcedenciaCatalogo({...a.catalogo,relacion:tipo==="jar"?"identico":"componente"},a.bytes.length,hash);
    }
    let plan;
    if(tipo==="jar") {
      // JAR permanece opaco como en planDeJar: no se ejecuta ni se atribuye
      // contenido o coordenadas a sus clases. Su hash es el de los bytes.
      expandido+=a.bytes.length;nodos++;
      plan=planDeJar(a.nombre,a.bytes);
    } else {
      const entradas=await leerZip(a.bytes,{maxTotal:MAX_BYTES-expandido,maxEntradas:MAX_NODOS-nodos});
      revisar(signal);
      nodos+=entradas.length;
      for(const e of entradas) {
        expandido+=(e.datos?.length??0);
        if(tipo==="zip"&&!(e.dir?carpetaPaquete(e.ruta):destinoDeRutaDePaquete(e.ruta)))
          throw new Error("Entrada fuera de las carpetas de dependencias: "+e.ruta);
      }
      plan=tipo==="aar"?planDeAar(a.nombre,entradas):planDePaquete(entradas);
      const ignoradas=entradas.filter(e=>!e.dir).length-plan.ficheros.length;
      if(ignoradas>0)avisos.push(a.nombre+": "+ignoradas+" entradas no activadas (sin fusión de manifiesto o metadatos).");
    }
    if(expandido>MAX_BYTES||nodos>MAX_NODOS)throw new Error("La selección descomprimida supera 32 MiB o 9,999 nodos.");
    for(const f of plan.ficheros) {
      revisar(signal);
      const origen=tipo==="jar"?a.nombre:a.nombre+" → "+f.origen;
      if(!tipoDependencia(f.ruta)||!rutaSegura(f.ruta)||origen.length>1024||/[\x00-\x1f\x7f]/.test(origen))
        throw new Error("Ruta/origen de dependencia inválido: "+f.ruta);
      f.origen=origen;
      f.sha256=await sha256Hex(f.bytes);
      if(catalogo)f.catalogo=normalizarProcedenciaCatalogo(catalogo,f.bytes.length,f.sha256);
    }
    planes.push(plan);
  }
  // El contrato legado de unirPlanes rechaza cualquier repetición. Antes de
  // llamarlo colapsamos exclusivamente rutas/digest iguales; distintos bytes
  // nunca se pisan ni se elige silenciosamente el último paquete.
  const vistos=new Map();
  for(const p of planes) {
    p.ficheros=p.ficheros.filter(f=>{
      const anterior=vistos.get(f.ruta);
      if(anterior) {
        if(anterior.sha256!==f.sha256||anterior.bytes.length!==f.bytes.length)
          throw new Error("Colisión de dependencia con bytes distintos: "+f.ruta);
        if(f.catalogo&&anterior.catalogo&&JSON.stringify(f.catalogo)!==JSON.stringify(anterior.catalogo))
          throw new Error("Procedencias de catálogo distintas para "+f.ruta);
        if(f.catalogo&&!anterior.catalogo)anterior.catalogo=f.catalogo;
        avisos.push("Repetición idéntica: "+f.ruta+" ("+f.origen+").");
        return false;
      }
      vistos.set(f.ruta,f);
      return true;
    });
  }
  return {...unirPlanes(planes),avisos};
}
export async function planificarActivacionDependencias(captura,archivos,{signal}={}) {
  const revision=captura.revision??null;
  if(revision!==null&&(!Number.isSafeInteger(revision)||revision<0))throw Error("Revisión de proyecto inválida.");
  const actual=await foto(captura,signal);
  const local=await planesLocales(archivos,signal),crear=[],fichas=[];
  const nodos=new Map(actual.nodos);
  let nuevosBytes=0;
  for(const f of local.ficheros) {
    revisar(signal);
    agregarNodo(nodos,f.ruta,false);
    const anterior=actual.datos.get(f.ruta);
    if(anterior&&(anterior.sha256!==f.sha256||anterior.bytes.length!==f.bytes.length))
      throw new Error("Existe una dependencia con bytes distintos: "+f.ruta);
    const ficha=Object.freeze({ruta:f.ruta,bytes:f.bytes.length,sha256:f.sha256,origen:f.origen,
      estado:anterior?"existente":"crear",...(f.catalogo?{catalogo:f.catalogo}:{})});
    fichas.push(ficha);
    if(!anterior){crear.push({ficha,bytes:f.bytes.slice()});nuevosBytes+=f.bytes.length;}
    if(actual.total+nuevosBytes>MAX_BYTES)throw new Error("El proyecto resultante supera 32 MiB.");
  }
  let legado=null,metadatosNuevos=0;
  const registrar=fichas.filter(f=>f.estado==="crear"||f.catalogo);
  if(registrar.length) {
    agregarNodo(nodos,LEGADO,false);
    const anterior=actual.datos.get(LEGADO)?.bytes,d=leerLegado(anterior);
    const vistas=new Map(d.artefactos.map(a=>[a.ruta,a]));
    let cambiado=false;
    for(const f of registrar) {
      const previa=vistas.get(f.ruta);
      if(previa) {
        if(previa.sha256!==f.sha256||previa.bytes!==f.bytes)
          throw new Error("Registro legado incompatible con nueva dependencia: "+f.ruta);
        if(f.catalogo){
          if(previa.catalogo&&JSON.stringify(normalizarProcedenciaCatalogo(previa.catalogo,previa.bytes,previa.sha256))!==JSON.stringify(f.catalogo))
            throw new Error("Registro legado con procedencia de catálogo diferente: "+f.ruta);
          if(!previa.catalogo){previa.catalogo=f.catalogo;cambiado=true;metadatosNuevos++;}
        }
        continue;
      }
      d.artefactos.push({ruta:f.ruta,bytes:f.bytes,sha256:f.sha256,origen:f.origen,...(f.catalogo?{catalogo:f.catalogo}:{})});
      cambiado=true;if(f.catalogo)metadatosNuevos++;
    }
    if(d.artefactos.length>MAX_NODOS)throw new Error("Registro legado supera 9,999 entradas.");
    const nuevos=codificar(d);
    if(nuevos.length>MAX_LEGADO)throw new Error("Registro legado supera 2 MiB.");
    if(actual.total+nuevosBytes+nuevos.length-(anterior?.length??0)>MAX_BYTES)
      throw new Error("El proyecto resultante supera 32 MiB.");
    if(cambiado)legado={ruta:LEGADO,anterior:anterior?.slice()??null,bytes:nuevos};
  }
  revisar(signal);
  if((captura.revision??null)!==revision)throw Error("Revisión de proyecto cambió.");
  const plan=Object.freeze({proyectoId:actual.id,huella:actual.huella,...(revision!==null?{revision}:{}),archivos:Object.freeze(fichas),
    nuevos:crear.length,existentes:fichas.length-crear.length,nuevosBytes,metadatosNuevos,ignorados:local.ignorados,
    avisos:Object.freeze([...local.avisos]),lockPresente:actual.datos.has("deps.lock.json")});
  PRIVADOS.set(plan,{crear,legado});
  return plan;
}
// Devuelve copias separadas de bytes para que ni los objetos del usuario ni
// el adaptador puedan cambiar un plan ya aprobado por otra referencia.
export async function revalidarActivacionDependencias(plan,captura,{signal}={}) {
  const p=PRIVADOS.get(plan);
  if(!p)throw new Error("Plan desconocido; vuelve a preparar la selección.");
  const actual=await foto(captura,signal);
  if(actual.id!==plan.proyectoId||actual.huella!==plan.huella||(plan.revision??null)!==(captura.revision??null))
    throw new Error("El proyecto guardado cambió; vuelve a revisar la selección.");
  revisar(signal);
  return {crear:p.crear.map(({ficha,bytes})=>({ruta:ficha.ruta,sha256:ficha.sha256,bytes:bytes.slice()})),
    legado:p.legado?{ruta:LEGADO,anterior:p.legado.anterior?.slice()??null,bytes:p.legado.bytes.slice()}:null};
}

// Contrato de transacción: el anfitrión aporta conBloqueo(id, callback), y
// dentro del mismo candado capturar(id), crear(id,ruta,bytes) y
// anexarLegado(id,ruta,anterior,bytes). Las dos escrituras DEBEN ser
// condicionales/atómicas: o no tienen efecto y rechazan, o devuelven una
// función async de deshacer propia. Una función de deshacer solo quita la
// creación de esta operación o repone el descriptor previo, nunca el lock.
// No usar capturadores que adquieran el mismo candado nuevamente.
export async function aplicarActivacionDependencias(plan,{conBloqueo,capturar,crear,anexarLegado,signal}={}) {
  if(!PRIVADOS.has(plan)||![conBloqueo,capturar,crear,anexarLegado].every(f=>typeof f==="function"))
    throw new Error("Se requiere plan y adaptador de transacción de proyecto.");
  return conBloqueo(plan.proyectoId,async()=>{
    const q=await revalidarActivacionDependencias(plan,await capturar(plan.proyectoId),{signal});
    const propias=[];
    const registrar=f=>{if(typeof f!=="function")throw new Error("Escritura sin comprobante de deshacer: restauración completa no confirmada.");propias.push(f);};
    try {
      for(const f of q.crear) {
        revisar(signal);
        registrar(await crear(plan.proyectoId,f.ruta,f.bytes));
      }
      revisar(signal);
      if(q.legado)registrar(await anexarLegado(plan.proyectoId,LEGADO,q.legado.anterior,q.legado.bytes));
      revisar(signal);
      return {creadas:q.crear.map(f=>f.ruta),existentes:plan.existentes,registroActualizado:!!q.legado};
    } catch(causa) {
      const fallos=[];
      for(const deshacer of propias.reverse())try{await deshacer();}catch(e){fallos.push(e);}
      if(fallos.length)throw new AggregateError([causa,...fallos],"Activación fallida; restauración incompleta.");
      throw causa;
    }
  });
}
