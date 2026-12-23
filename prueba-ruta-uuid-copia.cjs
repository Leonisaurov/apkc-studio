// G01: ruta de Dependencias y Publicar en una misma pestaña con el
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
     const crear=nombre=>importarProyectoEditableZip(new Blob([zipDelArbol([["AndroidManifest.xml",enc(xml)],["res/raw/nota.txt",enc(nombre)],["src/com/ejemplo/app/MainActivity.java",enc("package com.ejemplo.app; public class MainActivity {}")],["res/layout/main.xml",enc("<LinearLayout xmlns:android=\"http://schemas.android.com/apk/res/android\" android:layout_width=\"match_parent\" android:layout_height=\"match_parent\"/>")]])]),{nombre,api:34});
     return [(await crear("A")).identidad.id,(await crear("B")).identidad.id];
   },xml);
   const [idA,idB]=ids;
   // El flujo Inicio sigue disponible como prueba extendida. El corte
   // principal empieza directamente en el editor UUID (Inicio no cambió).
   const medirInicio=!!process.env.APKC_PRUEBA_INICIO,home=medirInicio?await ctx.newPage():null;
   if(home){home.on("pageerror",e=>errores.push(e.message));await home.goto(url);}
   const diagnostico=async(p,etapa)=>console.error(etapa,p.url(),await p.evaluate(async()=>{
     const t=document.querySelector("#texto"),a=document.querySelector("#archivos"),v=document.querySelector("#vista");
     return {estado:document.querySelector("#estado")?.textContent||document.querySelector("#estado-release")?.textContent,
       vistaOculta:v?.hidden,textoOculto:t?.hidden,selectorDesactivado:a?.disabled,opciones:a?.options?.length,
       seleccion:a?.value,locks:await navigator.locks.query()};
   }),errores);
   const listo=async(p,primera=false)=>{
     const inicio=Date.now();
     try{await p.waitForFunction(primera=>{
       const t=document.querySelector("#texto"),a=document.querySelector("#archivos"),v=document.querySelector("#vista");
       return !!t&&!t.hidden&&t.getClientRects().length>0&&!!a&&!a.disabled&&!!a.value&&(!primera||a.value==="AndroidManifest.xml")&&!v.hidden;
     },primera);}
     catch(e){await diagnostico(p,"Editor no listo");throw e;}
     console.log("Editor listo (ms):",Date.now()-inicio);
   };
   const abrir=async id=>{
      let p;
      if(home){
        const link=home.locator("#proyectos-activos").locator('a[data-abrir-proyecto="externo"][href="./editor-copia.html#'+id+'"]');
        await link.waitFor({state:"visible"});
        [p]=await Promise.all([ctx.waitForEvent("page"),link.click()]);
        p.on("pageerror",e=>errores.push(e.message));
      }else{
        p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));
        await p.goto(url+"editor-copia.html#"+id);
      }
      await listo(p,true);return p;
   };
   const a=await abrir(idA),b=await abrir(idB);
   console.log(medirInicio?"Inicio: A/B abiertos con identidad independiente.":"Edición UUID A/B, sin iniciar el shell clásico.");

   const press=loc=>touch?loc.tap():loc.click();
   const elegir=async(p,r)=>{
      await p.locator("#archivos").selectOption(r);
      await p.waitForFunction(r=>!document.querySelector("#archivos").disabled&&document.querySelector("#archivos").value===r,r);
   };
   const tabs=async p=>p.locator("#pestanas-archivos [role=tab]").evaluateAll(bs=>bs.map(b=>b.getAttribute("aria-label")));
   const posicion=async p=>p.locator("#texto").evaluate(e=>[e.selectionStart,e.selectionEnd,e.selectionDirection]);
   const campo=a.locator("#texto");
   await elegir(a,"res/layout/main.xml");
   await press(a.getByRole("button",{name:"Diseño de layouts",exact:true}));
   await a.locator("#diseno-copia").waitFor({state:"visible"});
   await press(a.getByRole("button",{name:"Volver al código"}));
   await elegir(a,"res/raw/nota.txt");await campo.fill("Borrador A");
   await campo.evaluate(e=>{e.focus();e.setSelectionRange(1,4,"backward");e.dispatchEvent(new Event("select"));});
   const anterior=await tabs(a),nAntes=ctx.pages().length;
   const local=a.locator("#dependencias-en-editor"),publicar=a.locator("#firma-en-editor");
   await press(local);
   await a.waitForFunction(()=>document.querySelector("#estado-navegacion-dependencias").textContent.includes("Guarda o descarta"));
   assert.equal(new URL(a.url()).hash,"#"+idA);assert.match(a.url(),/editor-copia/);
   assert.deepEqual(await tabs(a),anterior);assert.equal(await campo.inputValue(),"Borrador A");
   assert.deepEqual(await posicion(a),[1,4,"backward"]);assert.equal(ctx.pages().length,nAntes);
   console.log("Veto borrador en Dependencias comprobado.");
   await press(a.getByText("Compilar APK de prueba",{exact:true}));await a.getByText(/No hay un SDK instalado/).waitFor();
   await press(publicar);await a.waitForFunction(()=>document.querySelector("#estado-navegacion-firma").textContent.includes("Guarda o descarta"));
   assert.match(a.url(),/editor-copia/);assert.equal(await campo.inputValue(),"Borrador A");assert.equal(ctx.pages().length,nAntes);
   // La alternativa de otra pestaña sigue siendo nativa y conserva el borrador.
   const [extra]=await Promise.all([ctx.waitForEvent("page"),press(a.locator("#dependencias-proyecto-copia"))]);
   await extra.getByRole("link",{name:"Volver al editor"}).waitFor();assert.equal(new URL(extra.url()).hash,"#"+idA);
   assert.equal(await campo.inputValue(),"Borrador A");await extra.close();
   await press(a.locator("#guardar"));await a.getByText("Guardado.",{exact:true}).waitFor();
   await a.locator("#estado-navegacion-dependencias").waitFor({state:"hidden"});
   await campo.evaluate(e=>{e.focus();e.setSelectionRange(1,4,"backward");e.dispatchEvent(new Event("select"));});
   const limpias=await tabs(a);
   const comprobarA=async()=>{await listo(a);assert.deepEqual(await tabs(a),limpias);assert.equal(await campo.inputValue(),"Borrador A");
     assert.deepEqual(await posicion(a),[1,4,"backward"]);assert.equal(await a.locator("#archivos").inputValue(),"res/raw/nota.txt");assert.equal(new URL(a.url()).hash,"#"+idA);};
   // Composición en curso: no abandonar el editor aunque las fuentes estén guardadas.
   await campo.evaluate(e=>e.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true})));
   await press(local);await a.waitForFunction(()=>document.querySelector("#estado-navegacion-dependencias").textContent.includes("composición"));
   assert.match(a.url(),/editor-copia/);assert.equal(await campo.inputValue(),"Borrador A");
   await campo.evaluate(e=>e.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true})));
   await a.waitForFunction(()=>!document.querySelector("#archivos").disabled);
   await press(local);await a.waitForURL("**/dependencias-copia.html#"+idA);
   await a.getByRole("link",{name:"Volver al editor"}).waitFor();
   try{await a.waitForFunction(()=>document.querySelector("#nombre-proyecto").textContent==="A");}catch(e){await diagnostico(a,"Dependencias A no listo");throw e;}
   assert.equal(ctx.pages().length,nAntes);
   await a.goBack();await comprobarA();console.log("Dependencias: back conserva A.");
   await a.goForward();await a.waitForURL("**/dependencias-copia.html#"+idA);
   await press(a.getByRole("link",{name:"Volver al editor"}));
   await comprobarA();
   console.log("Dependencias: back/forward/volver conserva sesión.");
   // Publicar conserva la misma identidad y no inicia firma ni build al
   // navegar. No se requiere SDK ni llave para ver la página.
   const build=a.locator("#compilar-copia");
   if(!await build.isVisible())await press(a.getByText("Compilar APK de prueba",{exact:true}));
   await press(publicar);await a.waitForURL("**/firma-release-copia.html#"+idA);
   await a.getByRole("link",{name:"Volver al editor"}).waitFor();
   try{await a.waitForFunction(()=>document.querySelector("#proyecto-firma").textContent.startsWith("A · "));}catch(e){await diagnostico(a,"Publicar A no listo");throw e;}
   assert.equal(ctx.pages().length,nAntes);
   await press(a.getByRole("link",{name:"Volver al editor"}));await comprobarA();
   // Un segundo UUID mantiene sus propias pestañas y documento guardado.
   await elegir(b,"res/raw/nota.txt");assert.equal(await b.locator("#texto").inputValue(),"B");
   await press(b.locator("#dependencias-en-editor"));await b.waitForURL("**/dependencias-copia.html#"+idB);
   await b.getByRole("link",{name:"Volver al editor"}).waitFor();await b.waitForFunction(()=>document.querySelector("#nombre-proyecto").textContent==="B");
   await press(b.getByRole("link",{name:"Volver al editor"}));await listo(b);
   assert.equal(await b.locator("#texto").inputValue(),"B");await comprobarA();
   assert.equal(ctx.pages().length,nAntes);
   // Conflicto real en una pestaña INACTIVA: no basta revisar el archivo
   // actualmente visible. Guardar desde un peer no borra el borrador otro.
   const peer=await ctx.newPage();peer.on("pageerror",e=>errores.push(e.message));
   await peer.goto(a.url());await listo(peer);await elegir(peer,"res/raw/nota.txt");
   await peer.locator("#texto").fill("Edición concurrente");
   await campo.fill("Versión remota guardada");await press(a.locator("#guardar"));
   await a.getByText("Guardado.",{exact:true}).waitFor();
   await peer.getByRole("tab",{name:"res/raw/nota.txt · Conflicto",exact:true}).waitFor();
   await elegir(peer,"AndroidManifest.xml");
   await press(peer.locator("#dependencias-en-editor"));
   await peer.waitForFunction(()=>document.querySelector("#estado-navegacion-dependencias").textContent.includes("conflictos"));
   assert.match(peer.url(),/editor-copia/);
   await elegir(peer,"res/raw/nota.txt");assert.equal(await peer.locator("#texto").inputValue(),"Edición concurrente");
   assert.equal(await peer.locator("#texto").getAttribute("readonly"),"");
   assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
   console.log("PASS G01: Dependencias/Publish mismo UUID/pestaña, veto borrador/IME, alternativa popup, back/forward y A/B; touch="+touch);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
