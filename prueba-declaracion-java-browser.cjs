// Real UUID Studio editor in Chromium: known Java syntax navigation only.
const assert=require("node:assert/strict"),{createServer}=require("node:http"),{readFile}=require("node:fs/promises"),{resolve,sep,extname}=require("node:path"),{chromium}=require("playwright");
const root=resolve(process.argv[2]||__dirname),mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json"};
(async()=>{
 const server=createServer(async(req,res)=>{
   const rel=new URL(req.url,"http://localhost").pathname.slice(1),headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
   if(rel==="control.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Control Java declarations</title>");
   const f=resolve(root,rel);if(!f.startsWith(root+sep)||!mime[extname(f)])return res.writeHead(404).end();
   try{const bytes=await readFile(f);res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]}).end(bytes);}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME,args:["--disable-background-networking"]});
  const touch=process.env.APKC_PRUEBA_DESKTOP!=="1";
  const ctx=await browser.newContext({viewport:touch?{width:360,height:640}:{width:1366,height:900},isMobile:touch,hasTouch:touch}),errores=[],externas=[];
  const press=q=>touch?q.tap():q.click(),url="http://127.0.0.1:"+server.address().port+"/";
  await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
  const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(url+"control.html");
  const ns="http://schemas.android.com/apk/res/android",rel="src/app/Main.java",destino="src/lib/types/Real.java",otro="src/other/Real.java";
  const manifest='<manifest xmlns:android="'+ns+'" package="org.apkc.declaracion"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>';
  const origen="\uFEFFpackage app;\r\nimport lib.types.Real;\r\nclass Main {\r\n// 😀 import lib.types.Falsa;\r\nObject f(){return new lib.types.Real();}\r\n}";
  const real="\uFEFFpackage lib.types;\r\n// 😀\r\npublic class Real { }\r\n", ajeno="package other; class Real {}";
  const id=await p.evaluate(async({manifest,rel,origen,destino,real,otro,ajeno})=>{
    const {zipDelArbol}=await import("./proyecto.js"),{importarProyectoEditableZip}=await import("./proyecto-editable-opfs.mjs");
    const enc=s=>new TextEncoder().encode(s);
    await importarProyectoEditableZip(new Blob([zipDelArbol([["AndroidManifest.xml",enc(manifest)],[destino,enc(real)]])]),{nombre:"Otro UUID",api:34});
    return(await importarProyectoEditableZip(new Blob([zipDelArbol([["AndroidManifest.xml",enc(manifest)],[rel,enc(origen)],[destino,enc(real)],[otro,enc(ajeno)]])]),{nombre:"Declaraciones Java",api:34})).identidad.id;
  },{manifest,rel,origen,destino,real,otro,ajeno});
  const e=await ctx.newPage();e.on("pageerror",x=>errores.push(x.message));await e.goto(url+"editor-copia.html#"+id);
  const campo=e.locator("#texto"),boton=e.getByRole("button",{name:"Ir a declaración",exact:true}),dlg=e.getByRole("dialog",{name:"Declaraciones locales"}),status=dlg.getByRole("status"),lista=dlg.getByRole("list",{name:"Declaraciones",exact:true});
  await e.waitForFunction(()=>!document.querySelector("#archivos").disabled);
  async function fuente(needle,ultimo=false){
    await e.locator("#archivos").selectOption(rel);
    await e.waitForFunction(x=>document.querySelector("#texto").value===x,origen.slice(1).replace(/\r\n/g,"\n"));
    await campo.evaluate((x,{needle,ultimo})=>{x.focus();const i=(ultimo?x.value.lastIndexOf(needle):x.value.indexOf(needle))+4;x.setSelectionRange(i,i);},{needle,ultimo});
  }
  async function ir(ultimo){
    await fuente("lib.types.Real",ultimo);
    await press(boton);await dlg.waitFor();
    const dest=lista.getByRole("button",{name:destino,exact:true});await dest.waitFor();
    assert.match(await status.textContent(),/aproximación sintáctica/);
    assert.equal(await lista.getByRole("button").count(),1);
    await dest.scrollIntoViewIfNeeded();assert.ok(await dest.evaluate(x=>x.getBoundingClientRect().height>=44));
    await press(dest);await dlg.waitFor({state:"hidden"});
    await e.waitForFunction(()=>document.querySelector("#texto")===document.activeElement);
    assert.equal(await campo.evaluate(x=>x.value.slice(x.selectionStart,x.selectionEnd)),"Real");
    assert.equal(await campo.inputValue(),real.slice(1).replace(/\r\n/g,"\n"));
    assert.equal(await e.locator("#guardar").isDisabled(),true);
    assert.equal(await e.locator("#deshacer").isDisabled(),true);
  }
  await ir(false);await ir(true);
  await fuente("lib.types.Falsa");await press(boton);await dlg.waitFor();
  await e.waitForFunction(()=>document.querySelector("#estado-declaracion-copia").textContent.includes("cursor"));
  assert.equal(await lista.getByRole("button").count(),0);
  await e.keyboard.press("Escape");await dlg.waitFor({state:"hidden"});
  assert.equal(await boton.evaluate(x=>x===document.activeElement),true);

  const guardados=await p.evaluate(async({id,rel,destino,otro})=>{
    const {abrirProveedorEditorCopia}=await import("./proveedor-editor-copia.mjs");
    const a=(await abrirProveedorEditorCopia(id)).archivos;
    return await Promise.all([rel,destino,otro].map(async r=>new TextDecoder("utf-8",{ignoreBOM:true}).decode((await a.fs.leer(a.ruta(r))).bytes)));
  },{id,rel,destino,otro});
  assert.deepEqual(guardados,[origen,real,ajeno]);

  async function modificar(r,texto){
    await p.evaluate(async({id,r,texto})=>{
      const {abrirProveedorEditorCopia}=await import("./proveedor-editor-copia.mjs");
      const a=(await abrirProveedorEditorCopia(id)).archivos;
      await navigator.locks.request(a.contexto.candado,{mode:"exclusive"},async()=>{
        let dir=await navigator.storage.getDirectory();dir=await(await dir.getDirectoryHandle("proyectos")).getDirectoryHandle(id);
        const partes=r.split("/"),nombre=partes.pop();
        for(const parte of partes)dir=await dir.getDirectoryHandle(parte);
        const h=await dir.getFileHandle(nombre),w=await h.createWritable();await w.write(texto);await w.close();
      });
    },{id,r,texto});
  }
  await fuente("lib.types.Real");await press(boton);await dlg.waitFor();
  const dest=lista.getByRole("button",{name:destino,exact:true});await dest.waitFor();
  await modificar(destino,real.replace("public class Real { }","public class Real { int revision; }"));
  await press(dest);
  await e.waitForFunction(()=>document.querySelector("#estado-declaracion-copia").textContent.includes("cambiaron"));
  assert.equal(await e.locator("#archivos").inputValue(),rel);assert.equal(await dlg.isVisible(),true);
  await e.keyboard.press("Escape");await dlg.waitFor({state:"hidden"});

  await modificar(otro,"package lib.types; class Real {}");
  await fuente("lib.types.Real");await press(boton);await dlg.waitFor();
  await e.waitForFunction(()=>document.querySelector("#estado-declaracion-copia").textContent.includes("duplicada"));
  assert.equal(await lista.getByRole("button").count(),0);
  assert.equal(await e.locator("#archivos").inputValue(),rel);
  await e.keyboard.press("Escape");await dlg.waitFor({state:"hidden"});
  assert.equal(await e.locator("#guardar").isDisabled(),true);
  assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
  console.log("DECLARACIONES_JAVA_UID_UTF16_REVALIDACION_DUPLICADOS_OK",touch?"touch":"desktop");
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
