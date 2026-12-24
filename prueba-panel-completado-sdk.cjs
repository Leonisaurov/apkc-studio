// Real editor, canonical local JARs only. Does not run the compiler or download.
const assert=require('node:assert/strict'),{createServer}=require('node:http'),{readFile}=require('node:fs/promises'),{resolve,sep,extname}=require('node:path'),{createHash}=require('node:crypto'),{chromium}=require('playwright');
const root=resolve(process.env.STUDIO_COMPLETADO_ROOT||__dirname),mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json'};
(async()=>{
 const sdk33=process.env.SDK33_ID||"apkc-33";assert.ok(["apkc-33","google-33"].includes(sdk33));
 const jars={apkc33:await readFile(process.env.SDK_JAR_33||process.env.APKC_JAR_33),google34:await readFile(process.env.GOOGLE_JAR_34)};
 const digest=x=>createHash('sha256').update(x).digest('hex');
 assert.equal(digest(jars.apkc33),sdk33==="apkc-33"?"4ec4068e5018acc9dd56530c34054422f2da68f70bdd9f594028f0946a83c5f0":"fd628aa21321859a9035c6aae4b084b7d3fdb3f230be5cd5ec76541e32f7c963");
 assert.equal(digest(jars.google34),'6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad');
 const server=createServer(async(req,res)=>{
   const rel=new URL(req.url,'http://localhost').pathname.slice(1),headers={'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'};
   if(rel==='control.html')return res.writeHead(200,{...headers,'Content-Type':'text/html'}).end('<!doctype html><title>Control SDK</title>');
   if(rel==='apkc33.jar'||rel==='google34.jar')return res.writeHead(200,headers).end(jars[rel.slice(0,-4)]);
   const f=resolve(root,rel);if(!f.startsWith(root+sep)||!mime[extname(f)])return res.writeHead(404).end();
   try{res.writeHead(200,{...headers,'Content-Type':mime[extname(f)]}).end(await readFile(f));}catch{res.writeHead(404).end();}
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME,args:['--disable-background-networking']});
  const url='http://127.0.0.1:'+server.address().port+'/',touch=process.env.APKC_PRUEBA_TACTIL==='1';
  const ctx=await browser.newContext({viewport:touch?{width:360,height:640}:{width:1366,height:900},isMobile:touch,hasTouch:touch}),errors=[],external=[];
  await ctx.route('**/*',r=>r.request().url().startsWith(url)?r.continue():(external.push(r.request().url()),r.abort()));
  const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));await p.goto(url+'control.html');
  const [A,B]=await p.evaluate(async sdk33=>{
    const {crearProyectoEditablePlantilla}=await import('./proyecto-editable-opfs.mjs'),{CATALOGO_SDK:c}=await import('./catalogo-sdk.mjs');
    const out=[];for(const [n,api] of [['Alpha',33],['Beta',34]])out.push((await crearProyectoEditablePlantilla({nombre:n,paquete:'com.example.'+n.toLowerCase(),plantilla:'hola',api})).identidad.id);
    for(const [id,uri] of [[sdk33,'apkc33.jar'],['google-34','google34.jar']]){
      const bytes=await (await fetch(uri)).arrayBuffer(),partes=c.rutaCanonica(c.porId(id)).slice(1).split('/');let d=await navigator.storage.getDirectory();
      for(const k of partes.slice(0,-1))d=await d.getDirectoryHandle(k,{create:true});const w=await (await d.getFileHandle(partes.at(-1),{create:true})).createWritable();await w.write(bytes);await w.close();
    }
    localStorage.setItem("apkc-studio:sdk:"+out[0],sdk33);
    localStorage.setItem("apkc-studio:sdk:"+out[1],"google-34");
    return out;
  },sdk33);
  const leer=id=>p.evaluate(async id=>(await import('./proyecto-editable-opfs.mjs')).leerAjustesCompileSdkProyecto(id),id);
  const cambiar=(id,descriptorId)=>p.evaluate(async ({id,descriptorId})=>{
    const m=await import("./proyecto-editable-opfs.mjs");
    const esperado=await m.leerAjustesCompileSdkProyecto(id);
    const r=await m.cambiarCompileSdkProyecto(id,{esperado,descriptorId});
    localStorage.setItem("apkc-studio:sdk:"+id,descriptorId);
    return r.ajuste;
  },{id,descriptorId});
  const press=q=>touch?q.tap():q.click();
  const abrir=async id=>{
    const e=await ctx.newPage();e.on("pageerror",x=>errors.push(x.message));
    // Cold mobile navigation can exceed 30 s while loading the shell.
    // Readiness and all interactive assertions retain their existing bounds.
    await e.goto(url+"editor-copia.html#"+id,{waitUntil:"domcontentloaded",timeout:90000});
    await e.waitForFunction(()=>!document.querySelector("#archivos").disabled&&!document.querySelector("#vista").inert);
    const java=await e.locator("#archivos option").evaluateAll(os=>os.find(o=>o.value.endsWith(".java"))?.value);
    assert.ok(java);await e.locator("#archivos").selectOption(java);
    await e.locator("#texto").waitFor({state:"visible"});
    await e.locator("#texto").fill("View");
    await e.locator("#texto").evaluate(t=>{t.focus();t.setSelectionRange(4,4);t.dispatchEvent(new Event("select"));});
    await e.waitForFunction(()=>!document.querySelector("#completar-copia").disabled);
    return e;
  };
  console.log("Two UUIDs and both canonical SDKs installed");
  const e=await abrir(A),b=await abrir(B);console.log("Both actual editors ready");const status=x=>x.locator("#estado-completar-copia"),list=x=>x.locator("#lista-completar-copia button"),query=async x=>{await x.bringToFront();await press(x.locator("#completar-copia"));await x.locator("#dialogo-completar-copia").waitFor();};
  const cerrar=x=>press(x.locator("#cerrar-completar-copia"));
  const esperar=async x=>x.waitForFunction(()=>!document.querySelector("#estado-completar-copia").textContent.startsWith("Consultando"));
  await query(e);await esperar(e);assert.match(await status(e).textContent(),/API 33/);assert.ok(await list(e).count());await cerrar(e);console.log("Verified original API33 completion");
  const antesB=await leer(B),nueva=await cambiar(A,"google-34");assert.equal(nueva.compileSdk,34);
  await query(e);await esperar(e);assert.match(await status(e).textContent(),/API 34/);assert.ok(await list(e).count());await cerrar(e);console.log("New durable API34 completion in same editor without reload");
  // Pause a real JAR byte read on the editor page; change the durable
  // adjustment away and back in the control page while that read is pending.
  await e.evaluate(async()=>{
    const {CATALOGO_SDK:c}=await import("./catalogo-sdk.mjs"),size=c.porId("google-34").bytes;
    const orig=File.prototype.arrayBuffer;window.__inicioJar=false;
    window.__gateJar=new Promise(r=>window.__soltarJar=r);
    File.prototype.arrayBuffer=async function(...args){
      if(this.size===size){window.__inicioJar=true;await window.__gateJar;}
      return orig.apply(this,args);
    };
    window.__restaurarJar=()=>{File.prototype.arrayBuffer=orig;window.__soltarJar();};
  });
  await query(e);await e.waitForFunction(()=>window.__inicioJar===true);
  await cambiar(A,sdk33);const vuelta=await cambiar(A,"google-34");
  assert.equal(vuelta.revisionSdk,nueva.revisionSdk+2);
  await e.evaluate(()=>window.__restaurarJar());
  await esperar(e);assert.match(await status(e).textContent(),/cambió/);assert.equal(await list(e).count(),0);assert.equal(await e.locator("#texto").inputValue(),"View");await cerrar(e);console.log("ABA while JAR read pending cannot publish suggestions");
  await query(e);await esperar(e);assert.ok(await list(e).count());
  await cambiar(A,sdk33);
  await e.waitForFunction(()=>document.querySelector("#estado-completar-copia").textContent.includes("cambió"));
  assert.equal(await list(e).count(),0);assert.equal(await e.locator("#texto").inputValue(),"View");await cerrar(e);
  await cambiar(A,"google-34");
  const mutar=modo=>p.evaluate(async modo=>{
    const {CATALOGO_SDK:c}=await import("./catalogo-sdk.mjs"),partes=c.rutaCanonica(c.porId("google-34")).slice(1).split("/");
    let d=await navigator.storage.getDirectory();for(const k of partes.slice(0,-1))d=await d.getDirectoryHandle(k);
    const name=partes.at(-1);
    if(modo==="ausente"){await d.removeEntry(name);return;}
    const bytes=new Uint8Array(await (await fetch("google34.jar")).arrayBuffer());
    if(modo==="corrupto")bytes[0]^=1;
    const w=await (await d.getFileHandle(name,{create:true})).createWritable();await w.write(bytes);await w.close();
  },modo);
  await query(e);await esperar(e);assert.ok(await list(e).count());
  await mutar("corrupto");await press(list(e).first());
  await e.waitForFunction(()=>document.querySelector("#estado-completar-copia").textContent.includes("cambió"));
  assert.equal(await list(e).count(),0);assert.equal(await e.locator("#texto").inputValue(),"View");await cerrar(e);
  console.log("Changed JAR bytes after render refused at apply");
  await query(e);await esperar(e);assert.equal(await list(e).count(),0);assert.match(await status(e).textContent(),/No se dispone/);await cerrar(e);
  await mutar("ausente");await query(e);await esperar(e);assert.equal(await list(e).count(),0);assert.match(await status(e).textContent(),/No se dispone/);await cerrar(e);
  await mutar("restaurar");await query(b);await esperar(b);assert.match(await status(b).textContent(),/API 34/);assert.ok(await list(b).count());await cerrar(b);
  assert.deepEqual(await leer(B),antesB);assert.equal(await e.locator("#texto").inputValue(),"View");assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  console.log("PASS missing/corrupt selected JAR no fallback, two UUIDs separate, no stale insertion; touch="+touch);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
