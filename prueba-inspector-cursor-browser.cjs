// The inspector must not repurpose the source cursor when modifying properties.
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


  const ns="http://schemas.android.com/apk/res/android",rel="res/layout/tamano.xml",manifest='<manifest xmlns:android="'+ns+'" package="org.apkc.hit"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>';
  const xmlAncho=(w,n)=>'\ufeff'+`<LinearLayout xmlns:android="${ns}"
      xmlns:custom="urn:studio:test" android:orientation="vertical"
      android:layout_width="match_parent" android:layout_height="match_parent">
      <!-- No borrar este comentario -->
      <TextView android:layout_width='60dp' android:layout_height="wrap_content" android:text="Hermano" />
      <TextView custom:extra="intacto &amp; exacto" android:layout_width = '${w}'
        android:layout_height="wrap_content" android:text="${n}" />
      </LinearLayout>
`.replace(/\n/g,"\r\n");
  const base=xmlAncho("70dp","Segundo A"),nuevo=xmlAncho("120dp","Segundo A"),visible=s=>s.slice(1).replace(/\r\n/g,"\n");
  const id=await p.evaluate(async({base,manifest,rel})=>{
    const {abrirRegistroNuevosV2Fixture}=await import("./registro-proyectos-v2-fixture.mjs"),{zipDelArbol}=await import("./proyecto.js");
    const enc=s=>new TextEncoder().encode(s);window.reg=abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:()=>true});
    return (await reg.crearDesdeZip(new Blob([zipDelArbol([["AndroidManifest.xml",enc(manifest)],[rel,enc(base)]])]),{nombre:"Inspector cursor fixture",api:34})).id;
  },{base,manifest,rel});
  const e=await ctx.newPage();e.on("pageerror",x=>errores.push(x.message));await e.goto(url+"editor-copia.html#"+id);
  const campo=e.locator("#texto"),canvas=e.locator("#lienzo-diseno-copia"),tree=e.getByRole("list",{name:"Componentes del layout"}),dlg=e.getByRole("dialog",{name:"Diseño de layouts"});
  await campo.waitFor();await e.locator("#archivos").selectOption(rel);await e.waitForFunction(x=>document.querySelector("#texto").value===x,visible(base));
  const foto=()=>p.evaluate(async({id,rel})=>{const h=(await reg.seleccionar(id,2)).host,d=await h.leerDocumento(rel);return {revision:d.revision,texto:new TextDecoder("utf-8",{ignoreBOM:true}).decode(d.datos)};},{id,rel});
  await ctx.setOffline(true);
  const press=q=>touch?q.tap():q.click(),pos=()=>campo.evaluate(t=>[t.selectionStart,t.selectionEnd,t.selectionDirection,t.scrollTop,t.scrollLeft]);
  await campo.evaluate(t=>{t.setSelectionRange(3,12,"backward");t.scrollTop=0;t.scrollLeft=0;t.dispatchEvent(new Event("select"));});
  const original=await pos();assert.deepEqual(original,[3,12,"backward",0,0]);
  await press(e.locator(touch?"#abrir-diseno-copia":"#abrir-dividida-copia"));await canvas.waitFor({state:"visible"});
  if(!await e.locator("#panel-inspector-copia").evaluate(x=>x.open))await press(e.locator("#panel-inspector-copia summary"));
  await press(tree.getByRole("button",{name:"Componente 2 · TextView",exact:true}));
  const ancho=e.getByRole("textbox",{name:"Ancho del componente"}),aplicar=e.getByRole("button",{name:"Aplicar ancho",exact:true});
  assert.equal(await ancho.inputValue(),"70dp");
  await ancho.fill("sin unidades válidas");await press(aplicar);await e.locator("#estado-ancho-copia").getByText(/no es un valor válido/).waitFor();
  assert.equal(await campo.inputValue(),visible(base));
  await ancho.fill("120dp");await press(aplicar);await e.getByText("Ancho aplicado al borrador. Aún no se ha guardado.",{exact:true}).waitFor();
  assert.equal(await campo.inputValue(),visible(nuevo));assert.deepEqual(await foto(),{revision:0,texto:base});
  if(touch)await press(dlg.getByRole("button",{name:"Volver al código"}));else await press(e.getByRole("button",{name:"Código",exact:true}));
  assert.deepEqual(await pos(),original,"inspector edits keep source cursor/scroll");
  // History stores offsets and scroll but currently not selection direction.
  // The original gate above must still preserve the exact backward range.
  const sinDireccion=p=>[p[0],p[1],p[3],p[4]];
  await press(e.getByRole("button",{name:"Deshacer",exact:true}));assert.equal(await campo.inputValue(),visible(base));assert.deepEqual(sinDireccion(await pos()),sinDireccion(original));
  assert.equal(await e.locator("#deshacer").isDisabled(),true);
  await press(e.getByRole("button",{name:"Rehacer",exact:true}));assert.equal(await campo.inputValue(),visible(nuevo));assert.deepEqual(sinDireccion(await pos()),sinDireccion(original));
  await press(e.locator("#guardar"));await e.waitForFunction(()=>document.querySelector("#estado").textContent.includes("Guardado"));
  assert.deepEqual(await foto(),{revision:1,texto:nuevo});assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
  console.log(JSON.stringify({touch,original,result:"PASS inspector width edit + validation + undo/redo + preserve backward selection + exact BOM/CRLF save"}));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
