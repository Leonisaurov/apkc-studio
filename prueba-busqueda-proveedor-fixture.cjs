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
    const {buildProject}=await import("./app.js"),{zipDelArbol}=await import("./proyecto.js");
    const enc=s=>new TextEncoder().encode(s),reg=(await import("./registro-proyectos-v2-fixture.mjs")).abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:()=>true});
    const crear=async(nombre,modo,primero,segundo)=>{
      const {files}=buildProject({name:nombre,package:"com.ejemplo.buscar",template:"hola",minsdk:"21",targetsdk:"34"});
      delete files[".gitignore"];files["a.txt"]=primero;files["b.txt"]=segundo;
      const zip=new Blob([zipDelArbol(Object.entries(files).map(([r,v])=>[r,enc(v)]))]);
      return modo==="fixture"?await reg.crearDesdeZip(zip,{nombre,api:34}):(await (await import("./proyecto-editable-opfs.mjs")).importarProyectoEditableZip(zip,{nombre,api:34})).identidad;
    };
    const primero="\uFEFF😀 lote α / lote β\r\n",segundo="lote γ\n";
    const a=await crear("Buscar A","fixture",primero,segundo),b=await crear("Buscar B","fixture","ajeno lote afuera","ajeno"),l=await crear("Buscar legacy","legacy",primero,segundo);
    window.host=(await reg.seleccionar(a.id,2)).host;
    window.peer=()=> (import("./documentos-snapshot-fixture.mjs").then(m=>m.abrirDocumentosSnapshotFixture({version:2,identidad:a,host})));
    return {a,b,l,primero,segundo};
  });
  const probe=await ctx.newPage();await probe.goto(fixture+"control.html");
  const verificado=await probe.evaluate(async({id,ajeno})=>{
    const p=await (await import("./proveedor-editor-copia-fixture.mjs")).abrirProveedorEditorFixture(id);
    let lector,fuera=false,cerrado=false,cancelado=false,manifest=false;
    const v=await p.archivos.conLecturaBusqueda(async(lista,leer,revision)=>{
      lector=leer;
      try{await leer("/proyectos/"+ajeno+"/a.txt");}catch{fuera=true;}
      return {lista,revision,bytes:[...(await leer(p.archivos.ruta("a.txt"))).bytes]};
    });
    try{await lector(p.archivos.ruta("a.txt"));}catch{cerrado=true;}
    const c=new AbortController();c.abort();
    try{await p.archivos.conLecturaBusqueda(()=>{throw Error("No debe entrar");},c.signal);}catch(e){cancelado=e.name==="AbortError";}
    try{await p.archivos.conLoteBusqueda([p.archivos.ruta("AndroidManifest.xml")],v.revision,()=>{throw Error("No debe entrar");});}catch(e){manifest=e.message.includes("sólo lectura");}
    return {...v,fuera,cerrado,cancelado,manifest};
  },{id:setup.b.id,ajeno:setup.a.id});
  assert.equal(verificado.revision,0);assert(verificado.lista.includes("a.txt"));
  assert.equal(Buffer.from(verificado.bytes).toString(),"ajeno lote afuera");
  assert(verificado.fuera&&verificado.cerrado&&verificado.cancelado&&verificado.manifest);
  await probe.close();
  const abrir=async(base,id)=>{const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(base+"editor-copia.html#"+id);await p.locator("#texto").waitFor({state:"visible"});return p;};
  const a=await abrir(fixture,setup.a.id),b=await abrir(fixture,setup.b.id),l=await abrir(legacy,setup.l.id);
  const press=async q=>touch?q.tap():q.click(),texto=p=>p.locator("#texto"),selector=p=>p.locator("#archivos"),dlg=p=>p.getByRole("dialog",{name:"Buscar texto en el proyecto"});
  const cerrar=p=>press(dlg(p).getByRole("button",{name:"Cerrar búsqueda"}));
  async function elegir(p,r){await selector(p).selectOption(r);await p.waitForFunction(r=>document.querySelector("#archivos").value===r&&!document.querySelector("#texto").hidden&&!document.querySelector("#archivos").disabled,r);}
  async function buscar(p,q,n){
    if(!await dlg(p).isVisible())await press(p.locator("#buscar-texto-copia"));
    await dlg(p).getByRole("searchbox").fill(q);await press(dlg(p).getByRole("button",{name:"Buscar",exact:true}));
    await dlg(p).getByText(new RegExp("^"+n+" coincidencias")).waitFor();
  }
  const leer=async ruta=>control.evaluate(async ruta=>{const x=await host.leerDocumento(ruta);return {revision:x.revision,texto:new TextDecoder("utf-8",{ignoreBOM:true}).decode(x.datos)};},ruta);
  async function lote(p){
    await buscar(p,"lote",3);
    await press(dlg(p).getByRole("checkbox",{name:/a\.txt:1 .*posición 4\)/}));
    await press(dlg(p).getByRole("checkbox",{name:/b\.txt:1/}));
    await p.locator("#valor-lote-copia").fill("cambio <literal> 😀");
    await press(p.locator("#previsualizar-lote-copia"));
    await p.locator("#aplicar-lote-copia").waitFor({state:"visible"});
  }
  await ctx.setOffline(true);
  await elegir(a,"a.txt");await texto(a).fill("solo borrador");
  await buscar(a,"solo borrador",0);await cerrar(a);
  await buscar(a,"ajeno",0);await cerrar(a);
  await buscar(b,"ajeno",2);await cerrar(b);
  await press(a.getByRole("button",{name:"Descartar mi borrador",exact:true}));
  await a.waitForFunction(()=>document.querySelector("#texto").value==="😀 lote α / lote β\n");
  await buscar(a,"lote",3);
  await press(dlg(a).getByRole("button",{name:/a\.txt:1/}).first());
  await dlg(a).waitFor({state:"hidden"});
  await a.waitForFunction(()=>document.querySelector("#texto").selectionStart===3&&document.querySelector("#texto").selectionEnd===7);
  assert.deepEqual(await texto(a).evaluate(x=>[x.selectionStart,x.selectionEnd]),[3,7]);
  await lote(a);assert.match(await a.locator("#cambios-lote-copia").textContent(),/cambio <literal>/);
  await press(a.locator("#aplicar-lote-copia"));await dlg(a).waitFor({state:"hidden"});
  assert.equal(await texto(a).inputValue(),"😀 cambio <literal> 😀 α / lote β\n");
  await elegir(a,"b.txt");assert.equal(await texto(a).inputValue(),"cambio <literal> 😀 γ\n");
  assert.deepEqual(await leer("a.txt"),{revision:0,texto:setup.primero});
  assert.deepEqual(await leer("b.txt"),{revision:0,texto:setup.segundo});
  await press(a.locator("#deshacer-lote-copia"));assert.equal(await texto(a).inputValue(),setup.segundo);
  await elegir(a,"a.txt");assert.equal(await texto(a).inputValue(),"😀 lote α / lote β\n");
  assert.equal(await a.locator("#guardar").isDisabled(),true);
  await lote(a);
  // Direct writer commits same bytes to another blob: exact revision ABA
  // invalidates the preview even without changing any visible text.
  await control.evaluate(async()=>{
    const f=await host.leerDocumento("b.txt");
    const op=await host.prepararEdicion({revision:f.revision,documento:f.documento,ruta:f.ruta,blob:f.blob,antes:f.datos,datos:f.datos,blobNuevo:crypto.randomUUID()});
    if((await host.confirmar(op)).estado!=="confirmado")throw Error("No CAS");
  });
  await press(a.locator("#aplicar-lote-copia"));
  await dlg(a).getByText("La vista previa caducó. No se cambió ningún borrador.",{exact:true}).waitFor();
  await cerrar(a);assert.equal(await texto(a).inputValue(),"😀 lote α / lote β\n");
  assert.deepEqual(await leer("a.txt"),{revision:1,texto:setup.primero});
  assert.deepEqual(await leer("b.txt"),{revision:1,texto:setup.segundo});
  await buscar(a,"lote",3);
  await control.evaluate(async()=>{
    const f=await host.leerDocumento("a.txt");
    const op=await host.prepararEdicion({revision:f.revision,documento:f.documento,ruta:f.ruta,blob:f.blob,antes:f.datos,datos:f.datos,blobNuevo:crypto.randomUUID()});
    if((await host.confirmar(op)).estado!=="confirmado")throw Error("No CAS");
  });
  await press(dlg(a).getByRole("button",{name:/a\.txt:1/}).first());
  await dlg(a).getByText("La revisión cambió. Repite la búsqueda.",{exact:true}).waitFor();
  await cerrar(a);
  // Do not overwrite a changed draft.
  await elegir(a,"b.txt");await texto(a).fill("Borrador propio");
  await buscar(a,"lote",3);
  await press(dlg(a).getByRole("checkbox",{name:/b\.txt:1/}));
  await a.locator("#valor-lote-copia").fill("otro");
  await press(a.locator("#previsualizar-lote-copia"));
  await dlg(a).getByText(/No se pudo preparar el lote/).waitFor();
  await cerrar(a);assert.equal(await texto(a).inputValue(),"Borrador propio");
  // Legacy entry keeps working through original OPFS adapter.
  await elegir(l,"a.txt");await lote(l);await press(l.locator("#aplicar-lote-copia"));await dlg(l).waitFor({state:"hidden"});
  assert.equal(await texto(l).inputValue(),"😀 cambio <literal> 😀 α / lote β\n");
  await press(l.locator("#deshacer-lote-copia"));assert.equal(await texto(l).inputValue(),"😀 lote α / lote β\n");
  assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
  console.log("PASS A3",touch?"touch":"desktop","search exact UUID/UTF16, draft-only lote and same-byte CAS veto, legacy");
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
