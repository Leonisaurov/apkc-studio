// A7.4: contrato y puente local de firma Release por operación. No DOM, red,
// OPFS, registro de última APK ni publicación. El anfitrión monta un staging
// aislado, verifica SDK/fuentes bajo el candado y pide consentimiento explícito.
import {crearSolicitudBuild,argvDeSolicitud,crearArtefactoBuild,resultadoTerminadoOk,
  veredictoVerificacionValido,verificarArtefactoBuild} from "./servicio-build.mjs";
import {leerZip} from "./proyecto.js";
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const SHA=/^[a-f0-9]{64}$/;
const MAX_CLAVE=8*1024*1024,MAX_PAQUETE=64*1024*1024,MAX_FIRMA=512*1024;
const planes=new WeakSet(),consumidos=new WeakSet(),permisos=new WeakMap(),resultados=new WeakMap();
const texto=a=>typeof a==="string";
const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),x=>x.toString(16).padStart(2,"0")).join("");
const parar=s=>s?.throwIfAborted();
const fallo=mensaje=>new Error(mensaje);
function huella(s) {
  if(!texto(s))throw fallo("Huella de certificado inválida.");
  const r=s.replaceAll(":","").toLowerCase();
  if(!SHA.test(r))throw fallo("Huella de certificado inválida.");
  return r;
}
function aliasSeguro(alias) {
  if(!texto(alias)||!alias||alias.length>128||alias!==alias.trim()||/[\x00-\x1f\x7f]/.test(alias)||
      alias.toLowerCase()==="androiddebugkey")throw fallo("El alias de release no es válido o corresponde a debug.");
  return alias;
}
function exigir(plan) {if(!planes.has(plan))throw fallo("Solicitud de release no reconocida.");}
function copiarBytes(bytes,max,mensaje) {
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.byteLength>max)throw fallo(mensaje);
  return bytes.slice();
}

// Los metadatos que se presentan al usuario NO contienen contraseña, JKS ni
// identificadores de una clave debug. idBuild es propio de esta operación.
export function prepararFirmaReleaseCopia({proyectoId,revisionProyecto,sdk,formato,alias,
  certificadoSha256,keystoreSha256,idBuild=globalThis.crypto?.randomUUID()}={}) {
  if(!UUID.test(proyectoId??"")||!UUID.test(idBuild??"")||proyectoId===idBuild||!SHA.test(revisionProyecto??"")||
      !["apk","aab"].includes(formato)||!SHA.test(keystoreSha256??""))
    throw fallo("Solicitud de release inválida.");
  alias=aliasSeguro(alias);certificadoSha256=huella(certificadoSha256);
  const proyecto="/proyectos/"+proyectoId;
  // Es una ruta en el staging efímero; el puente nunca ofrece persistir la clave.
  const rutaClave="/firma-release/"+idBuild+"/clave";
  const solicitud=crearSolicitudBuild({proyecto,revisionProyecto,tipo:"release",sdk,
    incremental:false,v4:false,keystore:{ruta:rutaClave,alias},
    destino:{tipo:"release-local",id:[idBuild,formato,keystoreSha256,certificadoSha256].join(":")}});
  if(!solicitud.sdk.seleccionSdk)throw fallo("Se requiere el SDK del catálogo verificado del proyecto.");
  const rutaArtefacto=proyecto+"/build/app."+formato;
  // Referencia virtual privada por build; nunca ultimaApk del proyecto.
  const referenciaLocal="/estado-proyectos/"+proyectoId+"/release/"+idBuild+"/app."+formato;
  const plan=Object.freeze({proyectoId,idBuild,formato,revisionProyecto,alias,certificadoSha256,
    keystoreSha256,rutaClave,rutaArtefacto,referenciaLocal,solicitud});
  planes.add(plan);return plan;
}
export function autorizarFirmaReleaseCopia(plan,{confirmado=false}={}) {
  exigir(plan);
  // El llamador lo crea solo al pulsar una confirmación que muestra el
  // plan exacto. No almacenar, serializar ni reutilizar esta autorización.
  if(confirmado!==true||consumidos.has(plan))throw fallo("Confirma una nueva operación de firma release.");
  const permiso=Object.freeze({});
  permisos.set(permiso,plan);
  return permiso;
}

function lineas(resultado) {
  const t=String(resultado?.consola??"");
  if(t.length>300000)throw fallo("Salida de firma fuera de cota.");
  return t.replace(/\u001b\[[0-9;?]*[A-Za-z]/g,"").split(/\r?\n/)
    .map(l=>l.trim().replace(/^\[verify\]\s*/,"")).filter(Boolean);
}
function identidades(resultado) {
  if(!resultadoTerminadoOk(resultado))throw fallo("No se pudo inspeccionar el almacén de claves.");
  const datos=lineas(resultado).filter(l=>l.startsWith("keystore-json: "));
  if(datos.length!==1)throw fallo("El almacén no devolvió una identidad verificable.");
  let d;
  try{d=JSON.parse(datos[0].slice("keystore-json: ".length));}catch{throw fallo("Identidad de firma no válida.");}
  if(!Array.isArray(d?.entries)||!Number.isSafeInteger(d.keys)||d.keys<1||d.entries.length>256)
    throw fallo("El almacén no contiene claves verificables.");
  const r=[],vistos=new Set();
  for(const e of d.entries) {
    if(!texto(e?.alias)||vistos.has(e.alias))throw fallo("Identidades de firma ambiguas.");
    vistos.add(e.alias);
    if(e.alias.toLowerCase()==="androiddebugkey"||/\bCN=Android Debug(?:,|$)/i.test(e.subject??""))continue;
    try{r.push(Object.freeze({alias:aliasSeguro(e.alias),sha256:huella(e.sha256),
      validezHasta:/^\d{4}-\d{2}-\d{2}$/.test(e.notAfter??"")?e.notAfter:null}));}
    catch{ /* no se ofrece una entrada sin huella válida */ }
  }
  if(!r.length)throw fallo("No se encontró una identidad release verificable.");
  return Object.freeze(r);
}

// Adaptador de inspección: su staging pertenece a esta operación y solo
// acepta la ruta fija. Nunca envía consola, argumentos ni errores crudos
// al llamador. El anfitrión cierra/borra TODO el staging en su finally.
export async function inspeccionarClaveReleaseCopia({clave,storepass,idBuild=globalThis.crypto?.randomUUID(),
  escribirClave,ejecutar,limpiarClave,signal}={}) {
  if(!UUID.test(idBuild??"")||![escribirClave,ejecutar,limpiarClave].every(f=>typeof f==="function")||
      !texto(storepass)||!storepass.length||storepass.length>1024)throw fallo("Inspección de firma inválida.");
  const datos=copiarBytes(clave,MAX_CLAVE,"Almacén de claves vacío o demasiado grande.");
  const ruta="/firma-release/"+idBuild+"/clave";
  let r,limpio=false;
  const argv=["keystore","--keystore",ruta,"--storepass",storepass];
  try{
    parar(signal);const keystoreSha256=await digest(datos);
    await escribirClave(ruta,datos);
    parar(signal);r=await ejecutar(argv);parar(signal);
    return Object.freeze({idBuild,keystoreSha256,identidades:identidades(r)});
  }catch{throw fallo("No se pudo verificar la clave de release.");}
  finally{
    argv.fill("");datos.fill(0);storepass="";r=null;
    try{await limpiarClave(ruta);limpio=true;}catch{}
    if(!limpio)throw fallo("No se pudo confirmar la limpieza temporal de la clave. Cierra y descarta el staging.");
  }
}
function verificarSalida(resultado,formato) {
  if(!resultadoTerminadoOk(resultado))return false;
  const ls=lineas(resultado),corte=ls.findIndex(l=>/^certificado\b/.test(l));
  const antes=corte<0?ls:ls.slice(0,corte);
  if(!antes.some(l=>/^v1 \(JAR signing\): ok(?:\s|—|$)/.test(l)))return false;
  const bundle=ls.some(l=>/^el paquete es un \.aab \(bundle por contenido: BundleConfig\.pb sin bloque de firmas\): la firma es JAR v1/.test(l));
  if(formato==="apk")return !bundle&&veredictoVerificacionValido(resultado);
  return formato==="aab"&&bundle&&!antes.some(l=>/^v[234](?:\.[0-9]+)? \(/.test(l));
}

// Extrae únicamente el certificado DER del SignedData de un bloque PKCS#7
// generado por el firmador medido. NO verifica criptografía: eso lo hace
// APKC verify sobre exactamente los mismos bytes y la coherencia v1/v2/v3.
function tlv(b,at,limite) {
  const inicio=at;
  if(at+2>limite)throw fallo("Firma DER truncada.");
  const tag=b[at++];let n=b[at++];
  if(n&128) {
    const k=n&127;if(k<1||k>4||at+k>limite||b[at]===0)throw fallo("Longitud DER inválida.");
    n=0;for(let i=0;i<k;i++)n=n*256+b[at++];
    if(n<128)throw fallo("Longitud DER no canónica.");
  }
  if(at+n>limite)throw fallo("Firma DER truncada.");
  return {tag,inicio,contenido:at,fin:at+n};
}
function hijos(b,nodo) {
  const lista=[];let i=nodo.contenido;
  while(i<nodo.fin) {
    if(lista.length>=32)throw fallo("Estructura de firma fuera de cota.");
    const a=tlv(b,i,nodo.fin);lista.push(a);i=a.fin;
  }
  return lista;
}
function certificadoDer(b) {
  if(!(b instanceof Uint8Array)||!b.length||b.length>MAX_FIRMA)throw fallo("Firma fuera de cota.");
  const raiz=tlv(b,0,b.length);
  if(raiz.tag!==0x30||raiz.fin!==b.length)throw fallo("Firma PKCS#7 inválida.");
  const [oid,env,...extras]=hijos(b,raiz);
  const signedData=[0x2a,0x86,0x48,0x86,0xf7,0x0d,0x01,0x07,0x02];
  if(extras.length||oid?.tag!==0x06||env?.tag!==0xa0||
    !signedData.every((x,i)=>b[oid.contenido+i]===x)||oid.fin-oid.contenido!==signedData.length)
    throw fallo("Firma SignedData inválida.");
  const [sd,...resto]=hijos(b,env);
  if(resto.length||sd?.tag!==0x30)throw fallo("Firma SignedData inválida.");
  const campos=hijos(b,sd),certs=campos.find(c=>c.tag===0xa0);
  if(campos[0]?.tag!==0x02||campos[1]?.tag!==0x31||campos[2]?.tag!==0x30||!certs||campos.at(-1)?.tag!==0x31)
    throw fallo("Firma SignedData inválida.");
  const [cert,...otros]=hijos(b,certs),firmantes=hijos(b,campos.at(-1));
  if(otros.length||cert?.tag!==0x30||firmantes.length!==1)throw fallo("La firma no usa la identidad única esperada.");
  return b.slice(cert.inicio,cert.fin);
}
async function examinarPaquete(bytes,formato) {
  const entradas=await leerZip(bytes,{maxEntradas:9999,maxTotal:256*1024*1024});
  const archivos=new Map();
  for(const e of entradas)if(!e.dir) {
    if(archivos.has(e.ruta))throw fallo("El artefacto contiene rutas repetidas.");
    archivos.set(e.ruta,e.datos);
  }
  const bundle=archivos.has("BundleConfig.pb");
  if(formato==="apk"?bundle||!archivos.has("AndroidManifest.xml")||!archivos.has("classes.dex"):
    !bundle||!archivos.has("base/manifest/AndroidManifest.xml")||!archivos.has("base/dex/classes.dex"))
    throw fallo("El contenido no corresponde al formato solicitado.");
  const firmas=[...archivos].filter(([r])=>/^META-INF\/[^/]+\.(RSA|EC|DSA)$/i.test(r));
  if(firmas.length!==1)throw fallo("No se encontró una firma JAR única.");
  return digest(certificadoDer(firmas[0][1]));
}

// El host aporta un staging exclusivamente propio del build, con la raíz
// de proyecto/SDK previamente capturados bajo el candado. El worker debe
// montar/refrescar este staging DESPUÉS de escribirClave (su árbol se captura
// al montar). ejecutar() solo
// envía argv al worker privado, sin consola visible ni registro de órdenes.
// El contrato nunca publica, instala ni usa los registros debug.
export async function ejecutarFirmaReleaseCopia(plan,permiso,{clave,storepass,escribirClave,
  ejecutar,leer,limpiarClave,signal}={}) {
  exigir(plan);
  if(permisos.get(permiso)!==plan||consumidos.has(plan))throw fallo("Falta una confirmación vigente de esta firma.");
  permisos.delete(permiso);consumidos.add(plan);
  if(![escribirClave,ejecutar,leer,limpiarClave].every(f=>typeof f==="function")||
     !texto(storepass)||!storepass.length||storepass.length>1024)
    throw fallo("Faltan credenciales o un staging de firma.");
  const datos=copiarBytes(clave,MAX_CLAVE,"Almacén de claves vacío o demasiado grande.");
  let fase="clave",argv=[],r,antes,despues,limpio=false,creado;
  try{
    parar(signal);
    if(await digest(datos)!==plan.keystoreSha256)throw fallo("La clave cambió.");
    await escribirClave(plan.rutaClave,datos);
    parar(signal);
    argv=["keystore","--keystore",plan.rutaClave,"--storepass",storepass];
    r=await ejecutar(argv);argv.fill("");
    const elegida=identidades(r).find(a=>a.alias===plan.alias);
    r=null;
    if(!elegida||elegida.sha256!==plan.certificadoSha256)throw fallo("El certificado cambió.");
    fase="compilación";parar(signal);
    argv=argvDeSolicitud(plan.solicitud,{storepass});
    argv.push("--signer","go");if(plan.formato==="aab")argv.push("--aab");
    r=await ejecutar(argv);argv.fill("");storepass="";
    if(!resultadoTerminadoOk(r))throw fallo("Build fallido.");
    r=null;
    fase="verificación";parar(signal);
    antes=copiarBytes(await leer(plan.rutaArtefacto),MAX_PAQUETE,"Artefacto ausente o fuera de cota.");
    const h=await digest(antes);
    r=await ejecutar(["verify",plan.rutaArtefacto]);
    if(!verificarSalida(r,plan.formato))throw fallo("Verificación de firma fallida.");
    r=null;
    despues=copiarBytes(await leer(plan.rutaArtefacto),MAX_PAQUETE,"Artefacto ausente o fuera de cota.");
    if(antes.length!==despues.length||h!==await digest(despues))throw fallo("El artefacto cambió durante la verificación.");
    if(await examinarPaquete(despues,plan.formato)!==plan.certificadoSha256)
      throw fallo("El artefacto no corresponde al certificado elegido.");
    parar(signal);
    const referencia=await crearArtefactoBuild(plan.solicitud,{ruta:plan.referenciaLocal,bytes:despues});
    creado=Object.freeze({proyectoId:plan.proyectoId,idBuild:plan.idBuild,formato:plan.formato,
      certificadoSha256:plan.certificadoSha256,referencia,nombre:"app-release."+plan.formato});
  }catch{
    // Ni e.message ni la consola de un adaptador se propagan: podrían
    // contener la contraseña, el nombre del archivo o un argumento crudo.
    throw fallo("No se confirmó la firma release ("+fase+"). No se publicó ningún artefacto.");
  }finally{
    argv.fill("");datos.fill(0);storepass="";r=null;antes?.fill(0);
    try{await limpiarClave(plan.rutaClave);limpio=true;}catch{}
    if(!limpio){despues?.fill(0);throw fallo("No se pudo confirmar la limpieza temporal de la clave. Descarta el staging.");}
    if(!creado)despues?.fill(0);
  }
  resultados.set(creado,{plan,bytes:despues});
  return creado;
}
export async function leerArtefactoReleaseCopia(artefacto,proyectoId) {
  const privado=resultados.get(artefacto);
  if(!privado||privado.plan.proyectoId!==proyectoId||
     !await verificarArtefactoBuild(privado.plan.solicitud,artefacto.referencia,privado.bytes))
    throw fallo("Artefacto de release ajeno o no verificado.");
  return privado.bytes.slice();
}
