const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
 const dist=await realpath(process.argv[2]),prefix="/apkc-studio/";
 const overlay=new Set(["seleccion-proveedor-fixture.mjs","escritor-snapshot-fixture.mjs","mapa-rutas-fixture.mjs"]);
 const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm",".webmanifest":"application/manifest+json"};
 const server=createServer(async(req,res)=>{
   const path=new URL(req.url,"http://localhost").pathname;
   if(!path.startsWith(prefix))return res.writeHead(404).end();
   const rel=path.slice(prefix.length),headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
   if(rel==="fixture-selector.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Selector fixture</title>");
   const base=overlay.has(rel)?__dirname:dist,f=resolve(base,rel||"index.html");
   if(!f.startsWith(base+sep))return res.writeHead(404).end();
   try{const bytes=await readFile(f);res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]||"application/octet-stream"}).end(bytes);}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
   const url="http://127.0.0.1:"+server.address().port+prefix,externas=[],errores=[];
   await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
   async function pagina(){
     const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(url+"fixture-selector.html");
     await p.evaluate(async()=>{
       window.proy=await import("./proyecto-editable-opfs.mjs");window.z=await import("./proyecto.js");window.app=await import("./app.js");
       window.sel=await import("./seleccion-proveedor-fixture.mjs");window.m=await import("./mapa-rutas-fixture.mjs");
       window.selector=(id)=>sel.abrirSeleccionProveedorFixture(id,{version:1,certificarAlcance:a=>a.proyecto===id&&a.version===1&&a.espacio==="apkc-seleccion-proveedor-fixture-v1",
         alFase:async fase=>{if(fase===window.pausar){window.pausa=fase;await new Promise(r=>window.resume=r);}}});
       window.foto=async id=>{
         const c=await proy.capturarFuentesGuardadas(id);return {id:c.identidad.id,entradas:c.entradas.map(([r,b])=>[r,[...b]])};
       };
       window.fotoFisica=async id=>{
         const root=await navigator.storage.getDirectory(),dir=await (await root.getDirectoryHandle("proyectos")).getDirectoryHandle(id),out=[];
         async function visitar(d,p){for await(const h of d.values()){
           const ruta=p+h.name;
           if(h.kind==="directory"){out.push([ruta+"/",null]);await visitar(h,ruta+"/");}
           else {const f=await h.getFile();out.push([ruta,f.lastModified,[...new Uint8Array(await f.arrayBuffer())]]);}
         }}
         await visitar(dir,"");return out.sort(([a],[b])=>a<b?-1:a>b?1:0);
       };
       window.safePrepare=async id=>{try{const r=await selector(id).preparar();return {r};}catch(e){return {error:e.message};}};
     });
     return p;
   }
   const a=await pagina();
   const id=await a.evaluate(async()=>{
     const {files}=app.buildProject({name:"Fixture selector",package:"com.ejemplo.selector",template:"hola",minsdk:"21",targetsdk:"34"});
     delete files[".gitignore"];files["res/raw/a.txt"]="original\r\n";
     const entradas=Object.entries(files).map(([r,v])=>[r,new TextEncoder().encode(v)]);
     const zip=z.zipDelArbol(entradas);
     return (await proy.importarProyectoEditableZip(new Blob([zip],{type:"application/zip"}),{nombre:"Fixture selector",api:34})).identidad.id;
   });
   const inicio=await a.evaluate(id=>foto(id),id),fisica=await a.evaluate(id=>fotoFisica(id),id);
   assert.equal(inicio.id,id);
   assert.equal((await a.evaluate(id=>selector(id).seleccionar(1),id)).proveedor,"fisico");
   await assert.rejects(a.evaluate(id=>selector(id).seleccionar(0),id),/desconocido/);
   await assert.rejects(a.evaluate(id=>sel.abrirSeleccionProveedorFixture(id,{version:1}).estado(),id),/no certificado/);
   // Actual editor from built package: opens shared presence, keeps dirty
   // draft. Migration must fail closed without modifying draft or source.
   const editor=await ctx.newPage();editor.on("pageerror",e=>errores.push(e.message));
   await editor.goto(url+"editor-copia.html#"+id);
   await editor.locator("#texto").waitFor({state:"visible"});
   await editor.locator("#archivos").selectOption("res/raw/a.txt");
   await editor.waitForFunction(()=>document.querySelector("#texto").value==="original\n");
   // Stop autoguardado before draft (real control if present).
   const auto=editor.locator("#autoguardado");
   if(await auto.count()&&await auto.isChecked())await auto.uncheck();
   await editor.locator("#texto").fill("borrador NO guardado");
   await editor.waitForFunction(()=>!document.querySelector("#guardar").disabled);
   const veto=await a.evaluate(id=>safePrepare(id),id);assert.match(veto.error,/editor cooperativo abierto/);
   assert.equal(await editor.locator("#texto").inputValue(),"borrador NO guardado");
   assert.deepEqual(await a.evaluate(id=>foto(id),id),inicio);
   await editor.close();
   // Close migration after installing candidate but before prepared record.
   await a.evaluate(id=>{window.pausar="candidato";window.pendiente=selector(id).preparar().catch(e=>window.error=e.message);},id);
   let paused=await a.waitForFunction(()=>window.pausa==="candidato"||!!window.error);
   if(await a.evaluate(()=>!!window.error)){
     const deadline=Date.now()+5000;
     while(await a.evaluate(()=>!!window.error)){
       assert.match(await a.evaluate(()=>window.error),/editor cooperativo abierto/);
       if(Date.now()>deadline)throw Error("Presence not released");
       await new Promise(r=>setTimeout(r,50));
       await a.evaluate(id=>{window.error=null;window.pendiente=selector(id).preparar().catch(e=>window.error=e.message);},id);
       await a.waitForFunction(()=>window.pausa==="candidato"||!!window.error);
     }
   }
   const b=await pagina();
   const intent=await b.evaluate(id=>selector(id).estado(),id);
   assert.equal(intent.fase,"intencion");assert.equal(intent.proveedor,"fisico");
   await a.close();
   let prep;
   const until=Date.now()+5000;
   while(!prep){
     const out=await b.evaluate(id=>safePrepare(id),id);
     if(out.r){prep=out.r;break;}
     if(Date.now()>until||!/editor cooperativo abierto/.test(out.error))throw Error(out.error);
     await new Promise(r=>setTimeout(r,50));
   }
   assert.equal(prep.fase,"preparado");assert.equal(prep.operacion,intent.operacion);
   assert.equal((await b.evaluate(id=>selector(id).seleccionar(1),id)).proveedor,"fisico");
   assert.deepEqual(await b.evaluate(id=>foto(id),id),inicio);
   // Close after pointer CAS durable, before caller observes success.
   await b.evaluate(id=>{window.pausar="confirmado";window.pendiente=selector(id).confirmar().catch(e=>window.error=e.message);},id);
   await b.waitForFunction(()=>window.pausa==="confirmado"||!!window.error);
   assert.equal(await b.evaluate(()=>window.pausa),"confirmado",await b.evaluate(()=>window.error));
   await b.close();
   const c=await pagina();
   const result=await c.evaluate(async id=>{
     const x=await selector(id).seleccionar(1);
     const cat=await x.host.catalogo(),v2=m.entradasZipMapaFixture(await x.host.leer());
     return {proveedor:x.proveedor,cat,entradas:v2.map(([r,b])=>[r,[...b]]),estado:await selector(id).estado()};
   },id);
   assert.equal(result.proveedor,"v2");assert.equal(result.cat.proyecto,id);assert.equal(result.cat.instalacion,intent.operacion);assert.equal(result.cat.revision,0);
   assert.equal(result.estado.fase,"confirmado");assert.equal(result.estado.operacion,intent.operacion);
   assert.equal(new Set(result.cat.filas.map(f=>f.documento)).size,result.cat.filas.length);
   assert.deepEqual(result.entradas,inicio.entradas);
   assert.equal(new Set(result.cat.filas.map(f=>f.blob)).size,result.cat.filas.length);
   assert.deepEqual(await c.evaluate(id=>fotoFisica(id),id),fisica);
   assert.deepEqual(await c.evaluate(id=>foto(id),id),inicio);
   // Legacy reader still reads original by design. No global old-reader
   // enforcement: this fixture pointer doesn't alter production registration.
   assert.equal(await c.evaluate(async id=>(await proy.leerContextoProyectoEditable(id)).identidad.id,id),id);
   // Separate synthetic imported project: old source changes after
   // preparation. Selection must remain physical and candidate retained.
   const staleId=await c.evaluate(async()=>{
     const entries=[["AndroidManifest.xml",new TextEncoder().encode('<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.ejemplo.selector2"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>')],["res/raw/a.txt",new TextEncoder().encode("original")]];
     return (await proy.importarProyectoEditableZip(new Blob([z.zipDelArbol(entries)]),{nombre:"Fixture obsoleto",api:34})).identidad.id;
   });
   const stalePrepared=await c.evaluate(id=>selector(id).preparar(),staleId);
   await c.evaluate(async id=>{
     // Deliberate fixture mutation under canonical project lock, not migration.
     await navigator.locks.request("apkc-studio:/proyectos/"+id,async()=>{
       let d=await navigator.storage.getDirectory();for(const p of ["proyectos",id,"res","raw"])d=await d.getDirectoryHandle(p);
       const w=await (await d.getFileHandle("a.txt")).createWritable();await w.write("ORIGINAL");await w.close();
     });
   },staleId);
   await assert.rejects(c.evaluate(id=>selector(id).confirmar(),staleId),/Origen guardado cambió/);
   assert.deepEqual(await c.evaluate(id=>selector(id).estado(),staleId),stalePrepared);
   assert.equal((await c.evaluate(id=>selector(id).seleccionar(1),staleId)).proveedor,"fisico");
   assert.deepEqual((await c.evaluate(id=>foto(id),staleId)).entradas.find(([r])=>r==="res/raw/a.txt")[1],[...Buffer.from("ORIGINAL")]);
   assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
   console.log(JSON.stringify({touch,id,entries:inicio.entradas.length,objects:result.cat.filas.length,result:"PASS official import, dirty editor veto, resume candidate, pointer CAS close/reopen, identical old source/same UUID catalog"}));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
