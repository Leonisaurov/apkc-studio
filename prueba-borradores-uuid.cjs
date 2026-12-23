// Editor UUID de producto, OPFS e IndexedDB reales. Fuentes sintéticas en
// origen local; no proveedor fixture, compilador, red exterior ni Pages.
const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
 const root=resolve(process.argv[2]||__dirname),mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json"};
 const server=createServer(async(req,res)=>{
   const rel=new URL(req.url,"http://localhost").pathname.slice(1),headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
   if(rel==="control.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Control recuperación</title>");
   const f=resolve(root,rel);if(!f.startsWith(root+sep)||!mime[extname(f)])return res.writeHead(404).end();
   try{const bytes=await readFile(f);res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]}).end(bytes);}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME,args:["--disable-background-networking"]});
  console.log("Chromium launched");
  const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},isMobile:true,hasTouch:true}:{});
  const url="http://127.0.0.1:"+server.address().port+"/",externas=[],errores=[];
  await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
  const control=await ctx.newPage();control.on("pageerror",e=>errores.push(e.message));await control.goto(url+"control.html");
  const ids=await control.evaluate(async()=>{
   const {zipDelArbol}=await import("./proyecto.js"),{importarProyectoEditableZip}=await import("./proyecto-editable-opfs.mjs");
   const enc=s=>new TextEncoder().encode(s),xml='<manifest package="com.ejemplo.app" xmlns:a="http://schemas.android.com/apk/res/android"><uses-sdk a:minSdkVersion="21" a:targetSdkVersion="34"/><application/></manifest>';
   const crear=nombre=>importarProyectoEditableZip(new Blob([zipDelArbol([["AndroidManifest.xml",enc(xml)],["res/raw/nota.txt",enc("\uFEFF"+nombre+" original\r\nsegunda\r\n")],["res/raw/otra.txt",enc(nombre+" otra")]])]),{nombre,api:34});
   return [(await crear("A")).identidad.id,(await crear("B")).identidad.id];
  });
  console.log("OPFS projects created");
  const [a,b]=ids,editor=await ctx.newPage();editor.on("pageerror",e=>errores.push(e.message));
  editor.on("dialog",d=>d.type()==="beforeunload"?d.accept():d.dismiss());
  const file="res/raw/nota.txt",other="res/raw/otra.txt";
  const field=editor.locator("#texto"),selector=editor.locator("#archivos"),panel=editor.locator("#borradores-privados-copia"),status=editor.locator("#estado-borradores-privados");
  const press=loc=>touch?loc.tap():loc.click();
  const abrir=async id=>{
    if(editor.url().includes("editor-copia.html"))await editor.goto(url+"control.html");
    await editor.goto(url+"editor-copia.html#"+id);
    await panel.waitFor();await editor.waitForFunction(()=>!document.querySelector("#archivos").disabled);
  };
  const elegir=async(path,p=editor)=>{
    await p.locator("#archivos").selectOption(path);
    await p.waitForFunction(path=>!document.querySelector("#archivos").disabled&&document.querySelector("#archivos").value===path,path);
  };
  const confirmado=async(count)=>status.filter({hasText:count?"Borrador privado confirmado":"Sin borradores privados pendientes."}).waitFor();
  const filas=()=>control.evaluate(async()=>{
    const db=await new Promise((r,j)=>{const q=indexedDB.open("apkc-studio:borradores-uuid-v1",1);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error);});
    try{return await new Promise((r,j)=>{const t=db.transaction("sesiones","readonly"),q=t.objectStore("sesiones").getAll();t.oncomplete=()=>r(q.result);t.onabort=()=>j(t.error);});}
    finally{db.close();}
  });
  const leer=async(id,path)=>control.evaluate(async({id,path})=>{
    const p=await (await import("./proveedor-editor-copia.mjs")).abrirProveedorEditorCopia(id);
    const x=await p.archivos.fs.leer(p.archivos.ruta(path));return x.bytes?new TextDecoder("utf-8",{ignoreBOM:true}).decode(x.bytes):null;
  },{id,path});
  const recup=(path)=>panel.getByRole("button",{name:"Recuperar borrador: "+path,exact:true});
  const desc=(path)=>panel.getByRole("button",{name:"Descartar copia privada: "+path,exact:true});
  console.log("Opening first UUID project");
  await abrir(a);await elegir(file);await field.fill("A borrador\nsegunda nueva\n");
  await confirmado(1);
  await field.evaluate(t=>{t.setSelectionRange(2,7,"backward");t.dispatchEvent(new Event("select",{bubbles:true}));});
  await control.waitForFunction(async id=>{
    const db=await new Promise((r,j)=>{const q=indexedDB.open("apkc-studio:borradores-uuid-v1",1);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error);});
    try{return await new Promise(r=>{const t=db.transaction("sesiones","readonly"),q=t.objectStore("sesiones").getAll();t.oncomplete=()=>r(q.result.find(x=>x.proyecto===id)?.borradores[0]?.direccion==="backward");});}finally{db.close();}
  },a);
  assert.equal(await leer(a,file),"\uFEFFA original\r\nsegunda\r\n");
  let f=await filas();assert.equal(f.length,1);assert.equal(f[0].proyecto,a);
  assert.equal(f[0].borradores[0].texto,"\uFEFFA borrador\r\nsegunda nueva\r\n");
  assert.equal(f[0].borradores[0].base,"\uFEFFA original\r\nsegunda\r\n");
  const ventana=f[0].ventana;
  await elegir(other);await field.fill("A otro borrador");await editor.waitForFunction(()=>document.querySelector("#estado-borradores-privados").dataset.estado==="confirmado");
  await control.waitForFunction(async id=>{
    const db=await new Promise((r,j)=>{const q=indexedDB.open("apkc-studio:borradores-uuid-v1",1);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error);});
    try{return await new Promise(r=>{const t=db.transaction("sesiones","readonly"),q=t.objectStore("sesiones").getAll();t.oncomplete=()=>r(q.result.some(x=>x.proyecto===id&&x.borradores.length===2));});}finally{db.close();}
  },a);
  assert.equal((await filas()).find(x=>x.proyecto===a).borradores.find(x=>x.ruta.endsWith("/"+file)).direccion,"backward","inactive selection survived tab switch");
  assert.equal(await editor.evaluate(()=>{const e=new Event("beforeunload",{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented;}),true,"confirmed draft preserves dirty guard");
  console.log("Reload with two dirty docs");
  await editor.reload();await recup(file).waitFor();await recup(other).waitFor();
  assert.equal(await editor.locator("#vista").evaluate(e=>e.inert),true);
  assert.notEqual(await editor.evaluate(()=>document.activeElement.id),"texto");
  assert.equal(await field.inputValue(),"A otra","reload never auto-restores recovered content");
  assert.equal(await editor.locator("#guardar").isDisabled(),true);
  assert.equal(await editor.locator("#ejecutar-copia").isDisabled(),true,"unresolved recovery blocks fresh Run");
  console.log("Cross-project isolation");
  await abrir(b);assert.equal(await panel.getByRole("button",{name:/Recuperar borrador:/}).count(),0);
  await elegir(file);await field.fill("B borrador");await confirmado(1);
  f=await filas();assert.deepEqual(f.map(x=>x.proyecto).sort(),[a,b].sort());assert(f.every(x=>x.ventana===ventana));
  console.log("Explicit restoration");
  await abrir(a);await recup(file).waitFor();assert.equal(await panel.getByRole("button",{name:/Recuperar borrador:/}).count(),2);
  await press(recup(file));await editor.waitForFunction(()=>document.querySelector("#texto").value==="A borrador\nsegunda nueva\n");
  assert.equal(await editor.locator("#vista").evaluate(e=>e.inert),true,"other unresolved record still blocks editing");
  await press(desc(other));await editor.waitForFunction(()=>!document.querySelector("#vista").inert);
  assert.equal(await field.inputValue(),"A borrador\nsegunda nueva\n");
  assert.deepEqual(await field.evaluate(e=>[e.selectionStart,e.selectionEnd,e.selectionDirection]),[2,7,"backward"]);
  assert.equal(await editor.locator("#guardar").isDisabled(),false);
  assert.equal(await editor.locator("#ejecutar-copia").isDisabled(),true,"recovered dirty text still blocks fresh Run");
  assert.equal(await leer(a,file),"\uFEFFA original\r\nsegunda\r\n");
  assert.equal(await leer(a,other),"A otra");
  assert.notEqual(await editor.evaluate(()=>document.activeElement.id),"texto","recover/discard never summon editor input focus");
  await press(editor.locator("#guardar"));await editor.getByText("Guardado.",{exact:true}).waitFor();await confirmado(0);
  assert.equal(await leer(a,file),"\uFEFFA borrador\r\nsegunda nueva\r\n");
  await editor.reload();await panel.waitFor();assert.equal(await panel.getByRole("button",{name:/Recuperar borrador:/}).count(),0);
  await elegir(file);await field.fill("A stale privado");await confirmado(1);
  // Another actual OPFS DocumentStore changes the saved base while the
  // original editor is closed; no fabricated revision or broadcast.
  await editor.goto(url+"control.html");
  const cambio=await control.evaluate(async({id,path})=>{
    const p=await (await import("./proveedor-editor-copia.mjs")).abrirProveedorEditorCopia(id);
    const docs=p.crearDocumentos({programar:()=>Symbol(),cancelar:()=>{}});
    const r=p.archivos.ruta(path);await docs.abrirRuta(r);docs.cambiarTexto(r,"Remoto nuevo\n");const result=await docs.guardar(r);docs.desconectar();return result.ok;
  },{id:a,path:file});assert.equal(cambio,true);
  await abrir(a);await recup(file).waitFor();await press(recup(file));
  await panel.getByRole("status").filter({hasText:"La base guardada cambió"}).waitFor();
  assert.equal(await panel.getByRole("textbox",{name:"Contenido privado: "+file}).inputValue(),"\uFEFFA stale privado");
  assert.equal(await field.inputValue(),"Remoto nuevo\n");
  assert.equal(await editor.locator("#guardar").isDisabled(),true);assert.equal(await leer(a,file),"Remoto nuevo\n");
  await press(desc(file));await editor.waitForFunction(()=>!document.querySelector("#vista").inert);await confirmado(0);
  assert.equal(await leer(a,file),"Remoto nuevo\n");
  // A failed private transaction is visible and does not change project
  // data or lose the in-memory draft; retry commits the same content.
  await editor.evaluate(()=>{
    const original=IDBDatabase.prototype.transaction;
    window.restaurarTransaccion=()=>{IDBDatabase.prototype.transaction=original;};
    IDBDatabase.prototype.transaction=function(...args){
      if(this.name==="apkc-studio:borradores-uuid-v1"&&args[1]==="readwrite")throw new DOMException("Fixture cuota privada","QuotaExceededError");
      return original.apply(this,args);
    };
  });
  await field.fill("A cuota");await status.filter({hasText:"No se confirmó el respaldo privado"}).waitFor();
  assert.equal(await field.inputValue(),"A cuota");assert.equal(await leer(a,file),"Remoto nuevo\n");
  await editor.evaluate(()=>restaurarTransaccion());await press(panel.getByRole("button",{name:"Reintentar respaldo privado"}));await confirmado(1);
  await press(editor.locator("#descartar"));await confirmado(0);assert.equal(await field.inputValue(),"Remoto nuevo\n");
  // A provisional IME composition stays only in memory until the commit.
  await field.fill("Base IME");await confirmado(1);
  await field.evaluate(t=>{t.focus();t.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));
    t.value="Provisional IME";t.dispatchEvent(new InputEvent("input",{bubbles:true,isComposing:true}));});
  f=await filas();assert.equal(f.find(x=>x.proyecto===a).borradores[0].texto,"Base IME");
  await field.evaluate(t=>{t.value="Confirmado IME";t.dispatchEvent(new InputEvent("input",{bubbles:true,isComposing:true}));
    t.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true}));});
  await control.waitForFunction(async id=>{
    const db=await new Promise((r,j)=>{const q=indexedDB.open("apkc-studio:borradores-uuid-v1",1);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error);});
    try{return await new Promise(r=>{const t=db.transaction("sesiones","readonly"),q=t.objectStore("sesiones").getAll();t.oncomplete=()=>r(q.result.find(x=>x.proyecto===id)?.borradores[0]?.texto==="Confirmado IME");});}finally{db.close();}
  },a);
  // Simulate a duplicated tab that inherited sessionStorage. Exclusive
  // session lease must allocate a different private identity, not show A's copy.
  const peer=await ctx.newPage();peer.on("pageerror",e=>errores.push(e.message));await peer.goto(url+"control.html");
  await peer.evaluate(v=>sessionStorage.setItem("apkc-studio:borradores-uuid:v1:ventana",v),ventana);
  await peer.goto(url+"editor-copia.html#"+a);await peer.locator("#borradores-privados-copia").waitFor();
  assert.equal(await peer.locator("#recuperar-borradores-copia button").count(),0);
  await elegir(file,peer);await peer.locator("#texto").fill("Peer separado");
  await peer.locator("#estado-borradores-privados").filter({hasText:"Borrador privado confirmado"}).waitFor();
  f=await filas();const as=f.filter(x=>x.proyecto===a);assert.equal(as.length,2);
  assert.notEqual(as[0].ventana,as[1].ventana);assert.deepEqual(as.map(x=>x.borradores[0].texto).sort(),["Confirmado IME","Peer separado"].sort());
  await press(editor.locator("#descartar"));await confirmado(0);
  f=await filas();assert.equal(f.find(x=>x.proyecto===a).borradores[0].texto,"Peer separado");
  assert.equal(f.find(x=>x.proyecto===b).borradores[0].texto,"\uFEFFB borrador");
  assert.equal(await leer(a,file),"Remoto nuevo\n");assert.equal(await leer(b,file),"\uFEFFB original\r\nsegunda\r\n");
  assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
  console.log("PASS respaldo UUID real: recarga explícita, BOM/CRLF, aislamiento, base obsoleta, cuota, IME y guardado; touch="+touch);
 }finally{await browser?.close();server.closeAllConnections?.();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
