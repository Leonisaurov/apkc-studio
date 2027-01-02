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
  // Wait for the live Android session, not the host's close button or the last
  // painted snapshot (which can precede the session's busy=false publication).
  await p.waitForFunction(({selector})=>{const canvas=document.querySelector(selector),state=canvas?.__apkcLeerEstado?.(),paint=canvas?.__apkcTrazaPintado;
   return state?.fase==="lista"&&!state.ocupada&&state.modelo===paint?.fuente&&state.sesion===paint?.sesion;},{selector},{timeout:30000});
  const before=await p.evaluate(({selector})=>{const canvas=document.querySelector(selector),paint=canvas?.__apkcTrazaPintado,state=canvas?.__apkcLeerEstado?.(),model=state?.modelo;
   if(!model)throw Error("no hay modelo real pintado para inspeccionar el hit-test");
   if(model!==paint?.fuente||state.sesion!==paint.sesion)throw Error("la sesión Android no coincide con la fuente del último modelo pintado");
   return {modelSig:JSON.stringify(model),package:model.paquete||"",activity:model.actividad||"",session:paint.sesion,phase:paint.fase,
    occupied:state.ocupada,paintAt:paint.instante,text:document.querySelector("#lectura-"+selector.match(/superficie-([ab])/)[1])?.textContent||""};},{selector});
  const target=await p.evaluate(async({selector,yDp})=>{
   const canvas=document.querySelector(selector),box=canvas?.getBoundingClientRect(),space=canvas?.__espacio;
   if(!canvas||!box||!space||!box.width||!box.height)throw Error("sin geometría pintada para el toque");
   const x=box.width/2,y=box.height*yDp/space.alto,clientX=box.left+x,clientY=box.top+y;
   const painter=await import(new URL("vista-previa.js",document.baseURI));
   const paint=canvas.__apkcTrazaPintado,state=canvas.__apkcLeerEstado?.(),model=paint?.modelo;
   if(state?.modelo!==paint?.fuente||state.sesion!==paint.sesion||state?.ocupada)throw Error("el modelo real cambió o el huésped está ocupado antes del hit-test");
   const rects=painter.rectsEscalados(model,space.ancho,space.alto,undefined,space.desplazamiento,space.desplazamientoX);
   const logicalX=x*space.ancho/box.width,logicalY=y*space.alto/box.height;
   const rect=rects.filter(r=>logicalX>=r.x&&logicalY>=r.y&&logicalX<r.x+r.ancho&&logicalY<r.y+r.alto).at(-1)||null;
   const node=rect&&(()=>{const seen=new Set(),walk=n=>{if(!n||seen.has(n))return null;seen.add(n);if(n.id===rect.id)return n;for(const child of n.hijos||[]){const found=walk(child);if(found)return found}return null};return walk(model.raiz)})();
   const top=document.elementFromPoint(clientX,clientY);
   return {id:rect?.id||null,tipo:rect?.tipo||null,texto:node?.textoDinamico??node?.texto??null,
    logical:{x:logicalX,y:logicalY,ancho:space.ancho,alto:space.alto},css:{x:clientX,y:clientY,left:box.left,top:box.top,width:box.width,height:box.height},
    topmost:top===canvas,top:top?.id||top?.className||top?.tagName||null,package:model.paquete||"",session:paint?.sesion||null,
    phase:state?.fase||null,occupied:state?.ocupada===true,paintAt:paint?.instante??null};
  },{selector,yDp});
  assert.equal(target.topmost,true,"el punto pintado no estaba sobre el canvas: "+JSON.stringify(target));
  if(expectedId)assert.equal(target.id,expectedId,"el punto pintado no corresponde al control previsto: "+JSON.stringify(target));
  await p.evaluate(({selector})=>{const canvas=document.querySelector(selector);window.__apkcTouchTrace ||= [];
   const listener=e=>window.__apkcTouchTrace.push({trusted:e.isTrusted,x:e.clientX,y:e.clientY,target:e.target?.id||e.target?.tagName||null,
    paintedModel:canvas.__apkcTrazaPintado?.modelo?.paquete||null,session:canvas.__apkcTrazaPintado?.sesion||null,
    liveBusy:canvas.__apkcLeerEstado?.()?.ocupada===true,liveRawMatchesPaint:canvas.__apkcLeerEstado?.()?.modelo===canvas.__apkcTrazaPintado?.fuente,
    space:canvas.__espacio?{ancho:canvas.__espacio.ancho,alto:canvas.__espacio.alto}:null});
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
     click:window.__apkcTouchTrace?.at(-1)||null,canvas:canvas?{rect:(()=>{const r=canvas.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}})(),space:canvas.__espacio||null}:null};},{selector});
   throw Error(`toque no completó una acción del huésped: ${JSON.stringify({target,before,diagnostic,error:e.message})}`);
  }
  const after=await p.evaluate(({selector})=>{const k=selector.match(/superficie-([ab])/)[1],paint=document.querySelector(selector)?.__apkcTrazaPintado,state=document.querySelector(selector)?.__apkcLeerEstado?.(),model=state?.modelo;
   return {package:model?.paquete||"",activity:model?.actividad||"",session:state?.sesion||null,phase:state?.fase||null,occupied:state?.ocupada===true,
    paintAt:paint?.instante??null,text:document.querySelector("#lectura-"+k)?.textContent||""};},{selector});
  const trace=await p.evaluate(()=>window.__apkcTouchTrace?.at(-1)||null);
  assert.equal(trace?.trusted,true,"el evento canvas no fue un clic confiable: "+JSON.stringify({target,before,after,trace}));
  assert.equal(after.package,before.package,"cambió el huésped durante el toque");
  assert.equal(after.session,before.session,"cambió la sesión de transporte durante el toque");
  return {target,before,after,trace,completed:true};
 }
 async function cerrar(p){await p.locator("#finalizar").click();await p.locator("#laboratorio").waitFor({state:"hidden"});assert.match(await p.locator("#estado-lab").innerText(),/Archivos temporales eliminados/);
   assert.equal(await p.evaluate(async()=>{const root=await navigator.storage.getDirectory(),d=await root.getDirectoryHandle("laboratorio-bluetooth-temporal-v1");let n=0;for await(const _ of d.entries())n++;return n;}),0);}
 // Focused lamp-only diagnostic; unrelated RFCOMM/GATT fixture scenarios omitted.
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

   // Hold only the actual GATT response publication after the guest responds.
   await page.evaluate(()=>{window.__APKC_DELAY_NEXT_GATT=true;});
   await page.waitForFunction(()=>typeof window.__APKC_RELEASE_GATT==="function",{},{timeout:30000});
   const busy=await page.evaluate(()=>{
     const c=document.querySelector("#superficie-b canvas"),s=c.__apkcLeerEstado(),p=c.__apkcTrazaPintado;
     return {busy:s.ocupada,sameRaw:s.modelo===p.fuente,session:s.sesion,count:window.__APKC_ACTUAL_PULSAR||0};
   });
   assert.equal(busy.busy,true);assert.equal(busy.sameRaw,true);
   const c=page.locator("#superficie-b canvas");await c.scrollIntoViewIfNeeded();
   const target=await page.evaluate(async()=>{
     const c=document.querySelector("#superficie-b canvas"),b=c.getBoundingClientRect(),sp=c.__espacio;
     const r=await import(new URL("vista-previa.js",document.baseURI));
     const x=sp.ancho/2,y=56;
     const hit=r.rectsEscalados(c.__apkcTrazaPintado.modelo,sp.ancho,sp.alto,undefined,sp.desplazamiento,sp.desplazamientoX).filter(v=>x>=v.x&&y>=v.y&&x<v.x+v.ancho&&y<v.y+v.alto).at(-1);
     const pos={x:b.width/2,y:b.height*56/sp.alto};
     c.addEventListener("click",e=>{window.__APKC_DELAYED_CLICK={trusted:e.isTrusted,busy:c.__apkcLeerEstado().ocupada,session:c.__apkcLeerEstado().sesion};},{once:true,capture:true});
     return {id:hit?.id,pos,top:document.elementFromPoint(b.left+pos.x,b.top+pos.y)===c};
   });
   assert.equal(target.id,"id/connect");assert.ok(target.top);
   await c.click({position:target.pos});
   const captured=await page.evaluate(()=>window.__APKC_DELAYED_CLICK);
   assert.equal(captured.trusted,true);assert.equal(captured.busy,true);assert.equal(captured.session,busy.session);
   // Close the actual Android session before releasing the pending reply.
   // The saved gesture must not cross the destroyed session boundary.
   const closing=page.locator("#superficie-b").getByRole("button",{name:"Cerrar Android B"});
   await closing.click();
   await page.evaluate(()=>window.__APKC_RELEASE_GATT?.());
   await page.waitForFunction(()=>document.querySelector("#direccion-b").textContent.includes("retirado"),{},{timeout:30000});
   const after=await page.evaluate(()=>({count:window.__APKC_ACTUAL_PULSAR||0,text:document.querySelector("#lectura-b").textContent}));
   assert.equal(after.count,busy.count);
   assert.doesNotMatch(after.text,/Conectado con la lámpara/);
   console.log("PASS delayed trusted click cancelled on close",JSON.stringify({busy,target,captured,after}));
   if(process.env.APKC_LAB_SCREENSHOT)await page.screenshot({path:process.env.APKC_LAB_SCREENSHOT+".lamp.png",fullPage:true});
   await page.waitForFunction(()=>document.querySelector("#pausar-gatt").disabled&&document.querySelector("#activar-gatt").disabled&&document.querySelector("#paso-gatt").disabled,{},{timeout:30000});
   const clock=await page.locator("#estado-reloj").innerText();
   console.log("CLOCK AFTER CLOSE",JSON.stringify(clock));
   if(process.env.APKC_EXPECT_CLOSE_ERROR==="1")assert.match(clock,/No se pudo avanzar el reloj/);
   else assert.equal(clock,"Reloj pausado.");
   await cerrar(page);
   console.log("PASS focused busy-click timing case",motor);
 }
 assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
 console.log("PASS focused lamp flow, no page errors or outside requests",motor);
}finally{try{await contexto?.close();await navegador?.close();}finally{await new Promise(r=>servidor.close(r));if(perfil)await rm(perfil,{recursive:true,force:true});}}
})().catch(e=>{console.error(e);process.exitCode=1;});
