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
    const layoutRel="res/layout/estructura.xml", otroRel="res/values/estructura.xml";
    const layout='\uFEFF'+[
      '<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android" android:id="@+id/raiz" android:orientation="vertical" android:layout_width="match_parent" android:layout_height="match_parent">',
      '    <!-- comentario intacto -->',
      '    <TextView android:id="@+id/primero" android:layout_width="100dp" android:layout_height="60dp" android:text="Texto"/>',
      '    <Button android:id="@+id/segundo" android:layout_width="100dp" android:layout_height="60dp" android:text="Botón"/>',
      '    <FrameLayout android:id="@+id/interior" android:layout_width="100dp" android:layout_height="100dp"/>',
      '</LinearLayout>',""
    ].join("\r\n");
    const crear=async(nombre,modo)=>{
      const {files}=buildProject({name:nombre,package:"com.ejemplo.estructura",template:"hola",minsdk:"21",targetsdk:"34"});
      delete files[".gitignore"];files[layoutRel]=layout;files[otroRel]='<resources><string name="prueba">Otro</string></resources>';
      const zip=new Blob([zipDelArbol(Object.entries(files).map(([r,v])=>[r,enc(v)]))]);
      return modo==="fixture"?await reg.crearDesdeZip(zip,{nombre,api:34}):(await (await import("./proyecto-editable-opfs.mjs")).importarProyectoEditableZip(zip,{nombre,api:34})).identidad;
    };
    const a=await crear("Estructura A","fixture"),b=await crear("Estructura B","fixture"),l=await crear("Estructura legacy","legacy");
    window.host=(await reg.seleccionar(a.id,2)).host;window.hostB=(await reg.seleccionar(b.id,2)).host;
    const {abrirDocumentosSnapshotFixture}=await import("./documentos-snapshot-fixture.mjs");
    window.peer=(otro=false)=>abrirDocumentosSnapshotFixture({version:2,identidad:otro?b:a,host:otro?hostB:host,programar:()=>1,cancelar:()=>{}});
    return {a,b,l,layoutRel,otroRel,layout};
  });
  const abrir=async(base,id)=>{const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(base+"editor-copia.html#"+id);await p.locator("#texto").waitFor({state:"visible"});return p;};
  const a=await abrir(fixture,setup.a.id),b=await abrir(fixture,setup.b.id),l=await abrir(legacy,setup.l.id);
  const press=q=>touch?q.tap():q.click(),texto=p=>p.locator("#texto"),selector=p=>p.locator("#archivos"),dlg=p=>p.getByRole("dialog",{name:"Diseño de layouts"}),lista=p=>p.getByRole("list",{name:"Componentes del layout"}),sel=p=>lista(p).locator('[aria-current="true"]');
  const original=setup.layout.replace(/^\uFEFF/,"").replaceAll("\r\n","\n");
  async function elegir(p,r){await selector(p).selectOption(r);await p.waitForFunction(r=>document.querySelector("#archivos").value===r&&!document.querySelector("#texto").hidden&&!document.querySelector("#archivos").disabled,r);}
  async function diseno(p){
    await press(p.locator("#abrir-diseno-copia"));await dlg(p).waitFor();
    await p.locator("#layout-copia").selectOption(setup.layoutRel);
    await p.locator("#lienzo-diseno-copia").waitFor({state:"visible"});
    const ins=p.locator("#panel-inspector-copia");if(!await ins.evaluate(x=>x.open))await press(ins.locator("summary"));
    await lista(p).getByRole("button",{name:/Raíz/}).waitFor();
  }
  async function elegirNodo(p,n){await press(lista(p).getByRole("button",{name:n,exact:true}));}
  const volver=p=>press(dlg(p).getByRole("button",{name:"Volver al código"}));
  const leer=async (ruta,otro=false)=>control.evaluate(async({ruta,otro})=>{
    const x=await (otro?hostB:host).leerDocumento(ruta);return {revision:x.revision,texto:new TextDecoder("utf-8",{ignoreBOM:true}).decode(x.datos)};
  },{ruta,otro});
  const esperarAviso=(p,s)=>p.locator("#estado-paleta-copia").filter({hasText:s}).waitFor();
  await ctx.setOffline(true);
  await elegir(a,setup.layoutRel);await diseno(a);
  await elegirNodo(a,"Componente 1 · TextView · @+id/primero");
  assert.equal(await a.locator("#agregar-componente-copia button").isDisabled(),true);
  await elegirNodo(a,"Componente 3 · FrameLayout · @+id/interior");
  await a.locator("#tipo-componente-copia").selectOption("EditText");
  await press(a.locator("#agregar-componente-copia button"));
  await esperarAviso(a,"EditText agregado al borrador");
  await sel(a).filter({hasText:"EditText"}).waitFor();
  assert.match(await sel(a).getAttribute("aria-label"),/^Componente 3\.1 · EditText · @\+id\//);
  const agregado=await texto(a).inputValue();assert.match(agregado,/<FrameLayout[^>]*>\n\s*<EditText[\s\S]*?<\/FrameLayout>/);
  assert.deepEqual(await leer(setup.layoutRel),{revision:0,texto:setup.layout});
  // Nested removal is explicit; cancellation must not mutate.
  await elegirNodo(a,"Componente 3 · FrameLayout · @+id/interior");
  await press(a.locator("#pedir-quitar-componente-copia"));
  await a.locator("#confirmar-quitar-componente-copia").waitFor();
  await press(a.locator("#cancelar-quitar-copia"));
  assert.equal(await texto(a).inputValue(),agregado);
  await press(a.locator("#pedir-quitar-componente-copia"));await press(a.locator("#confirmar-quitar-copia"));
  await esperarAviso(a,"Componente quitado del borrador");
  await lista(a).getByRole("button",{name:/FrameLayout · @\+id\/interior/}).waitFor({state:"hidden"});
  assert(!((await texto(a).inputValue()).includes("@+id/interior")));
  await volver(a);await press(a.getByRole("button",{name:"Deshacer",exact:true}));
  assert.equal(await texto(a).inputValue(),agregado);
  await press(a.getByRole("button",{name:"Deshacer",exact:true}));assert.equal(await texto(a).inputValue(),original);
  await press(a.getByRole("button",{name:"Rehacer",exact:true}));assert.equal(await texto(a).inputValue(),agregado);
  // Reorder siblings via canonical arrow controls in desktop and touch.
  await diseno(a);await elegirNodo(a,"Componente 2 · Button · @+id/segundo");
  await press(a.locator("#subir-componente-copia"));await esperarAviso(a,"Orden cambiado en el borrador");
  await lista(a).locator('[aria-current="true"][aria-label^="Componente 1 · Button"]').waitFor();
  assert.match(await sel(a).getAttribute("aria-label"),/^Componente 1 · Button/);
  const reordenado=await texto(a).inputValue();assert(reordenado.indexOf("@+id/segundo")<reordenado.indexOf("@+id/primero"));
  if(!touch){
    const origen=lista(a).getByRole("button",{name:"Componente 2 · TextView · @+id/primero",exact:true});
    const destino=lista(a).getByRole("button",{name:"Componente 1 · Button · @+id/segundo",exact:true});
    assert.equal(await origen.getAttribute("draggable"),"true");
    const dt=await a.evaluateHandle(()=>{const d=new DataTransfer();d.setData("application/x-apkc-studio-orden","local");return d;});
    await destino.dispatchEvent("drop",{dataTransfer:dt});await dt.dispose();
    assert.equal(await texto(a).inputValue(),reordenado);
    await origen.dragTo(destino,{targetPosition:{x:40,y:8}});
    await lista(a).locator('[aria-current="true"][aria-label^="Componente 1 · TextView"]').waitFor();
    assert.equal(await texto(a).inputValue(),agregado);
    await press(a.locator("#bajar-componente-copia"));await lista(a).locator('[aria-current="true"][aria-label^="Componente 2 · TextView"]').waitFor();
    assert.equal(await texto(a).inputValue(),reordenado);
  }
  await elegirNodo(a,"Raíz · LinearLayout · @+id/raiz");
  await a.locator("#tipo-raiz-copia").selectOption("FrameLayout");
  await press(a.locator("#cambiar-raiz-copia button"));await esperarAviso(a,"Contenedor raíz cambiado");
  await lista(a).locator('[aria-current="true"][aria-label^="Raíz · FrameLayout"]').waitFor();
  const final=await texto(a).inputValue();
  assert.match(final,/<FrameLayout[^>]*@\+id\/raiz/);assert.match(final,/<\/FrameLayout>\n$/);
  assert(!final.includes('android:orientation="vertical"'));assert(final.includes("comentario intacto"));
  assert.deepEqual(await leer(setup.layoutRel),{revision:0,texto:setup.layout});
  await volver(a);await press(a.locator("#guardar"));await a.getByText("Guardado.",{exact:true}).waitFor();
  assert.deepEqual(await leer(setup.layoutRel),{revision:1,texto:"\uFEFF"+final.replaceAll("\n","\r\n")});
  assert.deepEqual(await leer(setup.layoutRel,true),{revision:0,texto:setup.layout});
  console.log("structure operations saved exact");
  // A peer commit of unchanged bytes in another resource invalidates a
  // stale structural action from the last valid frame (no broadcast needed).
  await elegir(b,setup.layoutRel);await diseno(b);await elegirNodo(b,"Componente 3 · FrameLayout · @+id/interior");
  await b.locator("#tipo-componente-copia").selectOption("Button");
  console.log("B ready before queued lease");
  await control.evaluate(async id=>{
    window.retenido=new Promise(r=>window.soltarLease=r);
    await new Promise((res,rej)=>navigator.locks.request("fixture-v2:catalogo:"+id,()=>{res();return retenido;}).catch(rej));
  },setup.b.id);
  console.log("B lease held");
  await press(b.locator("#agregar-componente-copia button"));
  console.log("B action pressed");
  await control.waitForFunction(async id=>(await navigator.locks.query()).pending.some(x=>x.name==="fixture-v2:catalogo:"+id),setup.b.id);
  console.log("B queued");
  await volver(b);
  console.log("B dialog closed");
  await control.evaluate(()=>soltarLease());
  await control.waitForFunction(async id=>!(await navigator.locks.query()).held.some(x=>x.name==="fixture-v2:catalogo:"+id),setup.b.id);
  assert.equal(await texto(b).inputValue(),original);
  console.log("B cancelled lease");
  await diseno(b);await elegirNodo(b,"Componente 3 · FrameLayout · @+id/interior");
  await b.locator("#tipo-componente-copia").selectOption("Button");
  await control.evaluate(async r=>{
    const f=await hostB.leerDocumento(r);
    const op=await hostB.prepararEdicion({revision:f.revision,documento:f.documento,ruta:f.ruta,blob:f.blob,antes:f.datos,datos:f.datos,blobNuevo:crypto.randomUUID()});
    if((await hostB.confirmar(op)).estado!=="confirmado")throw Error("No CAS");
  },setup.otroRel);
  await press(b.locator("#agregar-componente-copia button"));
  await b.locator("#estado-paleta-copia").filter({hasText:/revisión guardada cambió/}).waitFor();
  assert.equal(await texto(b).inputValue(),original);
  assert.deepEqual(await leer(setup.layoutRel,true),{revision:1,texto:setup.layout});
  await volver(b);
  console.log("B stale verified");
  // Disjoint merge: another window edits an earlier line while this modal
  // inserts a child. The existing DocumentStore merge must be preserved and
  // its visible code refreshed before any further structural mutation.
  await diseno(b);await elegirNodo(b,"Componente 3 · FrameLayout · @+id/interior");
  await b.locator("#tipo-componente-copia").selectOption("EditText");
  await press(b.locator("#agregar-componente-copia button"));await esperarAviso(b,"EditText agregado al borrador");
  const disjunto=await control.evaluate(async({id,r})=>{
    const d=peer(true),ruta="/proyectos/"+id+"/"+r;
    await d.abrirRuta(ruta);const nuevo=d.estado(ruta).texto.replace('android:text="Texto"','android:text="Remoto"');
    d.cambiarTexto(ruta,nuevo);const x=await d.guardar(ruta);return {nuevo,x};
  },{id:setup.b.id,r:setup.layoutRel});
  assert.equal(disjunto.x.ok,true);
  await b.waitForFunction(()=>document.querySelector("#texto").value.includes('android:text="Remoto"'));
  assert((await texto(b).inputValue()).includes("@+id/entrada"));
  await elegirNodo(b,"Raíz · LinearLayout · @+id/raiz");
  await b.locator("#tipo-componente-copia").selectOption("TextView");
  await press(b.locator("#agregar-componente-copia button"));await esperarAviso(b,"TextView agregado al borrador");
  assert((await texto(b).inputValue()).includes('android:text="Remoto"'));
  assert.deepEqual(await leer(setup.layoutRel,true),{revision:2,texto:disjunto.nuevo});
  await volver(b);
  console.log("B disjoint merge kept in visible source and next mutation");
  // Actual same-UUID DocumentStore conflict: another window writes after a
  // structural draft. No further structure actions may modify that draft.
  await diseno(a);
  console.log("A reopening design for conflict");
  await elegirNodo(a,"Raíz · FrameLayout · @+id/raiz");
  await a.locator("#tipo-componente-copia").selectOption("TextView");
  await press(a.locator("#agregar-componente-copia button"));await esperarAviso(a,"TextView agregado al borrador");
  const borrador=await texto(a).inputValue();
  console.log("A conflicting draft ready");
  const remoto=await control.evaluate(async({r,final,id})=>{
    const d=await peer(),ruta="/proyectos/"+id+"/"+r;
    let fase="abrirRuta";
    return Promise.race([(async()=>{
      await d.abrirRuta(ruta);fase="cambiar";
      const nuevo="\uFEFF"+final.replace("\n</FrameLayout>","\n    <Button android:id=\"@+id/remoto\" android:layout_width=\"wrap_content\" android:layout_height=\"wrap_content\"/>\n</FrameLayout>").replaceAll("\n","\r\n");
      d.cambiarTexto(ruta,nuevo);fase="guardar";
      const x=await d.guardar(ruta);return {nuevo,x};
    })(),new Promise((_,rej)=>setTimeout(()=>rej(Error("Peer timeout "+fase)),10000))]);
  },{r:setup.layoutRel,final,id:setup.a.id});
  console.log("A remote commit received");
  assert.equal(remoto.x.ok,true);
  await a.locator("#estado-diseno-copia").filter({hasText:/Resuelve el conflicto/}).waitFor();
  assert.equal(await a.locator("#lienzo-diseno-copia").isHidden(),true);
  await a.locator("#agregar-componente-copia").evaluate(f=>f.requestSubmit());
  assert.equal(await texto(a).inputValue(),borrador);
  assert.deepEqual(await leer(setup.layoutRel),{revision:2,texto:remoto.nuevo});
  // Legacy uses same mutators without asynchronous fixture lease.
  await elegir(l,setup.layoutRel);await diseno(l);await elegirNodo(l,"Componente 3 · FrameLayout · @+id/interior");
  await l.locator("#tipo-componente-copia").selectOption("EditText");
  await press(l.locator("#agregar-componente-copia button"));await esperarAviso(l,"EditText agregado al borrador");
  assert.equal(await texto(l).inputValue(),agregado);
  await volver(l);await press(l.getByRole("button",{name:"Deshacer",exact:true}));assert.equal(await texto(l).inputValue(),original);
  assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
  console.log("PASS A3",touch?"touch":"desktop","structure insert/remove/reorder/root; undo/redo; exact save; stale revision and conflict veto; legacy");
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
