// Editor real, fixture explícito y dos UUID. Sin compilador, SDK ni Pages.
const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
 const root=resolve(process.argv[2]||__dirname),mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json"};
 const server=createServer(async(req,res)=>{
  const rel=new URL(req.url,"http://localhost").pathname.slice(1),headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
  if(rel==="control.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Control fixture</title>");
  if(rel==="proveedor-editor-copia.mjs")return res.writeHead(200,{...headers,"Content-Type":"text/javascript"}).end('export {abrirProveedorEditorFixture as abrirProveedorEditorCopia} from "./proveedor-editor-copia-fixture.mjs";');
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
  const ids=await control.evaluate(async()=>{
   const {abrirRegistroNuevosV2Fixture}=await import("./registro-proyectos-v2-fixture.mjs"),{zipDelArbol}=await import("./proyecto.js");
   window.reg=abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:()=>true});
   const enc=s=>new TextEncoder().encode(s),manifest=enc('<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.ejemplo.pestanas"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>');
   const crear=nombre=>reg.crearDesdeZip(new Blob([zipDelArbol([["AndroidManifest.xml",manifest],...["a","b","c"].map(n=>[n+".txt",enc(nombre+" "+n+" original\nsegunda línea")])])]),{nombre,api:34});
   return (await Promise.all([crear("Proyecto A"),crear("Proyecto B")])).map(x=>x.id);
  });
  const [idA,idB]=ids,editor=await ctx.newPage();editor.on("pageerror",e=>errores.push(e.message));
  const field=editor.locator("#texto"),tabs=editor.locator("#pestanas-archivos"),sel=editor.locator("#archivos");
  const press=loc=>touch?loc.tap():loc.click();
  const nombres=()=>tabs.getByRole("tab").evaluateAll(bs=>bs.map(b=>b.getAttribute("aria-label")));
  const activa=()=>tabs.getByRole("tab",{selected:true}).getAttribute("aria-label");
  const abrir=async id=>{if(editor.url().includes("editor-copia.html"))await editor.goto(url+"control.html");await editor.goto(url+"editor-copia.html#"+id);await field.waitFor({state:"visible"});await editor.waitForFunction(()=>!document.querySelector("#archivos").disabled);};
  const escoger=async r=>{await sel.selectOption(r);await editor.waitForFunction(r=>!document.querySelector("#archivos").disabled&&document.querySelector("#archivos").value===r,r);};
  const colocar=async(inicio,fin)=>{await field.evaluate((t,[i,f])=>{t.focus();t.setSelectionRange(i,f,"backward");t.dispatchEvent(new Event("select"));},[inicio,fin]);};
  const foco=()=>editor.evaluate(()=>document.activeElement?.id);
  const posicion=()=>field.evaluate(t=>[t.selectionStart,t.selectionEnd,t.selectionDirection]);
  await abrir(idA);await escoger("a.txt");await escoger("b.txt");await escoger("c.txt");await escoger("b.txt");await colocar(3,8);
  const orden=["AndroidManifest.xml","a.txt","b.txt","c.txt"];
  assert.deepEqual(await nombres(),orden);
  await editor.reload();await field.waitFor({state:"visible"});await editor.waitForFunction(()=>!document.querySelector("#archivos").disabled);
  assert.deepEqual(await nombres(),orden);assert.equal(await activa(),"b.txt");assert.deepEqual(await posicion(),[3,8,"backward"]);
  // El contrato de recarga no roba el foco ni abre el teclado.
  assert.notEqual(await foco(),"texto");
  const tabB=tabs.getByRole("tab",{name:"b.txt",exact:true});assert.equal(await tabB.evaluate(b=>b.tabIndex),0);
  await tabB.focus();await editor.keyboard.press("ArrowRight");assert.equal(await tabs.getByRole("tab",{name:"c.txt",exact:true}).evaluate(b=>b===document.activeElement),true);
  await abrir(idB);await escoger("c.txt");await colocar(1,3);
  assert.deepEqual(await nombres(),["AndroidManifest.xml","c.txt"]);assert.match(await field.inputValue(),/^Proyecto B/);
  await abrir(idA);assert.deepEqual(await nombres(),orden);assert.equal(await activa(),"b.txt");assert.deepEqual(await posicion(),[3,8,"backward"]);assert.match(await field.inputValue(),/^Proyecto A/);
  console.log("PASS: recarga, orden/activa/selección, foco no robado y vuelta entre UUID");
  await field.fill("Borrador local de B.txt");
  await editor.waitForFunction(()=>!document.querySelector("#guardar").disabled);
  await press(editor.locator("#cerrar-archivo"));
  await editor.getByRole("status").filter({hasText:"Guarda o descarta el borrador"}).waitFor();
  assert.equal(await field.inputValue(),"Borrador local de B.txt");
  assert.equal(await editor.evaluate(()=>{const e=new Event("beforeunload",{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented;}),true);
  const descartado=editor.locator("#descartar");await press(descartado);
  await editor.waitForFunction(()=>!document.querySelector("#archivos").disabled&&document.querySelector("#texto").value.startsWith("Proyecto A b original"));
  assert.match(await editor.locator("#estado").textContent(),/Guardado manual/);
  const tras=await nombres();console.log("Orden tras descartar:",JSON.stringify(tras));
  // Avería controlada del almacenamiento fixture: altera temporalmente
  // bytes de un objeto comprometido sin tocar su huella o la referencia.
  // Si releer falla, el borrador y la pestaña deben seguir disponibles.
  await field.fill("Borrador que debe sobrevivir a una lectura fallida");
  await editor.waitForFunction(()=>!document.querySelector("#guardar").disabled);
  await control.evaluate(async id=>{
    const h=(await reg.seleccionar(id,2)).host,cat=await h.catalogo(),ref=cat.filas.find(f=>f.ruta==="b.txt");
    const db=await new Promise((r,j)=>{const q=indexedDB.open("apkc-escritor-snapshot-fixture-v2",1);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error);});
    try{await new Promise((r,j)=>{const t=db.transaction("objetos","readwrite"),o=t.objectStore("objetos"),q=o.get([id,ref.blob]);
      q.onsuccess=()=>{window.objetoSano=q.result;const copia={...q.result,datos:q.result.datos.slice()};copia.datos[0]^=1;o.put(copia);};
      t.oncomplete=r;t.onabort=()=>j(t.error);
    });}finally{db.close();}
  },idA);
  let fallo;
  try{
    await press(descartado);
    await editor.waitForFunction(()=>!document.querySelector("#archivos").disabled);
    fallo={texto:await field.inputValue(),visible:await field.isVisible(),pestanas:await nombres(),aviso:await editor.locator("#estado").textContent()};
  }finally{
    await control.evaluate(async()=>{
      const db=await new Promise((r,j)=>{const q=indexedDB.open("apkc-escritor-snapshot-fixture-v2",1);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error);});
      try{await new Promise((r,j)=>{const t=db.transaction("objetos","readwrite");t.objectStore("objetos").put(window.objetoSano);t.oncomplete=r;t.onabort=()=>j(t.error);});}finally{db.close();}
    });
  }
  console.log("Descarte con lectura fallida:",JSON.stringify(fallo));
  assert.deepEqual(tras,orden,"Descartar un borrador no debe cerrar y mover una pestaña intermedia");
  assert.equal(fallo.texto,"Borrador que debe sobrevivir a una lectura fallida");
  assert.equal(fallo.visible,true);assert.deepEqual(fallo.pestanas,orden.map(r=>r==="b.txt"?r+" · Sin guardar":r));
  assert.match(fallo.aviso,/no se (?:pudo|descartó)|No se (?:pudo|descartó)/);
  // Otra pestaña cambia el archivo mientras el borrador local sigue vivo.
  // El conflicto no puede cerrarse ni sobrescribir el remoto; descartarlo
  // conscientemente adopta la versión guardada, conservando el orden.
  // La página fixture sólo permite un editor completo por UUID. El peer
  // usa su DocumentStore real, como en la regresión del proveedor existente,
  // no un segundo proveedor ni un mensaje BroadcastChannel inventado.
  const guardadoPeer=await control.evaluate(async id=>{
    const {abrirDocumentosSnapshotFixture}=await import("./documentos-snapshot-fixture.mjs");
    const {identidad,host}=await reg.seleccionar(id,2),ruta=identidad.root+"/b.txt";
    const peer=window.peer=abrirDocumentosSnapshotFixture({version:2,identidad,host,programar:()=>Symbol(),cancelar:()=>{}});
    await peer.abrirRuta(ruta);peer.cambiarTexto(ruta,"Borrador guardado por otra pestaña");
    return peer.guardar(ruta);
  },idA);
  assert.equal(guardadoPeer.ok,true);
  await tabs.getByRole("tab",{name:"b.txt · Conflicto",exact:true}).waitFor();
  await press(editor.locator("#cerrar-archivo"));
  await editor.getByRole("status").filter({hasText:"Resuelve el conflicto"}).waitFor();
  assert.equal(await field.inputValue(),fallo.texto);
  await press(descartado);await editor.waitForFunction(()=>!document.querySelector("#archivos").disabled&&document.querySelector("#texto").value==="Borrador guardado por otra pestaña");
  assert.deepEqual(await nombres(),orden);assert.equal(await activa(),"b.txt");
  assert.equal(await editor.locator("#deshacer").isDisabled(),true);
  assert.match(await editor.locator("#estado").textContent(),/Guardado manual/);
  await control.evaluate(()=>window.peer.desconectar());
  assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
  console.log("PASS pestañas UUID y descarte en sitio; touch="+touch);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
