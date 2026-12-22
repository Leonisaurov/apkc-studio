const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath,stat}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {createHash}=require("node:crypto");
const {chromium}=require("playwright");
const sha=b=>createHash("sha256").update(b).digest("hex");
(async()=>{
 const dist=await realpath(process.argv[2]),touch=!!process.env.APKC_PRUEBA_TACTIL;
 const google=await readFile(process.env.GOOGLE_JAR_34),apkc=await readFile(process.env.APKC_JAR_34);
 assert.equal(sha(google),"6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad");
 assert.equal(sha(apkc),"930a1615110a8472d092b2a3bc71b0729c31dc47555fde3c9afa0d9f187ec204");
 const mime={".html":"text/html",".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm",".webmanifest":"application/manifest+json",".png":"image/png"};
 const server=createServer(async(req,res)=>{
  const path=new URL(req.url,"http://localhost").pathname,m=/^\/(apkc-studio|fixture)\/(.*)$/.exec(path);
  if(!m)return res.writeHead(404).end();
  const [,modo,rel0]=m,rel=rel0||"index.html",headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
  if(rel==="control.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<!doctype html><title>Control SDK</title>");
  if(modo==="fixture"&&rel==="proveedor-editor-copia.mjs")return res.writeHead(200,{...headers,"Content-Type":"text/javascript"}).end('export {abrirProveedorEditorFixture as abrirProveedorEditorCopia} from "./proveedor-editor-copia-fixture.mjs";');
  let f=resolve(__dirname,rel);
  if(!f.startsWith(__dirname+sep))return res.writeHead(404).end();
  try{if(!(await stat(f)).isFile())throw Error();}catch{f=resolve(dist,rel);if(!f.startsWith(dist+sep))return res.writeHead(404).end();}
  try{const b=await readFile(f);res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]||"application/octet-stream"}).end(b);}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME});
  const ctx=await browser.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{viewport:{width:1366,height:900}}),externas=[],errores=[];
  const root="http://127.0.0.1:"+server.address().port,legacy=root+"/apkc-studio/",fixture=root+"/fixture/";
  await ctx.route("**/*",r=>r.request().url().startsWith(root+"/")?r.continue():(externas.push(r.request().url()),r.abort()));
  const page=async url=>{const p=await ctx.newPage();p.on("pageerror",e=>errores.push(e.message));await p.goto(url);return p;};
  const manager=await page(legacy);
  await manager.waitForFunction(()=>crossOriginIsolated&&navigator.serviceWorker.controller&&document.body.dataset.vista==="crear");
  const press=async loc=>touch?loc.tap():loc.click();
  await manager.locator("#api-version").selectOption("34");await press(manager.locator("#crear-proyecto"));
  await manager.waitForFunction(()=>location.hash==="#pestana"&&estadoPestana.ruta?.endsWith("/AndroidManifest.xml")&&!document.getElementById("codigo").readOnly);
  const manifiesto=await manager.evaluate(async()=> (await import("./pestana.js")).hospedador.texto("/proyecto/AndroidManifest.xml"));
  const control=await page(fixture+"control.html");
  const identidad=await control.evaluate(async()=>{
    const {crearProyectoEditablePlantilla}=await import("./proyecto-editable-opfs.mjs");
    const a=(await crearProyectoEditablePlantilla({nombre:"Legacy SDK",paquete:"com.ejemplo.legacy",plantilla:"hola",api:34})).identidad;
    const {buildProject}=await import("./app.js"),{zipDelArbol}=await import("./proyecto.js");
    const {files}=buildProject({name:"Versionado SDK",package:"com.ejemplo.versionado",template:"hola",minsdk:"21",targetsdk:"34"});delete files[".gitignore"];
    const r=(await import("./registro-proyectos-v2-fixture.mjs")).abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:()=>true});
    const b=await r.crearDesdeZip(new Blob([zipDelArbol(Object.entries(files).map(([k,v])=>[k,new TextEncoder().encode(v)]))]),{nombre:"Versionado SDK",api:34});
    return {a,b};
  });
  const sdk=p=>p.locator("#sdk-copia"),estado=p=>p.locator("#estado-compilar");
  async function panel(p){
    await p.locator("#texto").waitFor({state:"visible"});await press(p.locator("#compilacion > details > summary"));
    await p.waitForFunction(()=>document.querySelector("#estado-compilar").textContent&&!document.querySelector("#estado-compilar").textContent.includes("Consultando"));
  }
  const a=await page(legacy+"editor-copia.html#"+identidad.a.id),b=await page(fixture+"editor-copia.html#"+identidad.b.id);
  await panel(a);await panel(b);
  for(const p of [a,b]){assert.match(await estado(p).textContent(),/No hay un SDK/);assert.equal(await p.locator("#compilar-copia").isDisabled(),true);}
  // Install both known local files through the *actual* SDK Manager UI, no
  // test seed or new importer; explicit Google checkbox but no external link.
  await manager.evaluate(async()=>{(await import("./pestana.js")).mostrarPanel("compilar");});
  if(!await manager.locator("#detalle-sdk").evaluate(e=>e.open))await press(manager.locator("#detalle-sdk > summary"));
  await press(manager.locator("#abrir-gestor-sdk"));
  await manager.waitForFunction(()=>document.querySelector("#gestor-sdk-dialogo").open&&/Inventario (leído|actualizado)/.test(document.querySelector("#gestor-sdk-estado").textContent));
  await manager.locator("#gestor-sdk-consentimiento-google").check();
  await manager.waitForFunction(()=>document.querySelector('[data-descriptor="google-34"]').dataset.accion==="descargar-oficial-e-importar");
  for(const [id,file] of [["google-34",process.env.GOOGLE_JAR_34],["apkc-34",process.env.APKC_JAR_34]]){
    const chooser=manager.waitForEvent("filechooser");
    await press(manager.locator('[data-descriptor="'+id+'"] button.gs-importar'));
    await (await chooser).setFiles(file);
    await manager.waitForFunction(id=>document.querySelector('[data-descriptor="'+id+'"]')?.dataset.estado==="canonica"&&/guardado en su ruta canónica/.test(document.querySelector("#gestor-sdk-estado").textContent),id,{timeout:60000});
  }
  assert.equal(await manager.evaluate(async()=> (await import("./pestana.js")).hospedador.texto("/proyecto/AndroidManifest.xml")),manifiesto);
  const reabrir=async p=>{await p.reload();await panel(p);};
  await reabrir(a);await reabrir(b);
  for(const p of [a,b]){assert.equal(await sdk(p).inputValue(),"");assert.equal(await sdk(p).locator('option[value="google-34"]').count(),1);assert.equal(await sdk(p).locator('option[value="apkc-34"]').count(),1);}
  await sdk(a).selectOption("google-34");await sdk(b).selectOption("apkc-34");
  await reabrir(a);await reabrir(b);
  assert.equal(await sdk(a).inputValue(),"google-34");assert.equal(await sdk(b).inputValue(),"apkc-34");
  // Build real APK in each unchanged backend with distinct SDK. The legacy
  // local verified registry is synthetic; no external publication occurs.
  for(const [p,proveedor] of [[a,"google-34"],[b,"apkc-34"]]){
    await press(p.locator("#compilar-copia"));
    await estado(p).filter({hasText:/APK de prueba verificado/}).waitFor({timeout:120000});
    const [d]=await Promise.all([p.waitForEvent("download"),press(p.locator("#descargar-apk"))]);
    const bytes=await readFile(await d.path());
    assert.equal(bytes.subarray(0,2).toString(),"PK");assert.equal(await p.locator("#ficha-huella-copia").textContent(),sha(bytes));
    console.log(JSON.stringify({touch,proveedor,apk:sha(bytes),bytes:bytes.length}));
  }
  // Corrupt only APKC JAR by one byte; selected fixture must fail on build
  // even though its dropdown was populated before the change.
  await control.evaluate(async()=>{
    const {CATALOGO_SDK}=await import("./catalogo-sdk.mjs");
    const rel=CATALOGO_SDK.rutaCanonica(CATALOGO_SDK.porId("apkc-34")).slice(1).split("/");
    let d=await navigator.storage.getDirectory();for(const n of rel.slice(0,-1))d=await d.getDirectoryHandle(n);
    const h=await d.getFileHandle(rel.at(-1)),f=await h.getFile(),bytes=new Uint8Array(await f.arrayBuffer());bytes[100]^=1;
    const w=await h.createWritable();await w.write(bytes);await w.close();
  });
  await press(b.locator("#compilar-copia"));await estado(b).filter({hasText:"El JAR no coincide con el SDK seleccionado."}).waitFor();
  await reabrir(b);assert.equal(await sdk(b).inputValue(),"");assert.equal(await sdk(b).locator('option[value="apkc-34"]').count(),0);
  assert.equal(await b.locator("#compilar-copia").isDisabled(),true);assert.match(await estado(b).textContent(),/SDK guardado no está disponible/);
  await reabrir(a);assert.equal(await sdk(a).inputValue(),"google-34");
  assert.equal(await sdk(a).locator('option[value="apkc-34"]').count(),0); // corrupt *unselected* excluded too
  const pref=await control.evaluate(ids=>[localStorage.getItem("apkc-studio:sdk:"+ids.a.id),localStorage.getItem("fixture-v2:sdk:"+ids.b.id)],identidad);
  assert.deepEqual(pref,["google-34","apkc-34"]);
  assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
  console.log(JSON.stringify({touch,result:"PASS: real SDK Manager UI imports two exact JAR; same canonical store, distinct UUID preferences, real Debug x2, same-size mismatch veto before build, no fallback, no network"}));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
