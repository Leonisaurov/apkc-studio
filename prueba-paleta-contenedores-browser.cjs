// Real UUID editor: explicitly create supported nested containers, never fake a layout.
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



  const ns="http://schemas.android.com/apk/res/android",rel="res/layout/main.xml",manifest='<manifest xmlns:android="'+ns+'" package="org.apkc.paleta"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>';
  const visible=[
    '<LinearLayout xmlns:android="'+ns+'" xmlns:custom="urn:studio:test" android:id="@+id/raiz" android:orientation="vertical" android:layout_width="match_parent" android:layout_height="match_parent" android:background="#ffffff">',
    '    <!-- intacto -->',
    '    <View android:id="@+id/lineal" android:layout_width="100dp" android:layout_height="20dp" android:background="#ff0000" custom:extra="A &amp; B"/>',
    '    <View android:id="@+id/marco" android:layout_width="100dp" android:layout_height="20dp" android:background="#00ff00"/>',
    '</LinearLayout>',""
  ].join("\n"),exacto=x=>"\uFEFF"+x.replaceAll("\n","\r\n"),base=exacto(visible);
  const afuera=[
    '    <LinearLayout',
    '        android:id="@+id/lineal2"',
    '        android:layout_width="160dp"',
    '        android:layout_height="96dp"',
    '        android:orientation="vertical">',
    '    </LinearLayout>'
  ].join("\n"),adentro=[
    '        <FrameLayout',
    '            android:id="@+id/marco2"',
    '            android:layout_width="160dp"',
    '            android:layout_height="96dp">',
    '        </FrameLayout>'
  ].join("\n"),boton=[
    '            <Button',
    '                android:id="@+id/boton"',
    '                android:layout_width="wrap_content"',
    '                android:layout_height="wrap_content"',
    '                android:text="Boton"/>'
  ].join("\n");
  const uno=visible.replace("</LinearLayout>",afuera+"\n</LinearLayout>"),dos=uno.replace("    </LinearLayout>",adentro+"\n    </LinearLayout>"),tres=dos.replace("        </FrameLayout>",boton+"\n        </FrameLayout>");
  const id=await p.evaluate(async({base,manifest,rel})=>{
    const {abrirRegistroNuevosV2Fixture}=await import("./registro-proyectos-v2-fixture.mjs"),{zipDelArbol}=await import("./proyecto.js");
    const enc=s=>new TextEncoder().encode(s);window.reg=abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:()=>true});
    return (await reg.crearDesdeZip(new Blob([zipDelArbol([["AndroidManifest.xml",enc(manifest)],[rel,enc(base)]])]),{nombre:"Contenedores fixture",api:34})).id;
  },{base,manifest,rel});
  const e=await ctx.newPage();e.on("pageerror",x=>errores.push(x.message));await e.goto(url+"editor-copia.html#"+id);
  const campo=e.locator("#texto"),canvas=e.locator("#lienzo-diseno-copia"),tree=e.getByRole("list",{name:"Componentes del layout"}),dlg=e.getByRole("dialog",{name:"Diseño de layouts"});
  await campo.waitFor();await e.locator("#archivos").selectOption(rel);await e.waitForFunction(x=>document.querySelector("#texto").value===x,visible);
  const foto=()=>p.evaluate(async({id,rel})=>{const h=(await reg.seleccionar(id,2)).host,d=await h.leerDocumento(rel);return {revision:d.revision,texto:new TextDecoder("utf-8",{ignoreBOM:true}).decode(d.datos)};},{id,rel});
  await ctx.setOffline(true);
  const press=q=>touch?q.tap():q.click(),sel=tree.locator('[aria-current="true"]'),paleta=e.locator("#tipo-componente-copia"),agregar=e.locator("#agregar-componente-copia button");
  await press(e.locator("#abrir-diseno-copia"));await canvas.waitFor({state:"visible"});
  if(!await e.locator("#panel-inspector-copia").evaluate(x=>x.open))await press(e.locator("#panel-inspector-copia summary"));
  await press(tree.getByRole("button",{name:"Raíz · LinearLayout · @+id/raiz",exact:true}));
  assert.deepEqual(await paleta.locator("option").evaluateAll(x=>x.map(o=>o.value)),["TextView","Button","EditText","ImageView","LinearLayout","FrameLayout"],"only supported new container types are offered");
  async function frame(xml){
    for(let attempt=0;attempt<100;attempt++){
      const result=await e.evaluate(async({xml,manifest})=>{
        const c=document.querySelector("#lienzo-diseno-copia");if(c.hidden||!c.width)return null;
        const {crearDisenoAndroid}=await import("./android-diseno/index.mjs"),render=await import("./vista-previa.js");
        const ref=document.createElement("canvas");
        crearDisenoAndroid(render).pintarLayout(ref,xml,{manifiesto:manifest});
        const a=c.getContext("2d").getImageData(0,0,c.width,c.height).data,b=ref.getContext("2d").getImageData(0,0,ref.width,ref.height).data;
        return a.length===b.length&&a.every((v,i)=>v===b[i])?c.toDataURL():null;
      },{xml,manifest});
      if(result)return require("node:crypto").createHash("sha256").update(result).digest("hex");
      await e.waitForTimeout(100);
    }
    throw Error("Canvas differs from expected XML");
  }
  const inicial=await frame(visible);
  async function insertar(tipo,esperado,etiqueta){
    await paleta.selectOption(tipo);await press(agregar);
    await e.locator("#estado-paleta-copia").getByText(tipo+" agregado al borrador",{exact:false}).waitFor();
    await tree.getByRole("button",{name:etiqueta,exact:true}).and(sel).waitFor();
    assert.equal(await sel.getAttribute("aria-label"),etiqueta);
    assert.equal(await campo.inputValue(),esperado);
    assert.equal(await e.locator("#contorno-diseno-copia").isVisible(),true);
    assert.deepEqual(await foto(),{revision:0,texto:base});
    return frame(esperado);
  }
  await insertar("LinearLayout",uno,"Componente 3 · LinearLayout · @+id/lineal2");
  assert.equal(await agregar.isEnabled(),true,"new empty container accepts children");
  await insertar("FrameLayout",dos,"Componente 3.1 · FrameLayout · @+id/marco2");
  assert.equal(await agregar.isEnabled(),true,"new nested container accepts children");
  const final=await insertar("Button",tres,"Componente 3.1.1 · Button · @+id/boton");
  assert.notEqual(final,inicial,"nested button must actually paint");
  assert.equal(await agregar.isDisabled(),true,"leaf does not accept children");
  await press(dlg.getByRole("button",{name:"Volver al código"}));
  const undo=e.getByRole("button",{name:"Deshacer",exact:true}),redo=e.getByRole("button",{name:"Rehacer",exact:true});
  for(const expected of [dos,uno,visible]){await press(undo);assert.equal(await campo.inputValue(),expected);}
  assert.equal(await undo.isDisabled(),true);
  for(const expected of [uno,dos,tres]){await press(redo);assert.equal(await campo.inputValue(),expected);}
  assert.equal(await redo.isDisabled(),true);
  assert.deepEqual(await foto(),{revision:0,texto:base});
  await press(e.locator("#guardar"));await e.waitForFunction(()=>document.querySelector("#estado").textContent.includes("Guardado"));
  assert.deepEqual(await foto(),{revision:1,texto:exacto(tres)});
  assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
  console.log(JSON.stringify({touch,result:"PASS new LinearLayout + nested FrameLayout + Button, exact XML and canvas, 3x undo/redo, unique ids, BOM/CRLF exact save"}));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
