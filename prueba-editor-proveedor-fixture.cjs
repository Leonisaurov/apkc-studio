const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath,stat}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
const pid="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",prefix="/apkc-studio/";
(async()=>{
 const dist=await realpath(process.argv[2]);
 const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
 const server=createServer(async(req,res)=>{
   const path=new URL(req.url,"http://localhost").pathname;
   if(!path.startsWith(prefix))return res.writeHead(404).end();
   const rel=path.slice(prefix.length),headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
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
   const control=await ctx.newPage();control.on("pageerror",e=>errores.push(e.message));await control.goto(url+"fixture.html");
   await control.evaluate(async pid=>{
     const w=await import("./escritor-snapshot-fixture.mjs"),enc=s=>new TextEncoder().encode(s);
     window.host=w.abrirEscritorSnapshotFixture(pid,{version:2,certificarAlcance:x=>x.proyecto===pid&&x.version===2&&x.espacio==="apkc-escritor-snapshot-fixture-v2"});
     await host.instalar([["AndroidManifest.xml",enc('<manifest package="com.ejemplo.fixture"/>')],["res/raw/a.txt",enc("primero\nsegundo\n")],["res/raw/otra.txt",enc("otra")]]);
   },pid);
   const page=await ctx.newPage();page.on("pageerror",e=>errores.push(e.message));
   await page.goto(url+"editor-copia.html#"+pid);
   await page.locator("#texto").waitFor({state:"visible"});
   await page.locator("#renombrar-archivo-fixture").waitFor({state:"visible"});
   assert.equal(await page.locator("#titulo").textContent(),"Editor fixture");
   assert.equal(await page.locator("#exportacion").isVisible(),false);assert.equal(await page.locator("#compilacion").isVisible(),false);
   assert.equal(await page.locator("#dependencias-proyecto-copia").isVisible(),false);
   const press=async loc=>touch?loc.tap():loc.click();
   await page.locator("#archivos").selectOption("res/raw/otra.txt");await page.waitForFunction(()=>document.querySelector("#texto").value==="otra");
   await page.locator("#archivos").selectOption("res/raw/a.txt");await page.waitForFunction(()=>document.querySelector("#texto").value==="primero\nsegundo\n");
   const initial=await control.evaluate(()=>host.catalogo()),ref=initial.filas.find(f=>f.ruta==="res/raw/a.txt");
   await page.locator("#texto").fill("primero\neditado\n");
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
   // Unannounced external fixture commit: stale clean page cannot rename.
   await control.evaluate(async()=>{
     const c=await host.leerDocumento("res/raw/c.txt"),op=await host.prepararEdicion({revision:c.revision,ruta:c.ruta,documento:c.documento,blob:c.blob,antes:c.datos,datos:new TextEncoder().encode("remoto\neditado\n")});
     await host.confirmar(op);
   });
   page.once("dialog",d=>d.accept("d.txt"));
   await press(page.locator("#renombrar-archivo-fixture"));await page.waitForFunction(()=>document.querySelector("#aviso-archivo").textContent.includes("obsoleta"));
   assert.equal((await control.evaluate(()=>host.catalogo())).revision,3);
   assert.equal(await page.locator("#archivos").inputValue(),"res/raw/c.txt");
   // Real fixture DocumentStore peer sends a normal observation event.
   await page.locator("#texto").fill("borrador local\neditado\n");
   await control.evaluate(async pid=>{
     const {abrirDocumentosSnapshotFixture}=await import("./documentos-snapshot-fixture.mjs"),{crearIdentidadProyecto}=await import("./almacen-proyectos.mjs");
     const identidad=crearIdentidadProyecto({id:pid,package:"com.ejemplo.fixture",nombre:"Editor fixture"});
     window.peer=abrirDocumentosSnapshotFixture({version:2,identidad,host,programar:()=>1,cancelar:()=>{}});
     const ruta=identidad.root+"/res/raw/c.txt";await peer.abrirRuta(ruta);peer.cambiarTexto(ruta,"remoto nuevo\neditado\n");
     const res=await peer.guardar(ruta);if(!res.ok)throw Error(JSON.stringify(res));
   },pid);
   await page.waitForFunction(()=>document.querySelector("#estado").textContent.includes("Otra pestaña cambió"));
   assert.equal(await page.locator("#texto").inputValue(),"borrador local\neditado\n");assert.equal(await page.locator("#guardar").isDisabled(),true);
   assert.equal(await page.locator('[role="tab"][aria-selected="true"]').textContent(),"c.txt · Conflicto");
   assert.deepEqual(await control.evaluate(async()=>{const out=[];for await(const n of (await navigator.storage.getDirectory()).keys())out.push(n);return out;}),[]);
   assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
   console.log(JSON.stringify({touch,revision:final.revision,uuid:pid,result:"PASS actual editor-copia.html, fixture provider, open/edit/save/rename, real tabs/explorer/selection, dirty/IME/stale veto and conflict"}));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
