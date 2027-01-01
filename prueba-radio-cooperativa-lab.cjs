// Real browser UI qualification, no host isolation headers and no SW bypass.
// The only APKs used here are the signed synthetic fixture sources in this repository.
const assert=require("node:assert/strict"),{createServer}=require("node:http"),{readFile,realpath,mkdtemp,rm}=require("node:fs/promises"),{resolve,extname,sep,join}=require("node:path");
const {tmpdir}=require("node:os");
const {firefox,chromium,webkit}=require("playwright");
const motor=process.env.APKC_BROWSER||"firefox",browserType={firefox,chromium,webkit}[motor];
(async()=>{
const root=await realpath(process.env.APKC_SITE),fixtures=await realpath(process.env.APKC_GUEST_FIXTURES),base="/apkc-web/";
const mime={".js":"text/javascript",".mjs":"text/javascript",".wasm":"application/wasm",".json":"application/json",".html":"text/html",".css":"text/css",".gz":"application/gzip",".png":"image/png",".svg":"image/svg+xml",".webmanifest":"application/manifest+json",".jar":"application/java-archive"};
const servidor=createServer(async(q,r)=>{
 const u=new URL(q.url,"http://localhost");if(!u.pathname.startsWith(base))return r.writeHead(404).end();
 const f=resolve(root,u.pathname.slice(base.length)||"index.html");if(!f.startsWith(root+sep))return r.writeHead(403).end();
 try{const b=await readFile(f);r.writeHead(200,{"Content-Type":mime[extname(f)]||"application/octet-stream","Cache-Control":"no-cache"}).end(b);}catch{r.writeHead(404).end();}
});
await new Promise(ok=>servidor.listen(0,"127.0.0.1",ok));
const url="http://127.0.0.1:"+servidor.address().port+base;let navegador,contexto,perfil;
try{
 const opciones={headless:true,...(motor==="firefox"?{firefoxUserPrefs:{"app.update.disabledForTesting":true,"app.update.auto":false}}:{}),...(process.env.APKC_CHROME?{executablePath:process.env.APKC_CHROME}:{})};
 // WebKit's ephemeral context can expose OPFS but reject actual filesystem
 // operations. Use an empty, disposable normal profile, as in the copy gate.
 if(motor==="webkit"){
  perfil=await mkdtemp(join(tmpdir(),"apkc-radio-webkit-"));
  contexto=await browserType.launchPersistentContext(perfil,{...opciones,viewport:{width:1280,height:900}});
 }else{
  navegador=await browserType.launch(opciones);
  contexto=await navegador.newContext({viewport:{width:1280,height:900}});
 }
 // Model browsers with no standardized MessagePort close event. Worker
 // retirement must be explicit and cannot rely on Node's close notification.
 await contexto.addInitScript(()=>{
   window.__pruebaPasosRadio=0;window.__pruebaLecturasRadio=0;
   const post=Worker.prototype.postMessage;
   Worker.prototype.postMessage=function(m,...args){
     if(m?.tipo==="android-sesion-orden"&&m.accion==="paso-radio")window.__pruebaPasosRadio++;
     return post.call(this,m,...args);
   };
   const responder=MessagePort.prototype.postMessage;
   MessagePort.prototype.postMessage=function(m,...args){
     const r=m?.resultado;
     if(m?.ok===true&&r?.datos instanceof Uint8Array&&["espera","datos","fin"].includes(r.estado))window.__pruebaLecturasRadio++;
     return responder.call(this,m,...args);
   };
   const add=MessagePort.prototype.addEventListener;
   MessagePort.prototype.addEventListener=function(type,...args){
     if(type==="close")return;
     return add.call(this,type,...args);
   };
 });
 const page=await contexto.newPage(),errores=[],externas=[];
 contexto.on("request",r=>{if(!r.url().startsWith(url)&&!r.url().startsWith("data:")&&!r.url().startsWith("blob:"))externas.push(r.url());});
 page.on("pageerror",e=>errores.push(e.message));
 await page.goto(url,{waitUntil:"domcontentloaded"});
 await page.waitForFunction(()=>crossOriginIsolated&&!!navigator.serviceWorker?.controller,{},{timeout:120000});
 await page.getByRole("link",{name:"Abrir laboratorio Bluetooth"}).click();
 await page.waitForFunction(()=>crossOriginIsolated&&!!navigator.serviceWorker?.controller);
 await page.waitForFunction(()=>!document.querySelector("#preparar").disabled,{},{timeout:30000});
 assert.equal(await page.locator("#preparar").isEnabled(),true);
 console.log("SW aislado bajo subruta",await page.evaluate(()=>navigator.serviceWorker.controller.scriptURL));
 async function preparar(p,roles=["server","client"],conectar=true){
  for(const [i,k] of ["a","b"].entries()){
   await p.locator("#apk-"+k).setInputFiles(resolve(fixtures,roles[i],"build/app.apk"));
   assert.equal(await p.locator("#equipo-"+k+" input[name=radio]").isChecked(),false);
   for(const n of ["radio","visible","scan","advertise",...(conectar?["connect"]:[])])await p.locator("#equipo-"+k+" input[name="+n+"]").check();
  }
  await p.locator("#preparar").click();
 }
 async function listo(p){await p.locator("#laboratorio").waitFor({state:"visible",timeout:120000});assert.match(await p.locator("#estado-vinculo").innerText(),/Sin vincular/);}
 async function abrir(p,k){await p.locator("#superficie-"+k).getByRole("button",{name:"Abrir APK "+k.toUpperCase()}).click();await p.locator("#superficie-"+k+" canvas").waitFor({state:"visible",timeout:120000});}
 async function lectura(p,k,regex){await p.waitForFunction(([k,re])=>new RegExp(re).test(document.querySelector("#lectura-"+k).textContent),[k,regex.source],{timeout:30000});return await p.locator("#lectura-"+k).innerText();}
 async function pulsar(p,k){const c=p.locator("#superficie-"+k+" canvas");await c.scrollIntoViewIfNeeded();const b=await c.boundingBox();await c.click({position:{x:b.width/2,y:b.height*(50/640)}});}
 async function cerrar(p){await p.locator("#finalizar").click();await p.locator("#laboratorio").waitFor({state:"hidden"});assert.match(await p.locator("#estado-lab").innerText(),/Archivos temporales eliminados/);
   assert.equal(await p.evaluate(async()=>{const root=await navigator.storage.getDirectory(),d=await root.getDirectoryHandle("laboratorio-bluetooth-temporal-v1");let n=0;for await(const _ of d.entries())n++;return n;}),0);}
 // Count/sum are deliberately identical; exact ordered oracle must reject both.
 const firstOrdered=/^RX 3 320 65 0 255(?:\n|$)/;
 assert.match("RX 3 320 65 0 255",firstOrdered);
 assert.doesNotMatch("RX 3 320 66 0 254",firstOrdered);
 assert.doesNotMatch("RX 3 320 255 0 65",firstOrdered);
 async function cargarCooperativo(){
   assert.equal(await page.locator("#modo-clasico").isChecked(),true);
   await page.locator("#modo-cooperativo").check();
   await preparar(page,["client","server"]);await listo(page);
   await page.locator("#vincular").click();await abrir(page,"a");await abrir(page,"b");
   await lectura(page,"a",/READY/);await lectura(page,"b",/PEER LISTEN 1/);
 }
 async function tocar(k,y){
   const c=page.locator("#superficie-"+k+" canvas");await c.scrollIntoViewIfNeeded();
   const b=await c.boundingBox();await c.click({position:{x:b.width/2,y:b.height*(y/640)}});
 }
 async function conectar(){
   await tocar("a",50);await tocar("b",50);
   await lectura(page,"a",/CONNECTED/);await lectura(page,"b",/PEER CONNECTED/);
 }
 await cargarCooperativo();await conectar();
 await page.locator("#activar-radio").click();
 await page.waitForTimeout(500);
 const reposo=await page.evaluate(()=>[window.__pruebaPasosRadio,window.__pruebaLecturasRadio]);
 await page.waitForTimeout(6000);
 assert.deepEqual(await page.evaluate(()=>[window.__pruebaPasosRadio,window.__pruebaLecturasRadio]),reposo,"idle reader must not poll");
 assert.ok(reposo[0]>0&&reposo[1]>0,"test counters must see actual worker turn and read replies");
 console.log("no idle pump or read RPC for 6 seconds; baseline turns/read replies",reposo);
 assert.match(await page.locator("#lectura-a").innerText(),/CONNECTED/);
 await tocar("a",98);await tocar("b",50);
 await lectura(page,"b",/PEER RX 3 16 4 1/);
 await tocar("b",50);const first=await lectura(page,"a",firstOrdered);assert.doesNotMatch(first,/^RX 3 320 (?:66 0 254|255 0 65)(?:\n|$)/);console.log("first ordered bytes:",first);assert.ok(await page.evaluate(()=>window.__pruebaPasosRadio)>reposo[0]);
 await tocar("a",146);await tocar("b",50);
 await lectura(page,"b",/PEER RX 3 0 127 255/);
 await page.locator("#pausar-radio").click();
 const pausados=await page.evaluate(()=>[window.__pruebaPasosRadio,window.__pruebaLecturasRadio]);
 await tocar("b",50);await page.waitForTimeout(500);
 assert.deepEqual(await page.evaluate(()=>[window.__pruebaPasosRadio,window.__pruebaLecturasRadio]),pausados,"user pause must suppress ready wake");
 assert.match(await page.locator("#lectura-a").innerText(),/^RX 3 320 65 0 255(?:\n|$)/);
 await page.locator("#activar-radio").click();
 console.log("second paced bytes:",await lectura(page,"a",/^RX 5 514 65 0 255 128 66(?:\n|$)/));
 await tocar("b",50);console.log("third paced bytes:",await lectura(page,"a",/^RX 8 835 65 0 255 128 66 67 0 254(?:\n|$)/));
 await tocar("b",50);await lectura(page,"b",/PEER CLOSED/);await lectura(page,"a",/^CLOSED 11 1090 65 0 255 128 66 67 0 254 17 0 238(?:\n|$)/);
 const ended=await page.locator("#lectura-a").innerText();await page.waitForTimeout(400);
 assert.equal(await page.locator("#lectura-a").innerText(),ended);
 await cerrar(page);
 // Reopen both workers: no stale reader from preceding session. Close while
 // connected and a fresh actual DEX read is pending.
 await cargarCooperativo();await conectar();await page.locator("#activar-radio").click();
 // Queue bytes just before explicit retirement; no browser port close event
 // can help the host. The remaining surface must be retired by lab cleanup.
 await tocar("b",50);
 await page.locator("#superficie-b").getByRole("button",{name:"Cerrar Android B"}).click();
 await page.waitForFunction(()=>document.querySelector("#direccion-b").textContent.includes("retirado"));
 await page.waitForFunction(()=>!document.querySelector("#activar-radio").disabled&&document.querySelector("#pausar-radio").disabled);
 await cerrar(page);
 await cargarCooperativo();await page.locator("#activar-radio").click();await conectar();
 await tocar("a",98);await tocar("b",50);
 await lectura(page,"b",/PEER RX 3 16 4 1/);
 await tocar("b",50);await lectura(page,"a",firstOrdered);
 // Real visibility changes when supported by the engine's headless window.
 // Some headless browsers keep all tabs visible; test the exact event-handler
 // contract with an overridden visibility value in that case, clearly logged.
 const other=await contexto.newPage();await other.bringToFront();
 let hidden=await page.evaluate(()=>document.hidden);
 if(!hidden){
   await page.evaluate(()=>{Object.defineProperty(document,"hidden",{configurable:true,get:()=>true});document.dispatchEvent(new Event("visibilitychange"));});
 }
 await page.waitForFunction(()=>document.querySelector("#pausar-radio").disabled);
 await other.close();await page.bringToFront();
 if(!hidden)await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event("visibilitychange"));});
 await page.waitForFunction(()=>!document.hidden);
 console.log("visibility pause verified",hidden?"actual tab switch":"simulated visibility event (headless)");
 await tocar("a",146);await tocar("b",50);await lectura(page,"b",/PEER RX 3 0 127 255/);
 const hiddenPause=await page.evaluate(()=>[window.__pruebaPasosRadio,window.__pruebaLecturasRadio]);
 await tocar("b",50);await page.waitForTimeout(400);
 assert.deepEqual(await page.evaluate(()=>[window.__pruebaPasosRadio,window.__pruebaLecturasRadio]),hiddenPause);
 assert.match(await page.locator("#lectura-a").innerText(),firstOrdered);
 await page.locator("#activar-radio").click();await lectura(page,"a",/^RX 5 514 65 0 255 128 66(?:\n|$)/);
 await cerrar(page);
 assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
 console.log("PASS event-driven RFCOMM, no idle pump, ordered bytes, final-write-before-close, pause/resume and cleanup",motor);
}finally{try{await contexto?.close();await navegador?.close();}finally{await new Promise(r=>servidor.close(r));if(perfil)await rm(perfil,{recursive:true,force:true});}}
})().catch(e=>{console.error(e);process.exitCode=1;});
