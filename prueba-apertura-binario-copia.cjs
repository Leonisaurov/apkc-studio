// Regresión focal del criterio de prueba-editor-copia.cjs:142, con el
// proveedor legacy real, OPFS de un origen local y fuentes sintéticas.
// No carga el sitio empaquetado, compilador ni un proveedor simulado.
const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
 const root=resolve(process.argv[2]||__dirname),mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json"};
 const server=createServer(async(req,res)=>{
   const rel=new URL(req.url,"http://localhost").pathname.slice(1),headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
   if(rel==="control.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Control descarte</title>");
   const f=resolve(root,rel);if(!f.startsWith(root+sep)||!mime[extname(f)])return res.writeHead(404).end();
   try{const bytes=await readFile(f);res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]}).end(bytes);}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},isMobile:true,hasTouch:true}:{});
   const url="http://127.0.0.1:"+server.address().port+"/",externas=[],errores=[];
   await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
   const control=await ctx.newPage();control.on("pageerror",e=>errores.push(e.message));await control.goto(url+"control.html");
   const xml='<manifest package="com.ejemplo.app" xmlns:a="http://schemas.android.com/apk/res/android"><uses-sdk a:minSdkVersion="21" a:targetSdkVersion="34"/><application/></manifest>';
   const ids=await control.evaluate(async xml=>{
     const {zipDelArbol}=await import("./proyecto.js"),{importarProyectoEditableZip}=await import("./proyecto-editable-opfs.mjs");
     const enc=s=>new TextEncoder().encode(s);
     const crear=nombre=>importarProyectoEditableZip(new Blob([zipDelArbol([["AndroidManifest.xml",enc(xml)],["res/raw/nota.txt",enc(nombre)],["res/raw/binario.dat",Uint8Array.from([0,255,24,82])],["res/raw/control.dat",Uint8Array.from([65,0,66])],["res/raw/lineas-mixtas.txt",enc("a\r\nb\nc\n")]])]),{nombre,api:34});
     return [(await crear("A")).identidad.id,(await crear("B")).identidad.id];
   },xml);
   const [idA,idB]=ids,vista=await ctx.newPage();vista.on("pageerror",e=>errores.push(e.message));await vista.goto(url+"editor-copia.html#"+idA);
   const campo=vista.locator("#texto"),estado=vista.locator("#estado"),press=b=>touch?b.tap():b.click();
   await campo.waitFor({state:"visible"});await vista.waitForFunction(()=>!document.querySelector("#archivos").disabled);
   const selector=vista.locator("#archivos"),elegir=async r=>{
     await selector.selectOption(r);
     await vista.waitForFunction(()=>!document.querySelector("#archivos").disabled);
   };
   await elegir("res/raw/nota.txt");await campo.fill("Borrador previo");
   for(const r of ["res/raw/binario.dat","res/raw/control.dat"]){
     await elegir(r);
     console.log("Selección binaria:",r,JSON.stringify({visible:await campo.isVisible(),selector:await selector.inputValue(),estado:await estado.textContent()}));
     assert.equal(await campo.isVisible(),false);
     assert.equal(await selector.inputValue(),r);
     assert.equal(await vista.locator("#guardar").isDisabled(),true);
     assert.match(await estado.textContent(),/binarios/);
     await elegir("res/raw/nota.txt");assert.equal(await campo.inputValue(),"Borrador previo");
   }
   await elegir("res/raw/lineas-mixtas.txt");
   assert.equal(await campo.isVisible(),true);
   assert.equal(await campo.evaluate(e=>e.readOnly),true);
   assert.match(await estado.textContent(),/mezcla finales/);
   await elegir("res/raw/nota.txt");assert.equal(await campo.inputValue(),"Borrador previo");
   const leer=()=>control.evaluate(async id=>{
      const a=await (await import("./editor-copia-opfs.mjs")).abrirArchivosEditables(id);
      return new TextDecoder().decode((await a.fs.leer(a.ruta("res/raw/nota.txt"))).bytes);
   },idA);
   assert.equal(await leer(),"A");
   await press(vista.locator("#guardar"));
   await vista.getByText("Guardado.",{exact:true}).waitFor();assert.equal(await leer(),"Borrador previo");
   assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
   console.log("PASS binario UTF8 inválido/control y mixto solo lectura, conserva borrador y guardado; touch="+touch);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
