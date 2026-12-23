// G01: Run desde un UUID real con SDK canónico, build Debug y Android real.
// Por defecto usa el dist oficial. Para desarrollo puede servir un Wasm ya
// construido y su wasm_exec.js auténtico, sin ejecutar un build del núcleo.
const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {createHash}=require("node:crypto");
const {chromium}=require("playwright");
(async()=>{
 const root=resolve(process.argv[2]||__dirname),mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm",".webmanifest":"application/manifest+json",".png":"image/png",".svg":"image/svg+xml",".gz":"application/octet-stream"};
 const jar=await readFile(process.env.GOOGLE_JAR_34);assert.equal(createHash("sha256").update(jar).digest("hex"),"6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad");
 const extra=new Map();
 for(const [k,v] of [["wasm_exec.js",process.env.APKC_WASM_EXEC],["apkc.wasm",process.env.APKC_WASM_BINARY]])if(v){const b=await readFile(v);extra.set(k,b);console.log(k,createHash("sha256").update(b).digest("hex"));}
 const server=createServer(async(req,res)=>{
   const rel=new URL(req.url,"http://localhost").pathname.slice(1),headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
   if(rel==="control.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Control Run</title>");
   if(rel==="test-android.jar")return res.writeHead(200,headers).end(jar);
   if(extra.has(rel))return res.writeHead(200,{...headers,"Content-Type":mime[extname(rel)]}).end(extra.get(rel));
   const f=resolve(root,rel||"index.html");if(!f.startsWith(root+sep)||!mime[extname(f)])return res.writeHead(404).end();
   try{const bytes=await readFile(f);res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]}).end(bytes);}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},isMobile:true,hasTouch:true}:{});
   const url="http://127.0.0.1:"+server.address().port+"/",externas=[],errores=[];
   await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
   const control=await ctx.newPage();control.on("pageerror",e=>errores.push(e.message));await control.goto(url+"control.html");
   const copia=await control.evaluate(async()=>{
     const {buildProject}=await import("./app.js"),{zipDelArbol}=await import("./proyecto.js"),{importarProyectoEditableZip}=await import("./proyecto-editable-opfs.mjs");
     const paquete="com.ejemplo.runuuid",{files}=buildProject({name:"Run UUID",package:paquete,template:"contador",minsdk:"21",targetsdk:"34",button:true});
     const c=await importarProyectoEditableZip(new Blob([zipDelArbol(Object.entries(files).map(([r,t])=>[r,new TextEncoder().encode(t)]))]),{nombre:"Run UUID",api:34});
     return {id:c.identidad.id,paquete};
   });
   const vista=await ctx.newPage();vista.on("pageerror",e=>errores.push(e.message));await vista.goto(url+"editor-copia.html#"+copia.id);
   const campo=vista.locator("#texto"),run=vista.locator("#ejecutar-copia"),estado=vista.locator("#estado-ejecutar-copia"),dialogo=vista.locator("#ventana-android");
   const press=l=>touch?l.tap():l.click();
   await campo.waitFor({state:"visible"});await vista.waitForFunction(()=>!document.querySelector("#archivos").disabled);
   assert.equal(await run.isVisible(),true,"falta acción Run primaria de UUID");
   await press(run);await vista.getByText("Elige un SDK canónico instalado para ejecutar. No se abrió ninguna APK.",{exact:true}).waitFor();
   assert.equal(await dialogo.isVisible(),false);assert.equal(await vista.locator("#sdk-copia").inputValue(),"");
   assert.equal(await control.evaluate(async id=>(await import("./build-copia-opfs.mjs")).localizarUltimoApkDeCopia(id),copia.id),null);
   console.log("PASS: sin SDK, Run no abre ni publica APK y no descarga nada");
   await control.evaluate(async()=>{
     const {CATALOGO_SDK}=await import("./catalogo-sdk.mjs");
     const partes=CATALOGO_SDK.rutaCanonica(CATALOGO_SDK.porId("google-34")).slice(1).split("/");
     let d=await navigator.storage.getDirectory();for(const x of partes.slice(0,-1))d=await d.getDirectoryHandle(x,{create:true});
     const f=await d.getFileHandle(partes.at(-1),{create:true}),w=await f.createWritable();await w.write(await (await fetch("./test-android.jar")).arrayBuffer());await w.close();
   });
   // Dirty/IME: el botón no puede iniciar ningún guardado o compilación.
   const java="src/com/ejemplo/runuuid/MainActivity.java";
   await vista.locator("#archivos").selectOption(java);
   await vista.waitForFunction(r=>!document.querySelector("#archivos").disabled&&document.querySelector("#archivos").value===r,java);
   const original=await campo.inputValue();
   await campo.fill(original+"\n// Borrador no ejecutable todavía");assert.equal(await run.isDisabled(),true);
   await press(vista.locator("#descartar"));await vista.waitForFunction(()=>!document.querySelector("#archivos").disabled);assert.equal(await campo.inputValue(),original);
   await campo.evaluate(e=>e.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true})));assert.equal(await run.isDisabled(),true);
   await campo.evaluate(e=>e.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true})));assert.equal(await run.isDisabled(),false);
   // Cierra panel para probar carga automática del SDK instalado en un clic.
   await press(vista.locator("#compilacion > details > summary"));
   await press(run);
   try{await dialogo.getByText("Android en ejecución",{exact:true}).waitFor({timeout:240000});}
   catch(e){console.error("Diagnóstico Run",await vista.evaluate(async()=>({estado:document.querySelector("#estado-ejecutar-copia")?.textContent,build:document.querySelector("#estado-compilar")?.textContent,android:document.querySelector("#estado-emulador")?.textContent,abierto:document.querySelector("#ventana-android")?.open,sdk:document.querySelector("#sdk-copia")?.value,locks:await navigator.locks.query()})),errores);throw e;}
   const recibo=await control.evaluate(async id=>(await import("./build-copia-opfs.mjs")).localizarUltimoApkDeCopia(id),copia.id);
   assert.equal(recibo.proyecto,copia.id);assert.equal(recibo.sdk,"google-34");assert.match(recibo.sha256,/^[a-f0-9]{64}$/);
   assert.equal(await vista.locator("#estado-emulador").textContent(),"APK recién verificada · SDK google-34 · SHA-256 "+recibo.sha256);
   await vista.waitForFunction(sha=>document.querySelector("#estado-ejecutar-copia").textContent.includes(sha),recibo.sha256,{timeout:120000});
   assert.equal(await dialogo.locator("canvas").count()>0,true);
   await press(vista.locator("#cerrar-emulador"));await dialogo.waitFor({state:"hidden"});
   console.log("PASS: Run abre Android automáticamente con build nueva; UUID, SDK, SHA-256",recibo.sha256);
   // Cancelación mientras se espera un candado real; no se publica otro APK.
   await control.evaluate(async id=>{const {leerContextoProyectoEditable}=await import("./proyecto-editable-opfs.mjs"),c=await leerContextoProyectoEditable(id);await new Promise((ok,no)=>{window.lock=navigator.locks.request(c.candado,{mode:"exclusive"},()=>new Promise(r=>{window.soltar=r;ok();}));window.lock.catch(no);});},copia.id);
   try{
     await press(run);await vista.locator("#cancelar-ejecutar-copia").waitFor();await press(vista.locator("#cancelar-ejecutar-copia"));
     await vista.waitForFunction(()=>document.querySelector("#estado-ejecutar-copia").textContent==="Ejecución cancelada. No se abrió ninguna APK anterior.");
   }finally{await control.evaluate(async()=>{window.soltar();await window.lock;});}
   assert.equal(await dialogo.isVisible(),false);
   const ultimo=()=>control.evaluate(async id=>(await import("./build-copia-opfs.mjs")).localizarUltimoApkDeCopia(id),copia.id);
   assert.deepEqual(await ultimo(),recibo);
   // Cambio guardado después de capturar la revisión: rechazo real antes de
   // iniciar un worker; una captura vieja tampoco puede montar Android.
   const rev=await control.evaluate(async id=>(await import("./build-copia-opfs.mjs")).revisionGuardadaParaRun(id),copia.id);
   await campo.fill("package com.ejemplo.runuuid; public class MainActivity { THIS IS INVALID }");
   await press(vista.locator("#guardar"));await vista.getByText("Guardado.",{exact:true}).waitFor();
   await control.evaluate(async({id,rev,recibo})=>{
     const m=await import("./build-copia-opfs.mjs");
     await m.compilarCopiaDebug(id,"google-34",{revisionEsperada:rev}).then(()=>{throw Error("aceptó revisión vieja");},e=>{if(!e.message.includes("fuentes cambiaron antes"))throw e;});
     let abrio=false;await m.conApkActualParaRun(id,recibo,{usar:()=>{abrio=true;}}).then(()=>{throw Error("aceptó APK vieja");},e=>{if(!e.message.includes("fuentes o el SDK cambiaron"))throw e;});if(abrio)throw Error("abrió APK anterior");
   },{id:copia.id,rev,recibo});
   await press(run);await vista.waitForFunction(()=>document.querySelector("#estado-ejecutar-copia").textContent==="APKC no compiló esta copia.",null,{timeout:240000});
   assert.equal(await dialogo.isVisible(),false);assert.deepEqual(await ultimo(),recibo);
   assert.equal(await vista.locator("#abrir-emulador").textContent(),"Probar APK anterior");
   console.log("PASS: cancelación, revisión vieja y compilación inválida no arrancan APK anterior");
   assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
   console.log("PASS G01 Run UUID real touch="+touch);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
