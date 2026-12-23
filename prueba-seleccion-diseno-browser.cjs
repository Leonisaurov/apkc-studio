// Real UUID editor: canvas, hierarchy and source selections without document edits.
const assert=require("node:assert/strict"),{createServer}=require("node:http"),{readFile}=require("node:fs/promises"),{resolve,sep,extname}=require("node:path"),{chromium}=require("playwright");
const root=resolve(process.argv[2]||__dirname);
const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json"};
(async()=>{
 const server=createServer(async(req,res)=>{
   const rel=new URL(req.url,"http://localhost").pathname.slice(1),headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
   if(rel==="control.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Inspector fixture</title>");
   if(rel==="proveedor-editor-copia.mjs")return res.writeHead(200,{...headers,"Content-Type":"text/javascript"}).end('export {abrirProveedorEditorFixture as abrirProveedorEditorCopia} from "./proveedor-editor-copia-fixture.mjs";');
   const f=resolve(root,rel);if(!f.startsWith(root+sep)||!mime[extname(f)])return res.writeHead(404).end();
   try{const bytes=await readFile(f);res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]}).end(bytes);}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME});
  const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},isMobile:true,hasTouch:true,deviceScaleFactor:2}:{viewport:{width:1366,height:900}});
  const url="http://127.0.0.1:"+server.address().port+"/",externas=[],errores=[];
  await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
  const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(url+"control.html");

  const ns="http://schemas.android.com/apk/res/android",rel="res/layout/main.xml",manifest='<manifest xmlns:android="'+ns+'" package="org.apkc.hit"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>';
  const layout='\uFEFF<?xml version="1.0" encoding="utf-8"?>\r\n<LinearLayout xmlns:android="'+ns+'" android:layout_width="match_parent" android:layout_height="match_parent" android:orientation="vertical" android:background="#ffffff">\r\n'
    +'  <FrameLayout android:id="@+id/marco" android:layout_width="300dp" android:layout_height="180dp" android:background="#dddddd">\r\n'
    +'    <TextView android:id="@+id/primero" android:layout_width="100dp" android:layout_height="70dp" android:layout_marginLeft="20dp" android:layout_marginTop="20dp" android:background="#ff0000" android:text="Uno 😀"/>\r\n'
    +'    <TextView android:id="@+id/segundo" android:layout_width="120dp" android:layout_height="70dp" android:layout_marginLeft="150dp" android:layout_marginTop="90dp" android:background="#00ff00" android:text="Dos"/>\r\n'
    +'    <View android:layout_width="120dp" android:layout_height="70dp" android:layout_marginLeft="150dp" android:layout_marginTop="90dp" android:visibility="invisible"/>\r\n'
    +'  </FrameLayout>\r\n</LinearLayout>';
  const visible=layout.slice(1).replace(/\r\n/g,"\n");
  const id=await p.evaluate(async({layout,manifest,rel})=>{
    const {abrirRegistroNuevosV2Fixture}=await import("./registro-proyectos-v2-fixture.mjs"),{zipDelArbol}=await import("./proyecto.js");
    const enc=s=>new TextEncoder().encode(s);window.reg=abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:()=>true});
    return (await reg.crearDesdeZip(new Blob([zipDelArbol([["AndroidManifest.xml",enc(manifest)],[rel,enc(layout)]])]),{nombre:"Hit fixture",api:34})).id;
  },{layout,manifest,rel});
  const e=await ctx.newPage();e.on("pageerror",x=>errores.push(x.message));await e.goto(url+"editor-copia.html#"+id);
  const campo=e.locator("#texto"),canvas=e.locator("#lienzo-diseno-copia"),dlg=e.getByRole("dialog",{name:"Diseño de layouts"}),tree=e.getByRole("list",{name:"Componentes del layout"});
  await campo.waitFor();await e.locator("#archivos").selectOption(rel);await e.waitForFunction(x=>document.querySelector("#texto").value===x,visible);
  const foto=()=>p.evaluate(async({id,rel})=>{const h=(await reg.seleccionar(id,2)).host,d=await h.leerDocumento(rel);return {revision:d.revision,texto:new TextDecoder("utf-8",{ignoreBOM:true}).decode(d.datos)};},{id,rel});
  await ctx.setOffline(true);
  const press=q=>touch?q.tap():q.click();
  const primero=tree.getByRole("button",{name:"Componente 1.1 · TextView · @+id/primero",exact:true}),segundo=tree.getByRole("button",{name:"Componente 1.2 · TextView · @+id/segundo",exact:true});
  async function tocar(x,y){
    await canvas.scrollIntoViewIfNeeded();
    const b=await canvas.boundingBox();
    const posicion={x:1+x*(b.width-2)/360,y:1+y*(b.height-2)/640};
    if(touch)await canvas.tap({position:posicion});else await canvas.click({position:posicion});
  }
  const rango=()=>campo.evaluate(x=>[x.selectionStart,x.selectionEnd,x.selectionDirection,x.scrollTop,x.scrollLeft]);
  await campo.evaluate(x=>{x.setSelectionRange(3,12,"backward");x.dispatchEvent(new Event("select"));});
  const inicial=await rango();
  const abrirModal=async()=>{await press(e.locator("#abrir-diseno-copia"));await canvas.waitFor({state:"visible"});if(!await e.locator("#panel-inspector-copia").evaluate(x=>x.open))await press(e.locator("#panel-inspector-copia summary"));};
  await abrirModal();
  const scrollModal=await dlg.evaluate(d=>{d.scrollTop=Math.min(30,d.scrollHeight-d.clientHeight);return d.scrollTop;});
  if(touch)assert.ok(scrollModal>0,"mobile modal actually scrolled");
  await tocar(50,40);
  assert.equal(await primero.getAttribute("aria-current"),"true","canvas nested tap must select exact XML node");
  const contorno=e.locator("#contorno-diseno-copia");assert.equal(await contorno.isVisible(),true);
  const uno=await contorno.evaluate(x=>x.getAttribute("style"));
  await tocar(200,120);
  assert.equal(await segundo.getAttribute("aria-current"),"true","overlapping invisible view must not steal touch");
  assert.notEqual(await contorno.evaluate(x=>x.getAttribute("style")),uno);
  await press(primero);assert.equal(await contorno.evaluate(x=>x.getAttribute("style")),uno);
  // A subsequent hierarchy selection cancels the pending canvas navigation.
  await press(dlg.getByRole("button",{name:"Volver al código"}));
  assert.deepEqual(await rango(),inicial);
  await abrirModal();await press(primero);
  const irXml=e.getByRole("button",{name:"Ir al XML",exact:true});
  assert.equal(await irXml.isEnabled(),true);await press(irXml);
  await e.waitForFunction(()=>document.querySelector("#texto")===document.activeElement);
  let seleccion=await campo.evaluate(x=>x.value.slice(x.selectionStart,x.selectionEnd));assert.match(seleccion,/^<TextView android:id="@\+id\/primero"/);assert.ok(seleccion.endsWith("/>"));
  // Explicit canvas selection still navigates when returning from the modal.
  await abrirModal();await tocar(200,120);
  await press(dlg.getByRole("button",{name:"Volver al código"}));
  await e.waitForFunction(()=>document.querySelector("#texto")===document.activeElement);
  seleccion=await campo.evaluate(x=>x.value.slice(x.selectionStart,x.selectionEnd));assert.match(seleccion,/^<TextView android:id="@\+id\/segundo"/);
  if(!touch){
    await press(e.locator("#abrir-dividida-copia"));await canvas.waitFor({state:"visible"});
    await tocar(200,120);assert.equal(await segundo.getAttribute("aria-current"),"true");
    seleccion=await campo.evaluate(x=>x.value.slice(x.selectionStart,x.selectionEnd));assert.match(seleccion,/^<TextView android:id="@\+id\/segundo"/);
    const rangoSegundo=await rango();await press(primero);assert.deepEqual(await rango(),rangoSegundo);
    await press(irXml);seleccion=await campo.evaluate(x=>x.value.slice(x.selectionStart,x.selectionEnd));assert.match(seleccion,/^<TextView android:id="@\+id\/primero"/);
    await campo.evaluate(x=>{x.focus();const i=x.value.indexOf("Uno 😀");x.setSelectionRange(i,i);x.dispatchEvent(new Event("select",{bubbles:true}));});
    await e.waitForFunction(()=>document.querySelector('[aria-label="Componente 1.1 · TextView · @+id/primero"]')?.getAttribute("aria-current")==="true");
    assert.equal(await campo.evaluate(x=>x===document.activeElement),true);
  }
  assert.equal(await campo.inputValue(),visible);assert.deepEqual(await foto(),{revision:0,texto:layout});
  assert.equal(await e.locator("#deshacer").isDisabled(),true);assert.equal(await e.locator("#guardar").isDisabled(),true);
  if(!touch){
    // A stale canvas remains as a visual reference while XML is malformed;
    // it must no longer allow any hit-test or source-range navigation.
    const invalido=visible.replace("</LinearLayout>","");
    await campo.fill(invalido);
    await e.locator("#estado-diseno-copia").getByText(/última vista válida/).waitFor();
    assert.equal(await contorno.isVisible(),false);
    await tocar(200,120);
    assert.equal(await tree.locator('[aria-current="true"]').count(),0);
    assert.equal(await campo.inputValue(),invalido);
    await press(e.locator("#deshacer"));await e.waitForFunction(x=>document.querySelector("#texto").value===x,visible);
    assert.deepEqual(await foto(),{revision:0,texto:layout});
  }
  assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
  console.log(JSON.stringify({touch,scrollModal,result:"PASS nested canvas selection + invisible overlap + outline + source opening tag + no saved or history changes"}));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
