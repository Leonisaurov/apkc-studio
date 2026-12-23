// G01: Inicio→editor UUID→Inicio en la misma pestaña, con el
// proveedor legacy real, OPFS de un origen local y fuentes sintéticas.
// Usa el worker OPFS real y wasm_exec.js auténtico del SDK Go (solo JS de
// arranque, sin construir ni ejecutar el compilador). También admite dist.
const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
 const root=resolve(process.argv[2]||__dirname),mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm",".webmanifest":"application/manifest+json",".png":"image/png",".svg":"image/svg+xml",".gz":"application/octet-stream"};
 const wasmExec=await readFile(process.env.APKC_WASM_EXEC||resolve(root,"wasm_exec.js"));
 const server=createServer(async(req,res)=>{
   const rel=new URL(req.url,"http://localhost").pathname.slice(1),headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
   if(rel==="wasm_exec.js")return res.writeHead(200,{...headers,"Content-Type":"text/javascript"}).end(wasmExec);
   if(rel==="control.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Control descarte</title>");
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
   const xml='<manifest package="com.ejemplo.app" xmlns:a="http://schemas.android.com/apk/res/android"><uses-sdk a:minSdkVersion="21" a:targetSdkVersion="34"/><application/></manifest>';
   const ids=await control.evaluate(async xml=>{
     const {zipDelArbol}=await import("./proyecto.js"),{importarProyectoEditableZip}=await import("./proyecto-editable-opfs.mjs");
     const enc=s=>new TextEncoder().encode(s);
     const crear=(nombre,marca)=>importarProyectoEditableZip(new Blob([zipDelArbol([["AndroidManifest.xml",enc(xml)],["res/raw/nota.txt",enc(marca)],["src/com/ejemplo/app/MainActivity.java",enc("package com.ejemplo.app; public class MainActivity {}")],["res/layout/main.xml",enc("<LinearLayout xmlns:android=\"http://schemas.android.com/apk/res/android\" android:layout_width=\"match_parent\" android:layout_height=\"match_parent\"/>")]])]),{nombre,api:34});
     return [(await crear("Proyecto Alfa","A")).identidad.id,(await crear("Proyecto Beta","B")).identidad.id];
   },xml);
   const [idA,idB]=ids,home=await ctx.newPage();
   home.on("pageerror",e=>errores.push(e.message));
   // Proyecto clásico REAL previo: el retorno explícito a Inicio no debe
   // activar su pantalla ni sustituir sus fuentes.
   await control.evaluate(async xml=>{
     const root=await navigator.storage.getDirectory(),p=await root.getDirectoryHandle("proyecto",{create:true});
     const escribir=async(d,n,t)=>{const h=await d.getFileHandle(n,{create:true}),w=await h.createWritable();await w.write(t);await w.close();};
     await escribir(p,"AndroidManifest.xml",xml);
     const raw=await (await p.getDirectoryHandle("res",{create:true})).getDirectoryHandle("raw",{create:true});
     await escribir(raw,"nota.txt","Clásico original");
   },xml);
   const press=b=>touch?b.tap():b.click();
   const listo=async(p,etapa)=>{
     const inicio=Date.now();
     try{await p.waitForFunction(()=>{const t=document.querySelector("#texto"),a=document.querySelector("#archivos");return !!t&&!t.hidden&&t.getClientRects().length>0&&!!a&&!a.disabled&&!!a.value;});}
     catch(e){console.error(etapa,p.url(),await p.evaluate(async()=>({estado:document.querySelector("#estado")?.textContent,locks:await navigator.locks.query()})),errores);throw e;}
     console.log("Editor UUID listo",etapa,Date.now()-inicio);
   };
   const elegir=async(p,r)=>{await p.locator("#archivos").selectOption(r);await p.waitForFunction(r=>!document.querySelector("#archivos").disabled&&document.querySelector("#archivos").value===r,r);};
   const tabs=p=>p.locator("#pestanas-archivos [role=tab]").evaluateAll(b=>b.map(x=>x.getAttribute("aria-label")));
   const campo=home.locator("#texto"),clasico=home.locator("#codigo"),inicio=home.locator("#proyectos-editables-inicio");
   const local=id=>inicio.locator('a[data-abrir-proyecto="local"][href="./editor-copia.html#'+id+'"]');
   const externo=id=>inicio.locator('a[data-abrir-proyecto="externo"][href="./editor-copia.html#'+id+'"]');
   const botonInicio=()=>home.locator('button[data-vista="crear"]:visible').first();
   const abrirHome=async()=>{await press(botonInicio());await inicio.waitFor({state:"visible"});await local(idA).waitFor();};
   const esperarClasico=async()=>{
     const inicio=Date.now();
     try{await home.waitForFunction(()=>window.estadoPestana?.ruta?.startsWith("/proyecto/")&&!document.querySelector("#codigo").readOnly);}
     catch(e){console.error("Clásico no listo",await home.evaluate(()=>({vista:document.body.dataset.vista,ruta:window.estadoPestana?.ruta,aislacion:document.querySelector("#aislacion")?.textContent,readonly:document.querySelector("#codigo")?.readOnly,consola:document.querySelector("#consola")?.textContent?.slice(-500)})),errores);throw e;}
     console.log("Clásico listo (ms):",Date.now()-inicio);
   };
   const regresar=async()=>{
     await press(home.locator("#inicio-en-editor"));
     await home.waitForURL(u=>u.searchParams.get("inicio")==="proyectos"&&u.hash==="#crear");
     await esperarClasico();
     await local(idA).waitFor({state:"visible"});
     assert.equal(await home.evaluate(()=>document.body.dataset.vista),"crear");
   };
   await home.goto(url);await esperarClasico();
   await home.waitForFunction(()=>document.body.dataset.vista==="pestana");
   await home.evaluate(()=>window.abrir("/proyecto/res/raw/nota.txt"));
   assert.equal(await clasico.inputValue(),"Clásico original");
   // Detén solo el autosave cooperativo del clásico para que la prueba de
   // veto observe un borrador real, no un interleaving temporal del debounce.
   await control.evaluate(async()=>{
     await new Promise((ok,no)=>{
       window.tarea=navigator.locks.request("apkc-studio:/proyecto",{mode:"exclusive"},()=>new Promise(r=>{window.soltar=r;ok();}));
       tarea.catch(no);
     });
   });
   try{
     await clasico.fill("Borrador clásico");
     await abrirHome();
     await press(local(idA));
     await home.waitForFunction(()=>document.querySelector("#estado-navegacion-inicio").textContent.includes("Guarda o descarta"));
     assert.equal(new URL(home.url()).hash,"#crear");
     assert.equal(await clasico.inputValue(),"Borrador clásico");
     const n=ctx.pages().length;
     const [extra]=await Promise.all([ctx.waitForEvent("page"),press(externo(idA))]);await listo(extra,"popup explícito desde clásico");
     assert.equal(new URL(extra.url()).hash,"#"+idA);assert.equal(await extra.evaluate(()=>window.opener===null),true);
     assert.equal(await clasico.inputValue(),"Borrador clásico");await extra.close();assert.equal(ctx.pages().length,n);
   }finally{await control.evaluate(async()=>{window.soltar();await window.tarea;});}
   await home.evaluate(()=>window.guardar());
   await home.waitForFunction(async()=>!(await import("./pestana.js")).motivoSalidaProyectoClasico());
   const n=ctx.pages().length;
   // Composición aún sin texto sucio: veto independiente del guardado.
   await clasico.evaluate(e=>e.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true})));
   await press(local(idA));await home.waitForFunction(()=>document.querySelector("#estado-navegacion-inicio").textContent.includes("composición"));
   assert.equal(new URL(home.url()).hash,"#crear");
   await clasico.evaluate(e=>e.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true})));
   await press(local(idA));await home.waitForURL("**/editor-copia.html#"+idA);await listo(home,"A primario");
   assert.equal(ctx.pages().length,n);
   await elegir(home,"res/layout/main.xml");await elegir(home,"res/raw/nota.txt");
   await campo.fill("Borrador A");await campo.evaluate(e=>e.setSelectionRange(1,4,"backward"));
   const sinGuardar=await tabs(home),dialogos=[];home.on("dialog",async d=>{dialogos.push(d.type());await d.dismiss();});
   await press(home.locator("#inicio-en-editor"));
   await home.waitForFunction(()=>document.querySelector("#estado-navegacion-inicio-copia").textContent.includes("Guarda o descarta"));
   assert.match(home.url(),/editor-copia/);assert.deepEqual(await tabs(home),sinGuardar);
   assert.equal(await campo.inputValue(),"Borrador A");assert.deepEqual(dialogos,[]);
   await press(home.locator("#guardar"));await home.getByText("Guardado.",{exact:true}).waitFor();
   await campo.evaluate(e=>{e.focus();e.setSelectionRange(1,4,"backward");e.dispatchEvent(new Event("select"));});
   const limpias=await tabs(home),pos=()=>campo.evaluate(e=>[e.selectionStart,e.selectionEnd,e.selectionDirection]);
   const comprobarA=async()=>{await listo(home,"retorno A");assert.deepEqual(await tabs(home),limpias);assert.equal(await campo.inputValue(),"Borrador A");
     assert.deepEqual(await pos(),[1,4,"backward"]);assert.equal(await home.locator("#archivos").inputValue(),"res/raw/nota.txt");assert.equal(new URL(home.url()).hash,"#"+idA);};
   await campo.evaluate(e=>e.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true})));
   await press(home.locator("#inicio-en-editor"));await home.waitForFunction(()=>document.querySelector("#estado-navegacion-inicio-copia").textContent.includes("composición"));
   assert.match(home.url(),/editor-copia/);
   await campo.evaluate(e=>e.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true})));
   await regresar();
   assert.equal(await clasico.inputValue(),"Borrador clásico");
   await press(local(idB));await home.waitForURL("**/editor-copia.html#"+idB);await listo(home,"B primario");
   await elegir(home,"res/raw/nota.txt");assert.equal(await campo.inputValue(),"B");
   await campo.evaluate(e=>{e.focus();e.setSelectionRange(0,1,"forward");e.dispatchEvent(new Event("select"));});
   await regresar();
   // El selector rápido también abre primariamente en la misma pestaña.
   const lanzador=home.locator(touch?"#proyectos-abrir-movil":"#proyectos-abrir-barra");
   await press(lanzador);const dlg=home.getByRole("dialog",{name:"Abrir proyecto",exact:true});
   await dlg.waitFor({state:"visible"});const busca=dlg.getByRole("searchbox");await busca.fill("Proyecto Alfa");
   const seleccion=dlg.locator('a[data-abrir-proyecto="local"][href="./editor-copia.html#'+idA+'"]');await seleccion.waitFor();
   if(touch)await seleccion.tap();else {await busca.press("ArrowDown");assert.equal(await seleccion.evaluate(e=>e===document.activeElement),true);await seleccion.press("Enter");}
   await home.waitForURL("**/editor-copia.html#"+idA);await comprobarA();
   // Back vuelve al Inicio explícito, no a la vista clásica automática, y
   // Forward recupera el mismo documento activo/selección.
   await home.goBack();await local(idA).waitFor();await esperarClasico();assert.equal(await home.evaluate(()=>document.body.dataset.vista),"crear");
   await home.goForward();await comprobarA();
   assert.equal(ctx.pages().length,n);assert.deepEqual(dialogos,[]);
   const peer=await ctx.newPage();peer.on("pageerror",e=>errores.push(e.message));await peer.goto(home.url());await listo(peer,"peer A");
   await elegir(peer,"res/raw/nota.txt");await peer.locator("#texto").fill("Conflicto local A");
   await campo.fill("Versión A guardada por otra ventana");await press(home.locator("#guardar"));await home.getByText("Guardado.",{exact:true}).waitFor();
   await peer.getByRole("tab",{name:"res/raw/nota.txt · Conflicto",exact:true}).waitFor();await elegir(peer,"AndroidManifest.xml");
   await press(peer.locator("#inicio-en-editor"));await peer.waitForFunction(()=>document.querySelector("#estado-navegacion-inicio-copia").textContent.includes("conflictos"));
   assert.match(peer.url(),/editor-copia/);await elegir(peer,"res/raw/nota.txt");assert.equal(await peer.locator("#texto").inputValue(),"Conflicto local A");
   const guardados=await control.evaluate(async({a,b})=>{
     const opfs=await navigator.storage.getDirectory();
     const leer=async partes=>{let d=opfs;for(const p of partes.slice(0,-1))d=await d.getDirectoryHandle(p);return (await (await d.getFileHandle(partes.at(-1))).getFile()).text();};
     return {clasico:await leer(["proyecto","res","raw","nota.txt"]),a:await leer(["proyectos",a,"res","raw","nota.txt"]),b:await leer(["proyectos",b,"res","raw","nota.txt"])};
   },{a:idA,b:idB});
   assert.deepEqual(guardados,{clasico:"Borrador clásico",a:"Versión A guardada por otra ventana",b:"B"});
   assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
   console.log("PASS G01 Inicio editor UUID misma pestaña, ↗, clásico protegido, A/B/Back, selección y conflicto; touch="+touch);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
