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
  const control=await ctx.newPage();await control.goto(fixture+"control.html");
  const setup=await control.evaluate(async medidas=>{
    const {buildProject}=await import("./app.js"),{zipDelArbol,leerZip}=await import("./proyecto.js");window.leerZip=leerZip;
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
      files[layoutRel]=layout;files[valuesRel]=valores(fondo,nombre).replace("</resources>",'<item type="drawable" name="reservado">@drawable/muestra</item></resources>');
      const entradas=Object.entries(files).map(([r,v])=>[r,enc(v)]);entradas.push(["res/drawable/muestra.png",imagen],["res/drawable-hdpi/variante.png",imagen]);
      const zip=new Blob([zipDelArbol(entradas)]);
      const identidad=modo==="fixture"?await reg.crearDesdeZip(zip,{nombre,api:34}):(await (await import("./proyecto-editable-opfs.mjs")).importarProyectoEditableZip(zip,{nombre,api:34})).identidad;
      return {identidad,manifest:files["AndroidManifest.xml"],valores:files[valuesRel]};
    }
    const a=await crear("Diseño A","fixture","#008800",verde),b=await crear("Diseño B","fixture","#bb4400",azul),
      l=await crear("Diseño legacy","legacy","#112233",azul);
    window.host=(await reg.seleccionar(a.identidad.id,2)).host;window.hostB=(await reg.seleccionar(b.identidad.id,2)).host;window.abrirDocumentosSnapshotFixture=(await import("./documentos-snapshot-fixture.mjs")).abrirDocumentosSnapshotFixture;
    return {a,b,l,layout,layoutRel,valuesRel,rojo:[...rojo],verde:[...verde],azul:[...azul],draft:valores("#4400bb","Borrador A")};
  },medidas);
  // The opt-in actual provider exposes the same verified snapshot contract
  // to the reader. Assert the exact manifest, revision and negative UUID.
  const probe=await ctx.newPage();await probe.goto(fixture+"control.html");
  const verificado=await probe.evaluate(async({id,ajeno})=>{
    const p=await (await import("./proveedor-editor-copia-fixture.mjs")).abrirProveedorEditorFixture(id);
    const v=await p.archivos.capturarDiseno(),manifiesto=await v.leer(p.archivos.ruta("AndroidManifest.xml"));
    let rechazo=false;try{await v.leer("/proyectos/"+ajeno+"/AndroidManifest.xml");}catch{rechazo=true;}
    let ajenoDoc=false;try{await p.archivos.importarPng("res/layout/prueba.xml","nuevo",new Blob(),()=>true,{vista:v,doc:{ruta:"/proyectos/"+ajeno+"/res/layout/prueba.xml"}});}catch(e){ajenoDoc=e.message.includes("ajena");}
    return {id:v.proyecto,revision:v.revision,manifiesto,rechazo,ajenoDoc,vigente:await v.sigueVigente()};
  },{id:setup.b.identidad.id,ajeno:setup.a.identidad.id});
  assert.deepEqual(verificado,{id:setup.b.identidad.id,revision:0,manifiesto:setup.b.manifest,rechazo:true,ajenoDoc:true,vigente:true});
  await probe.close();
  // Guard cancellation at the last callback (after IDB additions were
  // requested) must abort the entire transaction and leave no receipt.
  const rollback=await control.evaluate(async()=>{
    const contar=async()=>{const db=await new Promise((r,j)=>{const q=indexedDB.open("apkc-escritor-snapshot-fixture-v2",1);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error);});
      try{return await Promise.all(["catalogos","objetos","journal"].map(n=>new Promise((r,j)=>{const q=db.transaction(n).objectStore(n).count();q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error);})));}finally{db.close();}};
    const antes=await contar(),cat=await hostB.catalogo(),operacion=crypto.randomUUID();let llamadas=0,rechazado=false;
    try{await hostB.aplicarLote({revision:cat.revision,operacion,cambios:[{ruta:"res/raw/guardia.txt",anterior:null,datos:new Uint8Array([1,2,3])}],vigente:()=>++llamadas<6});}
    catch(e){rechazado=e.message.includes("cancelado");}
    return {antes,despues:await contar(),llamadas,rechazado,revision:(await hostB.catalogo()).revision,fichero:await hostB.leerDocumento("res/raw/guardia.txt"),recibo:await hostB.recuperarLote(operacion)};
  });
  assert(rollback.rechazado&&rollback.llamadas===6);
  assert.deepEqual(rollback.antes,rollback.despues);
  assert.equal(rollback.revision,0);assert.equal(rollback.fichero,null);assert.equal(rollback.recibo,null);

  const abrir=async(base,id)=>{const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(base+"editor-copia.html#"+id);await p.locator("#texto").waitFor({state:"visible"});return p;};
  const a=await abrir(fixture,setup.a.identidad.id),b=await abrir(fixture,setup.b.identidad.id),l=await abrir(legacy,setup.l.identidad.id);
  const press=async q=>touch?q.tap():q.click(),texto=p=>p.locator("#texto"),selector=p=>p.locator("#archivos"),estado=p=>p.locator("#estado-diseno-copia"),canvas=p=>p.locator("#lienzo-diseno-copia"),dlg=p=>p.getByRole("dialog",{name:"Diseño de layouts"});
  async function elegir(p,r){await selector(p).selectOption(r);await p.waitForFunction(r=>document.querySelector("#archivos").value===r&&!document.querySelector("#texto").hidden&&!document.querySelector("#archivos").disabled,r);}
  async function abrirDiseno(p){
    await press(p.locator("#abrir-diseno-copia"));await dlg(p).waitFor({state:"visible"});
    await p.locator("#layout-copia").selectOption(setup.layoutRel);await canvas(p).waitFor({state:"visible"});
  }
  async function color(p,x,y,v){await p.waitForFunction(({x,y,v})=>{const c=document.querySelector("#lienzo-diseno-copia");if(!c.width)return false;const a=c.getContext("2d").getImageData(Math.round(x*c.width/360),Math.round(y*c.height/640),1,1).data;return v.every((n,i)=>a[i]===n);},{x,y,v});}

  async function src(p){
    const ins=p.locator("#panel-inspector-copia");
    if(!await ins.evaluate(x=>x.open))await press(ins.locator("summary"));
    await press(p.getByRole("list",{name:"Componentes del layout"}).getByRole("button",{name:"Componente 2 · ImageView · @+id/imagen",exact:true}));
    await p.locator("#propiedad-layout-copia").selectOption("android:src");
    await p.waitForFunction(()=>!document.querySelector("#elegir-png-copia").disabled);
  }
  const volver=p=>press(dlg(p).getByRole("button",{name:"Volver al código"}));
  const estadoPng=p=>p.locator("#estado-png-importado-copia"),nombre=p=>p.locator("#nombre-drawable-copia"),campo=p=>p.locator("#ancho-layout-copia");
  async function archivo(p,n,bytes){
    await nombre(p).fill(n);
    const [c]=await Promise.all([p.waitForEvent("filechooser"),press(p.locator("#elegir-png-copia"))]);
    await c.setFiles(bytes===null?[]:{name:n+".png",mimeType:"image/png",buffer:Buffer.from(bytes)});
  }
  const leer=async (ruta,otro=false)=>control.evaluate(async({ruta,otro})=>{
    const f=await (otro?hostB:host).leerDocumento(ruta);return f?{revision:f.revision,bytes:[...f.datos],doc:f.documento}:null;
  },{ruta,otro});
  const cat=async (otro=false)=>control.evaluate(otro=>(otro?hostB:host).catalogo(),otro);
  const recibos=async(otro=false)=>control.evaluate(otro=>(otro?hostB:host).listarLotes(),otro);
  await ctx.setOffline(true);
  await elegir(a,setup.layoutRel);await abrirDiseno(a);await color(a,20,80,[0,255,0,255]);await src(a);
  // An unopened chooser or rejected file never mutates the catalogue.
  await archivo(a,"cancelado",null);assert.equal((await cat()).revision,0);
  await archivo(a,"malformado",Buffer.from("not PNG"));await estadoPng(a).filter({hasText:/no es un PNG válido/}).waitFor();
  await archivo(a,"truncado",setup.rojo.slice(0,33));await estadoPng(a).filter({hasText:/No se pudo decodificar/}).waitFor();
  await archivo(a,"grande",Buffer.alloc(1024*1024+1));await estadoPng(a).filter({hasText:/supera la cota/}).waitFor();
  await archivo(a,"muestra",setup.rojo);await estadoPng(a).filter({hasText:/Ya existe un drawable/}).waitFor();
  await archivo(a,"variante",setup.rojo);await estadoPng(a).filter({hasText:/Ya existe un drawable/}).waitFor();
  await archivo(a,"reservado",setup.rojo);await estadoPng(a).filter({hasText:/Ya existe un drawable/}).waitFor();
  assert.equal((await cat()).revision,0);assert.equal((await recibos()).length,0);
  assert.deepEqual((await leer("res/drawable/muestra.png")).bytes,setup.verde);
  await archivo(a,"nuevo",setup.rojo);
  await estadoPng(a).filter({hasText:/PNG guardado/}).waitFor();
  assert.equal(await campo(a).inputValue(),"@drawable/nuevo");
  assert.equal(await texto(a).inputValue(),setup.layout);
  assert.equal((await cat()).revision,1);
  const adquirido=await leer("res/drawable/nuevo.png");assert.deepEqual(adquirido.bytes,setup.rojo);
  assert.equal((await recibos()).length,1);
  assert.equal(await leer("res/drawable/nuevo.png",true),null);
  assert.deepEqual((await leer(setup.layoutRel)).bytes,[...Buffer.from(setup.layout)]);
  await color(a,20,80,[0,255,0,255]); // import never edits XML
  await press(a.getByRole("button",{name:"Aplicar imagen",exact:true}));await color(a,20,80,[255,0,0,255]);
  const borrador=setup.layout.replace("@drawable/muestra","@drawable/nuevo");
  assert.equal(await texto(a).inputValue(),borrador);
  assert.deepEqual((await leer(setup.layoutRel)).bytes,[...Buffer.from(setup.layout)]);
  await volver(a);await press(a.locator("#guardar"));await a.getByText("Guardado.",{exact:true}).waitFor();
  assert.deepEqual((await leer(setup.layoutRel)).bytes,[...Buffer.from(borrador)]);
  assert.equal((await cat()).revision,2);
  const [zip]=await Promise.all([a.waitForEvent("download"),press(a.locator("#exportar-copia"))]);
  const bytesZip=await readFile(await zip.path());
  const entradas=await control.evaluate(async bytes=>(await leerZip(new Uint8Array(bytes))).map(f=>[f.ruta,[...(f.datos??[])]]),[...bytesZip]);
  assert.deepEqual(entradas.find(([r])=>r==="res/drawable/nuevo.png")[1],setup.rojo);
  assert.deepEqual(entradas.find(([r])=>r==="res/drawable/muestra.png")[1],setup.verde);
  assert.deepEqual(entradas.find(([r])=>r===setup.layoutRel)[1],[...Buffer.from(borrador)]);
  // Same UUID persisted; reopen editor after release of page lease.
  await a.close();await ctx.setOffline(false);let reabierto;
  for(let i=0;i<5&&!reabierto;i++){
    const p=await ctx.newPage();await p.goto(fixture+"editor-copia.html#"+setup.a.identidad.id);
    await p.waitForFunction(()=>!document.querySelector("#texto").hidden||document.querySelector("#estado").textContent.includes("Otra página fixture abierta"));
    if(await p.locator("#texto").isVisible())reabierto=p;else await p.close();
  }
  assert(reabierto);await ctx.setOffline(true);
  await elegir(reabierto,setup.layoutRel);await abrirDiseno(reabierto);await color(reabierto,20,80,[255,0,0,255]);
  await volver(reabierto);assert.equal(await texto(reabierto).inputValue(),borrador);
  assert.deepEqual((await leer("res/drawable/nuevo.png")).bytes,setup.rojo);
  // Hold the catalogue lease until the import is queued, then close Design.
  // A live selection guard in the writer must veto the transaction.
  await abrirDiseno(b);await color(b,20,80,[0,0,255,255]);await src(b);
  await control.evaluate(async id=>{
    window.retenido=new Promise(r=>window.soltarLease=r);
    await new Promise((r,j)=>navigator.locks.request("fixture-v2:catalogo:"+id,()=>{r();return retenido;}).catch(j));
  },setup.b.identidad.id);
  await archivo(b,"en_espera",setup.rojo);
  await control.waitForFunction(async id=>(await navigator.locks.query()).pending.some(x=>x.name==="fixture-v2:catalogo:"+id),setup.b.identidad.id);
  await volver(b);await control.evaluate(()=>soltarLease());
  await control.waitForFunction(async id=>!(await navigator.locks.query()).held.some(x=>x.name==="fixture-v2:catalogo:"+id),setup.b.identidad.id);
  assert.equal((await cat(true)).revision,0);assert.equal(await leer("res/drawable/en_espera.png",true),null);assert.equal((await recibos(true)).length,0);
  // A stale render from the same UUID after an unrelated revision cannot
  // authorize a new drawable, even if the source bytes are identical.
  await abrirDiseno(b);await src(b);
  await control.evaluate(async r=>{
    const f=await hostB.leerDocumento(r);
    const op=await hostB.prepararEdicion({revision:f.revision,documento:f.documento,ruta:f.ruta,blob:f.blob,antes:f.datos,datos:f.datos,blobNuevo:crypto.randomUUID()});
    if((await hostB.confirmar(op)).estado!=="confirmado")throw Error("No CAS");
  },setup.valuesRel);
  await archivo(b,"obsoleto",setup.rojo);await estadoPng(b).filter({hasText:/revisión guardada cambió/}).waitFor();
  assert.equal((await cat(true)).revision,1);assert.equal(await leer("res/drawable/obsoleto.png",true),null);
  assert.deepEqual((await leer(setup.layoutRel,true)).bytes,[...Buffer.from(setup.layout)]);
  await volver(b);
  // Legacy same dialog/UX and source unchanged on import.
  await elegir(l,setup.layoutRel);await abrirDiseno(l);await src(l);
  await archivo(l,"nuevo",setup.rojo);await estadoPng(l).filter({hasText:/PNG guardado/}).waitFor();
  assert.equal(await campo(l).inputValue(),"@drawable/nuevo");assert.equal(await texto(l).inputValue(),setup.layout);
  await press(l.getByRole("button",{name:"Aplicar imagen",exact:true}));await color(l,20,80,[255,0,0,255]);
  assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
  console.log("PASS A3",touch?"touch":"desktop","new PNG CAS, invalid/variant/alias veto, exact bytes, explicit XML edit/save, reopen, lease cancel/stale, UUID, OPFS");
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
