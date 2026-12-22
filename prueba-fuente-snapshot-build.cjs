// Build real de una revisión del mismo UUID fixture sin registro editable.
// El worker sólo ve staging descartable. No se publica ni se modifica OPFS
// de proyecto real. Única superposición runtime: export aditivo de la
// función canónica procesarFuentes (mismo cuerpo).
const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {createHash}=require("node:crypto");
const {chromium}=require("playwright");
const sha=b=>createHash("sha256").update(b).digest("hex");
const huella=files=>{
 const dirs=new Set,rows=files.map(([r,b])=>[r,Buffer.from(b)]);
 for(const [r] of rows){const p=r.split("/");for(let i=1;i<p.length;i++)dirs.add(p.slice(0,i).join("/"));}
 for(const d of dirs)rows.push([d,null]);
 return sha(rows.sort(([a],[b])=>a<b?-1:a>b?1:0).map(([r,b])=>b===null?"d\t"+r+"\t0\t":"f\t"+r+"\t"+b.length+"\t"+sha(b)).join("\n"));
};
(async()=>{
 const dist=await realpath(process.argv[2]),jar=process.env.GOOGLE_JAR_34?await readFile(process.env.GOOGLE_JAR_34):null;
 if(jar){assert.equal(jar.length,26361808);assert.equal(sha(jar),"6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad");}
 const prefix="/apkc-studio/",overlays=new Set(["mapa-rutas-fixture.mjs","lectura-mapa-fixture.mjs","referencias-mapa-fixture.mjs","fuente-snapshot-build.mjs","build-copia-opfs.mjs"]);
 const mime={".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",".wasm":"application/wasm",".json":"application/json",".css":"text/css"};
 // Verify additive export against package; if package includes newer default
 // body this overlay is no longer a valid experiment.
 const packaged=await readFile(resolve(dist,"build-copia-opfs.mjs"),"utf8");
 const source=await readFile(resolve(__dirname,"build-copia-opfs.mjs"),"utf8");
 assert.equal(source,packaged.includes("export async function procesarFuentes(")?packaged:packaged.replace("async function procesarFuentes(","export async function procesarFuentes("));
 const server=createServer(async(req,res)=>{
   const path=new URL(req.url,"http://localhost").pathname;
   if(!path.startsWith(prefix))return res.writeHead(404).end();
   const rel=path.slice(prefix.length),headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
   if(rel==="fixture.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Fuente Build fixture</title>");
   if(jar&&rel==="fixture-sdk.jar")return res.writeHead(200,headers).end(jar);
   const base=overlays.has(rel)?__dirname:dist,f=resolve(base,rel);
   if(!f.startsWith(base+sep))return res.writeHead(404).end();
   try{const bytes=await readFile(f);res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]||"application/octet-stream"}).end(bytes);}
   catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
   const url="http://127.0.0.1:"+server.address().port+prefix,externas=[],errores=[],pid="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
   await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
   async function pagina(){
     const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(url+"fixture.html");
     await p.evaluate(async pid=>{
       window.r=await import("./referencias-mapa-fixture.mjs");window.s=await import("./lectura-mapa-fixture.mjs");window.f=await import("./fuente-snapshot-build.mjs");
       window.i=await import("./almacen-proyectos.mjs");window.app=await import("./app.js");window.z=await import("./proyecto.js");
       window.b=await import("./build-copia-opfs.mjs");window.sb=await import("./servicio-build.mjs");
       window.sdk=await import("./catalogo-sdk.mjs");window.worker=await import("./hospedador-copia.mjs");
       window.identidad=i.crearIdentidadProyecto({id:pid,package:"com.ejemplo.mapa",nombre:"Fixture mapa",build:{minSdk:21,targetSdk:34,compileSdk:34}});
       window.host=r.abrirReferenciasMapaFixture(pid,{version:1,certificarAlcance:a=>a.proyecto===pid&&a.version===1&&a.espacio===r.ESPACIO_REFERENCIAS_FIXTURE});
       window.capture=()=>s.capturarLecturaMapaFixture(host,identidad);
       window.digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
       window.dir=async(root,path,create=false)=>{for(const n of path.split("/").filter(Boolean))root=await root.getDirectoryHandle(n,{create});return root;};
       window.write=async(root,path,bytes)=>{
         const parts=path.split("/").filter(Boolean),d=await dir(root,parts.slice(0,-1).join("/"),true),h=await d.getFileHandle(parts.at(-1),{create:true});
         const w=await h.createWritable();await w.write(bytes);await w.close();
       };
       window.read=async(root,path)=>{
         const parts=path.split("/").filter(Boolean),d=await dir(root,parts.slice(0,-1).join("/")),h=await d.getFileHandle(parts.at(-1));return (await h.getFile()).arrayBuffer();
       };
       window.source=async(h,cap)=>f.abrirFuenteSnapshotBuild({version:1,captura:cap,huella:h,proyecto:pid});
       window.photos=async()=>{
         const root=await navigator.storage.getDirectory(),obj=await dir(root,r.ESPACIO_REFERENCIAS_FIXTURE+"/"+pid+"/objetos"),out=[];
         for await(const [key,h] of obj.entries()){const file=await h.getFile();out.push([key,file.size,file.lastModified,await digest(await file.arrayBuffer())]);}
         return out.sort(([a],[b])=>a<b?-1:a>b?1:0);
       };
     },pid);
     return p;
   }
   const a=await pagina(),b=await pagina();
   const files=await a.evaluate(async pid=>{
     const {files}=app.buildProject({name:"Fixture mapa",package:"com.ejemplo.mapa",template:"hola",minsdk:"21",targetsdk:"34"});
     delete files[".gitignore"];files["res/raw/a.txt"]="archivo físico inalterado";
     const root=await navigator.storage.getDirectory(),refs=[],entradas=[];
     for(const [ruta,v] of Object.entries(files)){
       const bytes=new TextEncoder().encode(v),fisica="objetos/"+crypto.randomUUID();
       await write(root,r.ESPACIO_REFERENCIAS_FIXTURE+"/"+pid+"/"+fisica,bytes);
       refs.push({ruta,fisica,bytes:bytes.length,sha256:await digest(bytes)});
       entradas.push([ruta,[...bytes]]);
     }
     await host.instalar(refs);
     window.old=await capture();return entradas;
   },pid);
   const firstPhotos=await a.evaluate(()=>photos()),oldHash=huella(files),ren=files.map(([p,b])=>[p==="res/raw/a.txt"?"res/raw/c.txt":p,b]),newHash=huella(ren);
   const old=await a.evaluate(async h=>{
     window.oldSource=await source(h,old);return {buildRevision:await oldSource.procesar(),vigente:await oldSource.sigueVigente()};
   },oldHash);
   assert.equal(old.vigente,true);
   await b.evaluate(()=>host.renombrar(0,"res/raw/a.txt","res/raw/c.txt"));
   assert.equal(await a.evaluate(()=>oldSource.sigueVigente()),false);
   assert.equal(await a.evaluate(()=>oldSource.procesar()),old.buildRevision);
   const result=await b.evaluate(async({pid,newHash,ren,withJar})=>{
     const cap=await capture(),src=await source(newHash,cap);
     window.freshSource=src;
     const root=await navigator.storage.getDirectory(),staging=await dir(root,"build-fixture-descartable",true);
     const actual=await dir(staging,src.identidad.root,true);
     const mapa=new Map,revision=await src.procesar(actual,mapa);
     // Same staged tree via physical provider: canonical revision and source
     // diagnostic map must match exactly. No second registered UUID.
     const fisico=new Map,revisionFisica=await b.procesarFuentes(actual,null,fisico);
     const sorted=m=>[...m].sort(([a],[b])=>a<b?-1:a>b?1:0);
     const archivos=[];
     for(const [ruta] of ren)archivos.push([ruta,[...new Uint8Array(await read(actual,ruta))]]);
     let missing=false;try{await read(actual,"res/raw/a.txt");}catch(e){missing=e.name==="NotFoundError";}
     const out={uuid:src.identidad.id,revision:src.revision,revisionHash:revision,revisionFisica,
       mapa:sorted(mapa),fisico:sorted(fisico),archivos,missing,vigente:await src.sigueVigente(),build:null};
     if(withJar){
       const ficha=sdk.CATALOGO_SDK.porId("google-34"),rutaSdk=sdk.CATALOGO_SDK.rutaCanonica(ficha);
       const jar=await (await fetch("./fixture-sdk.jar")).arrayBuffer();
       if(jar.byteLength!==ficha.bytes||await digest(jar)!==ficha.sha256)throw Error("SDK no coincide");
       await write(staging,rutaSdk,jar);
       const rutaJks="/llaves-fixture/debug.jks";
       await dir(staging,"llaves-fixture",true);
       const seleccionSdk=sdk.crearSeleccionSdk({proyectoId:src.identidad.root,descriptorId:ficha.id,compileSdk:ficha.api,minSdk:21,targetSdk:34});
       const solicitud=sb.crearSolicitudBuild({proyecto:src.identidad.root,revisionProyecto:revision,tipo:"debug",incremental:false,v4:false,
         sdk:{api:ficha.api,codename:sdk.CATALOGO_SDK.plataforma(ficha.api).codename,ruta:rutaSdk,seleccionSdk},
         keystore:{ruta:rutaJks,alias:"androiddebugkey"}});
       const work=worker.abrirHospedadorCopia();
       try{
         await work.enviar({tipo:"raiz",raiz:staging});await work.enviar({tipo:"cwd",ruta:src.identidad.root});
         const correr=argv=>work.enviar({tipo:"ejecutar",argv});
         const key=await correr(["create-keystore","--out",rutaJks,"--storepass","android","--keyalias","androiddebugkey","--common-name","Android Debug","--country","US"]);
         if(!sb.resultadoTerminadoOk(key))throw Error("No generó clave: "+JSON.stringify(key));
         const compiled=await correr(sb.argvDeSolicitud(solicitud,{storepass:"android"}));
         if(!sb.resultadoTerminadoOk(compiled))throw Error("No compiló: "+JSON.stringify(compiled));
         const apkPath=src.identidad.root+"/build/app.apk";
         const verify=await correr(["verify",apkPath]);
         if(!sb.veredictoVerificacionValido(verify))throw Error("No verificó: "+JSON.stringify(verify));
         const bytes=new Uint8Array(await read(staging,apkPath));
         const apk=await sb.crearArtefactoBuild(solicitud,{ruta:apkPath,bytes});
         const entries=await z.leerZip(bytes),raw=entries.find(e=>e.ruta==="res/raw/c.txt");
         out.build={sha:await digest(bytes),artefacto:apk.sha256,raw:raw?[...raw.datos]:null,old:entries.some(e=>e.ruta==="res/raw/a.txt"),vigente:await src.sigueVigente()};
       }finally{work.cerrar();}
     }
     return out;
   },{pid,newHash,ren,withJar:!!jar});
   assert.equal(result.uuid,pid);assert.equal(result.revision,1);assert.notEqual(result.revisionHash,old.buildRevision);
   assert.equal(result.revisionHash,result.revisionFisica);assert.deepEqual(result.mapa,result.fisico);
   assert.deepEqual(result.archivos,ren);assert.equal(result.missing,true);assert.equal(result.vigente,true);
   if(jar){assert.equal(result.build.sha,result.build.artefacto);assert.equal(result.build.old,false);assert.equal(result.build.vigente,true);assert.deepEqual(result.build.raw,files.find(([p])=>p==="res/raw/a.txt")[1]);}
   assert.deepEqual(await b.evaluate(()=>photos()),firstPhotos);
   // No actual /proyectos root or editable registration, only test references
   // and disposable staging whose internal worker path contains the same UUID.
   assert.deepEqual(await b.evaluate(async()=>{const x=[];for await(const k of (await navigator.storage.getDirectory()).keys())x.push(k);return x.sort();}),["apkc-mapa-referencias-fixture","build-fixture-descartable"]);
   assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
   console.log(JSON.stringify({touch,uuid:pid,oldRevision:old.buildRevision,newRevision:result.revisionHash,build:result.build&&{sha:result.build.sha,resource:"res/raw/c.txt",verified:true},result:"PASS shared canonical build source hash physical vs snapshot; no new UUID or publication"}));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
