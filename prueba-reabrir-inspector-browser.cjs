// Reopening visual editor after undo retains explicitly inspected node.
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



  const ns="http://schemas.android.com/apk/res/android",rel="res/layout/tamano.xml",manifest='<manifest xmlns:android="'+ns+'" package="org.apkc.reabrir"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>';
  const xmlAncho=(w,n)=>'\ufeff'+`<LinearLayout xmlns:android="${ns}"
      xmlns:custom="urn:studio:test" android:orientation="vertical"
      android:layout_width="match_parent" android:layout_height="match_parent">
      <!-- No borrar este comentario -->
      <TextView android:layout_width='60dp' android:layout_height="wrap_content" android:text="Hermano" />
      <TextView custom:extra="intacto &amp; exacto" android:layout_width = '${w}'
        android:layout_height="wrap_content" android:text="${n}" />
      </LinearLayout>
`.replace(/\n/g,"\r\n");
  const base=xmlAncho("120dp","Segundo A"),visible=s=>s.slice(1).replace(/\r\n/g,"\n");
  const id=await p.evaluate(async({base,manifest,rel})=>{
    const {abrirRegistroNuevosV2Fixture}=await import("./registro-proyectos-v2-fixture.mjs"),{zipDelArbol}=await import("./proyecto.js");
    const enc=s=>new TextEncoder().encode(s);window.reg=abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:()=>true});
    return (await reg.crearDesdeZip(new Blob([zipDelArbol([["AndroidManifest.xml",enc(manifest)],[rel,enc(base)]])]),{nombre:"Inspector reabrir fixture",api:34})).id;
  },{base,manifest,rel});
  const e=await ctx.newPage();e.on("pageerror",x=>errores.push(x.message));await e.goto(url+"editor-copia.html#"+id);
  const campo=e.locator("#texto"),canvas=e.locator("#lienzo-diseno-copia"),tree=e.getByRole("list",{name:"Componentes del layout"}),dlg=e.getByRole("dialog",{name:"Diseño de layouts"}),ficha=e.getByLabel("Propiedad del componente"),aplicar=e.locator("#editar-ancho-copia button");
  await campo.waitFor();await e.locator("#archivos").selectOption(rel);await e.waitForFunction(x=>document.querySelector("#texto").value===x,visible(base));
  const foto=()=>p.evaluate(async({id,rel})=>{const h=(await reg.seleccionar(id,2)).host,d=await h.leerDocumento(rel);return {revision:d.revision,texto:new TextDecoder("utf-8",{ignoreBOM:true}).decode(d.datos)};},{id,rel});
  await ctx.setOffline(true);
  const press=q=>touch?q.tap():q.click(),pos=()=>campo.evaluate(t=>[t.selectionStart,t.selectionEnd,t.selectionDirection,t.scrollTop,t.scrollLeft]);
  await campo.evaluate(t=>{t.setSelectionRange(3,12,"backward");t.scrollTop=0;t.scrollLeft=0;t.dispatchEvent(new Event("select"));});
  async function abrir(teclado=false){
    const b=e.locator(touch?"#abrir-diseno-copia":"#abrir-dividida-copia");
    if(teclado&&!touch){await b.focus();await e.keyboard.press("Enter");}else await press(b);
    await canvas.waitFor({state:"visible"});
    if(!await e.locator("#panel-inspector-copia").evaluate(x=>x.open))await press(e.locator("#panel-inspector-copia summary"));
    await tree.getByRole("button",{name:"Componente 2 · TextView",exact:true}).waitFor();}
  async function cerrar(){if(touch)await press(dlg.getByRole("button",{name:"Volver al código"}));else await press(e.getByRole("button",{name:"Código",exact:true}));}
  await abrir();assert.equal(await ficha.locator('option[value="android:text"]').count(),0,"root has no text");
  await press(tree.getByRole("button",{name:"Componente 2 · TextView",exact:true}));
  await ficha.selectOption("android:layout_height");
  const altura=e.getByRole("textbox",{name:"Altura del componente"});assert.equal(await altura.inputValue(),"wrap_content");
  await altura.fill("96dp");await press(aplicar);await e.getByText("Altura aplicada al borrador. Aún no se ha guardado.",{exact:true}).waitFor();
  assert.equal(await ficha.inputValue(),"android:layout_height");
  await ficha.selectOption("android:text");
  const label=e.getByRole("textbox",{name:"Texto del componente"});
  await label.fill("Rojo & verde < listo");await press(aplicar);await e.getByText("Texto aplicado al borrador. Aún no se ha guardado.",{exact:true}).waitFor();
  await label.fill("");await press(aplicar);
  await e.waitForFunction(()=>!document.querySelector("#texto").value.includes('android:text="Rojo &amp; verde &lt; listo"'));
  const sinLabel=await campo.inputValue();assert.ok(sinLabel.includes('android:layout_height="96dp"')&&!sinLabel.includes('android:text="Segundo A"')&&sinLabel.includes('android:text="Hermano"'));
  await cerrar();await press(e.getByRole("button",{name:"Deshacer",exact:true}));
  const borrador=await campo.inputValue();assert.ok(borrador.includes('android:text="Rojo &amp; verde &lt; listo"')&&borrador.includes('android:layout_height="96dp"'));
  const cursor=await pos();assert.deepEqual([cursor[0],cursor[1]],[3,12]);
  assert.deepEqual(await foto(),{revision:0,texto:base});
  await abrir(true);
  // Exact old CI regression: previously selected second TextView must remain
  // in the inspector, not be replaced by the root under the source cursor.
  assert.equal(await ficha.locator('option[value="android:text"]').count(),1,"reopen keeps selected second widget");
  await ficha.selectOption("android:text");assert.equal(await label.inputValue(),"Rojo & verde < listo");
  assert.equal(await tree.locator('[aria-current="true"]').getAttribute("aria-label"),"Componente 2 · TextView");
  if(!touch){
    // A real key gesture in the source still changes inspector selection.
    await campo.evaluate(t=>{t.focus();const i=t.value.indexOf("Hermano");t.setSelectionRange(i-1,i-1);});
    await e.keyboard.press("ArrowRight");
    await tree.getByRole("button",{name:"Componente 1 · TextView",exact:true}).and(tree.locator('[aria-current="true"]')).waitFor();
  }
  assert.equal(await campo.inputValue(),borrador);assert.deepEqual(await foto(),{revision:0,texto:base});
  if(!touch){
    // Typing in another component changes the draft and invalidates the old
    // frame. The explicit caret intent must survive only until this revision.
    await campo.evaluate(t=>{t.focus();const i=t.value.indexOf("Rojo &amp; verde")+4;t.setSelectionRange(i,i);});
    await e.keyboard.press("x");
    const editado=borrador.replace("Rojo &amp; verde","Rojox &amp; verde");
    await e.waitForFunction(x=>document.querySelector("#texto").value===x,editado);
    await tree.getByRole("button",{name:"Componente 2 · TextView",exact:true}).and(tree.locator('[aria-current="true"]')).waitFor();
    await press(e.getByRole("button",{name:"Deshacer",exact:true}));assert.equal(await campo.inputValue(),borrador);
    assert.deepEqual(await foto(),{revision:0,texto:base});
  }
  assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
  console.log(JSON.stringify({touch,result:"PASS old reopen case height/text/remove/undo, preserves widget, exact draft, explicit source gesture still selects"}));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
