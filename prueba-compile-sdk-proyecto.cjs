// Real Chromium OPFS/IndexedDB/Web Locks, source-only route, no product fixture.
// Set APKC_JAR_33 and GOOGLE_JAR_34 to exact catalog JARs (not redistributed).
const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {resolve,extname,sep}=require("node:path");
const {createHash}=require("node:crypto");
const {chromium}=require("playwright");
const root=__dirname;
const sha=b=>createHash("sha256").update(b).digest("hex");
(async()=>{
 const sdk33=process.env.SDK33_ID||"apkc-33";assert.ok(["apkc-33","google-33"].includes(sdk33));
 const jars={apkc33:await readFile(process.env.SDK_JAR_33||process.env.APKC_JAR_33),google34:await readFile(process.env.GOOGLE_JAR_34)};
 assert.equal(sha(jars.apkc33),sdk33==="apkc-33"?"4ec4068e5018acc9dd56530c34054422f2da68f70bdd9f594028f0946a83c5f0":"fd628aa21321859a9035c6aae4b084b7d3fdb3f230be5cd5ec76541e32f7c963");
 assert.equal(sha(jars.google34),"6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad");
 const servidor=createServer(async(req,res)=>{
   const ruta=new URL(req.url,"http://127.0.0.1").pathname, f=resolve(root,"."+ruta);
   const headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
   if(ruta==="/")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Compile SDK CAS test</title>");
   if(ruta==="/apkc33.jar"||ruta==="/google34.jar")return res.writeHead(200,headers).end(jars[ruta.slice(1,-4)]);
   if(!f.startsWith(root+sep)||![".js",".mjs"].includes(extname(f)))return res.writeHead(404).end();
   try{res.writeHead(200,{...headers,"Content-Type":"text/javascript"}).end(await readFile(f));}
   catch{res.writeHead(404).end();}
 });
 await new Promise(r=>servidor.listen(0,"127.0.0.1",r));
 let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const touch=process.env.TOUCH==="1";
   const ctx=await browser.newContext(touch?{viewport:{width:360,height:640},isMobile:true,hasTouch:true}: {});
   const url="http://127.0.0.1:"+servidor.address().port+"/";
   await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():r.abort());
   const a=await ctx.newPage(), b=await ctx.newPage();await Promise.all([a.goto(url),b.goto(url)]);
   const crear=(p,api,n)=>p.evaluate(async({api,n})=>(await import("./proyecto-editable-opfs.mjs")).crearProyectoEditablePlantilla({nombre:n,paquete:"com.example."+n.toLowerCase(),plantilla:"hola",api}),{api,n});
   const leer=(p,id)=>p.evaluate(async id=>(await import("./proyecto-editable-opfs.mjs")).leerAjustesCompileSdkProyecto(id),id);
   const cambiar=(p,id,esperado,descriptorId,fallar=false)=>p.evaluate(async({id,esperado,descriptorId,fallar})=>{
     const m=await import("./proyecto-editable-opfs.mjs"), put=IDBObjectStore.prototype.put;
     if(fallar) IDBObjectStore.prototype.put=function(...args){const req=put.apply(this,args);if(this.transaction.db.name==="apkc-studio-proyectos-editables")req.addEventListener("success",()=>this.transaction.abort());return req;};
     try{return await m.cambiarCompileSdkProyecto(id,{esperado,descriptorId});}
     catch(e){return {error:e.codigo||e.name,mensaje:e.message};}finally{IDBObjectStore.prototype.put=put;}
   },{id,esperado,descriptorId,fallar});
   const bytes=(p,id,editar)=>p.evaluate(async({id,editar})=>{
     const root=await navigator.storage.getDirectory(), dir=await (await root.getDirectoryHandle("proyectos")).getDirectoryHandle(id);
     const h=await dir.getFileHandle("AndroidManifest.xml"), original=await (await h.getFile()).text();
     if(editar){const w=await h.createWritable();await w.write(original.replace(editar[0],editar[1]));await w.close();}
     return original;
   },{id,editar});
   const install=(p,descriptorId,fuente,corrupto=false)=>p.evaluate(async({descriptorId,fuente,corrupto})=>{
     const {CATALOGO_SDK}=await import("./catalogo-sdk.mjs");
     const ficha=CATALOGO_SDK.porId(descriptorId), datos=new Uint8Array(await (await fetch(fuente)).arrayBuffer());
     if(corrupto)datos[0]^=1;
     const partes=CATALOGO_SDK.rutaCanonica(ficha).slice(1).split("/");
     let dir=await navigator.storage.getDirectory();for(const name of partes.slice(0,-1))dir=await dir.getDirectoryHandle(name,{create:true});
     const w=await (await dir.getFileHandle(partes.at(-1),{create:true})).createWritable();await w.write(datos);await w.close();
   },{descriptorId,fuente,corrupto});
   const huella=(p,id)=>p.evaluate(async id=>{
     const {revisionGuardadaParaRun}=await import("./build-copia-opfs.mjs");return revisionGuardadaParaRun(id);
   },id);
   const A=(await crear(a,33,"Alpha")).identidad.id,B=(await crear(b,34,"Beta")).identidad.id;
   // Emulate a real pre-upgrade row: no revisionSdk field at all, no migration
   // or source write needed. The first successful CAS must increment from 0.
   await a.evaluate(id=>new Promise((ok,no)=>{
     const open=indexedDB.open("apkc-studio-proyectos-editables",1);
     open.onerror=()=>no(open.error);open.onsuccess=()=>{
       const db=open.result,tx=db.transaction("proyectos","readwrite"),t=tx.objectStore("proyectos"),r=t.index("proyecto").get(id);
       r.onsuccess=()=>{const fila=r.result;delete fila.revisionSdk;t.put(fila);};
       tx.oncomplete=()=>{db.close();ok();};tx.onabort=()=>{db.close();no(tx.error);};
     };
   }),A);
   console.log("Created two UUIDs and pre-upgrade row");
   const aa=await leer(a,A), bb=await leer(b,B),xmlA=await bytes(a,A),xmlB=await bytes(b,B),fuentesA=await huella(a,A),fuentesB=await huella(b,B);
   assert.notEqual(A,B);assert.equal(aa.revisionSdk,0);assert.equal(aa.compileSdk,33);assert.equal(bb.compileSdk,34);
   let r=await cambiar(a,A,aa,"google-34");assert.match(r.mensaje,/no coincide/);assert.deepEqual(await leer(a,A),aa);
   await install(a,"google-34","/google34.jar",true);
   r=await cambiar(a,A,aa,"google-34");assert.match(r.mensaje,/no coincide/);assert.deepEqual(await leer(a,A),aa);
   await install(a,"google-34","/google34.jar");await install(a,sdk33,"/apkc33.jar");
   r=await cambiar(a,A,aa,"google-34",true);assert(r.error);assert.deepEqual(await leer(a,A),aa);
   console.log("Verified absent/corrupt SDK and aborted transaction");
   const dos=await Promise.all([cambiar(a,A,aa,"google-34"),cambiar(b,A,aa,"google-34")]);
   assert.equal(dos.filter(x=>x.cambio).length,1);assert.equal(dos.filter(x=>x.error==="EDITABLE_SDK_CAMBIO").length,1);
   const nuevo=await leer(b,A);assert.equal(nuevo.compileSdk,34);assert.equal(nuevo.targetSdk,33);assert.equal(nuevo.revisionSdk,1);
   // Synthetic receipt at the registry boundary only. It is never executed as
   // an APK: the callback is a sentinel for whether Run would start Android.
   const publicar=(p,id,descriptorId,legado=false)=>p.evaluate(async({id,descriptorId,legado})=>{
     const {leerContextoProyectoEditable}=await import("./proyecto-editable-opfs.mjs");
     const {revisionGuardadaParaRun}=await import("./build-copia-opfs.mjs");
     const {crearRegistroApkDebug}=await import("./apk-copia-registro.mjs");
     const {CATALOGO_SDK,crearSeleccionSdk}=await import("./catalogo-sdk.mjs");
     const {crearSolicitudBuild,crearArtefactoBuild}=await import("./servicio-build.mjs");
     const contexto=await leerContextoProyectoEditable(id), i=contexto.identidad;
     const rev=await revisionGuardadaParaRun(id),f=CATALOGO_SDK.porId(descriptorId);
     const solicitud=crearSolicitudBuild({proyecto:i.root,revisionProyecto:rev,tipo:"debug",
       sdk:{api:f.api,codename:CATALOGO_SDK.plataforma(f.api).codename,ruta:CATALOGO_SDK.rutaCanonica(f),
         seleccionSdk:crearSeleccionSdk({...i.build,proyectoId:i.root,descriptorId})},
       keystore:{ruta:"/llaves/"+id+"/debug.jks",alias:"androiddebugkey"},incremental:false,v4:false});
     const datos=new TextEncoder().encode("receipt sentinel; not an executable APK");
     const registro=crearRegistroApkDebug(i,{confirmar:()=>true,...(!legado&&{revisionSdk:contexto.revisionSdk})});
     const artefacto=await crearArtefactoBuild(solicitud,{ruta:registro.ruta,bytes:datos});
     return registro.publicar({solicitud,artefacto,datos,revisionProyecto:rev});
   },{id,descriptorId,legado});
   const probarRecibo=(p,id,recibo)=>p.evaluate(async({id,recibo})=>{
     const m=await import("./build-copia-opfs.mjs");
     let abrio=0,mensaje=null;
     try{await m.conApkActualParaRun(id,recibo,{usar:()=>{abrio++;}});}catch(e){mensaje=e.message;}
     const historico=await m.localizarUltimoApkDeCopia(id);
     const bytes=await (await m.leerApkCompiladoDeCopia(id,historico)).text();
     return {abrio,mensaje,historico,bytes};
   },{id,recibo});
   const recibo34=await publicar(a,A,"google-34");
   assert.equal(recibo34.revisionSdk,nuevo.revisionSdk);
   assert.equal((await probarRecibo(a,A,recibo34)).abrio,1);
   assert.equal(await bytes(a,A),xmlA);assert.equal(await bytes(b,B),xmlB);assert.deepEqual(await leer(b,B),bb);
   assert.equal(await huella(a,A),fuentesA);assert.equal(await huella(b,B),fuentesB);
   await a.reload();assert.deepEqual(await leer(a,A),nuevo);
   r=await cambiar(a,A,nuevo,sdk33);assert.equal(r.cambio,true);assert.equal(r.ajuste.revisionSdk,2);
   assert.equal((await cambiar(b,A,aa,"google-34")).error,"EDITABLE_SDK_CAMBIO"); // ABA
   let vuelta=await leer(a,A);assert.equal(vuelta.compileSdk,33);
   let rechazo=await probarRecibo(a,A,recibo34);
   assert.equal(rechazo.abrio,0);assert.match(rechazo.mensaje,/fuentes o el SDK cambiaron/);
   assert.equal(rechazo.historico.publicacion,recibo34.publicacion);
   assert.equal(rechazo.bytes,"receipt sentinel; not an executable APK");
   const recibo33=await publicar(b,A,sdk33);
   assert.equal((await probarRecibo(a,A,recibo33)).abrio,1);
   assert.equal((await cambiar(b,B,vuelta,"google-34")).error,"EDITABLE_SDK_CAMBIO");
   // Queue a build with the exact descriptor from API33 behind a change to
   // API34. It has already captured identity33; it must refuse after the
   // root lock changes, before invoking WASM or writing a build artifact.
   const bloqueo="apkc-studio:/proyectos/"+A;
   await a.evaluate(key=>new Promise(ok=>navigator.locks.request(key,{mode:"shared"},()=>new Promise(soltar=>{window.sueltaSdk=soltar;ok();}))),bloqueo);
   const encolado=cambiar(b,A,vuelta,"google-34");
   await a.waitForFunction(async key=>(await navigator.locks.query()).pending.filter(x=>x.name===key).length===1,bloqueo);
   const build=a.evaluate(async ({id,sdk33})=>{
     const {compilarCopiaDebug}=await import("./build-copia-opfs.mjs");
     try{await compilarCopiaDebug(id,sdk33);return {publicado:true};}
     catch(e){return {publicado:false,mensaje:e.message};}
   },{id:A,sdk33});
   await b.waitForFunction(async key=>(await navigator.locks.query()).pending.filter(x=>x.name===key).length===2,bloqueo);
   await a.evaluate(()=>window.sueltaSdk());
   assert((await encolado).cambio);
   const intento=await build;assert.equal(intento.publicado,false);assert.match(intento.mensaje,/obsoleta/);
   r=await cambiar(a,A,await leer(a,A),sdk33);assert.equal(r.cambio,true);
   vuelta=await leer(a,A);
   const volvio=await probarRecibo(a,A,recibo33); // SDK33→34→33, same sources
   assert.equal(volvio.abrio,0);assert.match(volvio.mensaje,/fuentes o el SDK cambiaron/);
   assert.equal(volvio.historico.publicacion,recibo33.publicacion);
   assert.equal(volvio.bytes,"receipt sentinel; not an executable APK");
   const decision=await a.evaluate(async ({A,revisionSdkEsperada,sdk33})=>{
     try {await (await import("./build-copia-opfs.mjs")).compilarCopiaDebug(A,sdk33,{revisionSdkEsperada});return "publicado";}
     catch(e){return e.message;}
   },{A,revisionSdkEsperada:recibo33.revisionSdk,sdk33});
   assert.match(decision,/obsoleta/);
   const legado=await publicar(a,A,sdk33,true);
   assert.equal(legado.revisionSdk,undefined);
   const historico=await probarRecibo(a,A,legado);
   assert.equal(historico.abrio,0);assert.match(historico.mensaje,/fuentes o el SDK cambiaron/);
   assert.equal(historico.historico.publicacion,legado.publicacion);
   assert.equal(historico.bytes,"receipt sentinel; not an executable APK");
   const nuevoRecibo=await publicar(a,A,sdk33);
   assert.equal(nuevoRecibo.revisionSdk,vuelta.revisionSdk);
   assert.equal((await probarRecibo(b,A,nuevoRecibo)).abrio,1);
   console.log("Verified current/historical/ABA receipt gate without guest execution");
   assert.equal(await huella(a,A),fuentesA);assert.equal(await huella(b,B),fuentesB);
   console.log("Verified stale queued build refusal and ABA");
   assert.equal((await cambiar(b,B,bb,sdk33)).error,"Error"); // target 34 > compile 33
   assert.deepEqual(await leer(b,B),bb);
   await bytes(a,A,['android:targetSdkVersion="33"','android:targetSdkVersion="34"']);
   assert.equal((await cambiar(b,A,vuelta,"google-34")).error,"EDITABLE_SDK_CAMBIO");
   const mod=await leer(b,A);assert.equal(mod.targetSdk,34);
   r=await cambiar(a,A,mod,sdk33);assert.match(r.mensaje,/cubrir/);
   const editado=await bytes(a,A), huellaEditado=await huella(a,A);r=await cambiar(b,A,mod,"google-34");assert.equal(r.identidad.build.targetSdk,34);
   assert.equal(await bytes(a,A),editado);assert.equal(await bytes(b,B),xmlB);
   assert.equal(await huella(a,A),huellaEditado);assert.equal(await huella(b,B),fuentesB);
   const vigente=await leer(a,A);r=await cambiar(b,A,vigente,"google-34");assert.equal(r.cambio,false);assert.deepEqual(await leer(a,A),vigente);
   // Trash roundtrip changes epoch without changing SDK level; old dialogs must refuse.
   await b.evaluate(async ({A})=>{
     const m=await import("./proyecto-editable-opfs.mjs");await m.cambiarPapeleraProyectoEditable(A,{mover:true,revision:0,nombre:"Alpha"});
     await m.cambiarPapeleraProyectoEditable(A,{mover:false,revision:1,nombre:"Alpha"});
   },{A});
   assert.equal((await cambiar(a,A,vigente,"google-34")).error,"EDITABLE_SDK_CAMBIO");
   assert.deepEqual(await leer(b,B),bb);
   // Canonical SDK bytes did not become a project source or legacy alias.
   assert.equal(await a.evaluate(async()=>{
     try{await (await (await navigator.storage.getDirectory()).getDirectoryHandle("sdk")).getFileHandle("android.jar");return true;}catch(e){if(e.name==="NotFoundError")return false;throw e;}
   }),false);
   console.log("PASS actual OPFS/IDB compileSdk CAS",touch?"touch":"desktop","two UUIDs, reload, installed/corrupt/missing SDK, aborted commit, concurrent+ABA, manifest, trash epoch, sources preserved");
 }finally{await browser?.close();await new Promise(r=>servidor.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
