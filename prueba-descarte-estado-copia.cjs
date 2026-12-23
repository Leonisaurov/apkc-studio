// Regresión focal del criterio de prueba-editor-copia.cjs:168, con el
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
     const crear=nombre=>importarProyectoEditableZip(new Blob([zipDelArbol([["AndroidManifest.xml",enc(xml)],["res/raw/nota.txt",enc(nombre)]])]),{nombre,api:34});
     return [(await crear("A")).identidad.id,(await crear("B")).identidad.id];
   },xml);
   const [idA,idB]=ids,vista=await ctx.newPage();vista.on("pageerror",e=>errores.push(e.message));await vista.goto(url+"editor-copia.html#"+idA);
   const campo=vista.locator("#texto"),estado=vista.locator("#estado"),press=b=>touch?b.tap():b.click();
   await campo.waitFor({state:"visible"});await vista.waitForFunction(()=>!document.querySelector("#archivos").disabled);
   const bytesGuardados=()=>control.evaluate(async id=>{
    const archivos=await (await import("./editor-copia-opfs.mjs")).abrirArchivosEditables(id);
    return new TextDecoder().decode((await archivos.fs.leer(archivos.ruta("AndroidManifest.xml"))).bytes);
   },idA);
   await campo.fill('<manifest package="com.otra.app"/>');
   await press(vista.locator("#guardar"));
   await vista.getByText(/Conserva el elemento manifest y el paquete/).waitFor();
   assert.equal(await bytesGuardados(),xml);
   await press(vista.getByRole("button",{name:"Descartar mi borrador"}));
   await vista.waitForFunction(()=>document.querySelector("#texto").value.includes("com.ejemplo.app"));
   // Idéntica comprobación que la regresión principal: otro UUID no puede
   // escribir fuera de su raíz ni cambiar el estado de la página anterior.
   const rechazadas=await control.evaluate(async id=>{
     const m=await import("./editor-copia-opfs.mjs"),opfs=await m.abrirArchivosEditables(id);
     const rutas=["/proyecto/AndroidManifest.xml",opfs.contexto.rutas.raiz+"/../AndroidManifest.xml","/sdk/estado-prueba.txt"];
     return Promise.all(rutas.map(async r=>{
       try{await opfs.fs.escribir(r,new TextEncoder().encode("no escribir"));return false;}
       catch{return true;}
     }));
   },idB);
   assert.deepEqual(rechazadas,[true,true,true]);
   const mensaje=await estado.textContent();console.log("Estado tras descarte y rechazos ajenos:",JSON.stringify(mensaje));
   assert.match(mensaje,/Guardado manual/);
   assert.equal(await campo.inputValue(),xml);assert.equal(await bytesGuardados(),xml);
   assert.equal(await vista.locator("#guardar").isDisabled(),true);
   assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
   console.log("PASS: estado de reposo correcto tras descarte legacy, escrituras ajenas rechazadas, bytes intactos; touch="+touch);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
