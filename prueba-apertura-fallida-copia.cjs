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
  await abrir(idA);await escoger("a.txt");
  await field.fill("Borrador que conserva edición");
  await colocar(3,8);
  const orden=["AndroidManifest.xml","a.txt"];
  // Simula sólo una avería de los bytes fixture del destino. No se toca
  // el catálogo comprometido, la fuente activa ni datos reales.
  await control.evaluate(async id=>{
    const h=(await reg.seleccionar(id,2)).host,cat=await h.catalogo(),ref=cat.filas.find(f=>f.ruta==="b.txt");
    const db=await new Promise((r,j)=>{const q=indexedDB.open("apkc-escritor-snapshot-fixture-v2",1);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error);});
    try{await new Promise((r,j)=>{const t=db.transaction("objetos","readwrite"),o=t.objectStore("objetos"),q=o.get([id,ref.blob]);
      q.onsuccess=()=>{window.objetoSano=q.result;const copia={...q.result,datos:q.result.datos.slice()};copia.datos[0]^=1;o.put(copia);};
      t.oncomplete=r;t.onabort=()=>j(t.error);
    });}finally{db.close();}
  },idA);
  let fallo;
  try {
    await sel.focus();
    await sel.selectOption("b.txt");
    await editor.waitForFunction(()=>!document.querySelector("#archivos").disabled);
    fallo={texto:await field.inputValue(),visible:await field.isVisible(),pestanas:await nombres(),selector:await sel.inputValue(),posicion:await posicion(),guardar:await editor.locator("#guardar").isEnabled(),estado:await editor.locator("#estado").textContent(),foco:await foco()};
  } finally {
    await control.evaluate(async()=>{
      const db=await new Promise((r,j)=>{const q=indexedDB.open("apkc-escritor-snapshot-fixture-v2",1);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error);});
      try{await new Promise((r,j)=>{const t=db.transaction("objetos","readwrite");t.objectStore("objetos").put(window.objetoSano);t.oncomplete=r;t.onabort=()=>j(t.error);});}finally{db.close();}
    });
  }
  console.log("Apertura fallida:",JSON.stringify(fallo));
  assert.equal(fallo.texto,"Borrador que conserva edición");
  assert.equal(fallo.visible,true);
  assert.deepEqual(fallo.pestanas,orden.map(r=>r==="a.txt"?r+" · Sin guardar":r));
  assert.equal(fallo.selector,"a.txt");
  assert.deepEqual(fallo.posicion,[3,8,"backward"]);
  assert.equal(fallo.guardar,true);
  assert.equal(await activa(),"a.txt · Sin guardar");
  assert.match(fallo.estado,/No se pudo abrir/);
  assert.equal(fallo.foco,"archivos");
  // Mantener la exclusión real de lectura permite comprobar una operación
  // pendiente y el rechazo de un cambio tardío sin retrasos arbitrarios.
  await control.evaluate(async id=>{
    await new Promise((listo,error)=>{
      window.candadoPrueba=navigator.locks.request("fixture-v2:documentos:"+id,{mode:"exclusive"},()=>new Promise(r=>{window.soltarPrueba=r;listo();}));
      window.candadoPrueba.catch(error);
    });
  },idA);
  try {
    await sel.selectOption("b.txt");
    await editor.waitForFunction(()=>document.querySelector("#archivos").disabled);
    assert.equal(await field.isVisible(),true);assert.equal(await field.inputValue(),fallo.texto);
    assert.equal(await field.getAttribute("readonly"),"");
    assert.equal(await activa(),"a.txt · Sin guardar");
    // El control está deshabilitado; un evento tardío no debe reemplazar
    // el borrador ni cambiar la selección que la lectura está comprobando.
    await sel.evaluate(e=>{e.value="c.txt";e.dispatchEvent(new Event("change",{bubbles:true}));});
    assert.equal(await sel.inputValue(),"a.txt");
    assert.equal(await field.inputValue(),fallo.texto);
  }finally{await control.evaluate(async()=>{window.soltarPrueba();await window.candadoPrueba;});}
  await editor.waitForFunction(()=>!document.querySelector("#archivos").disabled&&document.querySelector("#archivos").value==="b.txt");
  assert.match(await field.inputValue(),/^Proyecto A b/);
  await escoger("a.txt");assert.equal(await field.inputValue(),"Borrador que conserva edición");
  assert.deepEqual(await posicion(),[3,8,"backward"]);
  await press(editor.locator("#guardar"));await editor.getByText("Guardado.",{exact:true}).waitFor();
  await abrir(idB);await escoger("a.txt");assert.match(await field.inputValue(),/^Proyecto B a original/);
  await abrir(idA);assert.equal(await sel.inputValue(),"a.txt");assert.equal(await field.inputValue(),"Borrador que conserva edición");
  assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
  console.log("PASS apertura fallida preserva borrador, permite reintento y aísla UUID; touch="+touch);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
