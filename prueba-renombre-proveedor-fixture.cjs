const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath,stat}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
 const dist=await realpath(process.argv[2]),touch=!!process.env.APKC_PRUEBA_TACTIL;
 const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
 const server=createServer(async(req,res)=>{
  const path=new URL(req.url,"http://localhost").pathname,m=/^\/(legacy|fixture)\/(.*)$/.exec(path);
  if(!m)return res.writeHead(404).end();
  const [,modo,rel]=m,headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
  if(rel==="control.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Control diseño</title>");
  if(modo==="fixture"&&rel==="proveedor-editor-copia.mjs")return res.writeHead(200,{...headers,"Content-Type":"text/javascript"}).end('export {abrirProveedorEditorFixture as abrirProveedorEditorCopia} from "./proveedor-editor-copia-fixture.mjs";');
  let f=resolve(__dirname,rel);if(!f.startsWith(__dirname+sep))return res.writeHead(404).end();
  try{if(!(await stat(f)).isFile())throw Error();}catch{f=resolve(dist,rel);if(!f.startsWith(dist+sep))return res.writeHead(404).end();}
  try{const b=await readFile(f);res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]||"application/octet-stream"}).end(b);}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME});
  const ctx=await browser.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{viewport:{width:1366,height:900}});
  const root="http://127.0.0.1:"+server.address().port,legacy=root+"/legacy/",fixture=root+"/fixture/",externas=[],errores=[];
  await ctx.route("**/*",r=>r.request().url().startsWith(root+"/")?r.continue():(externas.push(r.request().url()),r.abort()));
  const control=await ctx.newPage();await control.goto(fixture+"control.html");
  const setup=await control.evaluate(async()=>{
    const {buildProject}=await import("./app.js"),{zipDelArbol}=await import("./proyecto.js"),enc=s=>new TextEncoder().encode(s);
    const reg=(await import("./registro-proyectos-v2-fixture.mjs")).abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:()=>true});
    const valores='\uFEFF<resources>\r\n<string name="titulo">Hola 😀</string>\r\n<string name="titulo_extra">Otro</string>\r\n<color name="fondo">#112233</color>\r\n<dimen name="ancho">24dp</dimen>\r\n<string-array name="lista"><item>@string/titulo</item></string-array>\r\n<plurals name="mensajes"><item quantity="one">Uno</item><item quantity="other">Otros</item></plurals>\r\n</resources>\r\n';
    const layout='<TextView xmlns:android="http://schemas.android.com/apk/res/android" android:layout_width="@dimen/ancho" android:layout_height="wrap_content" android:text="@string/titulo" android:background="@color/fondo"/>';
    const variante='<resources><string name="titulo">Hello</string><color name="fondo">#334455</color><dimen name="ancho">42dp</dimen></resources>';
    const referencias='<resources><item type="array" name="alias">@array/lista</item><item type="plurals" name="alias_plural">@plurals/mensajes</item></resources>';
    const rutas={valores:"res/values/refactor.xml",layout:"res/layout/refactor.xml",variante:"res/values-en/refactor.xml",referencias:"res/values/alias_refactor.xml",otro:"res/values/otro_refactor.xml"};
    const crear=async(nombre,modo,manifestRef=false)=>{
      const {files}=buildProject({name:nombre,package:"com.ejemplo.renombre",template:"hola",minsdk:"21",targetsdk:"34"});
      delete files[".gitignore"];files[rutas.valores]=valores;files[rutas.layout]=layout;files[rutas.variante]=variante;files[rutas.referencias]=referencias;
      files[rutas.otro]='<resources><string name="separado">Otro</string></resources>';
      if(manifestRef){
        files["AndroidManifest.xml"]=files["AndroidManifest.xml"].replace(/android:label="[^"]*"/,'android:label="@string/titulo"');
        files["src/com/ejemplo/renombre/Indicador.java"]="package com.ejemplo.renombre; class Indicador { int color = R.color.fondo; }";
      }
      const zip=new Blob([zipDelArbol(Object.entries(files).map(([r,v])=>[r,enc(v)]))]);
      return modo==="fixture"?await reg.crearDesdeZip(zip,{nombre,api:34}):(await (await import("./proyecto-editable-opfs.mjs")).importarProyectoEditableZip(zip,{nombre,api:34})).identidad;
    };
    const a=await crear("Renombre A","fixture"),b=await crear("Renombre B","fixture",true),l=await crear("Renombre legacy","legacy");
    window.host=(await reg.seleccionar(a.id,2)).host;window.hostB=(await reg.seleccionar(b.id,2)).host;
    return {a,b,l,rutas,valores,layout,variante,referencias,manifestB:new TextDecoder().decode((await hostB.leerDocumento("AndroidManifest.xml")).datos)};
  });
  assert.match(setup.manifestB,/@string\/titulo/);
  const abrir=async(base,id)=>{const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(base+"editor-copia.html#"+id);await p.locator("#texto").waitFor({state:"visible"});return p;};
  const a=await abrir(fixture,setup.a.id),b=await abrir(fixture,setup.b.id),l=await abrir(legacy,setup.l.id);
  const press=q=>touch?q.tap():q.click(),texto=p=>p.locator("#texto"),selector=p=>p.locator("#archivos"),dlg=p=>p.locator("#dialogo-renombre-copia");
  async function elegir(p,r){await selector(p).selectOption(r);await p.waitForFunction(r=>document.querySelector("#archivos").value===r&&!document.querySelector("#texto").hidden&&!document.querySelector("#archivos").disabled,r);}
  async function preparar(p,tipo,anterior,nuevo){
    if(!await dlg(p).isVisible())await press(p.locator("#renombrar-recurso-copia"));
    await dlg(p).waitFor({state:"visible"});
    await p.locator("#tipo-renombre-copia").selectOption(tipo);await p.locator("#anterior-renombre-copia").fill(anterior);await p.locator("#nuevo-renombre-copia").fill(nuevo);
    await press(p.locator("#revisar-renombre-copia"));
  }
  async function plan(p,tipo,anterior,nuevo,n,archivos){
    await preparar(p,tipo,anterior,nuevo);
    await p.locator("#estado-renombre-copia").filter({hasText:n+" cambios en "+archivos+" archivos"}).waitFor();
    await p.locator("#preview-renombre-copia").waitFor({state:"visible"});
    assert.equal(await p.locator("#cambios-renombre-copia li").count(),archivos);
  }
  const leer=async (ruta,otro=false)=>control.evaluate(async({ruta,otro})=>{
    const x=await (otro?hostB:host).leerDocumento(ruta);return {revision:x.revision,texto:new TextDecoder("utf-8",{ignoreBOM:true}).decode(x.datos)};
  },{ruta,otro});
  const original=setup.valores.replace(/^\uFEFF/,"").replaceAll("\r\n","\n");
  await ctx.setOffline(true);await elegir(a,setup.rutas.valores);
  await texto(a).fill(original.replace("Hola","Borrador"));
  assert.equal(await a.locator("#renombrar-recurso-copia").isDisabled(),true);
  await press(a.getByRole("button",{name:"Descartar mi borrador",exact:true}));await a.waitForFunction(()=>!document.querySelector("#renombrar-recurso-copia").disabled);
  // All five supported literal types use the same bounded parser and draft batch.
  for(const [tipo,de,al,n,archivos] of [["string","titulo","encabezado",4,3],["color","fondo","superficie",3,3],["dimen","ancho","medida",3,3],["array","lista","coleccion",2,2],["plurals","mensajes","avisos",2,2]]){
    await plan(a,tipo,de,al,n,archivos);
    assert.equal(await texto(a).inputValue(),original);
    await press(a.locator("#aplicar-renombre-copia"));await dlg(a).waitFor({state:"hidden"});
    assert.match(await texto(a).inputValue(),new RegExp('name="'+al+'"'));
    assert.deepEqual(await leer(setup.rutas.valores),{revision:0,texto:setup.valores});
    assert.deepEqual(await leer(setup.rutas.layout),{revision:0,texto:setup.layout});
    assert.deepEqual(await leer(setup.rutas.variante),{revision:0,texto:setup.variante});
    assert.deepEqual(await leer(setup.rutas.referencias),{revision:0,texto:setup.referencias});
    if(tipo==="string"){
      await elegir(a,setup.rutas.layout);assert.match(await texto(a).inputValue(),/@string\/encabezado/);
      await elegir(a,setup.rutas.variante);assert.match(await texto(a).inputValue(),/name="encabezado"/);
      await elegir(a,setup.rutas.valores);assert.match(await texto(a).inputValue(),/name="titulo_extra"/);
    }
    assert.equal(await a.locator("#exportar-copia").isDisabled(),true);
    await press(a.locator("#deshacer-lote-copia"));assert.equal(await texto(a).inputValue(),original);
    await a.waitForFunction(()=>!document.querySelector("#renombrar-recurso-copia").disabled);
  }
  // Cancel after preview is reversible; no disk or draft mutation.
  await plan(a,"string","titulo","encabezado",4,3);
  await press(a.locator("#cerrar-renombre-copia"));await dlg(a).waitFor({state:"hidden"});
  assert.equal(await texto(a).inputValue(),original);
  // A destination collision and Java lexical reference block the whole plan.
  await preparar(a,"string","titulo","titulo_extra");
  await a.locator("#estado-renombre-copia").filter({hasText:/ya está declarado/}).waitFor();
  assert.equal(await a.locator("#preview-renombre-copia").isHidden(),true);await press(a.locator("#cerrar-renombre-copia"));
  // An unedited XML file's same-byte commit changes the immutable catalogue.
  await plan(a,"string","titulo","encabezado",4,3);
  await control.evaluate(async r=>{
    const f=await host.leerDocumento(r);
    const op=await host.prepararEdicion({revision:f.revision,documento:f.documento,ruta:f.ruta,blob:f.blob,antes:f.datos,datos:f.datos,blobNuevo:crypto.randomUUID()});
    if((await host.confirmar(op)).estado!=="confirmado")throw Error("CAS no confirmado");
  },setup.rutas.otro);
  await press(a.locator("#aplicar-renombre-copia"));
  await a.locator("#estado-renombre-copia").filter({hasText:"No se cambió ningún borrador."}).waitFor();
  assert.equal(await texto(a).inputValue(),original);assert.equal(await a.locator("#guardar").isDisabled(),true);
  await press(a.locator("#cerrar-renombre-copia"));
  // The new plan at current revision can be previewed; a pending lease
  // cancellation must not create drafts when the lease becomes available.
  await plan(a,"string","titulo","encabezado",4,3);
  await control.evaluate(async id=>{
    window.retenido=new Promise(r=>window.soltarLease=r);
    await new Promise((res,rej)=>navigator.locks.request("fixture-v2:catalogo:"+id,()=>{res();return retenido;}).catch(rej));
  },setup.a.id);
  await press(a.locator("#aplicar-renombre-copia"));
  await control.waitForFunction(async id=>(await navigator.locks.query()).pending.some(x=>x.name==="fixture-v2:catalogo:"+id),setup.a.id);
  await press(a.locator("#cerrar-renombre-copia"));await dlg(a).waitFor({state:"hidden"});
  await control.evaluate(()=>soltarLease());
  await control.waitForFunction(async id=>!(await navigator.locks.query()).held.some(x=>x.name==="fixture-v2:catalogo:"+id),setup.a.id);
  assert.equal(await texto(a).inputValue(),original);assert.equal(await a.locator("#guardar").isDisabled(),true);
  assert.deepEqual(await leer(setup.rutas.valores),{revision:1,texto:setup.valores});
  // Individual explicit saves use the existing per-document CAS; no claim of
  // atomic persistence for this multi-file draft operation.
  await plan(a,"string","titulo","encabezado",4,3);
  await press(a.locator("#aplicar-renombre-copia"));await dlg(a).waitFor({state:"hidden"});
  for(const r of [setup.rutas.valores,setup.rutas.layout,setup.rutas.variante]){
    await elegir(a,r);await press(a.locator("#guardar"));
    await a.getByText("Guardado.",{exact:true}).waitFor();
  }
  assert.equal((await leer(setup.rutas.valores)).texto,setup.valores.replace('name="titulo"','name="encabezado"').replace('@string/titulo','@string/encabezado'));
  assert.equal((await leer(setup.rutas.layout)).texto,setup.layout.replace('@string/titulo','@string/encabezado'));
  assert.equal((await leer(setup.rutas.variante)).texto,setup.variante.replace('name="titulo"','name="encabezado"'));
  assert.equal((await leer(setup.rutas.valores)).revision,4);
  assert.deepEqual(await leer(setup.rutas.valores,true),{revision:0,texto:setup.valores});
  // Another project's manifest reference is visible in its own plan and
  // cannot become a draft because this provider does not allow manifest writes.
  await elegir(b,setup.rutas.valores);await preparar(b,"string","titulo","encabezado");
  await b.locator("#estado-renombre-copia").filter({hasText:/manifiesto de sólo lectura/}).waitFor();
  assert.equal(await b.locator("#preview-renombre-copia").isHidden(),true);await press(b.locator("#cerrar-renombre-copia"));
  assert.deepEqual(await leer("AndroidManifest.xml",true),{revision:0,texto:setup.manifestB});
  await preparar(b,"color","fondo","superficie");
  await b.locator("#estado-renombre-copia").filter({hasText:/Posible referencia de código/}).waitFor();
  assert.equal(await b.locator("#preview-renombre-copia").isHidden(),true);
  await press(b.locator("#cerrar-renombre-copia"));
  // OPFS uses the unchanged canonical shared lock.
  await elegir(l,setup.rutas.valores);await plan(l,"string","titulo","encabezado",4,3);
  await press(l.locator("#aplicar-renombre-copia"));await dlg(l).waitFor({state:"hidden"});
  assert.match(await texto(l).inputValue(),/name="encabezado"/);
  await press(l.locator("#deshacer-lote-copia"));assert.equal(await texto(l).inputValue(),original);
  assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
  console.log("PASS A3",touch?"touch":"desktop","renombre XML 5 tipos, UUID, BOM/CRLF, cancelar/undo, mismo-byte CAS, lease cancelado, manifest/Java veto, explicit CAS saves, OPFS");
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
