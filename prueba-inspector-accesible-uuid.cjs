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
  const ns="http://schemas.android.com/apk/res/android",rel="res/layout/main.xml",manifest='<manifest xmlns:android="'+ns+'" package="org.apkc.inspector"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>';
  const imagen='<ImageView android:id="@+id/imagen" android:layout_width="80dp" android:layout_height="60dp" android:src="@android:drawable/ic_delete"/>';
  const layout='<LinearLayout xmlns:android="'+ns+'" android:id="@+id/raiz" android:layout_width="match_parent" android:layout_height="match_parent" android:orientation="vertical"><TextView android:id="@+id/etiqueta" android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="Auditoría inspector"/>'+imagen+'</LinearLayout>';
  const id=await p.evaluate(async({manifest,layout,rel})=>{
    const {zipDelArbol}=await import("./proyecto.js"),{importarProyectoEditableZip}=await import("./proyecto-editable-opfs.mjs");
    const enc=s=>new TextEncoder().encode(s);
    return (await importarProyectoEditableZip(new Blob([zipDelArbol([["AndroidManifest.xml",enc(manifest)],[rel,enc(layout)],["res/values/dimens.xml",enc('<resources><dimen name="medida_con_nombre_largo_de_prueba">32dp</dimen></resources>')]])]),{nombre:"Inspector accesible",api:34})).identidad.id;
  },{manifest,layout,rel});
  const e=await ctx.newPage();e.on("pageerror",x=>errores.push(x.message));await e.goto(url+"editor-copia.html#"+id);
  const campo=e.locator("#texto"),dlg=e.getByRole("dialog",{name:"Diseño de layouts"}),panel=e.locator("#panel-inspector-copia"),tree=e.getByRole("list",{name:"Componentes del layout"}),ir=e.getByRole("button",{name:"Ir al XML",exact:true}),prop=e.getByRole("combobox",{name:"Propiedad del componente"});
  await e.waitForFunction(()=>!document.querySelector("#archivos").disabled);
  await e.locator("#archivos").selectOption(rel);await e.waitForFunction(x=>document.querySelector("#texto").value===x,layout);
  async function abrir(){
    await press(e.locator("#abrir-diseno-copia"));await dlg.waitFor();
    assert.equal(await e.locator("#layout-copia").evaluate(x=>x===document.activeElement),true);
    await e.locator("#lienzo-diseno-copia").waitFor({state:"visible"});
    if(!await panel.evaluate(x=>x.open))await press(panel.locator("summary"));
    await press(tree.getByRole("button",{name:"Componente 2 · ImageView · @+id/imagen",exact:true}));
    assert.equal(await tree.getByRole("button",{name:"Componente 2 · ImageView · @+id/imagen",exact:true}).getAttribute("aria-current"),"true");
  }
  const foto=()=>p.evaluate(async({id,rel})=>{const p=await (await import("./proveedor-editor-copia.mjs")).abrirProveedorEditorCopia(id);const x=await p.archivos.fs.leer(p.archivos.ruta(rel));return new TextDecoder().decode(x.bytes);},{id,rel});
  await abrir();
  const fail=[],medidas={};
  async function target(q,name){
    await q.scrollIntoViewIfNeeded();const m=await q.evaluate(el=>{const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,t=document.elementFromPoint(x,y);return {w:r.width,h:r.height,hit:t===el||el.contains(t),left:r.left,right:r.right,viewport:innerWidth};});
    medidas[name]=m;if(m.w<44||m.h<44||!m.hit||m.left<0||m.right>m.viewport+1)fail.push([name,m]);
  }
  const ultima=tree.getByRole("button",{name:"Componente 2 · ImageView · @+id/imagen",exact:true});
  await target(panel.locator("summary"),"inspector summary");await target(ultima,"hierarchy last");await target(ir,"Ir al XML");await target(prop,"property");
  // A real keyboard path goes from the last hierarchy node to source link
  // and then to the property's controls, not behind the modal.
  await ultima.focus();await e.keyboard.press("Tab");assert.equal(await ir.evaluate(x=>x===document.activeElement),true);
  await e.keyboard.press("Tab");assert.equal(await prop.evaluate(x=>x===document.activeElement),true);
  await prop.selectOption("android:src");
  const valor=e.getByRole("textbox",{name:"Imagen del componente",exact:true}),aplicar=e.getByRole("button",{name:"Aplicar imagen",exact:true});
  await target(valor,"property image value");await target(aplicar,"Apply property");await e.keyboard.press("Tab");assert.equal(await valor.evaluate(x=>x===document.activeElement),true);
  await e.keyboard.press("Tab");assert.equal(await aplicar.evaluate(x=>x===document.activeElement),true);
  const nombre=e.getByRole("textbox",{name:"Nombre del recurso PNG",exact:true}),png=e.getByRole("button",{name:"Importar PNG…",exact:true});
  await target(nombre,"PNG name");await target(png,"Import PNG");
  await e.keyboard.press("Tab");assert.equal(await nombre.evaluate(x=>x===document.activeElement),true);
  await e.keyboard.press("Tab");assert.equal(await png.evaluate(x=>x===document.activeElement),true);
  await e.keyboard.press("Shift+Tab");assert.equal(await nombre.evaluate(x=>x===document.activeElement),true);
  const volver=dlg.getByRole("button",{name:"Volver al código",exact:true});await target(volver,"Close designer");
  const desborde=await dlg.evaluate(d=>({scroll:d.scrollWidth,ancho:d.clientWidth,vertical:d.scrollHeight>d.clientHeight,page:document.documentElement.scrollWidth,screen:innerWidth}));assert.ok(desborde.scroll<=desborde.ancho+1&&desborde.page<=desborde.screen&&desborde.vertical);
  console.log(JSON.stringify({touch,medidas,desborde}));
  if(process.env.SCREENSHOTS_DIR){await mkdir(process.env.SCREENSHOTS_DIR,{recursive:true});await ir.scrollIntoViewIfNeeded();await e.screenshot({path:resolve(process.env.SCREENSHOTS_DIR,(touch?"mobile":"desktop")+"-inspector-xml-link.png")});await nombre.scrollIntoViewIfNeeded();await e.screenshot({path:resolve(process.env.SCREENSHOTS_DIR,(touch?"mobile":"desktop")+"-inspector-png-name.png")});}
  await ir.focus();await e.keyboard.press("Enter");await e.waitForFunction(()=>document.querySelector("#texto")===document.activeElement);
  assert.equal(await campo.evaluate(x=>x.value.slice(x.selectionStart,x.selectionEnd)),imagen);
  assert.equal(await campo.inputValue(),layout);assert.equal(await foto(),layout);assert.equal(await e.locator("#deshacer").isDisabled(),true);assert.equal(await e.locator("#guardar").isDisabled(),true);
  await abrir();await press(ir);await e.waitForFunction(()=>document.querySelector("#texto")===document.activeElement);assert.equal(await campo.evaluate(x=>x.value.slice(x.selectionStart,x.selectionEnd)),imagen);
  assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);console.log("INSPECTOR_UUID_KEYBOARD_FOCUS_XML_AND_NO_OVERFLOW_OK");
  assert.deepEqual(fail,[],"undersized or intercepted property controls");
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
