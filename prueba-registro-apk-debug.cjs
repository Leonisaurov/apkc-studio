// Browser IndexedDB, independent identity/bytes; no project provider or network.
const assert=require("node:assert/strict");
const {chromium}=require("playwright");
const {createServer}=require("node:http");
const {readFile,realpath}=require("node:fs/promises");
const {resolve}=require("node:path");
(async()=>{
 const [root,apk]=await Promise.all([realpath(process.argv[2]),readFile(process.argv[3])]);
 const s=createServer(async(req,res)=>{
  const p=new URL(req.url,"http://localhost").pathname;
  if(p==="/")return res.writeHead(200,{"Content-Type":"text/html"}).end("<title>Local registry test</title>");
  if(!/^\/[a-z0-9-]+\.mjs$/.test(p))return res.writeHead(404).end();
  try{res.writeHead(200,{"Content-Type":"text/javascript"}).end(await readFile(resolve(root,p.slice(1))));}
  catch{res.end();}
 });
 await new Promise(r=>s.listen(0,"127.0.0.1",r));
 let b;
 try {
  b=await chromium.launch({executablePath:process.env.CHROME});
  const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await b.newContext(touch?{viewport:{width:390,height:844},isMobile:true,hasTouch:true}:{});
  const url="http://127.0.0.1:"+s.address().port+"/",externas=[];
  await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
  const page=await ctx.newPage();await page.goto(url);
  const ids=await page.evaluate(async bytes=>{
   const {crearIdentidadProyecto}=await import("./almacen-proyectos.mjs");
   const {crearRegistroApkDebug,contextoRegistroApk,publicarApkVerificado}=await import("./apk-copia-registro.mjs");
   const {crearSolicitudBuild,crearArtefactoBuild}=await import("./servicio-build.mjs");
   const {CATALOGO_SDK,crearSeleccionSdk}=await import("./catalogo-sdk.mjs");
   const test=(valor,m)=>{if(!valor)throw Error(m);};
   const rechaza=async f=>{let fallo=false;try{await f();}catch{fallo=true;}test(fallo,"Esperaba rechazo");};
   const id=()=>crearIdentidadProyecto({nombre:"Prueba",package:"com.hola.medida",build:{compileSdk:34,minSdk:21,targetSdk:34,runtimeSdk:34}});
   const a=id(),d=id(),datos=Uint8Array.from(bytes),f=CATALOGO_SDK.porId("google-34");
   let vigente=true,confirmaciones=0;
   const confirm=async ({identidad,referencia})=>{confirmaciones++;return vigente&&identidad.id===referencia.proyecto;};
   const ra=crearRegistroApkDebug(a,{confirmar:confirm}),rd=crearRegistroApkDebug(d,{confirmar:confirm});
   const revision="a".repeat(64),revision2="b".repeat(64);
   const prepara=async(i,r,rev,tipo="debug")=>{
    const solicitud=crearSolicitudBuild({proyecto:i.root,revisionProyecto:rev,tipo,
      sdk:{api:34,codename:"14",ruta:CATALOGO_SDK.rutaCanonica(f),seleccionSdk:crearSeleccionSdk({...i.build,proyectoId:i.root,descriptorId:f.id})},
      keystore:{ruta:"/llaves/"+i.id+"/debug.jks",alias:"androiddebugkey"},incremental:false,v4:false});
    return {solicitud,artefacto:await crearArtefactoBuild(solicitud,{ruta:r.ruta,bytes:datos}),datos,revisionProyecto:rev};
   };
   const sa=await prepara(a,ra,revision),sd=await prepara(d,rd,revision);
   const primera=await ra.publicar(sa),otra=await rd.publicar(sd);
   test(primera.proyecto!==otra.proyecto&&primera.publicacion!==otra.publicacion,"UUID mezclado");
   const previo=async()=>test((await ra.recuperar()).referencia.publicacion===primera.publicacion,"Registro previo cambió");
   await rechaza(()=>ra.publicar({...sa,revisionProyecto:revision2}));await previo();
   await rechaza(()=>ra.publicar(sd));await previo();
   const corrup=datos.slice();corrup[0]^=1;
   await rechaza(()=>ra.publicar({...sa,datos:corrup}));await previo();
   await rechaza(async()=>ra.publicar(await prepara(a,ra,revision,"release")));await previo();
   vigente=false;await rechaza(()=>ra.publicar(sa));await previo();vigente=true;
   // Existing caller API still recovers its exact legacy schema.
   const legado=await publicarApkVerificado(contextoRegistroApk(d),sd.solicitud,sd.artefacto,sd.datos);
   test((await rd.recuperar()).referencia.publicacion===legado.publicacion,"Compatibilidad OPFS");
   const segunda=await ra.publicar(await prepara(a,ra,revision2));
   await rechaza(()=>ra.recuperar(primera));test((await ra.recuperar(segunda)).blob.size===datos.length,"APK incorrecto");
   test(confirmaciones===4,"Confirmación invocada en orden inesperado: "+confirmaciones);
   return {a,d,segunda,legado};
  },[...apk]);
  await page.reload();
  const result=await page.evaluate(async ({a,d,segunda,legado})=>{
   const {crearRegistroApkDebug}=await import("./apk-copia-registro.mjs");
   const registro=i=>crearRegistroApkDebug(i,{confirmar:()=>false});
   const ra=await registro(a).recuperar(segunda),rd=await registro(d).recuperar(legado);
   return [ra.referencia.publicacion,rd.referencia.publicacion,ra.blob.size,rd.blob.size];
  },ids);
  assert.deepEqual(result,[ids.segunda.publicacion,ids.legado.publicacion,apk.length,apk.length]);
  assert.deepEqual(externas,[]);
  console.log("PASS: UUID, revisión, huella, Debug, vigencia, referencia obsoleta y persistencia IndexedDB; touch="+touch);
 }finally{await b?.close();await new Promise(r=>s.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
