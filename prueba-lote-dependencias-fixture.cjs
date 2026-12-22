const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath,stat}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
const {createHash}=require("node:crypto");
const sha=b=>createHash("sha256").update(b).digest("hex");
(async()=>{
 const dist=await realpath(process.argv[2]),touch=!!process.env.APKC_PRUEBA_TACTIL;
 const {zipDelArbol}=await import("./proyecto.js");
 const jar=Buffer.from(zipDelArbol([["META-INF/MANIFEST.MF",Buffer.from("Manifest-Version: 1.0\r\n\r\n")]]));
 const aar=Buffer.from(zipDelArbol([["classes.jar",jar],["res/values/demo.xml",Buffer.from("<resources/>")]]));
 const jar2=Buffer.from(zipDelArbol([["META-INF/MANIFEST.MF",Buffer.from("Manifest-Version: 1.0\n\n")],["demo.txt",Buffer.from("second")]]));
 const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
 const server=createServer(async(req,res)=>{
  const path=new URL(req.url,"http://localhost").pathname,prefix="/apkc-studio/";
  if(!path.startsWith(prefix))return res.writeHead(404).end();
  const rel=path.slice(prefix.length),headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
  if(rel==="control.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Control lote</title>");
  if(rel==="proveedor-dependencias-copia.mjs")return res.writeHead(200,{...headers,"Content-Type":"text/javascript"}).end('export {proveedorDependenciasCopia} from "./proveedor-dependencias-copia-fixture.mjs";');
  if(rel==="proveedor-editor-copia.mjs")return res.writeHead(200,{...headers,"Content-Type":"text/javascript"}).end('export {abrirProveedorEditorFixture as abrirProveedorEditorCopia} from "./proveedor-editor-copia-fixture.mjs";');
  let f=resolve(__dirname,rel);if(!f.startsWith(__dirname+sep))return res.writeHead(404).end();
  try{if(!(await stat(f)).isFile())throw Error();}catch{f=resolve(dist,rel);if(!f.startsWith(dist+sep))return res.writeHead(404).end();}
  try{const b=await readFile(f);res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]||"application/octet-stream"}).end(b);}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME});
  const ctx=await browser.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{}),externas=[],errores=[];
  const url="http://127.0.0.1:"+server.address().port+"/apkc-studio/";
  await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
  async function page(r){const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(url+r);return p;}
  let control=await page("control.html");
  const setup=await control.evaluate(async()=>{
    const {buildProject}=await import("./app.js"),{zipDelArbol}=await import("./proyecto.js"),{inventariarDependencias}=await import("./inventario-dependencias-copia.mjs"),enc=s=>new TextEncoder().encode(s);
    const reg=(await import("./registro-proyectos-v2-fixture.mjs")).abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:()=>true});window.reg=reg;
    async function crear(nombre,lock){
      const {files}=buildProject({name:nombre,package:"com.ejemplo.lote",template:"hola",minsdk:"21",targetsdk:"34"});delete files[".gitignore"];
      const entradas=Object.entries(files).map(([r,v])=>[r,enc(v)]);
      entradas.push(["res/raw/control.txt",enc("control\n")]);
      const propuesta=(await inventariarDependencias(entradas)).propuesta;if(lock)entradas.push(["deps.lock.json",propuesta]);
      const identidad=await reg.crearDesdeZip(new Blob([zipDelArbol(entradas)]),{nombre,api:34});
      return {identidad,propuesta:[...propuesta]};
    }
    const a=await crear("A lote",true),b=await crear("B lote",false);window.host=(await reg.seleccionar(a.identidad.id,2)).host;
    return {a,b};
  });
  const id=setup.a.identidad.id,bid=setup.b.identidad.id,cat=()=>control.evaluate(()=>host.catalogo());
  const leer=r=>control.evaluate(async r=>{const x=await host.leerDocumento(r);return x&&{...x,datos:[...x.datos]};},r);
  const counts=()=>control.evaluate(async()=>{
    const db=await new Promise((ok,no)=>{const r=indexedDB.open("apkc-escritor-snapshot-fixture-v2",1);r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});
    try{return await new Promise((ok,no)=>{const t=db.transaction(["objetos","journal"],"readonly"),a=t.objectStore("objetos").count(),b=t.objectStore("journal").count();t.oncomplete=()=>ok([a.result,b.result]);t.onabort=()=>no(t.error);});}
    finally{db.close();}
  });
  const dep=await page("dependencias-copia.html#"+id),b=await page("dependencias-copia.html#"+bid),editor=await page("editor-copia.html#"+id);
  await dep.locator("#estado").filter({hasText:"El lock coincide"}).waitFor();
  await b.locator("#estado").filter({hasText:"No hay lock guardado"}).waitFor();
  await editor.locator("#texto").waitFor({state:"visible"});
  await editor.locator("#archivos").selectOption("deps.lock.json");await editor.waitForFunction(()=>document.querySelector("#texto").value.includes('"archivos"'));
  const press=async loc=>touch?loc.tap():loc.click(),estado=dep.locator("#estado-activacion");
  const seleccionar=async archivos=>{
    await dep.locator("#seleccion-dependencias").setInputFiles(archivos);
    await press(dep.locator("#preparar-activacion"));await estado.filter({hasText:"Vista previa lista"}).waitFor();
  };
  const primero=[{name:"demo.jar",mimeType:"application/java-archive",buffer:jar},{name:"demo.aar",mimeType:"application/zip",buffer:aar}];
  const base=await cat(),c0=await counts(),lock0=await leer("deps.lock.json");
  await ctx.setOffline(true);
  await seleccionar(primero);await press(dep.locator("#cancelar-activacion"));
  assert.deepEqual(await cat(),base);assert.deepEqual(await counts(),c0);
  await seleccionar(primero);
  // New revision, same bytes and same tree: the approved revision must still veto.
  await control.evaluate(async()=>{const x=await host.leerDocumento("res/raw/control.txt"),op=await host.prepararEdicion({revision:x.revision,documento:x.documento,ruta:x.ruta,blob:x.blob,antes:x.datos,datos:x.datos});await host.confirmar(op);});
  await press(dep.locator("#confirmar-activacion"));await estado.filter({hasText:"El proyecto guardado cambió"}).waitFor();
  assert.equal((await cat()).revision,1);assert.equal(await leer("jar/demo.jar"),null);assert.equal(await leer("deps.importado.json"),null);
  // Abort after requests were queued, just as journal receipt add succeeds:
  // atomic transaction must restore *all* objects/catalog/receipt.
  const antes=await cat(),c1=await counts();
  await seleccionar(primero);
  await dep.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;window.restaurarAdd=()=>IDBObjectStore.prototype.add=add;
    IDBObjectStore.prototype.add=function(...args){
      const q=add.apply(this,args);
      if(this.transaction.db.name==="apkc-escritor-snapshot-fixture-v2"&&this.name==="journal"&&args[0]?.tipo==="lote")q.addEventListener("success",()=>this.transaction.abort(),{once:true});
      return q;
    };
  });
  await press(dep.locator("#confirmar-activacion"));
  await estado.filter({hasText:/Transacción no confirmada|abort/i}).waitFor();
  await dep.evaluate(()=>restaurarAdd());assert.deepEqual(await cat(),antes);assert.deepEqual(await counts(),c1);
  assert.equal(await leer("jar/demo.jar"),null);assert.equal(await leer("deps.importado.json"),null);
  // Real activation via same page, all JAR/AAR children + registry in one revision.
  await seleccionar(primero);await press(dep.locator("#confirmar-activacion"));await estado.filter({hasText:/archivos activados/}).waitFor();
  const activado=await cat(),recibos=await control.evaluate(()=>host.listarLotes());
  assert.equal(activado.revision,2);assert.equal(recibos.length,1);assert.equal(recibos[0].revision,1);
  assert(recibos[0].cambios.some(x=>x.nueva.ruta==="deps.importado.json"));
  assert(recibos[0].cambios.some(x=>x.nueva.ruta.startsWith("res/__deps/")));
  assert.equal(sha(Buffer.from((await leer("jar/demo.jar")).datos)),sha(jar));
  assert.deepEqual(await leer("deps.lock.json"),{...lock0,revision:2}); // no implicit lock writes
  await dep.waitForFunction(()=>!document.querySelector("#revisar-lock").disabled);
  // Close/reopen observer; receipt and immutable refs remain verifiable.
  await control.close();await ctx.setOffline(false);control=await page("control.html");
  await control.evaluate(async id=>{
    window.reg=(await import("./registro-proyectos-v2-fixture.mjs")).abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:()=>true});
    window.host=(await reg.seleccionar(id,2)).host;
  },id);
  assert.deepEqual(await control.evaluate(op=>host.recuperarLote(op),recibos[0].operacion),recibos[0]);
  assert.deepEqual(await cat(),activado);await ctx.setOffline(true);
  // Explicit lock update while editor is clean; normal DocumentStore channel
  // must reload lock bytes, preserve stable document identity.
  await press(dep.locator("#revisar-lock"));
  // Same logical bytes but new revision after lock preview: veto before write.
  await control.evaluate(async()=>{const x=await host.leerDocumento("res/raw/control.txt"),op=await host.prepararEdicion({revision:x.revision,documento:x.documento,ruta:x.ruta,blob:x.blob,antes:x.datos,datos:x.datos});await host.confirmar(op);});
  await press(dep.locator("#confirmar-revision-lock"));await dep.locator("#estado").filter({hasText:"La revisión del proyecto cambió"}).waitFor();
  assert.equal((await cat()).revision,3);assert.equal((await leer("deps.lock.json")).blob,lock0.blob);
  await press(dep.locator("#revisar-lock"));await press(dep.locator("#confirmar-revision-lock"));
  await dep.locator("#estado").filter({hasText:"Lock actualizado tras verificar la revisión."}).waitFor();
  const lock3=await leer("deps.lock.json");assert.equal(lock3.revision,4);assert.equal(lock3.documento,lock0.documento);assert.notEqual(lock3.blob,lock0.blob);
  await editor.waitForFunction(v=>document.querySelector("#texto").value===v,Buffer.from(lock3.datos).toString());
  // A second activation leaves the existing lock, then explicit update while
  // editor has a dirty draft must produce conflict rather than overwrite.
  await editor.locator("#texto").fill('{"borrador":true}\n');
  await seleccionar([{name:"segundo.jar",mimeType:"application/java-archive",buffer:jar2}]);
  await press(dep.locator("#confirmar-activacion"));await estado.filter({hasText:/archivo activado/}).waitFor();
  assert.equal((await cat()).revision,5);assert.equal((await leer("deps.lock.json")).blob,lock3.blob);
  await dep.waitForFunction(()=>!document.querySelector("#revisar-lock").disabled);
  await press(dep.locator("#revisar-lock"));await press(dep.locator("#confirmar-revision-lock"));await dep.locator("#estado").filter({hasText:"Lock actualizado"}).waitFor();
  assert.equal((await cat()).revision,6);assert.equal((await leer("deps.lock.json")).documento,lock0.documento);
  await editor.waitForFunction(()=>document.querySelector("#estado").textContent.includes("Otra pestaña cambió"));
  assert.equal(await editor.locator("#texto").inputValue(),'{"borrador":true}\n');assert.equal(await editor.locator("#guardar").isDisabled(),true);
  // B: explicit creation independent of A; update with corrupt lock not offered.
  await press(b.locator("#crear-lock"));await b.locator("#estado").filter({hasText:"Lock guardado en este proyecto."}).waitFor();
  const otro=await control.evaluate(async id=>{const {host}=await reg.seleccionar(id,2),x=await host.leerDocumento("deps.lock.json");return {revision:x.revision,datos:[...x.datos],filas:(await host.catalogo()).filas.map(f=>f.ruta)};},bid);
  assert.equal(otro.revision,1);assert.deepEqual(otro.datos,setup.b.propuesta);assert(!otro.filas.includes("jar/demo.jar"));
  assert.equal((await cat()).revision,6);
  assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
  console.log(JSON.stringify({touch,result:"PASS: real fixture UI cancel, stale same bytes, IDB abort atomic, JAR/AAR+registry one revision, receipt recovery, explicit lock clean/dirty conflict and other UUID creation",lotes:(await control.evaluate(()=>host.listarLotes())).length}));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
