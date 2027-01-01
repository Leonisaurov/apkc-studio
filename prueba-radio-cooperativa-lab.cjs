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
 const opciones={headless:true,...(process.env.APKC_CHROME?{executablePath:process.env.APKC_CHROME}:{})};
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
 await page.waitForTimeout(6500);
 assert.match(await page.locator("#lectura-a").innerText(),/CONNECTED/);
 await tocar("a",98);await tocar("b",50);
 await lectura(page,"b",/PEER RX 3 16 4 1/);
 await tocar("b",50);console.log("first paced bytes:",await lectura(page,"a",/RX 3 320/));
 await tocar("a",146);await tocar("b",50);
 await lectura(page,"b",/PEER RX 3 0 127 255/);
 await page.locator("#pausar-radio").click();
 await tocar("b",50);await page.waitForTimeout(500);
 assert.match(await page.locator("#lectura-a").innerText(),/RX 3 320/);
 await page.locator("#activar-radio").click();
 console.log("second paced bytes:",await lectura(page,"a",/RX 5 514/));
 await tocar("b",50);console.log("third paced bytes:",await lectura(page,"a",/RX 8 835/));
 await tocar("b",50);await lectura(page,"b",/PEER CLOSED/);await lectura(page,"a",/CLOSED 8 835/);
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
 await cargarCooperativo();await conectar();await page.locator("#activar-radio").click();
 await tocar("a",98);await tocar("b",50);
 await lectura(page,"b",/PEER RX 3 16 4 1/);
 await tocar("b",50);await lectura(page,"a",/RX 3 320/);
 await cerrar(page);
 assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
 console.log("PASS real signed cooperative RFCOMM two-APK UI, idle 6.5s, full duplex, pause/resume, terminal and reopen/cleanup",motor);
}finally{try{await contexto?.close();await navegador?.close();}finally{await new Promise(r=>servidor.close(r));if(perfil)await rm(perfil,{recursive:true,force:true});}}
})().catch(e=>{console.error(e);process.exitCode=1;});
