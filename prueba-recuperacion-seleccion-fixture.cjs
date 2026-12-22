const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath,stat}=require("node:fs/promises");
const {resolve,sep,extname}=require("node:path");
const {chromium}=require("playwright");
(async()=>{
 const dist=await realpath(process.argv[2]);
 const server=createServer(async(req,res)=>{
  const p=new URL(req.url,"http://localhost").pathname.slice(1),headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
  if(p==="control.html")return res.writeHead(200,{...headers,"Content-Type":"text/html"}).end("<title>Control recuperación</title>");
  if(p==="proveedor-editor-copia.mjs")return res.writeHead(200,{...headers,"Content-Type":"text/javascript"}).end('export {abrirProveedorEditorFixture as abrirProveedorEditorCopia} from "./proveedor-editor-copia-fixture.mjs";');
  const mime={".mjs":"text/javascript",".js":"text/javascript",".css":"text/css",".html":"text/html",".json":"application/json",".wasm":"application/wasm"};
  let f=resolve(__dirname,p);if(!f.startsWith(__dirname+sep))return res.writeHead(404).end();
  try{if(!(await stat(f)).isFile())throw Error();}catch{f=resolve(dist,p);if(!f.startsWith(dist+sep))return res.writeHead(404).end();}
  try{res.writeHead(200,{...headers,"Content-Type":mime[extname(f)]||"application/octet-stream"}).end(await readFile(f));}catch{res.end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let b;
 try{
  b=await chromium.launch({executablePath:process.env.CHROME});
  const touch=!!process.env.APKC_PRUEBA_TACTIL,ctx=await b.newContext(touch?{viewport:{width:390,height:720},isMobile:true,hasTouch:true}:{});
  const url="http://127.0.0.1:"+server.address().port+"/",externas=[],errores=[];
  await ctx.route("**/*",r=>r.request().url().startsWith(url)?r.continue():(externas.push(r.request().url()),r.abort()));
  const control=await ctx.newPage();await control.goto(url+"control.html");
  const id=await control.evaluate(async()=>{
    const {abrirRegistroNuevosV2Fixture}=await import("./registro-proyectos-v2-fixture.mjs"),{zipDelArbol}=await import("./proyecto.js");
    window.reg=abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:()=>true});
    const enc=s=>new TextEncoder().encode(s),zip=new Blob([zipDelArbol([["AndroidManifest.xml",enc('<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.ejemplo.recuperacion"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>')],["res/raw/origen.txt",enc("guardado")]])]);
    return (await reg.crearDesdeZip(zip,{nombre:"Recuperación",api:34})).id;
  });
  const a=await ctx.newPage();a.on("pageerror",e=>errores.push(e.message));await a.goto(url+"editor-copia.html#"+id);
  await a.locator("#texto").waitFor({state:"visible"});await a.locator("#archivos").selectOption("res/raw/origen.txt");
  await a.waitForFunction(()=>document.querySelector("#texto").value==="guardado");
  await a.locator("#texto").fill("borrador conservado");
  assert.equal(await a.locator("#guardar").isDisabled(),false);
  await control.evaluate(id=>reg.cambiarPapelera(id,{mover:true,revision:0,nombre:"Recuperación"}),id);
  const aviso=p=>p.getByRole("alert").filter({hasText:/proyecto.*papelera|selección.*cambió|registro de este proyecto|ya no está registrado/i});
  const reabrir=p=>p.getByRole("link",{name:"Reabrir esta misma copia (nueva pestaña)"});
  await aviso(a).filter({hasText:"papelera"}).waitFor();
  assert.equal(await reabrir(a).count(),0);
  assert.equal(await a.locator("#texto").inputValue(),"borrador conservado");
  assert.equal(await a.locator("#texto").evaluate(t=>t.readOnly),true);
  assert.equal(await a.locator("#guardar").isDisabled(),true);
  await assert.rejects(control.evaluate(id=>reg.seleccionar(id,2),id),/papelera/);
  await control.evaluate(id=>reg.cambiarPapelera(id,{mover:false,revision:1,nombre:"Recuperación"}),id);
  await reabrir(a).waitFor();
  assert.equal(await reabrir(a).getAttribute("href"),"./editor-copia.html#"+id);
  assert.equal(await a.locator("#texto").inputValue(),"borrador conservado");
  const press=loc=>touch?loc.tap():loc.click();
  const [nueva]=await Promise.all([ctx.waitForEvent("page"),press(reabrir(a))]);nueva.on("pageerror",e=>errores.push(e.message));
  await nueva.locator("#texto").waitFor({state:"visible"});await nueva.locator("#archivos").selectOption("res/raw/origen.txt");
  await nueva.waitForFunction(()=>document.querySelector("#texto").value==="guardado");
  await nueva.locator("#texto").fill("nuevo guardado");await press(nueva.locator("#guardar"));
  await nueva.waitForFunction(()=>document.querySelector("#estado").textContent.includes("Guardado"));
  assert.equal(await a.locator("#texto").inputValue(),"borrador conservado");
  assert.equal(await a.locator("#texto").evaluate(t=>t.readOnly),true);
  assert.equal(await control.evaluate(async id=>new TextDecoder().decode((await (await reg.seleccionar(id,2)).host.leerDocumento("res/raw/origen.txt")).datos),id),"nuevo guardado");
  // Corruption in the isolated fixture registry: no new selection offered.
  async function editarRegistro(quitar){
    await control.evaluate(async({id,quitar})=>{
      const db=await new Promise((r,j)=>{const q=indexedDB.open("apkc-registro-nuevos-v2-fixture-v1",1);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error);});
      await new Promise((r,j)=>{const t=db.transaction("proyectos","readwrite"),s=t.objectStore("proyectos");
        if(quitar)s.delete(id);else {const q=s.get(id);q.onsuccess=()=>{window.salvada=q.result;const x={...q.result};delete x.papelera;s.put(x);};}
        t.oncomplete=r;t.onabort=()=>j(t.error);});db.close();
      const canal=new BroadcastChannel("fixture-v2:metadatos-ui");canal.postMessage("actualizar");canal.close();
    },{id,quitar});
  }
  await editarRegistro(false);
  await aviso(nueva).filter({hasText:"No se pudo verificar"}).waitFor();assert.equal(await reabrir(nueva).count(),0);
  await assert.rejects(control.evaluate(id=>reg.seleccionar(id,2),id),/Metadatos.*inválidos/);
  await editarRegistro(true);
  await aviso(nueva).filter({hasText:"ya no está registrado"}).waitFor();assert.equal(await reabrir(nueva).count(),0);
  await assert.rejects(control.evaluate(id=>reg.seleccionar(id,2),id),/no registrado/);
  const deny=await ctx.newPage();await deny.goto(url+"editor-copia.html#"+id);
  await deny.waitForFunction(()=>document.querySelector("#estado").textContent.includes("no registrado"));
  assert.equal(await deny.locator("#vista").isVisible(),false);
  assert.deepEqual(externas,[]);assert.deepEqual(errores,[]);
  console.log("PASS actual editor recovery: trash/restore ABA, draft retained read-only, explicit reselect same UUID and save, corrupt/missing metadata deny; touch="+touch);
 }finally{await b?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
