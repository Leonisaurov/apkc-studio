const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath,stat}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
 const dist=await realpath(process.argv[2]),touch=!!process.env.APKC_PRUEBA_TACTIL,medidas=process.env.APKC_LAYOUTPARAMS_FIXTURE==="1";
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
  await ctx.addInitScript(()=>{
    const textos=new WeakMap(),p=CanvasRenderingContext2D.prototype,fill=p.fillText,draw=p.drawImage;
    p.fillText=function(s,...args){if(!textos.has(this.canvas))textos.set(this.canvas,[]);textos.get(this.canvas).push(s);return fill.call(this,s,...args);};
    p.drawImage=function(imagen,...args){if(this.canvas.id==="lienzo-diseno-copia"){this.canvas.textosPrueba=textos.get(imagen)??[];textos.delete(imagen);}return draw.call(this,imagen,...args);};
  });
  const control=await ctx.newPage();await control.goto(fixture+"control.html");
  const setup=await control.evaluate(async medidas=>{
    const {buildProject}=await import("./app.js"),{zipDelArbol}=await import("./proyecto.js");
    const enc=s=>new TextEncoder().encode(s),layoutRel="res/layout/prueba.xml",valuesRel="res/values/prueba.xml";
    const valores=(fondo,titulo)=>'<resources><color name="fondo">'+fondo+'</color><string name="titulo">'+titulo+'</string>'
      +'<style name="Base"><item name="android:layoutDirection">rtl</item><item name="android:layout_marginLeft">4dp</item><item name="android:paddingStart">0dp</item><item name="android:paddingEnd">6dp</item></style>'
      +'<style name="Base.Title">'+(medidas?'<item name="android:layout_width">240dp</item><item name="android:layout_height">60dp</item>':'')+'<item name="android:layout_marginEnd">'+(titulo==="Borrador A"?"19dp":"9dp")+'</item></style></resources>';
    const layout='<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android" android:orientation="vertical" android:layout_width="match_parent" android:layout_height="match_parent" android:background="#ffffff">\n'
      +'<View android:id="@+id/color" android:layout_width="100dp" android:layout_height="60dp" android:background="@color/fondo"/>\n'
      +'<ImageView android:id="@+id/imagen" android:layout_width="40dp" android:layout_height="40dp" android:scaleType="fitXY" android:src="@drawable/muestra"/>\n'
      +'<TextView android:id="@+id/titulo" style="@style/Base.Title" ' +(medidas?'android:background="#f0e0ff"':'android:layout_width="240dp" android:layout_height="60dp"')+' android:paddingEnd="14dp" android:textSize="16sp" android:textColor="#000000" android:text="@string/titulo"/>\n</LinearLayout>\n';
    async function png(color){const c=document.createElement("canvas");c.width=c.height=4;const x=c.getContext("2d");x.fillStyle=color;x.fillRect(0,0,4,4);return new Uint8Array(await (await new Promise(r=>c.toBlob(r,"image/png"))).arrayBuffer());}
    const verde=await png("#00ff00"),azul=await png("#0000ff"),rojo=await png("#ff0000");window.rojo=rojo;
    const reg=(await import("./registro-proyectos-v2-fixture.mjs")).abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:()=>true});window.reg=reg;
    async function crear(nombre,modo,fondo,imagen){
      const {files}=buildProject({name:nombre,package:"com.ejemplo.diseno",template:"hola",minsdk:"21",targetsdk:"34"});delete files[".gitignore"];
      files["AndroidManifest.xml"]=files["AndroidManifest.xml"].replace("<application ",'<application android:supportsRtl="'+(nombre==="Diseño B"?"false":"true")+'" ');
      files[layoutRel]=layout;files[valuesRel]=valores(fondo,nombre);
      const entradas=Object.entries(files).map(([r,v])=>[r,enc(v)]);entradas.push(["res/drawable/muestra.png",imagen]);
      const zip=new Blob([zipDelArbol(entradas)]);
      const identidad=modo==="fixture"?await reg.crearDesdeZip(zip,{nombre,api:34}):(await (await import("./proyecto-editable-opfs.mjs")).importarProyectoEditableZip(zip,{nombre,api:34})).identidad;
      return {identidad,manifest:files["AndroidManifest.xml"],valores:files[valuesRel]};
    }
    const a=await crear("Diseño A","fixture","#008800",verde),b=await crear("Diseño B","fixture","#bb4400",azul),
      l=await crear("Diseño legacy","legacy","#112233",azul);
    window.host=(await reg.seleccionar(a.identidad.id,2)).host;window.abrirDocumentosSnapshotFixture=(await import("./documentos-snapshot-fixture.mjs")).abrirDocumentosSnapshotFixture;
    return {a,b,l,layout,layoutRel,valuesRel,draft:valores("#4400bb","Borrador A")};
  },medidas);
  // The opt-in actual provider exposes the same verified snapshot contract
  // to the reader. Assert the exact manifest, revision and negative UUID.
  const probe=await ctx.newPage();await probe.goto(fixture+"control.html");
  const verificado=await probe.evaluate(async({id,ajeno})=>{
    const p=await (await import("./proveedor-editor-copia-fixture.mjs")).abrirProveedorEditorFixture(id);
    const v=await p.archivos.capturarDiseno(),manifiesto=await v.leer(p.archivos.ruta("AndroidManifest.xml"));
    let rechazo=false;try{await v.leer("/proyectos/"+ajeno+"/AndroidManifest.xml");}catch{rechazo=true;}
    return {id:v.proyecto,revision:v.revision,manifiesto,rechazo,vigente:await v.sigueVigente()};
  },{id:setup.b.identidad.id,ajeno:setup.a.identidad.id});
  assert.deepEqual(verificado,{id:setup.b.identidad.id,revision:0,manifiesto:setup.b.manifest,rechazo:true,vigente:true});
  await probe.close();
  const abrir=async(base,id)=>{const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(base+"editor-copia.html#"+id);await p.locator("#texto").waitFor({state:"visible"});return p;};
  const a=await abrir(fixture,setup.a.identidad.id),b=await abrir(fixture,setup.b.identidad.id),l=await abrir(legacy,setup.l.identidad.id);
  const press=async q=>touch?q.tap():q.click(),texto=p=>p.locator("#texto"),selector=p=>p.locator("#archivos"),estado=p=>p.locator("#estado-diseno-copia"),canvas=p=>p.locator("#lienzo-diseno-copia"),dlg=p=>p.getByRole("dialog",{name:"Diseño de layouts"});
  const pixel=(p,x,y)=>canvas(p).evaluate((c,{x,y})=>[...c.getContext("2d").getImageData(Math.round(x*c.width/360),Math.round(y*c.height/640),1,1).data],{x,y});
  async function elegir(p,r){await selector(p).selectOption(r);await p.waitForFunction(r=>document.querySelector("#archivos").value===r&&!document.querySelector("#texto").hidden&&!document.querySelector("#archivos").disabled,r);}
  async function abrirDiseno(p){
    await press(p.locator("#abrir-diseno-copia"));await dlg(p).waitFor({state:"visible"});
    await p.locator("#layout-copia").selectOption(setup.layoutRel);await canvas(p).waitFor({state:"visible"});
  }
  async function color(p,x,y,v){await p.waitForFunction(({x,y,v})=>{const c=document.querySelector("#lienzo-diseno-copia");if(!c.width)return false;const a=c.getContext("2d").getImageData(Math.round(x*c.width/360),Math.round(y*c.height/640),1,1).data;return v.every((n,i)=>a[i]===n);},{x,y,v});}
  // El título estilado vive de y100 a y160 (los dos controles previos
  // ocupan 60/40dp). El texto negro sobre blanco mide el origen efectivo
  // sin depender de un objeto interno del proveedor.
  async function tintaEstilo(p,x){
    await p.waitForFunction(x=>{
      const c=document.querySelector("#lienzo-diseno-copia");
      if(!c.width)return false;
      const y=Math.round(100*c.height/640),h=Math.round(60*c.height/640);
      const d=c.getContext("2d").getImageData(0,y,c.width,h).data;
      let izq=c.width;
      for(let j=0;j<h;j++)for(let i=0;i<c.width;i++){
        const k=(j*c.width+i)*4;if(d[k]<90&&d[k+1]<90&&d[k+2]<90)izq=Math.min(izq,i);
      }
      return Math.abs(Math.round(izq*360/c.width)-x)<=2;
    },x);
    assert.match(await estado(p).textContent(),/Geometría de estilos propios/);
  }
  async function ancho(p){
    const ins=p.locator("#panel-inspector-copia");if(!await ins.evaluate(x=>x.open))await press(ins.locator("summary"));
    await press(p.getByRole("list",{name:"Componentes del layout"}).getByRole("button",{name:/Componente 1 · View/}));
    await p.locator("#propiedad-layout-copia").selectOption("android:layout_width");
    await p.waitForFunction(()=>!document.querySelector("#editar-ancho-copia button").disabled);
  }
  const volver=p=>dlg(p).getByRole("button",{name:"Volver al código"});
  const leer=async ruta=>control.evaluate(async ruta=>{const x=await host.leerDocumento(ruta);return {...x,datos:[...x.datos]};},ruta);
  // Draft values remain in the same DocumentStore; opening a different layout
  // must not consult disk in place of the draft.
  await elegir(a,setup.valuesRel);await texto(a).fill(setup.draft);await elegir(a,setup.layoutRel);
  await ctx.setOffline(true);
  await abrirDiseno(a);await color(a,20,30,[68,0,187,255]);await color(a,20,80,[0,255,0,255]);await tintaEstilo(a,34);
  assert((await canvas(a).evaluate(c=>c.textosPrueba)).includes("Borrador A"));
  await abrirDiseno(b);await color(b,20,30,[187,68,0,255]);await color(b,20,80,[0,0,255,255]);await tintaEstilo(b,5);
  await abrirDiseno(l);await color(l,20,30,[17,34,51,255]);await color(l,20,80,[0,0,255,255]);await tintaEstilo(l,24);
  if(medidas){
    // Un TextView sin width/height directos conserva la caja heredada en
    // los tres proyectos (dos UUID fixture y el proveedor legado).
    for(const p of [a,b,l]){
      await color(p,220,150,[240,224,255,255]);
      assert.deepEqual(await pixel(p,270,150),[255,255,255,255]);
      assert.deepEqual(await pixel(p,220,165),[255,255,255,255]);
    }
    assert.doesNotMatch(setup.layout.match(/<TextView[^>]*>/)[0],/android:layout_(width|height)/);
  }
  await press(volver(b));await press(volver(l));
  // Apply a property via the existing inspector, no mutation of saved files.
  await ancho(a);assert.equal(await a.locator("#ancho-layout-copia").inputValue(),"100dp");
  await a.locator("#ancho-layout-copia").fill("140dp");await press(a.getByRole("button",{name:"Aplicar ancho",exact:true}));
  await a.locator("#estado-ancho-copia").filter({hasText:"Ancho aplicado al borrador"}).waitFor();
  await color(a,120,30,[68,0,187,255]);console.log("fixture property applied");
  assert.equal(Buffer.from((await leer(setup.layoutRel)).datos).toString(),setup.layout);
  assert.equal(Buffer.from((await leer(setup.valuesRel)).datos).toString(),setup.a.valores);
  assert.equal((await leer(setup.layoutRel)).revision,0);
  assert.equal(await a.locator("#elegir-png-copia").isVisible(),false);
  assert.equal(await a.locator("#agregar-componente-copia button").isDisabled(),true);
  await press(volver(a));
  const esperado=setup.layout.replace('android:layout_width="100dp"','android:layout_width="140dp"');
  assert.equal(await texto(a).inputValue(),esperado);
  await press(a.getByRole("button",{name:"Deshacer",exact:true}));assert.equal(await texto(a).inputValue(),setup.layout);
  await press(a.getByRole("button",{name:"Rehacer",exact:true}));assert.equal(await texto(a).inputValue(),esperado);
  await press(a.locator("#guardar"));await a.waitForFunction(()=>document.querySelector("#estado").textContent.includes("Guardado"));
  assert.equal(Buffer.from((await leer(setup.layoutRel)).datos).toString(),esperado);assert.equal((await leer(setup.layoutRel)).revision,1);console.log("fixture save passed");
  // No dirty values when testing an unannounced same-UUID PNG revision.
  await elegir(a,setup.valuesRel);await press(a.getByRole("button",{name:"Descartar mi borrador",exact:true}));await elegir(a,setup.layoutRel);
  await abrirDiseno(a);await color(a,20,80,[0,255,0,255]);await tintaEstilo(a,24);await ancho(a);
  await a.locator("#ancho-layout-copia").fill("180dp");
  await control.evaluate(async()=>{const x=await host.leerDocumento("res/drawable/muestra.png"),op=await host.prepararEdicion({revision:x.revision,documento:x.documento,ruta:x.ruta,blob:x.blob,antes:x.datos,datos:rojo});await host.confirmar(op);});
  await press(a.getByRole("button",{name:"Aplicar ancho",exact:true}));await a.locator("#estado-ancho-copia").filter({hasText:"La revisión guardada cambió"}).waitFor();
  assert.equal(await texto(a).inputValue(),esperado);assert.equal(await a.locator("#editar-ancho-copia button").isDisabled(),true);
  console.log("fixture stale veto");assert.deepEqual(await pixel(a,20,80),[0,255,0,255]); // old coherent frame, no mix
  await press(volver(a));await abrirDiseno(a);await color(a,20,80,[255,0,0,255]);await ancho(a);
  await a.locator("#ancho-layout-copia").fill("160dp");await press(a.getByRole("button",{name:"Aplicar ancho",exact:true}));await a.locator("#estado-ancho-copia").filter({hasText:"Ancho aplicado al borrador"}).waitFor();
  console.log("fixture second draft applied");
  // Real DocumentStore peer sends a conflicting remote edit to this layout.
  await control.evaluate(async({id,r})=>{
    const {identidad}=await reg.seleccionar(id,2);
    const peer=abrirDocumentosSnapshotFixture({version:2,identidad,host,programar:()=>1,cancelar:()=>{}});
    const p=identidad.root+"/"+r;await peer.abrirRuta(p);const d=peer.estado(p);peer.cambiarTexto(p,d.texto.replace('android:layout_width="140dp"','android:layout_width="200dp"'));
    const x=await peer.guardar(p);if(!x.ok)throw Error(JSON.stringify(x));
  },{id:setup.a.identidad.id,r:setup.layoutRel});
  await estado(a).filter({hasText:"Resuelve el conflicto del XML"}).waitFor();
  assert.equal(await canvas(a).isVisible(),false);assert.equal(await texto(a).inputValue(),esperado.replace('android:layout_width="140dp"','android:layout_width="160dp"'));
  assert.equal(await a.locator("#editar-ancho-copia button").isDisabled(),true);
  assert.equal(Buffer.from((await leer(setup.layoutRel)).datos).toString(),esperado.replace('android:layout_width="140dp"','android:layout_width="200dp"'));
  // Coexistence with the lifecycle provider: a metadata CAS invalidates
  // the old editor certificate. No property draft can be applied from the
  // previous identity/revision and the project remains recoverable by UUID.
  await abrirDiseno(b);await ancho(b);
  await b.locator("#ancho-layout-copia").fill("190dp");
  const nuevaIdentidad=await control.evaluate(async id=>{
    const meta=await reg.consultarMetadatos(id);
    return reg.renombrar(id,{nombre:"Diseño B renombrado",revision:meta.revision,nombreEsperado:meta.identidad.nombre});
  },setup.b.identidad.id);
  assert.equal(nuevaIdentidad.identidad.id,setup.b.identidad.id);
  await press(b.getByRole("button",{name:"Aplicar ancho",exact:true}));
  await b.locator("#estado-ancho-copia").filter({hasText:/certificado|revisión guardada cambió/i}).waitFor();
  assert.equal(await texto(b).inputValue(),setup.layout);
  assert.equal(await b.locator("#editar-ancho-copia button").isDisabled(),true);
  const intacto=await control.evaluate(async({id,r})=>{const {host,identidad}=await reg.seleccionar(id,2);const x=await host.leerDocumento(r);return {identidad,revision:x.revision,texto:new TextDecoder().decode(x.datos)};},{id:setup.b.identidad.id,r:setup.layoutRel});
  assert.equal(intacto.identidad.nombre,"Diseño B renombrado");assert.equal(intacto.revision,0);assert.equal(intacto.texto,setup.layout);
  console.log("fixture lifecycle metadata veto");
  assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
  console.log(JSON.stringify({touch,medidas,result:"PASS: actual fixture and legacy editor design, style geometry + resource draft/PNG by UUID, property draft undo/redo/save, coherent stale frame and stale property veto, real DocumentStore conflict clears design, lifecycle identity veto"}));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
