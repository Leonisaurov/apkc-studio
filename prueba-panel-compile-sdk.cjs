// Real editor, canonical local JARs only. Does not run the compiler or download.
const assert=require('node:assert/strict'),{createServer}=require('node:http'),{readFile}=require('node:fs/promises'),{resolve,sep,extname}=require('node:path'),{createHash}=require('node:crypto'),{chromium}=require('playwright');
const root=resolve(__dirname),mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json'};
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
    }return out;
  },sdk33);
  const leer=id=>p.evaluate(async id=>(await import('./proyecto-editable-opfs.mjs')).leerAjustesCompileSdkProyecto(id),id);
  const hash=id=>p.evaluate(async id=>(await import('./build-copia-opfs.mjs')).revisionGuardadaParaRun(id),id);
  const anteA=await leer(A),anteB=await leer(B),hashA=await hash(A),hashB=await hash(B);console.log("Two UUIDs and verified SDK fixtures ready");
  const pages=[];for(const id of [A,A]){const e=await ctx.newPage();e.on('pageerror',x=>errors.push(x.message));await e.goto(url+'editor-copia.html#'+id,{waitUntil:'domcontentloaded'});await e.waitForFunction(()=>!document.querySelector('#archivos').disabled);pages.push(e);}
  const [e,f]=pages,press=q=>touch?q.tap():q.click();
  const abrir=async page=>{await page.bringToFront();await press(page.locator('#compilacion > details > summary'));await press(page.locator('#ajustes-sdk-copia'));await page.locator('#dialogo-ajustes-sdk-copia').waitFor();await page.waitForFunction(()=>!document.querySelector('#opciones-ajustes-sdk-copia').disabled);};
  await abrir(e);await abrir(f);console.log("Both live SDK dialogs loaded");
  const opciones=e.locator('#opciones-ajustes-sdk-copia');assert.equal(await opciones.locator('option[value="'+sdk33+'"]').evaluate(o=>o.disabled),true);assert.equal(await opciones.locator('option[value="google-34"]').evaluate(o=>o.disabled),false);
  assert.equal(await e.locator('#dialogo-ajustes-sdk-copia').evaluate(x=>x.scrollWidth<=x.clientWidth+1),true);
  await e.bringToFront();await opciones.selectOption('google-34');await press(e.locator('#confirmar-ajustes-sdk-copia'));try{await e.locator('#dialogo-ajustes-sdk-copia').waitFor({state:'hidden'});}catch(err){console.error('SDK_PANEL_DIAG',await e.evaluate(()=>({status:document.querySelector('#estado-ajustes-sdk-copia').textContent,button:document.querySelector('#confirmar-ajustes-sdk-copia').disabled,selection:document.querySelector('#opciones-ajustes-sdk-copia').value,active:document.activeElement?.id,visibility:document.visibilityState})),await leer(A));throw err;}
  await e.waitForFunction(()=>document.querySelector('#sdk-copia').value==='google-34');
  console.log("First SDK change committed and selection refreshed");const ahoraA=await leer(A);assert.equal(ahoraA.compileSdk,34);assert.equal(ahoraA.revisionSdk,anteA.revisionSdk+1);assert.deepEqual(await leer(B),anteB);
  // An already open dialog still possesses the older revision. It must fail.
  await f.bringToFront();await f.locator('#opciones-ajustes-sdk-copia').selectOption('google-34');await press(f.locator('#confirmar-ajustes-sdk-copia'));
  await f.waitForFunction(()=>document.querySelector('#estado-ajustes-sdk-copia').textContent.includes('cambió'));assert.equal(await f.locator('#dialogo-ajustes-sdk-copia').evaluate(x=>x.open),true);await press(f.locator('#cancelar-ajustes-sdk-copia'));
  console.log("Stale dialog refused");assert.deepEqual(await leer(A),ahoraA);assert.equal(await hash(A),hashA);assert.equal(await hash(B),hashB);
  await e.bringToFront();await e.reload({waitUntil:'domcontentloaded'});await e.waitForFunction(()=>!document.querySelector('#archivos').disabled);await abrir(e);assert.match(await e.locator('#api-ajustes-sdk-copia').textContent(),/API actual 34/);await press(e.locator('#cancelar-ajustes-sdk-copia'));
  assert.equal(await e.locator('#ajustes-sdk-copia').evaluate(x=>x===document.activeElement),true);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  console.log('PASS UI compileSdk actual verified choices, change project only, stale second dialog refusal, exact source hashes, reload and focus; touch='+touch);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
