// Real browser UI qualification, no host isolation headers and no SW bypass.
// The only APKs used here are the signed synthetic fixture sources in this repository.
const assert=require("node:assert/strict"),{createServer}=require("node:http"),{readFile,realpath,mkdtemp,rm}=require("node:fs/promises"),{resolve,extname,sep,join}=require("node:path");
const {tmpdir}=require("node:os");
const {firefox,chromium,webkit}=require("playwright");
const motor=process.env.APKC_BROWSER||"firefox",browserType={firefox,chromium,webkit}[motor];
(async()=>{
const root=await realpath(process.env.APKC_SITE),fixture=await realpath(process.env.APKC_TEXT_FIXTURE),base="/apkc-web/";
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
  contexto=await browserType.launchPersistentContext(perfil,{...opciones,viewport:{width:1280,height:1100}});
 }else{
  navegador=await browserType.launch(opciones);
  contexto=await navegador.newContext({viewport:{width:1280,height:1100}});
 }
 const page=await contexto.newPage(),errores=[],externas=[];
 contexto.on("request",r=>{if(!r.url().startsWith(url)&&!r.url().startsWith("data:")&&!r.url().startsWith("blob:"))externas.push(r.url());});
 page.on("pageerror",e=>errores.push(e.message));
 await page.goto(url,{waitUntil:"domcontentloaded"});
 await page.waitForFunction(()=>crossOriginIsolated&&!!navigator.serviceWorker?.controller,{},{timeout:120000});
 await page.getByRole("link",{name:"Abrir laboratorio Bluetooth"}).click();
 await page.waitForFunction(()=>crossOriginIsolated&&!!navigator.serviceWorker?.controller);
 await page.waitForFunction(()=>!document.querySelector("#preparar").disabled,{},{timeout:30000});
 assert.equal(await page.locator("#preparar").isEnabled(),true);
 console.log("Text fixture SW normal",await page.evaluate(()=>navigator.serviceWorker.controller.scriptURL));

 for(const k of ["a","b"])await page.locator("#apk-"+k).setInputFiles(fixture);
 await page.locator("#preparar").click();
 await page.locator("#laboratorio").waitFor({state:"visible",timeout:120000});
 const lectura=k=>page.locator("#lectura-"+k).innerText();
 for(const k of ["a","b"]){
   await page.locator("#superficie-"+k).getByRole("button",{name:"Abrir APK "+k.toUpperCase()}).click();
   await page.waitForFunction(k=>document.querySelector("#lectura-"+k).textContent.includes("READY"),k);
 }
 async function focus(k){
   const c=page.locator("#superficie-"+k+" canvas");
   await c.scrollIntoViewIfNeeded();const b=await c.boundingBox();
   await c.click({position:{x:b.width*5/360,y:b.height*35/640}});
   const f=page.locator("#superficie-"+k+" .apkc-campo-texto-compartido");
   await f.waitFor({state:"visible"});return f;
 }
 async function tapOldSend(k,f,value){
   const b=await f.boundingBox(),c=await page.locator("#superficie-"+k+" canvas").boundingBox();
   const x=b.x+b.width+Math.min(40,(c.x+c.width-b.x-b.width)/2),y=b.y+b.height*.9;
   await f.fill(value);
   await page.mouse.click(x,y);
   await page.waitForFunction(([k,v])=>document.querySelector("#lectura-"+k).textContent.includes("SENT ["+v+"]"),[k,value],{timeout:15000});
 }
 const a=await focus("a");assert.equal(await a.getAttribute("placeholder"),"Type a message");assert.equal(await a.inputValue(),"");
 const long="W".repeat(35);await a.fill(long);
 await page.waitForFunction(v=>document.querySelector("#lectura-a").textContent.includes(v),long);
 assert.ok((await a.boundingBox()).width>180);
 await tapOldSend("a",a,"diagnostic");assert.match(await lectura("a"),/SENT \[diagnostic\]/);
 assert.match(await lectura("b"),/READY/);assert.doesNotMatch(await lectura("b"),/diagnostic/);
 const aa=await focus("a");assert.equal(await aa.inputValue(),"diagnostic");
 await tapOldSend("a",aa,"");assert.match(await lectura("a"),/SENT \[\]/);
 const b=await focus("b");assert.equal(await b.inputValue(),"");
 await tapOldSend("b",b,"space / á");assert.match(await lectura("b"),/SENT \[space \/ á\]/);
 assert.match(await lectura("a"),/SENT \[\]/);
 await page.locator("#finalizar").click();
 await page.locator("#laboratorio").waitFor({state:"hidden"});assert.match(await page.locator("#estado-lab").innerText(),/Archivos temporales eliminados/);
 // Bypass the UI adapter only in the synthetic test: actual worker must
 // independently reject malformed payload and stale lease; Go checks widget type.
 const raw=await page.evaluate(async bytes=>{
   const {abrirHospedadorCopia}=await import("./hospedador-copia.mjs");
   const root=await navigator.storage.getDirectory(),name="text-contract-fixture-"+crypto.randomUUID();
   const dir=await root.getDirectoryHandle(name,{create:true});
   const f=await dir.getFileHandle("app.apk",{create:true}),w=await f.createWritable();
   await w.write(new Uint8Array(bytes));await w.close();
   const host=abrirHospedadorCopia({android:true});
   let lease;
   try{
     await host.enviar({tipo:"raiz",raiz:dir});
     const cap=await host.enviar({tipo:"android-sesion-capacidad"});
     const opened=await host.enviar({tipo:"android-sesion-abrir",epoca:cap.epoca,sesion:"test-text",apk:"/app.apk"});
     if(!opened.ok)throw Error("open rejected "+opened.motivo);
     lease=opened.lease;
     const orden=(vista,texto,l=lease)=>host.enviar({tipo:"android-sesion-orden",accion:"escribir",lease:l,vista,texto});
     const rejected=[];
     for(const [vista,texto] of [["id/status/extra","x"],["id/message","\u0000"],["id/message","x".repeat(4097)],["id/message","\ud800"]]){
       const r=await orden(vista,texto);rejected.push(r.ok===false&&r.motivo==="orden-invalida");
     }
     const stale=await orden("id/message","wrong",{...lease,instancia:lease.instancia+1});
     const noneditable=await orden("id/status","wrong");
     const valid=await orden("id/message","valid / á");
     return [rejected.every(Boolean),stale.ok===false&&stale.motivo==="sesion-obsoleta",
       noneditable.ok!==true||noneditable.codigo!==0,valid.ok===true&&valid.codigo===0];
   }finally{
     if(lease)await host.enviar({tipo:"android-sesion-cerrar",lease}).catch(()=>{});
     host.cerrar();await root.removeEntry(name,{recursive:true});
   }
 },Array.from(await readFile(fixture)));
 assert.deepEqual(raw,[true,true,true,true]);
 console.log("PASS real worker rejects malformed, stale lease and noneditable view; valid after rejection");
 assert.deepEqual(errores,[]);assert.deepEqual(externas,[]);
 console.log("PASS real signed APK text, clear and moved Send, independent second app, normal SW",motor);
}finally{try{await contexto?.close();await navegador?.close();}finally{await new Promise(r=>servidor.close(r));if(perfil)await rm(perfil,{recursive:true,force:true});}}
})().catch(e=>{console.error(e);process.exitCode=1;});
