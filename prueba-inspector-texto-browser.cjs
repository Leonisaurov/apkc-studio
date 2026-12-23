// Real inspector + document history + explicit save, without a remote SDK.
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
  const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await browser.newContext(touch?{viewport:{width:390,height:720},isMobile:true,hasTouch:true}:{viewport:{width:1366,height:900}});
  const url="http://127.0.0.1:"+server.address().port+"/",externas=[],errores=[];
  await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
  const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(url+"control.html");
  const ns="http://schemas.android.com/apk/res/android",rel="res/layout/main.xml",manifest='<manifest xmlns:android="'+ns+'" package="org.apkc.inspector"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>';
  const layout='<LinearLayout xmlns:a="'+ns+'" xmlns:tools="http://schemas.android.com/tools" a:layout_width="match_parent" a:layout_height="match_parent" a:orientation="vertical" a:background="#ffffff"><TextView a:layout_width="240dp" a:layout_height="80dp" a:text="Prueba" a:textSize="16sp" a:textStyle="bold" a:visibility="visible" a:background="#ff0000" tools:textSize="99sp"/><View a:layout_width="120dp" a:layout_height="24dp" a:background="#00ff00"/></LinearLayout>';
  const valores='<resources><dimen name="grande">28sp</dimen></resources>';
  const id=await p.evaluate(async({layout,manifest,valores,rel})=>{
    const {abrirRegistroNuevosV2Fixture}=await import("./registro-proyectos-v2-fixture.mjs"),{zipDelArbol}=await import("./proyecto.js");
    const enc=s=>new TextEncoder().encode(s);
    window.reg=abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:()=>true});
    return (await reg.crearDesdeZip(new Blob([zipDelArbol([["AndroidManifest.xml",enc(manifest)],[rel,enc(layout)],["res/values/dimens.xml",enc(valores)]])]),{nombre:"Inspector fixture",api:34})).id;
  },{layout,manifest,valores,rel});
  const e=await ctx.newPage();e.on("pageerror",x=>errores.push(x.message));await e.goto(url+"editor-copia.html#"+id);
  await e.locator("#texto").waitFor();await e.locator("#archivos").selectOption(rel);await e.waitForFunction(x=>document.querySelector("#texto").value===x,layout);
  const foto=()=>p.evaluate(async({id,rel})=>{const h=(await reg.seleccionar(id,2)).host,d=await h.leerDocumento(rel);return {revision:d.revision,texto:new TextDecoder().decode(d.datos)};},{id,rel});
  await ctx.setOffline(true);
  const press=q=>touch?q.tap():q.click(),canvas=e.locator("#lienzo-diseno-copia"),tree=e.getByRole("list",{name:"Componentes del layout"}),select=e.locator("#propiedad-layout-copia"),field=e.locator("#ancho-layout-copia"),form=e.locator("#editar-ancho-copia"),dlg=e.getByRole("dialog",{name:"Diseño de layouts"});
  async function abrir(){await press(e.locator("#abrir-diseno-copia"));await canvas.waitFor({state:"visible"});const ins=e.locator("#panel-inspector-copia");if(!await ins.evaluate(x=>x.open))await press(ins.locator("summary"));await press(tree.getByRole("button",{name:"Componente 1 · TextView",exact:true}));}
  const volver=()=>press(dlg.getByRole("button",{name:"Volver al código"}));
  const prop=async(k,v)=>{assert.ok(await select.locator('option[value="android:'+k+'"]').count(),k+" missing");await select.selectOption("android:"+k);assert.equal(await field.inputValue(),v);};
  const edit=async(v)=>{await field.fill(v);await press(form.locator("button[type=submit]"));};
  async function frame(xml){
    for(let attempt=0;attempt<100;attempt++){
    const exact=await e.evaluate(async({xml,manifest})=>{
      const c=document.querySelector("#lienzo-diseno-copia");if(!c||c.hidden||!c.width)return false;
      const {crearDisenoAndroid}=await import("./android-diseno/index.mjs"),render=await import("./vista-previa.js");
      const ref=document.createElement("canvas");ref.width=c.width;ref.height=c.height;ref.style.width=c.style.width;ref.style.height=c.style.height;
      crearDisenoAndroid(render).pintarLayout(ref,xml,{manifiesto:manifest,dimenes:{grande:"28sp"}});
      const a=c.getContext("2d").getImageData(0,0,c.width,c.height).data,b=ref.getContext("2d").getImageData(0,0,ref.width,ref.height).data;
      return a.length===b.length&&a.every((v,i)=>v===b[i])?c.toDataURL():null;
    },{xml,manifest});
    if(exact)return require("node:crypto").createHash("sha256").update(exact).digest("hex");
    await e.waitForTimeout(100);
    }
    throw Error("Canvas does not match canonical XML: "+xml);
  }
  await abrir();const inicial=await frame(layout);
  await prop("textSize","16sp");await edit("wrap_content");await e.locator("#estado-ancho-copia").getByText(/no es un valor válido/).waitFor();assert.equal(await e.locator("#texto").inputValue(),layout);
  await prop("textStyle","bold");await edit("italic|bold");
  const estilo=layout.replace('a:textStyle="bold"','a:textStyle="italic|bold"');
  await e.waitForFunction(x=>document.querySelector("#texto").value===x,estilo);const italic=await frame(estilo);assert.notEqual(italic,inicial);
  await prop("textSize","16sp");await edit("@dimen/grande");
  const grande=estilo.replace('a:textSize="16sp"','a:textSize="@dimen/grande"');
  await e.waitForFunction(x=>document.querySelector("#texto").value===x,grande);const grandeP=await frame(grande);assert.notEqual(grandeP,italic);
  await prop("visibility","visible");await edit("gone");
  const gone=grande.replace('a:visibility="visible"','a:visibility="gone"');
  await e.waitForFunction(x=>document.querySelector("#texto").value===x,gone);const goneP=await frame(gone);assert.notEqual(goneP,grandeP);
  assert.deepEqual(await foto(),{revision:0,texto:layout});
  await volver();await press(e.getByRole("button",{name:"Deshacer",exact:true}));assert.equal(await e.locator("#texto").inputValue(),grande);
  await abrir();assert.equal(await frame(grande),grandeP);await volver();
  await press(e.getByRole("button",{name:"Rehacer",exact:true}));assert.equal(await e.locator("#texto").inputValue(),gone);
  await abrir();assert.equal(await frame(gone),goneP);await volver();
  await press(e.locator("#guardar"));await e.waitForFunction(()=>document.querySelector("#estado").textContent.includes("Guardado"));
  assert.deepEqual(await foto(),{revision:1,texto:gone});assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
  console.log(JSON.stringify({touch,result:"PASS real inspector, invalid value, bold+italic, @dimen, GONE, exact canvas parity and undo/redo, save preserves unrelated attributes"}));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
