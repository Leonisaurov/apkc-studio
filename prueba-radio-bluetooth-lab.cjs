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
const url="http://127.0.0.1:"+servidor.address().port+base,origin=new URL(url).origin;let navegador,contexto,perfil;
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
 const page=await contexto.newPage(),errores=[],externas=[];
 await page.addInitScript(()=>{window.__APKC_LAB_TEST_TRACE__=true;});
 contexto.on("request",r=>{const u=new URL(r.url());if(u.origin!==origin&&!['data:','blob:'].includes(u.protocol))externas.push(r.url());});
 page.on("pageerror",e=>errores.push(e.message));
 await page.goto(url,{waitUntil:"domcontentloaded"});
 await page.waitForFunction(()=>crossOriginIsolated&&!!navigator.serviceWorker?.controller,{},{timeout:120000});
 await page.getByRole("link",{name:"Abrir laboratorio Bluetooth"}).click();
 await page.waitForFunction(()=>crossOriginIsolated&&!!navigator.serviceWorker?.controller);
 await page.waitForFunction(()=>!document.querySelector("#preparar").disabled,{},{timeout:30000});
 assert.equal(await page.locator("#preparar").isEnabled(),true);
 console.log("SW aislado bajo subruta",await page.evaluate(()=>navigator.serviceWorker.controller.scriptURL));
 async function preparar(p,roles=["server","client"],conectar=true,fixtureRoot=fixtures){
  for(const [i,k] of ["a","b"].entries()){
   await p.locator("#apk-"+k).setInputFiles(resolve(fixtureRoot,roles[i],"build/app.apk"));
   assert.equal(await p.locator("#equipo-"+k+" input[name=radio]").isChecked(),false);
   for(const n of ["radio","visible","scan","advertise",...(conectar?["connect"]:[])])await p.locator("#equipo-"+k+" input[name="+n+"]").check();
  }
  await p.locator("#preparar").click();
 }
 async function listo(p){await p.locator("#laboratorio").waitFor({state:"visible",timeout:120000});assert.match(await p.locator("#estado-vinculo").innerText(),/Sin vincular/);}
 async function abrir(p,k){await p.locator("#superficie-"+k).getByRole("button",{name:"Abrir APK "+k.toUpperCase()}).click();await p.locator("#superficie-"+k+" canvas").waitFor({state:"visible",timeout:120000});}
 async function lectura(p,k,regex){try{await p.waitForFunction(([k,re])=>new RegExp(re).test(document.querySelector("#lectura-"+k).textContent),[k,regex.source],{timeout:30000});}catch(e){const actual=await p.locator("#lectura-"+k).innerText().catch(()=>"<sin superficie>");console.error(`lectura de ${k} agotó plazo; se esperaba ${regex}; texto actual=${JSON.stringify(actual)}`);throw e;}return await p.locator("#lectura-"+k).innerText();}
 async function pulsar(p,k){const c=p.locator("#superficie-"+k+" canvas");await c.scrollIntoViewIfNeeded();const b=await c.boundingBox();await c.click({position:{x:b.width/2,y:b.height*(50/640)}});}
 async function tocar(p,k,yDp,expectedId){
  const selector="#superficie-"+k+" canvas",c=p.locator(selector);await c.scrollIntoViewIfNeeded();
  // Sample source and normalized paint together after the renderer import.
  // The GATT clock may be busy; a trusted user tap must not be silently lost
  // during a background tick. No click is retried.
  const {before,target}=await p.evaluate(async({selector,yDp})=>{
   const painter=await import(new URL("vista-previa.js",document.baseURI));
   const canvas=document.querySelector(selector),box=canvas?.getBoundingClientRect(),space=canvas?.__espacio;
   const paint=canvas?.__apkcTrazaPintado,state=canvas?.__apkcLeerEstado?.(),model=paint?.modelo,raw=state?.modelo;
   if(!canvas||!box||!space||!box.width||!box.height||!raw||!model||raw!==paint.fuente||state.sesion!==paint.sesion||state.fase!=="lista")throw Error("sin modelo actual, fuente pintada o geometría");
   const k=selector.match(/superficie-([ab])/)[1];
   const before={modelSig:JSON.stringify(raw),package:raw.paquete||"",activity:raw.actividad||"",session:state.sesion,phase:state.fase,
    occupied:state.ocupada,pulseCount:raw.ejecucion?.pulsaciones?.length||0,paintAt:paint.instante,text:document.querySelector("#lectura-"+k)?.textContent||""};
   const x=box.width/2,y=box.height*yDp/space.alto,clientX=box.left+x,clientY=box.top+y;
   const rects=painter.rectsEscalados(model,space.ancho,space.alto,undefined,space.desplazamiento,space.desplazamientoX);
   const logicalX=x*space.ancho/box.width,logicalY=y*space.alto/box.height;
   const rect=rects.filter(r=>logicalX>=r.x&&logicalY>=r.y&&logicalX<r.x+r.ancho&&logicalY<r.y+r.alto).at(-1)||null;
   const node=rect&&(()=>{const seen=new Set(),walk=n=>{if(!n||seen.has(n))return null;seen.add(n);if(n.id===rect.id)return n;for(const child of n.hijos||[]){const found=walk(child);if(found)return found}return null};return walk(model.raiz)})();
   const top=document.elementFromPoint(clientX,clientY);
   const target={id:rect?.id||null,idRef:rect?.idRef||null,tipo:rect?.tipo||null,texto:node?.textoDinamico??node?.texto??null,
    logical:{x:logicalX,y:logicalY,ancho:space.ancho,alto:space.alto},css:{x:clientX,y:clientY,left:box.left,top:box.top,width:box.width,height:box.height},
    topmost:top===canvas,top:top?.id||top?.className||top?.tagName||null,package:model.paquete||"",session:paint.sesion,
    phase:state.fase,occupied:state.ocupada,paintAt:paint.instante};
   return {before,target};
  },{selector,yDp});
  assert.equal(target.topmost,true,"el punto pintado no estaba sobre el canvas: "+JSON.stringify(target));
  if(expectedId)assert.equal(target.id,expectedId,"el punto pintado no corresponde al control previsto: "+JSON.stringify(target));
  await p.evaluate(async({selector})=>{const painter=await import(new URL("vista-previa.js",document.baseURI));const canvas=document.querySelector(selector);window.__apkcTouchTrace ||= [];
   const listener=e=>{const box=canvas.getBoundingClientRect(),sp=canvas.__espacio;const x=(e.clientX-box.left)*sp.ancho/box.width,y=(e.clientY-box.top)*sp.alto/box.height;const actualHit=painter.rectsEscalados(canvas.__apkcTrazaPintado.modelo,sp.ancho,sp.alto,undefined,sp.desplazamiento,sp.desplazamientoX).filter(r=>x>=r.x&&y>=r.y&&x<r.x+r.ancho&&y<r.y+r.alto).at(-1)?.id||null;window.__apkcTouchTrace.push({actualHit,trusted:e.isTrusted,x:e.clientX,y:e.clientY,target:e.target?.id||e.target?.tagName||null,
    paintedModel:canvas.__apkcTrazaPintado?.modelo?.paquete||null,session:canvas.__apkcTrazaPintado?.sesion||null,
    liveBusy:canvas.__apkcLeerEstado?.()?.ocupada===true,liveRawMatchesPaint:canvas.__apkcLeerEstado?.()?.modelo===canvas.__apkcTrazaPintado?.fuente,
    space:canvas.__espacio?{ancho:canvas.__espacio.ancho,alto:canvas.__espacio.alto}:null});};
   canvas.addEventListener("click",listener,{capture:true,once:true});},{selector});
  await c.click({position:{x:target.css.x-target.css.left,y:target.css.y-target.css.top}});
  try{await p.waitForFunction(({selector,before})=>{
   const canvas=document.querySelector(selector),paint=canvas?.__apkcTrazaPintado,state=canvas?.__apkcLeerEstado?.(),model=state?.modelo,k=selector.match(/superficie-([ab])/)[1];
   const text=document.querySelector("#lectura-"+k)?.textContent||"";
   return !!model&&!state.ocupada&&JSON.stringify(model)!==before.modelSig&&model.paquete===before.package&&state.sesion===before.session&&text!==before.text;
  },{selector,before},{timeout:30000});}catch(e){
   const diagnostic=await p.evaluate(({selector})=>{const k=selector.match(/superficie-([ab])/)[1],canvas=document.querySelector(selector),paint=canvas?.__apkcTrazaPintado,state=canvas?.__apkcLeerEstado?.(),model=state?.modelo;
    return {package:model?.paquete||"",activity:model?.actividad||"",text:document.querySelector("#lectura-"+k)?.textContent||"",
     session:state?.sesion||null,phase:state?.fase||null,occupied:state?.ocupada===true,paintAt:paint?.instante??null,
     click:window.__apkcTouchTrace?.at(-1)||null,decision:canvas?.__apkcTrazaDecision||null,canvas:canvas?{rect:(()=>{const r=canvas.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}})(),space:canvas.__espacio||null}:null};},{selector});
   throw Error(`toque no completó una acción del huésped: ${JSON.stringify({target,before,diagnostic,error:e.message})}`);
  }
  const after=await p.evaluate(({selector})=>{const k=selector.match(/superficie-([ab])/)[1],paint=document.querySelector(selector)?.__apkcTrazaPintado,state=document.querySelector(selector)?.__apkcLeerEstado?.(),model=state?.modelo;
   return {package:model?.paquete||"",activity:model?.actividad||"",session:state?.sesion||null,phase:state?.fase||null,occupied:state?.ocupada===true,
    paintAt:paint?.instante??null,pulseCount:model?.ejecucion?.pulsaciones?.length||0,lastPulse:model?.ejecucion?.pulsaciones?.at(-1)||null,text:document.querySelector("#lectura-"+k)?.textContent||""};},{selector});
  const trace=await p.evaluate(()=>window.__apkcTouchTrace?.at(-1)||null);
  assert.equal(trace?.actualHit,target.id,"the trusted event landed on a different painted control");
  assert.equal(trace?.liveRawMatchesPaint,true,"the trusted event did not match the live model source");
  assert.equal(trace?.trusted,true,"el evento canvas no fue un clic confiable: "+JSON.stringify({target,before,after,trace}));
  assert.equal(after.pulseCount,before.pulseCount+1,"expected exactly one guest pulse");
  assert.equal(after.lastPulse,target.idRef,"guest pulse target was not the painted view");
  assert.equal(after.package,before.package,"cambió el huésped durante el toque");
  assert.equal(after.session,before.session,"cambió la sesión de transporte durante el toque");
  return {target,before,after,trace,completed:true};
 }
 async function cerrar(p){await p.locator("#finalizar").click();await p.locator("#laboratorio").waitFor({state:"hidden"});assert.match(await p.locator("#estado-lab").innerText(),/Archivos temporales eliminados/);
   assert.equal(await p.evaluate(async()=>{const root=await navigator.storage.getDirectory(),d=await root.getDirectoryHandle("laboratorio-bluetooth-temporal-v1");let n=0;for await(const _ of d.entries())n++;return n;}),0);}
 // Discovery from a real APK before any pairing: exactly one visible peer.
 await page.evaluate(async()=>{let paso="getDirectory";try{
 const root=await navigator.storage.getDirectory();paso="getFileHandle";
 const f=await root.getFileHandle("laboratorio-test-sentinel",{create:true});paso="createWritable";
 const w=await f.createWritable();paso="write";await w.write(new Uint8Array([91,17,255]));paso="close";await w.close();
 paso="read";if(String(new Uint8Array(await(await f.getFile()).arrayBuffer()))!=="91,17,255")throw Error("bytes inesperados");
 }catch(e){throw Error("OPFS "+paso+": "+e.name+": "+e.message);}});
 await preparar(page,["scanner","server"]);await listo(page);await abrir(page,"a");console.log("unpaired:",await lectura(page,"a",/SCAN 1 1 1 Dispositivo B ACTIVE 0 WAS 1/));
 // A second tab cannot acquire the active lab's lock or delete its APKs.
 const otra=await contexto.newPage();await otra.goto(url+"laboratorio-bluetooth.html");await otra.waitForFunction(()=>crossOriginIsolated&&!!navigator.serviceWorker?.controller);
 await preparar(otra);await otra.waitForFunction(()=>document.querySelector("#estado-lab").textContent.includes("otro laboratorio"));console.log("exclusive second tab rejected");await otra.close();
 await cerrar(page);
 // Positive: exact explicit pairing and actual buttons on the two rendered Android canvases.
 await preparar(page);await listo(page);await page.locator("#vincular").click();assert.match(await page.locator("#estado-vinculo").innerText(),/vinculados por consentimiento/);
 await abrir(page,"a");console.log("server:",await lectura(page,"a",/SERVER LISTEN 1/));
 await abrir(page,"b");console.log("client:",await lectura(page,"b",/CLIENT SENT 1/));
 if(process.env.APKC_LAB_SCREENSHOT)await page.locator("#superficie-a canvas").screenshot({path:process.env.APKC_LAB_SCREENSHOT+".server.png"});
 await pulsar(page,"a");console.log("server receive:",await lectura(page,"a",/SERVER RX 3 0 127 255/));
 await pulsar(page,"b");console.log("client receive:",await lectura(page,"b",/CLIENT RX 3 13 0 254 EOF -1 AVAILABLE 3/));
 if(process.env.APKC_LAB_SCREENSHOT)await page.screenshot({path:process.env.APKC_LAB_SCREENSHOT,fullPage:true});
 await cerrar(page);
 // Live revocation invalidates pairing and prevents remaining buffered data from being read.
 await preparar(page);await listo(page);await page.locator("#vincular").click();await abrir(page,"a");await abrir(page,"b");
 await pulsar(page,"a");await lectura(page,"a",/SERVER RX 3 0 127 255/);
 await page.locator("#equipo-b input[name=connect]").uncheck();
 assert.match(await page.locator("#estado-vinculo").innerText(),/Sin vincular/);
 assert.equal(await page.locator("#vincular").isDisabled(),true);
 await pulsar(page,"b");console.log("revoked:",await lectura(page,"b",/CLIENT ERROR Bluetooth virtual: permiso denegado/));
 await cerrar(page);
 // No host permission: pairing action remains disabled even when radio is visible.
 await preparar(page,["server","client"],false);await listo(page);assert.equal(await page.locator("#vincular").isDisabled(),true);await abrir(page,"a");console.log("denied:",await lectura(page,"a",/SERVER ERROR Bluetooth CONNECT no concedido/));await cerrar(page);
 // Navigate away while an actual Android guest is running; the next lab must
 // acquire the released lock and own only its own fresh temporary directory.
 await preparar(page,["scanner","server"]);await listo(page);await abrir(page,"a");await lectura(page,"a",/SCAN 1 1 1/);
 await page.goto(url);await page.waitForFunction(()=>crossOriginIsolated&&!!navigator.serviceWorker?.controller);
 await page.getByRole("link",{name:"Abrir laboratorio Bluetooth"}).click();
 await page.waitForFunction(()=>!document.querySelector("#preparar").disabled);
 await preparar(page);await listo(page);
 assert.equal(await page.evaluate(async()=>{const root=await navigator.storage.getDirectory(),d=await root.getDirectoryHandle("laboratorio-bluetooth-temporal-v1");let n=0;for await(const _ of d.entries())n++;return n;}),1);
 await cerrar(page);
 assert.deepEqual(await page.evaluate(async()=>{const root=await navigator.storage.getDirectory(),f=await(await root.getFileHandle("laboratorio-test-sentinel")).getFile();return Array.from(new Uint8Array(await f.arrayBuffer()));}),[91,17,255]);
 console.log("pagehide, fresh lock and unrelated OPFS sentinel preserved");
 if(process.env.APKC_GATT_FIXTURES){
   // Actual signed BLE APKs, with the normal service worker and trusted UI.
   const gattFixtures=await realpath(process.env.APKC_GATT_FIXTURES);
   assert.equal(await page.locator("#modo-clasico").isChecked(),true);
   await page.locator("#modo-gatt").check();
   for(const [i,k] of ["a","b"].entries()){
     await page.locator("#apk-"+k).setInputFiles(resolve(gattFixtures,["server","client"][i],"build/app.apk"));
     for(const n of ["radio","visible","scan","connect","advertise"])await page.locator("#equipo-"+k+" input[name="+n+"]").check();
   }
   await page.locator("#preparar").click();await listo(page);
   assert.equal(await page.locator("#modo-gatt").isDisabled(),true);
   await page.locator("#reloj-gatt").waitFor({state:"visible"});
   await page.locator("#paso-gatt").focus();await page.keyboard.press("Enter");
   assert.match(await page.locator("#estado-reloj").innerText(),/Abre las dos APK/);
   await page.locator("#vincular").click();await abrir(page,"a");await abrir(page,"b");
   assert.doesNotMatch(await page.locator("#lectura-b").innerText(),/GATT CLIENT FINAL/);
   await page.locator("#paso-gatt").click();
   await page.waitForFunction(()=>document.querySelector("#estado-reloj").textContent.includes("Avanzados 100 ms"));
   await page.locator("#activar-gatt").focus();await page.keyboard.press("Enter");
   console.log("BLE final:",await lectura(page,"b",/GATT CLIENT FINAL 7 0 255/));
   await lectura(page,"a",/GATT SERVER READ 1/);
   await page.locator("#pausar-gatt").focus();await page.keyboard.press("Enter");
   await page.waitForFunction(()=>document.querySelector("#estado-reloj").textContent==="Reloj pausado."&&!document.querySelector("#activar-gatt").disabled);
   if(process.env.APKC_LAB_SCREENSHOT)await page.screenshot({path:process.env.APKC_LAB_SCREENSHOT+".gatt.png",fullPage:true});
   // Close during automatic clock: timer/ports and the owned OPFS directory must end.
   await page.locator("#activar-gatt").click();await cerrar(page);
   assert.equal(await page.locator("#modo-clasico").isChecked(),true);
   assert.equal(await page.locator("#modo-gatt").isEnabled(),true);
   assert.equal(await page.locator("#reloj-gatt").isVisible(),false);
   console.log("PASS actual BLE lab opt-in, keyboard/manual clock, real automatic callbacks, pause and cleanup",motor);
 }
 if(process.env.APKC_LAMP_FIXTURES){
   // Two separately signed Android APKs. The controller can confirm only after the
   // virtual GATT server acknowledges a write and a subsequent read returns the bytes.
   const lampFixtures=await realpath(process.env.APKC_LAMP_FIXTURES);
   await page.locator("#modo-gatt").check();
   await preparar(page,["lamp","controller"],true,lampFixtures);await listo(page);
   await page.locator("#vincular").click();
   await abrir(page,"a");await abrir(page,"b");
   await page.locator("#activar-gatt").click();
   await page.waitForFunction(()=>document.querySelector("#estado-reloj").textContent!=="Reloj pausado.");

   // Controller's visible Android button starts real guest scanning/connection.
   await tocar(page,"b",56,"id/connect");
   console.log("lamp connected:",await lectura(page,"b",/Conectado con la lámpara/));
   await tocar(page,"b",104,"id/blue50");
   console.log("lamp write + fresh read:",await lectura(page,"b",/Confirmado: Azul · 50% · encendida/));
   console.log("server after acknowledged write:",await lectura(page,"a",/Lámpara encendida · azul · 50%/));

   // Toggle the lamp from the server APK itself, then ask the client to read again.
   await tocar(page,"a",24,"id/power");
   console.log("lamp local switch:",await lectura(page,"a",/Lámpara apagada · azul · 50%/));
   await tocar(page,"b",152,"id/read");
   console.log("fresh state read:",await lectura(page,"b",/Leído: apagada · azul · 50%/));

   // A disconnected write must not retain or display a previous success claim.
   await tocar(page,"b",200,"id/disconnect");
   await lectura(page,"b",/Desconectado/);
   const offlineTouch=await tocar(page,"b",104,"id/blue50");
   console.log("offline write guest-hit trace:",JSON.stringify({touch:offlineTouch,
    binding:await page.locator("#estado-vinculo").innerText(),client:await page.locator("#lectura-b").innerText(),
    server:await page.locator("#lectura-a").innerText()}));
   const offline=await lectura(page,"b",/Sin conexión: no se envió el cambio/);
   assert.doesNotMatch(offline,/Confirmado/);

   // Reconnect through Android scan/GATT and read the lamp's own surviving state.
   await tocar(page,"b",56,"id/connect");
   await lectura(page,"b",/Conectado con la lámpara/);
   await tocar(page,"b",152,"id/read");
   console.log("state after reconnect:",await lectura(page,"b",/Leído: apagada · azul · 50%/));
   if(process.env.APKC_LAB_SCREENSHOT)await page.screenshot({path:process.env.APKC_LAB_SCREENSHOT+".lamp.png",fullPage:true});
   await page.locator("#pausar-gatt").click();
   await page.waitForFunction(()=>document.querySelector("#estado-reloj").textContent==="Reloj pausado.");
   await cerrar(page);
   console.log("PASS actual lamp/controller APK UI, acknowledged GATT write, independent switch/readback, disconnect and reconnect",motor);
 }
 assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
 console.log("PASS two real Android surfaces, explicit consent, denial/revocation, inter-tab isolation, teardown",motor);
}finally{try{await contexto?.close();await navegador?.close();}finally{await new Promise(r=>servidor.close(r));if(perfil)await rm(perfil,{recursive:true,force:true});}}
})().catch(e=>{console.error(e);process.exitCode=1;});
