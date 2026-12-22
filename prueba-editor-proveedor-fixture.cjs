const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath,stat}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
const {createHash}=require("node:crypto");
const sha=b=>createHash("sha256").update(b).digest("hex");
const prefix="/apkc-studio/";
(async()=>{
 const dist=await realpath(process.argv[2]),jar=process.env.GOOGLE_JAR_34?await readFile(process.env.GOOGLE_JAR_34):null;
 if(jar){assert.equal(jar.length,26361808);assert.equal(sha(jar),"6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad");}
 const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
 const server=createServer(async(req,res)=>{
   const path=new URL(req.url,"http://localhost").pathname;
   if(!path.startsWith(prefix))return res.writeHead(404).end();
   const rel=path.slice(prefix.length),headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
   if(jar&&rel==="fixture-sdk.jar")return res.writeHead(200,headers).end(jar);
   if(rel==="fixture.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Fixture editor proveedor</title>");
   // Only the test server selects an experimental provider. The actual
   // production registry module remains static legacy.
   if(rel==="proveedor-editor-copia.mjs")return res.writeHead(200,{...headers,"Content-Type":"text/javascript"}).end('export {abrirProveedorEditorFixture as abrirProveedorEditorCopia} from "./proveedor-editor-copia-fixture.mjs";');
   let f=resolve(__dirname,rel);if(!f.startsWith(__dirname+sep))return res.writeHead(404).end();
   try{if(!(await stat(f)).isFile())throw Error();}catch{f=resolve(dist,rel);if(!f.startsWith(dist+sep))return res.writeHead(404).end();}
   try{const bytes=await readFile(f);res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]||"application/octet-stream"}).end(bytes);}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{});
   const url="http://127.0.0.1:"+server.address().port+prefix,externas=[],errores=[];
   await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
   async function abrirControl(){
     const page=await ctx.newPage();page.on("pageerror",e=>errores.push(e.message));await page.goto(url+"fixture.html");
     await page.evaluate(async()=>{
       const reg=await import("./registro-proyectos-v2-fixture.mjs");
       window.registro=reg.abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:a=>a.version===1&&a.espacio==="apkc-registro-nuevos-v2-fixture-v1",
         alFase:async(fase,identidad)=>{if(fase===window.pausar){window.pausa={fase,identidad};await new Promise(r=>window.resume=r);}}});
     });return page;
   }
   let control=await abrirControl();
   await control.evaluate(async withJar=>{
     const {buildProject}=await import("./app.js"),{zipDelArbol}=await import("./proyecto.js"),enc=s=>new TextEncoder().encode(s);
     const {files}=buildProject({name:"Editor fixture",package:"com.ejemplo.fixture",template:"hola",minsdk:"21",targetsdk:"34"});
     delete files[".gitignore"];files["res/raw/a.txt"]="primero\nsegundo\n";files["res/raw/otra.txt"]="otra";
     if(withJar){
       const bytes=await (await fetch("./fixture-sdk.jar")).arrayBuffer(),root=await navigator.storage.getDirectory();
       // Condición inicial de esta regresión aislada; el producto no instala
       // nada aquí. La prueba de Gestor SDK real verifica la importación UI.
       const {CATALOGO_SDK}=await import("./catalogo-sdk.mjs"),p=CATALOGO_SDK.rutaCanonica(CATALOGO_SDK.porId("google-34")).slice(1).split("/");
       let d=root;for(const n of p.slice(0,-1))d=await d.getDirectoryHandle(n,{create:true});
       const h=await d.getFileHandle(p.at(-1),{create:true}),wr=await h.createWritable();await wr.write(bytes);await wr.close();
     }
     window.pausar="candidato";
     window.creacion=registro.crearDesdeZip(new Blob([zipDelArbol(Object.entries(files).map(([r,v])=>[r,enc(v)]))]),{nombre:"Editor fixture",api:34}).catch(e=>window.error=e.message);
   },!!jar);
   await control.waitForFunction(()=>window.pausa?.fase==="candidato"||!!window.error);
   assert.equal(await control.evaluate(()=>window.pausa?.fase),"candidato",await control.evaluate(()=>window.error));
   const identidad=await control.evaluate(()=>window.pausa.identidad),pid=identidad.id;
   const observer=await abrirControl();
   assert.deepEqual(await observer.evaluate(()=>registro.listar()),[{identidad,estado:"pendiente",proveedor:"v2"}]);
   await assert.rejects(observer.evaluate(id=>registro.seleccionar(id,2),pid),/pendiente/);
   const pending=await ctx.newPage();await pending.goto(url+"editor-copia.html#"+pid);
   await pending.waitForFunction(()=>document.querySelector("#estado").textContent.includes("pendiente"));assert.equal(await pending.locator("#vista").isVisible(),false);await pending.close();
   await control.close();
   // Resume candidate after close; then close after durable ready CAS.
   await observer.evaluate(id=>{window.pausar="listo";window.creacion=registro.reanudar(id).catch(e=>window.error=e.message);},pid);
   await observer.waitForFunction(()=>window.pausa?.fase==="listo"||!!window.error);
   assert.equal(await observer.evaluate(()=>window.pausa?.fase),"listo",await observer.evaluate(()=>window.error));
   await observer.close();
   control=await abrirControl();
   const persisted=await control.evaluate(async id=>{const x=await registro.seleccionar(id,2);window.host=x.host;return {identidad:x.identidad,cat:await host.catalogo()};},pid);
   assert.deepEqual(persisted.identidad,identidad);assert.equal(persisted.cat.proyecto,pid);assert.equal(persisted.cat.revision,0);
   await assert.rejects(control.evaluate(id=>registro.seleccionar(id,1),pid),/desconocida/);
   // A valid but unregistered IDB v2 catalog is not a selection record.
   const unknown=await control.evaluate(async()=>{
     const w=await import("./escritor-snapshot-fixture.mjs"),id=crypto.randomUUID();
     const h=w.abrirEscritorSnapshotFixture(id,{version:2,certificarAlcance:a=>a.proyecto===id});
     await h.instalar([["AndroidManifest.xml",new TextEncoder().encode("<manifest/>")]]);return id;
   });
   await assert.rejects(control.evaluate(id=>registro.seleccionar(id,2),unknown),/no registrado/);
   const denied=await ctx.newPage();await denied.goto(url+"editor-copia.html#"+unknown);
   await denied.waitForFunction(()=>document.querySelector("#estado").textContent.includes("no registrado"));assert.equal(await denied.locator("#vista").isVisible(),false);await denied.close();
   const page=await ctx.newPage();page.on("pageerror",e=>errores.push(e.message));
   await page.goto(url+"editor-copia.html#"+pid);
   await page.locator("#texto").waitFor({state:"visible"});
   await page.locator("#renombrar-archivo-fixture").waitFor({state:"visible"});
   assert.equal(await page.locator("#titulo").textContent(),"Editor fixture");
   assert.equal(await page.locator("#exportacion").isVisible(),true);assert.equal(await page.locator("#compilacion").isVisible(),true);
   assert.equal(await page.locator("#dependencias-proyecto-copia").isVisible(),false);
   const press=async loc=>touch?loc.tap():loc.click();
   await press(page.locator("#compilacion > details > summary"));
   await page.waitForFunction(withJar=>withJar?document.querySelector("#sdk-copia").value==="google-34":document.querySelector("#estado-compilar").textContent.includes("No hay"),!!jar);
   await page.locator("#archivos").selectOption("res/raw/otra.txt");await page.waitForFunction(()=>document.querySelector("#texto").value==="otra");
   await page.locator("#archivos").selectOption("res/raw/a.txt");await page.waitForFunction(()=>document.querySelector("#texto").value==="primero\nsegundo\n");
   const initial=await control.evaluate(()=>host.catalogo()),ref=initial.filas.find(f=>f.ruta==="res/raw/a.txt");
   await page.locator("#texto").fill("primero\neditado\n");
   assert.equal(await page.locator("#exportar-copia").isDisabled(),true);assert.equal(await page.locator("#compilar-copia").isDisabled(),true);
   await press(page.locator("#renombrar-archivo-fixture"));await page.waitForFunction(()=>document.querySelector("#aviso-archivo").textContent.includes("borradores"));
   assert.equal((await control.evaluate(()=>host.catalogo())).revision,0);
   await press(page.locator("#guardar"));await page.waitForFunction(()=>document.querySelector("#guardar").disabled&&document.querySelector("#estado").textContent.includes("Guardado"));
   const saved=await control.evaluate(()=>host.catalogo()),savedRef=saved.filas.find(f=>f.ruta==="res/raw/a.txt");
   assert.equal(saved.revision,1);assert.equal(savedRef.documento,ref.documento);assert.notEqual(savedRef.blob,ref.blob);
   await page.locator("#texto").evaluate(t=>{t.dispatchEvent(new CompositionEvent("compositionstart"));});
   await page.waitForFunction(()=>document.querySelector("#renombrar-archivo-fixture").disabled);
   assert.equal((await control.evaluate(()=>host.catalogo())).revision,1);
   await page.locator("#texto").evaluate(t=>{t.dispatchEvent(new CompositionEvent("compositionend"));t.focus();t.setSelectionRange(1,5);});
   await page.waitForFunction(()=>!document.querySelector("#renombrar-archivo-fixture").disabled);
   page.once("dialog",d=>d.accept("c.txt"));
   await press(page.locator("#renombrar-archivo-fixture"));await page.waitForFunction(()=>document.querySelector("#estado").textContent.includes("renombrado"));
   const final=await control.evaluate(()=>host.catalogo()),f=final.filas.find(f=>f.ruta==="res/raw/c.txt");
   assert.equal(final.revision,2);assert.equal(f.documento,savedRef.documento);assert.equal(f.blob,savedRef.blob);
   assert.equal(await page.locator("#archivos").inputValue(),"res/raw/c.txt");
   assert.equal(await page.locator('[role="tab"][aria-selected="true"]').textContent(),"c.txt");
   assert.equal(await page.locator('[role="tab"][aria-label="res/raw/a.txt"]').count(),0);
   assert.equal(await page.locator('button[title="res/raw/c.txt"][aria-current="true"]').count(),1);
   assert.deepEqual(await page.locator("#texto").evaluate(t=>[t.selectionStart,t.selectionEnd]),[1,5]);
   assert.equal(await page.locator("#texto").inputValue(),"primero\neditado\n");
   console.log("fixture: rename complete");
   // Actual visible export action, not a test-only download path.
   const [zipDownload]=await Promise.all([page.waitForEvent("download"),press(page.locator("#exportar-copia"))]);
   const zipBytes=await readFile(await zipDownload.path());
   const inspect=async bytes=>control.evaluate(async bytes=>(await (await import("./proyecto.js")).leerZip(new Uint8Array(bytes))).map(x=>[x.ruta,[...(x.datos??[])]]),[...bytes]);
   const zipEntries=await inspect(zipBytes);
   assert.deepEqual(zipEntries.find(([r])=>r==="res/raw/c.txt")[1],[...Buffer.from("primero\neditado\n")]);
   assert(!zipEntries.some(([r])=>r==="res/raw/a.txt"));
   console.log("fixture: ZIP downloaded and verified");
   let apkSha=null;
   if(jar){
     await press(page.locator("#compilar-copia"));
     await page.waitForFunction(()=>!document.querySelector("#estado-compilar").textContent.includes("Compilando y verificando"),null,{timeout:120000});
     assert.match(await page.locator("#estado-compilar").textContent(),/verificado de esta sesión/);
     assert.equal(await page.locator("#abrir-emulador").isVisible(),false);
     const [download]=await Promise.all([page.waitForEvent("download"),press(page.locator("#descargar-apk"))]);
     const apkBytes=await readFile(await download.path()),entries=await inspect(apkBytes);apkSha=sha(apkBytes);
     assert.deepEqual(entries.find(([r])=>r==="res/raw/c.txt")[1],[...Buffer.from("primero\neditado\n")]);
     assert(!entries.some(([r])=>r==="res/raw/a.txt"));
     assert.equal(await page.locator("#ficha-huella-copia").textContent(),apkSha);
     await press(page.locator("#ficha-apk-copia > summary"));
     if(touch){
       const medidas=await page.evaluate(()=>({client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
       assert.equal(medidas.scroll,medidas.client,JSON.stringify(medidas));
       await page.locator("#comparar-fuentes-copia").evaluate(el=>el.scrollIntoView({block:"center",inline:"center"}));
       await page.waitForFunction(()=>{const e=document.querySelector("#comparar-fuentes-copia"),r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));});
     }
     await press(page.locator("#comparar-fuentes-copia"));
     await page.waitForFunction(()=>document.querySelector("#estado-comparar-fuentes-copia").textContent.includes("coinciden"));
   }
   console.log("fixture: APK checked",apkSha);
   // Unannounced external fixture commit: stale clean page cannot rename.
   await control.evaluate(async()=>{
     const c=await host.leerDocumento("res/raw/c.txt"),op=await host.prepararEdicion({revision:c.revision,ruta:c.ruta,documento:c.documento,blob:c.blob,antes:c.datos,datos:new TextEncoder().encode("remoto\neditado\n")});
     await host.confirmar(op);
   });
   page.once("dialog",d=>d.accept("d.txt"));
   await press(page.locator("#renombrar-archivo-fixture"));await page.waitForFunction(()=>document.querySelector("#aviso-archivo").textContent.includes("obsoleta"));
   assert.equal((await control.evaluate(()=>host.catalogo())).revision,3);
   assert.equal(await page.locator("#archivos").inputValue(),"res/raw/c.txt");
   await press(page.locator("#exportar-copia"));
   await page.waitForFunction(()=>document.querySelector("#estado-exportar").textContent.includes("obsoleta"));
   if(jar){await press(page.locator("#compilar-copia"));await page.waitForFunction(()=>document.querySelector("#estado-compilar").textContent.includes("obsoleta"));}
   // Real fixture DocumentStore peer sends a normal observation event.
   await page.locator("#texto").fill("borrador local\neditado\n");
   await control.evaluate(async pid=>{
     const {abrirDocumentosSnapshotFixture}=await import("./documentos-snapshot-fixture.mjs");
     const {identidad}=await registro.seleccionar(pid,2);
     window.peer=abrirDocumentosSnapshotFixture({version:2,identidad,host,programar:()=>1,cancelar:()=>{}});
     const ruta=identidad.root+"/res/raw/c.txt";await peer.abrirRuta(ruta);peer.cambiarTexto(ruta,"remoto nuevo\neditado\n");
     const res=await peer.guardar(ruta);if(!res.ok)throw Error(JSON.stringify(res));
   },pid);
   await page.waitForFunction(()=>document.querySelector("#estado").textContent.includes("Otra pestaña cambió"));
   assert.equal(await page.locator("#texto").inputValue(),"borrador local\neditado\n");assert.equal(await page.locator("#guardar").isDisabled(),true);
   assert.equal(await page.locator('[role="tab"][aria-selected="true"]').textContent(),"c.txt · Conflicto");
   assert.equal(await page.locator("#exportar-copia").isDisabled(),true);assert.equal(await page.locator("#compilar-copia").isDisabled(),true);
   // Test-only close drops the deliberately conflicting local draft; the
   // new real page must resolve the same persisted provider/identity.
   await page.close();
   const fresh=await ctx.newPage();fresh.on("pageerror",e=>errores.push(e.message));
   const deadline=Date.now()+5000;
   while(true){
     await fresh.goto(url+"editor-copia.html#"+pid);
     await fresh.waitForFunction(()=>!document.querySelector("#texto").hidden||document.querySelector("#estado").textContent.includes("Otra página fixture abierta"));
     if(await fresh.locator("#texto").isVisible())break;
     if(Date.now()>deadline)throw Error("Lease fixture did not release.");
     await new Promise(r=>setTimeout(r,40));
   }
   await fresh.locator("#archivos").selectOption("res/raw/c.txt");
   await fresh.waitForFunction(()=>document.querySelector("#texto").value==="remoto nuevo\neditado\n");
   const after=await control.evaluate(async id=>{const x=await registro.seleccionar(id,2);return {identidad:x.identidad,cat:await x.host.catalogo()};},pid);
   assert.deepEqual(after.identidad,identidad);
   assert.equal(after.cat.revision,4);
   assert.equal(after.cat.filas.find(f=>f.ruta==="res/raw/c.txt").documento,savedRef.documento);
   assert.equal(await fresh.locator("#titulo").textContent(),"Editor fixture");

   const roots=await control.evaluate(async()=>{const out=[];for await(const n of (await navigator.storage.getDirectory()).keys())out.push(n);return out.sort();});
   assert.deepEqual(roots,jar?["apkc-build-fixture-v2","sdk"]:[]);
   if(jar)assert.deepEqual(await control.evaluate(async()=>{const d=await (await navigator.storage.getDirectory()).getDirectoryHandle("apkc-build-fixture-v2"),o=[];for await(const n of d.keys())o.push(n);return o;}),[]);
   assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
   console.log(JSON.stringify({touch,revision:final.revision,uuid:pid,zip:sha(zipBytes),apk:apkSha,result:"PASS actual editor-copia.html, fixture provider, open/edit/save/rename, real tabs/explorer/selection, dirty/IME/stale veto and conflict"}));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
