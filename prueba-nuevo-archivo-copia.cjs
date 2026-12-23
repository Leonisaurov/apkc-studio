// A3.5: creación real de fuentes en el editor UUID, con el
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
     const crear=nombre=>importarProyectoEditableZip(new Blob([zipDelArbol([["AndroidManifest.xml",enc(xml)],["res/raw/nota.txt",enc(nombre)],["src/com/ejemplo/app/MainActivity.java",enc("package com.ejemplo.app; public class MainActivity {}")],["res/layout/main.xml",enc("<LinearLayout xmlns:android=\"http://schemas.android.com/apk/res/android\" android:layout_width=\"match_parent\" android:layout_height=\"match_parent\"/>")]])]),{nombre,api:34});
     return [(await crear("A")).identidad.id,(await crear("B")).identidad.id];
   },xml);
   const [idA,idB]=ids,vista=await ctx.newPage();vista.on("pageerror",e=>errores.push(e.message));await vista.goto(url+"editor-copia.html#"+idA);
   const campo=vista.locator("#texto"),estado=vista.locator("#estado"),press=b=>touch?b.tap():b.click();
   await campo.waitFor({state:"visible"});await vista.waitForFunction(()=>!document.querySelector("#archivos").disabled);
   const peer=await ctx.newPage();peer.on("pageerror",e=>errores.push(e.message));await peer.goto(vista.url());
   await peer.locator("#texto").waitFor({state:"visible"});
   const selector=vista.locator("#archivos"),elegir=async(p,r)=>{
      await p.locator("#archivos").selectOption(r);
      await p.waitForFunction(r=>!document.querySelector("#archivos").disabled&&document.querySelector("#archivos").value===r,r);
   };
   const dialogo=vista.getByRole("dialog",{name:"Nuevo archivo"});
   const boton=vista.getByRole("button",{name:"Nuevo archivo",exact:true});
   const nombre=dialogo.getByLabel("Nombre sin extensión");
   const tipo=dialogo.getByLabel("Tipo");
   const crear=dialogo.getByRole("button",{name:"Crear archivo"});
   async function propuesta(t,n){
     await press(boton);await tipo.selectOption(t);await nombre.fill(n);
   }
   await elegir(vista,"res/raw/nota.txt");await campo.fill("Borrador A");await campo.evaluate(e=>e.setSelectionRange(1,4,"backward"));
   await elegir(peer,"res/raw/nota.txt");await peer.locator("#texto").fill("Borrador de otra pestaña");
   // Propuesta inválida y cancelación no crean datos.
   await propuesta("java","../Ajeno");assert.equal(await crear.isDisabled(),true);
   const medidas=await dialogo.evaluate(e=>({ancho:e.getBoundingClientRect().width,viewport:innerWidth,scroll:e.scrollWidth,cliente:e.clientWidth,altos:[...e.querySelectorAll("input,select,button")].map(c=>c.getBoundingClientRect().height)}));
   assert(medidas.ancho<=medidas.viewport&&medidas.scroll<=medidas.cliente+1&&medidas.altos.every(h=>h>=44),JSON.stringify(medidas));
   await nombre.fill("MainActivity");assert.equal(await crear.isDisabled(),true);
   await nombre.fill("Cancelada");assert.equal(await crear.isDisabled(),false);
   await press(dialogo.getByRole("button",{name:"Cancelar"}));
   assert.equal(await campo.inputValue(),"Borrador A");
   const nueva="src/com/ejemplo/app/Util.java",layout="res/layout/extra.xml";
   // Simular que un cierre previo dejó una plantilla INCOMPLETA en el
   // staging reservado. No hay fichero fuente; el nuevo intento puede
   // reutilizarlo sin importar ese contenido ni tocar otro UUID.
   await control.evaluate(async id=>{
      let d=await navigator.storage.getDirectory();
      for(const p of ["estado-proyectos",id,"creacion-fuente-v1"])d=await d.getDirectoryHandle(p,{create:true});
      const h=await d.getFileHandle("pendiente-v1",{create:true}),w=await h.createWritable();
      await w.write("plantilla incompleta");await w.close();
   },idA);
   await propuesta("java","Util");assert.equal(await vista.locator("#ruta-nuevo-archivo-copia").textContent(),nueva);
   await press(crear);
   await vista.waitForFunction(r=>!document.querySelector("#archivos").disabled&&document.querySelector("#archivos").value===r,nueva);
   assert.match(await campo.inputValue(),/package com\.ejemplo\.app;[\s\S]*public class Util/);
   assert.equal(await vista.locator("#guardar").isDisabled(),true);
   await peer.waitForFunction(r=>[...document.querySelector("#archivos").options].some(o=>o.value===r),nueva);
   assert.equal(await peer.locator("#texto").inputValue(),"Borrador de otra pestaña");
   await elegir(vista,"res/raw/nota.txt");assert.equal(await campo.inputValue(),"Borrador A");
   assert.deepEqual(await campo.evaluate(e=>[e.selectionStart,e.selectionEnd,e.selectionDirection]),[1,4,"backward"]);
   await propuesta("layout","extra");assert.equal(await vista.locator("#ruta-nuevo-archivo-copia").textContent(),layout);await press(crear);
   await vista.waitForFunction(r=>!document.querySelector("#archivos").disabled&&document.querySelector("#archivos").value===r,layout);
   assert.match(await campo.inputValue(),/<LinearLayout/);
   await peer.waitForFunction(r=>[...document.querySelector("#archivos").options].some(o=>o.value===r),layout);
   // Under the real project lock two simultaneous requests cannot
   // overwrite; one earns success and the other is explicitly refused.
   const resultados=await control.evaluate(async id=>{
     const p=await (await import("./proveedor-editor-copia.mjs")).abrirProveedorEditorCopia(id);
     const ruta="src/com/ejemplo/app/Unica.java";
     const crear=()=>p.archivos.crearFuenteNueva("java","Unica",ruta);
     const ambas=await Promise.allSettled([crear(),crear()]);
     const invalida=await Promise.allSettled([p.archivos.crearFuenteNueva("java","../Mal","../Mal.java"),
       p.archivos.crearFuenteNueva("java","Distinta","/proyectos/ajeno/src/Distinta.java")]);
     return {ambas:ambas.map(x=>x.status),invalida:invalida.map(x=>x.status),rutas:await p.archivos.listarActual()};
   },idA);
   assert.deepEqual(resultados.ambas.sort(),["fulfilled","rejected"]);
   assert.deepEqual(resultados.invalida,["rejected","rejected"]);
   assert(!resultados.rutas.some(r=>r.includes("Cancelada")||r.includes("Mal")||r.includes("Distinta")));
   const temporales=await control.evaluate(async id=>{
      let d=await navigator.storage.getDirectory();
      for(const p of ["estado-proyectos",id,"creacion-fuente-v1"])d=await d.getDirectoryHandle(p);
      const nombres=[];for await(const nombre of d.keys())nombres.push(nombre);return nombres;
   },idA);
   assert.deepEqual(temporales,[],"La publicación correcta consume la plantilla temporal.");
   const leer=async(id,r)=>control.evaluate(async({id,r})=>{
      const p=await (await import("./proveedor-editor-copia.mjs")).abrirProveedorEditorCopia(id);
      const x=await p.archivos.fs.leer(p.archivos.ruta(r));return x.bytes?new TextDecoder().decode(x.bytes):null;
   },{id,r});
   assert.equal(await leer(idA,"res/raw/nota.txt"),"A");assert.equal(await leer(idB,nueva),null);
   assert.equal(await leer(idA,nueva),"package com.ejemplo.app;\n\npublic class Util {\n}\n");
   assert.equal(await leer(idA,"src/com/ejemplo/app/MainActivity.java"),"package com.ejemplo.app; public class MainActivity {}");
   // Explicit save of the pre-existing draft; the peer draft remains a
   // local conflict, then it is closed without discarding silently.
   await elegir(vista,"res/raw/nota.txt");await press(vista.locator("#guardar"));
   await vista.getByText("Guardado.",{exact:true}).waitFor();
   await peer.getByText(/Otra pestaña cambió este archivo/).waitFor();
   assert.equal(await peer.locator("#texto").inputValue(),"Borrador de otra pestaña");
   await elegir(vista,nueva);await campo.fill("package com.ejemplo.app; public class Util { int n=1; }");await press(vista.locator("#guardar"));await vista.getByText("Guardado.",{exact:true}).waitFor();
   const tabs=()=>vista.locator("#pestanas-archivos [role=tab]").evaluateAll(b=>b.map(x=>x.getAttribute("aria-label")));
   const orden=await tabs();await vista.reload();await campo.waitFor({state:"visible"});
   await vista.waitForFunction(()=>!document.querySelector("#archivos").disabled);
   assert.deepEqual(await tabs(),orden);assert.equal(await selector.inputValue(),nueva);
   assert.match(await campo.inputValue(),/int n=1/);
   const zip=await Promise.all([vista.waitForEvent("download"),press(vista.locator("#exportar-copia"))]);
   const entradas=await vista.evaluate(async b=>{
     const {leerZip,normalizarEntradas}=await import("./proyecto.js");
     return normalizarEntradas(await leerZip(Uint8Array.from(b))).filter(e=>!e.dir).map(e=>[e.ruta,new TextDecoder().decode(e.datos)]);
   },[...await readFile(await zip[0].path())]);
   assert.match(Object.fromEntries(entradas)[nueva],/int n=1/);assert.match(Object.fromEntries(entradas)[layout],/<LinearLayout/);
   assert(!entradas.some(([r])=>r.includes("creacion-fuente")||r.includes("pendiente-v1")));
   assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
   console.log("PASS creación UUID real Java/layout, no overwrite, dos ventanas, borrador y ZIP exacto; touch="+touch);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
