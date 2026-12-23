// Actual UUID designer, mobile and desktop: inspect targets and keyboard navigation.
const assert=require("node:assert/strict"),{createServer}=require("node:http"),{readFile,mkdir}=require("node:fs/promises"),{resolve,sep,extname}=require("node:path"),{chromium}=require("playwright");
const root=resolve(process.argv[2]||__dirname),mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json"};
(async()=>{
 const server=createServer(async(req,res)=>{
   const rel=new URL(req.url,"http://localhost").pathname.slice(1),headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
   if(rel==="control.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Control inspector</title>");
   const f=resolve(root,rel);if(!f.startsWith(root+sep)||!mime[extname(f)])return res.writeHead(404).end();
   try{const bytes=await readFile(f);res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]}).end(bytes);}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME,args:["--disable-background-networking"]});
  const touch=process.env.APKC_PRUEBA_DESKTOP!=="1";
  const ctx=await browser.newContext({viewport:touch?{width:360,height:640}:{width:1366,height:900},isMobile:touch,hasTouch:touch}),errores=[],externas=[];
  const press=q=>touch?q.tap():q.click();
  const url="http://127.0.0.1:"+server.address().port+"/";
  await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
  const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(url+"control.html");
  const ns="http://schemas.android.com/apk/res/android",rel="res/layout/main.xml",manifest='<manifest xmlns:android="'+ns+'" package="org.apkc.declaracion"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>';
  const layout='\uFEFF<LinearLayout xmlns:android="'+ns+'">\r\n<TextView android:hint="😀" android:text="@string/title"/>\r\n</LinearLayout>';
  const base='\uFEFF<resources>\r\n<!-- 😀 -->\r\n<string name="title">Base</string>\r\n</resources>',es='<resources><string name="title">Español</string></resources>';
  const id=await p.evaluate(async({manifest,layout,rel,base,es})=>{
    const {zipDelArbol}=await import("./proyecto.js"),{importarProyectoEditableZip}=await import("./proyecto-editable-opfs.mjs");
    const enc=s=>new TextEncoder().encode(s);
    await importarProyectoEditableZip(new Blob([zipDelArbol([["AndroidManifest.xml",enc(manifest)],[rel,enc(layout)],["res/values/otro-proyecto.xml",enc(base)]])]),{nombre:"Otro UUID",api:34});
    return(await importarProyectoEditableZip(new Blob([zipDelArbol([["AndroidManifest.xml",enc(manifest)],[rel,enc(layout)],["res/values/base.xml",enc(base)],["res/values-es/otra.xml",enc(es)]])]),{nombre:"Declaraciones",api:34})).identidad.id;
  },{manifest,layout,rel,base,es});
  const e=await ctx.newPage();e.on("pageerror",x=>errores.push(x.message));await e.goto(url+"editor-copia.html#"+id);
  const campo=e.locator("#texto"),boton=e.getByRole("button",{name:"Ir a declaración",exact:true}),dlg=e.getByRole("dialog",{name:"Declaraciones locales"}),status=dlg.getByRole("status");
  await e.waitForFunction(()=>!document.querySelector("#archivos").disabled);
  async function fuente(){
    await e.locator("#archivos").selectOption(rel);
    await e.waitForFunction(x=>document.querySelector("#texto").value===x,layout.slice(1).replace(/\r\n/g,"\n"));
    await campo.evaluate(x=>{x.focus();const i=x.value.indexOf("@string/title")+4;x.setSelectionRange(i,i);});
  }
  await fuente();
  await press(boton);await dlg.waitFor();
  const lista=dlg.getByRole("list",{name:"Declaraciones",exact:true});
  await lista.getByRole("button",{name:"res/values/base.xml",exact:true}).waitFor();
  assert.equal(await lista.getByRole("button").count(),2);
  const dest=lista.getByRole("button",{name:"res/values/base.xml",exact:true});
  await dest.scrollIntoViewIfNeeded();
  assert.ok(await dest.evaluate(x=>x.getBoundingClientRect().height>=44));
  await press(dest);await dlg.waitFor({state:"hidden"});
  await e.waitForFunction(()=>document.querySelector("#texto")===document.activeElement);
  assert.equal(await campo.evaluate(x=>x.value.slice(x.selectionStart,x.selectionEnd)),'<string name="title">');
  assert.equal(await campo.inputValue(),base.slice(1).replace(/\r\n/g,"\n"));
  assert.equal(await e.locator("#guardar").isDisabled(),true);assert.equal(await e.locator("#deshacer").isDisabled(),true);
  await fuente();await press(boton);await dlg.waitFor();
  await lista.getByRole("button",{name:"res/values-es/otra.xml",exact:true}).waitFor();
  await press(lista.getByRole("button",{name:"res/values-es/otra.xml",exact:true}));await dlg.waitFor({state:"hidden"});
  assert.equal(await campo.evaluate(x=>x.value.slice(x.selectionStart,x.selectionEnd)),'<string name="title">');
  assert.equal(await campo.inputValue(),es);
  const guardados=await p.evaluate(async({id,rel})=>{
    const {abrirProveedorEditorCopia}=await import("./proveedor-editor-copia.mjs");
    const a=(await abrirProveedorEditorCopia(id)).archivos;
    return await Promise.all([rel,"res/values/base.xml","res/values-es/otra.xml"].map(async r=>new TextDecoder("utf-8",{ignoreBOM:true}).decode((await a.fs.leer(a.ruta(r))).bytes)));
  },{id,rel});
  assert.deepEqual(guardados,[layout,base,es]);
  await fuente();await press(boton);await dlg.waitFor();
  await lista.getByRole("button",{name:"res/values/base.xml",exact:true}).waitFor();
  // Inject a legitimate external update in the test's own isolated UUID.
  await p.evaluate(async({id,base})=>{
    const {abrirProveedorEditorCopia}=await import("./proveedor-editor-copia.mjs");
    const a=(await abrirProveedorEditorCopia(id)).archivos;
    await navigator.locks.request(a.contexto.candado,{mode:"exclusive"},async()=>{
      const dir=await navigator.storage.getDirectory();
      const proy=await (await (await dir.getDirectoryHandle("proyectos")).getDirectoryHandle(id)).getDirectoryHandle("res");
      const h=await (await proy.getDirectoryHandle("values")).getFileHandle("base.xml");
      const w=await h.createWritable();await w.write(base.replace("Base","Actualizado"));await w.close();
    });
  },{id,base});
  await press(lista.getByRole("button",{name:"res/values/base.xml",exact:true}));
  await e.waitForFunction(()=>document.querySelector("#estado-declaracion-copia").textContent.includes("cambiaron"));
  assert.equal(await e.locator("#archivos").inputValue(),rel);assert.equal(await dlg.isVisible(),true);
  await e.keyboard.press("Escape");await dlg.waitFor({state:"hidden"});
  assert.equal(await boton.evaluate(x=>x===document.activeElement),true);
  assert.equal(await e.locator("#guardar").isDisabled(),true);
  assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
  console.log("DECLARACIONES_UUID_VARIANTES_UTF16_BOM_CRLF_REVALIDACION_OK",touch?"touch":"desktop");
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
