// Editor real con el proveedor fixture ya existente, servido en origen local.
// No usa WASM, SDK, proveedor por defecto ni un teclado IME físico.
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
   try{res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]}).end(await readFile(f));}catch{res.end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME});
   const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},isMobile:true,hasTouch:true}:{});
   const url="http://127.0.0.1:"+server.address().port+"/",externas=[],errores=[];
   await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
   const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(url+"control.html");
   const xml='<TextView xmlns:android="http://schemas.android.com/apk/res/android" android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="@string/fo"/>',draft=xml+"\n<!-- borrador -->";
   const rel="res/layout/main.xml";
   const id=await p.evaluate(async({xml,rel})=>{
     const {abrirRegistroNuevosV2Fixture}=await import("./registro-proyectos-v2-fixture.mjs"),{zipDelArbol}=await import("./proyecto.js");
     const enc=s=>new TextEncoder().encode(s);
     window.reg=abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:()=>true});
     return (await reg.crearDesdeZip(new Blob([zipDelArbol([
       ["AndroidManifest.xml",enc('<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.ejemplo.atajos"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>')],
       [rel,enc(xml)],["res/values/strings.xml",enc('<resources><string name="foo">Hola</string></resources>')]
     ])]),{nombre:"Atajos fixture",api:34})).id;
   },{xml,rel});
   const e=await ctx.newPage();e.on("pageerror",x=>errores.push(x.message));await e.goto(url+"editor-copia.html#"+id);
   const campo=e.locator("#texto"),guardar=e.locator("#guardar"),completar=e.locator("#completar-copia");
   await campo.waitFor({state:"visible"});await e.locator("#archivos").selectOption(rel);
   await e.waitForFunction(x=>document.querySelector("#texto").value===x,xml);
   await campo.fill(draft);
   const cursor=draft.indexOf("@string/fo")+"@string/fo".length;
   await campo.evaluate((t,c)=>{t.focus();t.setSelectionRange(c,c);t.dispatchEvent(new Event("select"));},cursor);
   await e.waitForFunction(()=>!document.querySelector("#guardar").disabled&&!document.querySelector("#completar-copia").disabled);
   const foto=()=>p.evaluate(async({id,rel})=>{
     const h=(await reg.seleccionar(id,2)).host,d=await h.leerDocumento(rel);
     return {revision:d.revision,texto:new TextDecoder().decode(d.datos)};
   },{id,rel});
   assert.deepEqual(await foto(),{revision:0,texto:xml});
   // Algunos IME indican el ciclo de composición por compositionstart
   // o keyCode 229 aunque KeyboardEvent.isComposing sea falso.
   await campo.evaluate(t=>t.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true})));
   await e.waitForFunction(()=>document.querySelector("#guardar").disabled);
   const fire=op=>campo.evaluate((t,op)=>{
     const k=new KeyboardEvent("keydown",{bubbles:true,cancelable:true,...op});
     if(op.legacy)Object.defineProperty(k,"keyCode",{value:229});
     return {despacho:t.dispatchEvent(k),cancelado:k.defaultPrevented};
   },op);
   const space={key:" ",code:"Space",ctrlKey:true};
   const observado=await fire({...space,legacy:true});
   console.log("IME composición + 229:",JSON.stringify(observado));
   assert.deepEqual(observado,{despacho:true,cancelado:false},"Control+Espacio del IME no debe consumirse");
   assert.deepEqual(await fire({key:"s",code:"KeyS",ctrlKey:true}),{despacho:true,cancelado:false},"El ciclo de composición por sí solo también cede Control+S");
   assert.equal(await e.locator("dialog[open]").count(),0);
   assert.equal(await campo.inputValue(),draft);assert.deepEqual(await foto(),{revision:0,texto:xml});
   await campo.evaluate(t=>t.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true})));
   await e.waitForFunction(()=>!document.querySelector("#guardar").disabled);
   // KeyboardEvent puede notificar IME fuera del ciclo que conoce el editor.
   // No debe iniciar guardado ni menú y los modificadores AltGr/Shift tampoco.
   for(const op of [
     {key:"s",code:"KeyS",ctrlKey:true,isComposing:true},
     {key:"s",code:"KeyS",ctrlKey:true,legacy:true},
     {key:"s",code:"KeyS",ctrlKey:true,altKey:true},
     {key:"s",code:"KeyS",ctrlKey:true,shiftKey:true},
     {...space,isComposing:true},{...space,legacy:true},{...space,altKey:true},{...space,shiftKey:true},
     {...space,metaKey:true},{key:"s",code:"KeyS",ctrlKey:true,metaKey:true}
   ])assert.deepEqual(await fire(op),{despacho:true,cancelado:false},JSON.stringify(op));
   assert.equal(await campo.inputValue(),draft);assert.deepEqual(await foto(),{revision:0,texto:xml});
   // La selección no vacía impide completar. Si no hay acción habilitada,
   // Ctrl+Espacio debe seguir disponible para el navegador/IME.
   await campo.evaluate((t,c)=>{t.setSelectionRange(c-2,c);t.dispatchEvent(new Event("select"));},cursor);
   await e.waitForFunction(()=>document.querySelector("#completar-copia").disabled);
   assert.deepEqual(await fire(space),{despacho:true,cancelado:false});
   await campo.evaluate((t,c)=>{t.setSelectionRange(c,c);t.dispatchEvent(new Event("select"));},cursor);
   await e.waitForFunction(()=>!document.querySelector("#completar-copia").disabled);
   // Atajos explícitos normales: una sugerencia sólo cambia el borrador.
   await e.keyboard.press("Control+Space");
   const d=e.locator("#dialogo-completar-copia");await d.waitFor({state:"visible"});
   const sugerencia=d.getByRole("button",{name:/^foo/});await sugerencia.waitFor();
   assert.equal(await campo.inputValue(),draft);assert.deepEqual(await foto(),{revision:0,texto:xml});
   if(touch)await sugerencia.tap();else await sugerencia.click();
   const completado=draft.replace("@string/fo","@string/foo");
   await e.waitForFunction(x=>document.querySelector("#texto").value===x,completado);
   assert.deepEqual(await foto(),{revision:0,texto:xml});
   await e.keyboard.press("Control+z");await e.waitForFunction(x=>document.querySelector("#texto").value===x,draft);
   assert.deepEqual(await foto(),{revision:0,texto:xml});
   await e.keyboard.press("Control+s");
   await e.waitForFunction(()=>document.querySelector("#guardar").disabled&&document.querySelector("#estado").textContent.includes("Guardado"));
   assert.deepEqual(await foto(),{revision:1,texto:draft});
   assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
   console.log("PASS: IME/AltGr/Shift no interceptados; completar sólo borrador, undo y guardado explícito; touch="+touch);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
